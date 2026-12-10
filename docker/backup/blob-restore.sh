#!/bin/sh
# Copy the blob mirror (/backups/blobs) back into the blob store after a
# restore (docs/self-hosting.md, "Restore"). Objects are content-addressed, so
# copying over a store that already holds some of them is safe.
# - s3 (WIREHUB_BLOBS unset or s3), with the app's key (it writes):
#     docker compose run --rm --entrypoint sh backup-mirror /run/wirehub/backup/blob-restore.sh
# - fs:<dir>, from the worker (it mounts the blob volume read-write and the backups volume):
#     docker compose run --rm --no-deps --entrypoint sh worker /run/wirehub/backup/blob-restore.sh
set -eu
mode="${WIREHUB_BLOBS:-s3}"
case "$mode" in
  fs:*)
    dir="${mode#fs:}"
    [ -n "$dir" ] && [ -d "$dir" ] && [ -w "$dir" ] || { echo "blob-restore: '$dir' is not a writable directory here (run it in the worker)" >&2; exit 1; }
    [ -d /backups/blobs ] || { echo "blob-restore: no /backups/blobs here (run it in the worker)" >&2; exit 1; }
    cp -R --preserve=timestamps /backups/blobs/. "$dir/"
    echo "blob-restore: copied $(find /backups/blobs -type f | wc -l) object(s) into $dir"
    exit 0
    ;;
  s3) ;;
  *) echo "blob-restore: WIREHUB_BLOBS must be 's3' or 'fs:<dir>'; got '$mode'" >&2; exit 1 ;;
esac
secret() {
  eval "value=\${$1:-}"
  if [ -z "$value" ]; then
    eval "file=\${$1_FILE:-}"
    if [ -n "$file" ] && [ -r "$file" ]; then value="$(tr -d '\n' < "$file")"; fi
  fi
  printf '%s' "$value"
}
key_id="$(secret S3_ACCESS_KEY_ID)"
key_secret="$(secret S3_SECRET_ACCESS_KEY)"
[ -n "$key_id" ] && [ -n "$key_secret" ] || { echo "blob-restore: no app S3 key" >&2; exit 1; }
export RCLONE_CONFIG_STORE_TYPE=s3 RCLONE_CONFIG_STORE_PROVIDER=Other RCLONE_CONFIG_STORE_FORCE_PATH_STYLE=true
export RCLONE_CONFIG_STORE_ENDPOINT="${S3_ENDPOINT:-http://garage:3900}" RCLONE_CONFIG_STORE_REGION="${S3_REGION:-garage}"
export RCLONE_CONFIG_STORE_ACCESS_KEY_ID="$key_id" RCLONE_CONFIG_STORE_SECRET_ACCESS_KEY="$key_secret"
rclone copy --checksum /backups/blobs "store:${S3_BUCKET:-wirehub}"
echo "blob-restore: copied $(find /backups/blobs -type f | wc -l) object(s) into ${S3_BUCKET:-wirehub}"
