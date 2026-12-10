#!/bin/sh
# Mirrors the WireHub blob store into /backups/blobs (the backup-mirror service,
# profile `backup` in compose.yaml) every BACKUP_MIRROR_INTERVAL seconds, so
# Backrest's snapshot of the backups volume holds the uploaded files.
# backup-init copies this file from the app image into the secrets volume,
# which the stock rclone image runs it from. Objects are content-addressed,
# so a sync only ever copies new files; deletes are mirrored too, and restic
# snapshots keep what was deleted for the retention period.
#
# The store is what the app uses (WIREHUB_BLOBS):
# - s3 (default): S3_ENDPOINT / S3_REGION / S3_BUCKET, read with the read-only
#   backup key (S3_BACKUP_ACCESS_KEY_ID / _SECRET_ACCESS_KEY, or their _FILE
#   forms — the app's startup writes the bundled Garage's there), else the
#   app's key;
# - fs:<dir>: that directory, mounted read-only into this container at the
#   same path (compose.yaml mounts the `blobs` volume at /data/blobs).
#
# Two passes. Record blobs (uploads: everything but the derived prefix
# `<org>/derived/`) first: that pass deletes at most BACKUP_MIRROR_MAX_DELETE
# objects from the mirror (default: a quarter of the record objects it holds,
# at least 100), so a store that comes back empty or wrong stops the run
# instead of emptying the mirror. Then the derived prefix (built 3D models,
# thumbnails, document renders, tool-pack outputs: rebuildable or re-runnable),
# with no delete limit — a converter bump expires every built model at once,
# which is expected and must not stop the record pass. BACKUP_MIRROR_DERIVED:
# - copy (default): mirror the derived prefix too, so a restore needs no rebuild
#   and keeps the outputs of past tool runs;
# - skip: leave it out (a smaller backup); any derived copies already in the
#   mirror are removed. A restore then rebuilds models and renders, and past
#   tool-run outputs are gone (docs/self-hosting.md, "Restore").
#
# Each run writes its outcome to /backups/blob-mirror.status (`ok|failed <time>`)
# and each success appends `ok <started> <finished>` to /backups/blob-mirror.history;
# the worker's backup watch reads both (an upload counts as backed up only
# once a successful run copied it before a snapshot; a failure alerts).
set -eu

# value of $1, else the contents of the file named by ${1}_FILE
secret() {
  eval "value=\${$1:-}"
  if [ -z "$value" ]; then
    eval "file=\${$1_FILE:-}"
    if [ -n "$file" ] && [ -r "$file" ]; then value="$(tr -d '\n' < "$file")"; fi
  fi
  printf '%s' "$value"
}

mode="${WIREHUB_BLOBS:-s3}"
case "$mode" in
  fs:*)
    source="${mode#fs:}"
    if [ -z "$source" ] || [ ! -d "$source" ]; then
      echo "backup-mirror: WIREHUB_BLOBS=$mode, but '$source' is not a directory here (mount the blob volume into backup-mirror at the same path)" >&2
      exit 1
    fi
    # local files: size and time say enough (content-addressed, never rewritten);
    # the fs store's in-flight writes (.<name>.<pid>.<hex>.tmp) are not objects
    compare=""
    temp_rule='- .*.tmp'
    ;;
  s3)
    key_id="$(secret S3_BACKUP_ACCESS_KEY_ID)"
    key_secret="$(secret S3_BACKUP_SECRET_ACCESS_KEY)"
    if [ -z "$key_id" ] || [ -z "$key_secret" ]; then
      key_id="$(secret S3_ACCESS_KEY_ID)"
      key_secret="$(secret S3_SECRET_ACCESS_KEY)"
    fi
    if [ -z "$key_id" ] || [ -z "$key_secret" ]; then
      echo "backup-mirror: no S3 key to read the bucket with" >&2
      exit 1
    fi
    export RCLONE_CONFIG_STORE_TYPE=s3
    export RCLONE_CONFIG_STORE_PROVIDER=Other
    export RCLONE_CONFIG_STORE_ENDPOINT="${S3_ENDPOINT:-http://garage:3900}"
    export RCLONE_CONFIG_STORE_REGION="${S3_REGION:-garage}"
    export RCLONE_CONFIG_STORE_FORCE_PATH_STYLE=true
    export RCLONE_CONFIG_STORE_ACCESS_KEY_ID="$key_id"
    export RCLONE_CONFIG_STORE_SECRET_ACCESS_KEY="$key_secret"
    source="store:${S3_BUCKET:-wirehub}"
    compare="--fast-list --checksum"
    # no object is named like that (keys are content addresses): the rule is a no-op here
    temp_rule='- .*.tmp'
    ;;
  *)
    echo "backup-mirror: WIREHUB_BLOBS must be 's3' or 'fs:<dir>'; got '$mode'" >&2
    exit 1
    ;;
esac

derived="${BACKUP_MIRROR_DERIVED:-copy}"
case "$derived" in
  copy|skip) ;;
  *) echo "backup-mirror: BACKUP_MIRROR_DERIVED must be 'copy' or 'skip'; got '$derived'" >&2; exit 1 ;;
esac

interval="${BACKUP_MIRROR_INTERVAL:-3600}"
status=/backups/blob-mirror.status
history=/backups/blob-mirror.history
mirror=/backups/blobs
# the derived prefix, one level down: `<org>/derived/…` (rclone filter syntax, rooted)
DERIVED='/*/derived/**'
mkdir -p "$mirror"
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
# beside the mirror, not in it: rclone sync removes anything in /backups/blobs the store lacks
record() {
  printf '%s\n' "$1" > "$status.tmp" && mv -f "$status.tmp" "$status"
}
echo "backup-mirror: $mode -> $mirror every ${interval}s (derived prefix: $derived)"
while true; do
  started="$(now)"
  if [ "$derived" = skip ]; then
    # left out from now on; restic snapshots keep earlier copies for the retention period
    find "$mirror" -mindepth 2 -maxdepth 2 -type d -name derived -exec rm -rf {} +
  fi
  held="$(find "$mirror" -type f ! -path "$mirror/*/derived/*" | wc -l)"
  limit="${BACKUP_MIRROR_MAX_DELETE:-}"
  if [ -z "$limit" ]; then
    limit=$((held / 4))
    [ "$limit" -ge 100 ] || limit=100
  fi
  ok=true
  # shellcheck disable=SC2086 # $compare is a list of flags
  if ! rclone sync $compare --filter "$temp_rule" --filter "- $DERIVED" --max-delete "$limit" "$source" "$mirror"; then
    ok=false
    echo "backup-mirror: record sync FAILED (or would have deleted more than $limit of $held mirrored record objects)" >&2
  elif [ "$derived" = copy ]; then
    # shellcheck disable=SC2086
    if ! rclone sync $compare --filter "$temp_rule" --filter "+ $DERIVED" --filter '- **' "$source" "$mirror"; then
      ok=false
      echo "backup-mirror: derived sync FAILED" >&2
    fi
  fi
  if [ "$ok" = true ]; then
    finished="$(now)"
    record "ok $finished"
    { [ -f "$history" ] && tail -n 199 "$history"; echo "ok $started $finished"; } > "$history.tmp" && mv -f "$history.tmp" "$history"
    echo "backup-mirror: synced $(find "$mirror" -type f ! -path "$mirror/*/derived/*" | wc -l) record + $(find "$mirror" -type f -path "$mirror/*/derived/*" | wc -l) derived object(s)"
  else
    record "failed $(now)"
    echo "backup-mirror: nothing is marked backed up until a run succeeds" >&2
  fi
  sleep "$interval"
done
