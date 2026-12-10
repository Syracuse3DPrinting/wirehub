/**
 * Blob GC and the backup watch (`specs/postgres-backend.md` §5.4, §8.4;
 * task C4) — worker jobs on the database backend.
 *
 * **Backups are made by the `backup` profile** (`backup-dump`: `pg_dump` as
 * `studio_ro`; `backup-mirror`: the bucket; Backrest: the snapshot). The
 * worker's `backup` job only *watches* them: it reads the backups volume
 * (mounted read-only, `WIREHUB_BACKUP_DIR`), marks the record blobs a
 * completed backup holds (`blob.backed_up_at`), and alerts when the newest
 * dump is older than 30 hours.
 *
 * A backup counts as **completed** when Backrest has snapshotted it: its
 * post-snapshot hook touches `<backups>/.last-snapshot`. A record blob counts
 * as **backed up** only when a mirror run that *succeeded* (`blob-mirror.sh`
 * appends `ok <started> <finished>` to `<backups>/blob-mirror.history`)
 * started after the blob was made and finished before that snapshot. Without
 * the marker or a successful mirror run no record blob is marked, and an
 * unmarked orphan is never deleted — the safe default. The mirror copies the
 * store the app uses (the bucket, or the fs store's directory), record keys in
 * a pass of their own; the derived prefix may be left out
 * (`BACKUP_MIRROR_DERIVED=skip`), which changes nothing here: only record
 * blobs are marked, and a derived blob promoted to a record blob counts as
 * made when it moved to the record key (`created_at`), so it waits for a
 * mirror run that copied that key.
 *
 * **GC** (daily, after the backup):
 * - a record blob no live row names becomes an orphan; one named again is
 *   stored again;
 * - an orphan is deleted (row and object, the row held until the object is
 *   gone) after 30 days, only if it is marked backed up and a backup completed
 *   after it became one, and only if nothing names it at that moment;
 * - a derived blob a live record names (bytes identical to an upload, from
 *   before commits promoted it) is made a record blob under the record key;
 * - a derived blob no live model key names at the current converter version
 *   is expired after 7 days; its object goes with its last row (a photo
 *   thumbnail: when its photo is no longer an asset, or its version is old; a
 *   released document render: only once `DOCUMENT_CACHE_VERSION` changes);
 * - an object no row names, older than 24 hours, is deleted (an upload whose
 *   commit rolled back, a job's scratch file) — never one under the record
 *   prefix whose content address a row or a live record still names;
 * - idempotency keys (`idempotency.ts`) are removed 24 hours after they were made;
 * - completed webhook delivery attempts are kept for 30 days; all attempts
 *   of a delivery with a queued or running retry stay until it finishes.
 */

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readlinkSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { sql } from 'kysely';

import type { BlobStore } from '../blobs.ts';
import type { Notifier } from '../notify.ts';
import type { JobContext, JobOutcome } from '../jobs/types.ts';
import { CONVERTER_VERSION } from '../models/cache.ts';
import { THUMBNAIL_VERSION } from '../thumbnails.ts';
import { DOCUMENT_CACHE_VERSION } from '../document-cache.ts';
import { inOrg, type Db } from './db.ts';
import { blobObjectKey } from './keys.ts';
import { pruneIdempotencyKeys } from './idempotency.ts';

export interface BackupState {
  /** the backups volume is mounted and has a dump directory */
  configured: boolean;
  /** the newest completed dump (its row-count file written) */
  dumpAt?: Date;
  dump?: string;
  /** Backrest's last successful snapshot (`.last-snapshot`) */
  snapshotAt?: Date;
  /** the last `pg_dump` run's outcome (`postgres/dump.status`, written by backup-dump) */
  dumpRun?: StatusLine;
  /** the last restore check's outcome (`postgres/restore-check.status`) */
  restoreCheck?: StatusLine;
  /** when the post-snapshot error hook last fired (`.last-failure` beside the marker) */
  snapshotFailedAt?: Date;
  /** the last blob-mirror run's outcome (`blob-mirror.status`, written by backup-mirror) */
  mirrorRun?: StatusLine;
  /** the successful blob-mirror runs, oldest first (`blob-mirror.history`) */
  mirrorRuns?: MirrorRun[];
}

/** One successful `rclone sync` of the bucket into the backups volume. */
export interface MirrorRun {
  startedAt: Date;
  finishedAt: Date;
}

/** `ok <started> <finished>` lines; anything else is skipped. */
export function readMirrorHistory(file: string): MirrorRun[] | undefined {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  const runs: MirrorRun[] = [];
  for (const line of text.split('\n')) {
    const m = /^ok\s+(\S+)\s+(\S+)/.exec(line);
    if (m === null) continue;
    const startedAt = new Date(m[1] as string);
    const finishedAt = new Date(m[2] as string);
    if (!Number.isNaN(startedAt.getTime()) && !Number.isNaN(finishedAt.getTime())) runs.push({ startedAt, finishedAt });
  }
  return runs;
}

/**
 * The newest time up to which every record blob is in the snapshot taken at `snapshotAt`: the
 * start of the last successful mirror run that finished before it. Undefined: none did.
 */
export function backedUpUntil(state: BackupState): Date | undefined {
  if (state.snapshotAt === undefined) return undefined;
  let best: Date | undefined;
  for (const run of state.mirrorRuns ?? []) {
    if (run.finishedAt > state.snapshotAt) continue;
    if (best === undefined || run.startedAt > best) best = run.startedAt;
  }
  return best;
}

/** `ok <ISO time>` or `failed <ISO time>`, as the backup scripts write them. */
export interface StatusLine {
  ok: boolean;
  at: Date;
}

export function readStatusLine(file: string): StatusLine | undefined {
  try {
    const m = /^(ok|failed)\s+(\S+)/.exec(readFileSync(file, 'utf8'));
    if (m === null) return undefined;
    const at = new Date(m[2] as string);
    return Number.isNaN(at.getTime()) ? undefined : { ok: m[1] === 'ok', at };
  } catch {
    return undefined;
  }
}

/**
 * What the backups volume says. `marker` is the file Backrest's post-snapshot
 * hook touches (`WIREHUB_BACKUP_MARKER`, as the deep health check reads it;
 * default `<dir>/.last-snapshot`).
 */
export function readBackupState(dir: string | undefined, marker?: string): BackupState {
  if (dir === undefined || dir === '' || !existsSync(join(dir, 'postgres'))) return { configured: false };
  const state: BackupState = { configured: true };
  const latest = join(dir, 'postgres', 'latest.dump');
  try {
    if (lstatSync(latest).isSymbolicLink()) {
      const target = join(dirname(latest), readlinkSync(latest));
      if (existsSync(target) && existsSync(`${target}.counts`)) {
        state.dumpAt = statSync(`${target}.counts`).mtime;
        state.dump = target.slice(target.lastIndexOf('/') + 1);
      }
    }
  } catch {
    // no dump yet
  }
  const markerPath = marker ?? join(dir, '.last-snapshot');
  if (existsSync(markerPath)) state.snapshotAt = statSync(markerPath).mtime;
  const dumpRun = readStatusLine(join(dir, 'postgres', 'dump.status'));
  if (dumpRun !== undefined) state.dumpRun = dumpRun;
  const restoreCheck = readStatusLine(join(dir, 'postgres', 'restore-check.status'));
  if (restoreCheck !== undefined) state.restoreCheck = restoreCheck;
  const failure = join(dirname(markerPath), '.last-failure');
  if (existsSync(failure)) state.snapshotFailedAt = statSync(failure).mtime;
  const mirrorRun = readStatusLine(join(dir, 'blob-mirror.status'));
  if (mirrorRun !== undefined) state.mirrorRun = mirrorRun;
  const mirrorRuns = readMirrorHistory(join(dir, 'blob-mirror.history'));
  if (mirrorRuns !== undefined) state.mirrorRuns = mirrorRuns;
  return state;
}

export interface BackupJobOptions {
  db: Db;
  orgId: string;
  dir?: string;
  /** the snapshot marker (default `<dir>/.last-snapshot`) */
  marker?: string;
  notify?: Notifier;
  now?: () => Date;
  /** a dump older than this is stale (§8.6), hours */
  staleHours?: number;
}

export async function runBackupJob(context: JobContext, options: BackupJobOptions): Promise<JobOutcome> {
  const state = readBackupState(options.dir, options.marker);
  if (!state.configured) return { result: { configured: false } };
  const now = (options.now ?? (() => new Date()))();
  let marked = 0;
  // only what a successful mirror run copied before the snapshot is in it (B2): a failed run marks nothing
  const until = backedUpUntil(state);
  if (state.snapshotAt !== undefined && until !== undefined) {
    const at = state.snapshotAt.toISOString();
    marked = await inOrg(options.db, options.orgId, async (tx) =>
      Number(
        (
          await sql`
            UPDATE studio.blob SET backed_up_at = ${at}::timestamptz
             WHERE class = 'record' AND created_at <= ${until.toISOString()}::timestamptz AND (backed_up_at IS NULL OR backed_up_at < ${at}::timestamptz)`.execute(tx)
        ).numAffectedRows ?? 0,
      ),
    );
  }
  // failures (§8.6, urgent): the last dump or restore check did not succeed, or a snapshot failed after the last good one
  const failures: { event: string; title: string; message: string }[] = [];
  if (state.dumpRun?.ok === false) failures.push({ event: 'backup-failed', title: 'Database dump failed', message: `The last pg_dump run (${state.dumpRun.at.toISOString()}) failed; see the backup-dump log.` });
  if (state.snapshotFailedAt !== undefined && (state.snapshotAt === undefined || state.snapshotFailedAt > state.snapshotAt)) {
    failures.push({ event: 'backup-failed', title: 'Backup snapshot failed', message: `Backrest's last snapshot failed (${state.snapshotFailedAt.toISOString()}); see its log.` });
  }
  if (state.mirrorRun?.ok === false) failures.push({ event: 'blob-mirror-failed', title: 'Blob mirror failed', message: `The last copy of the bucket into the backups volume (${state.mirrorRun.at.toISOString()}) failed; uploaded files are not being backed up. See the backup-mirror log.` });
  const lastMirror = state.mirrorRuns?.at(-1);
  if (state.mirrorRun?.ok !== false && lastMirror !== undefined && now.getTime() - lastMirror.finishedAt.getTime() > (options.staleHours ?? 30) * 3600_000) {
    failures.push({ event: 'blob-mirror-failed', title: 'Blob mirror stopped', message: `The bucket was last copied into the backups volume at ${lastMirror.finishedAt.toISOString()}; the backup-mirror service has not succeeded since.` });
  }
  if (state.restoreCheck?.ok === false) failures.push({ event: 'restore-check-failed', title: 'Restore check failed', message: `The weekly restore check (${state.restoreCheck.at.toISOString()}) failed: the newest dump does not restore to the counts it was taken with.` });
  for (const f of failures) await options.notify?.notify({ ...f, severity: 'urgent' });
  const staleMs = (options.staleHours ?? 30) * 3600_000;
  const stale = state.dumpAt === undefined || now.getTime() - state.dumpAt.getTime() > staleMs;
  if (stale) {
    await options.notify?.notify({
      event: 'backup-dump-stale',
      severity: 'default',
      title: 'Database dump is stale',
      message: state.dumpAt === undefined ? 'No completed database dump in the backups volume yet.' : `The newest database dump is from ${state.dumpAt.toISOString()}, more than ${options.staleHours ?? 30} hours ago.`,
    });
  }
  await context.step(`dump ${state.dump ?? 'none'}; snapshot ${state.snapshotAt?.toISOString() ?? 'none'}; mirror ${state.mirrorRun === undefined ? 'none' : `${state.mirrorRun.ok ? 'ok' : 'FAILED'} ${state.mirrorRun.at.toISOString()}`}; ${marked} blob(s) marked backed up`);
  return {
    result: {
      configured: true,
      dump: state.dump ?? null,
      dumpAt: state.dumpAt?.toISOString() ?? null,
      snapshotAt: state.snapshotAt?.toISOString() ?? null,
      mirrorAt: state.mirrorRun?.at.toISOString() ?? null,
      mirrorOk: state.mirrorRun?.ok ?? null,
      marked,
      stale,
      failed: failures.map((f) => f.event),
    },
  };
}

export interface GcOptions {
  db: Db;
  orgId: string;
  blobs?: BlobStore;
  backupDir?: string;
  /** the snapshot marker (default `<backupDir>/.last-snapshot`) */
  backupMarker?: string;
  /** days an orphan record blob waits (30) */
  orphanDays?: number;
  /** days an expired derived blob waits (7) */
  derivedDays?: number;
  /** hours before an object no row names is deleted (24) */
  rowlessHours?: number;
  /** hours a new, unreferenced record blob gets before it counts as an orphan (24) */
  graceHours?: number;
  builderVersion?: string;
  notify?: Notifier;
}

const LIVE_RECORD_BLOBS = sql`
  SELECT sha256 FROM studio.asset
  UNION SELECT asset_sha256 FROM studio.drawing_photo
  UNION SELECT sha256 FROM studio.depiction_file
  UNION SELECT sha256 FROM studio.design_artwork
  UNION SELECT sha256 FROM studio.catalog_file
  UNION SELECT f.sha256 FROM studio.job_file f JOIN studio.job_run j ON j.id = f.job_id WHERE f.sha256 IS NOT NULL AND j.created_at > now() - interval '7 days'`;

/** Finished webhook history is diagnostic data; active deliveries keep their full history. */
export const WEBHOOK_HISTORY_DAYS = 30;

export async function pruneWebhookHistory(db: Db, orgId: string, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - WEBHOOK_HISTORY_DAYS * 24 * 3600_000).toISOString();
  return inOrg(db, orgId, async (tx) => Number((await sql`
    DELETE FROM studio.job_run j
     WHERE j.org_id = ${orgId}::uuid AND j.kind = 'webhook'
       AND j.status IN ('done', 'failed', 'cancelled') AND j.finished_at < ${cutoff}::timestamptz
       AND NOT EXISTS (
         SELECT 1 FROM studio.job_run active
          WHERE active.org_id = j.org_id AND active.kind = 'webhook' AND active.status IN ('queued', 'running')
            AND active.request->>'deliveryId' = j.request->>'deliveryId'
       )`.execute(tx)).numAffectedRows ?? 0));
}

/** The next time a daily cron (`M H * * *`) fires after `after`, in `tz`; undefined for any other schedule. */
export function nextDailyRun(cron: string, after: Date, tz = 'UTC'): Date | undefined {
  const m = /^\s*(\d{1,2})\s+(\d{1,2})\s+\*\s+\*\s+\*\s*$/.exec(cron);
  if (m === null || Number(m[1]) > 59 || Number(m[2]) > 23) return undefined;
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return undefined;
  }
  const offsetAt = (t: number): number => {
    const parts = Object.fromEntries(fmt.formatToParts(new Date(t)).map((p) => [p.type, Number(p.value)]));
    return Date.UTC(parts['year']!, parts['month']! - 1, parts['day']!, parts['hour']!, parts['minute']!, parts['second']!) - t;
  };
  const local = new Date(after.getTime() + offsetAt(after.getTime()));
  for (let day = 0; day <= 2; day += 1) {
    const wall = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + day, Number(m[2]), Number(m[1]));
    const t = wall - offsetAt(wall - offsetAt(wall));
    if (t > after.getTime()) return new Date(t);
  }
  return undefined;
}

export interface PendingCleanup {
  /** record files no live record names any more: removed by an update, a pack or an edit */
  count: number;
  bytes: number;
  /** of those, already marked by a clean-up run and waiting out the retention days */
  marked: { count: number; bytes: number };
  /** not marked yet: the next clean-up run does that */
  unmarked: { count: number; bytes: number };
  /** the earliest a marked file can be deleted (retention over; it also needs a completed backup) */
  earliestDeleteAt?: string;
  retentionDays: number;
}

/**
 * Record files that nothing names any more but that GC has not deleted yet. A file an update removed
 * stays `stored` in `studio.blob` until a run marks it, so this reads the references live (the same
 * `LIVE_RECORD_BLOBS` the job uses) instead of the stored state.
 */
export async function readPendingCleanup(db: Db, orgId: string, options: { orphanDays?: number } = {}): Promise<PendingCleanup> {
  const retentionDays = options.orphanDays ?? 30;
  const row = await inOrg(db, orgId, async (tx) =>
    (
      await sql<{ n: string; b: string; mn: string; mb: string; first: Date | null }>`
        SELECT count(*) AS n, coalesce(sum(size), 0) AS b,
               count(*) FILTER (WHERE state = 'orphan') AS mn, coalesce(sum(size) FILTER (WHERE state = 'orphan'), 0) AS mb,
               min(orphaned_at) FILTER (WHERE state = 'orphan') AS first
          FROM studio.blob
         WHERE class = 'record' AND state IN ('stored', 'orphan') AND sha256 NOT IN (${LIVE_RECORD_BLOBS})`.execute(tx)
    ).rows[0]!,
  );
  const count = Number(row.n);
  const bytes = Number(row.b);
  const marked = { count: Number(row.mn), bytes: Number(row.mb) };
  return {
    count,
    bytes,
    marked,
    unmarked: { count: count - marked.count, bytes: bytes - marked.bytes },
    ...(row.first === null ? {} : { earliestDeleteAt: new Date(row.first.getTime() + retentionDays * 86_400_000).toISOString() }),
    retentionDays,
  };
}

export async function runBlobGcJob(context: JobContext, options: GcOptions): Promise<JobOutcome> {
  const { db, orgId } = options;
  const days = (n: number): ReturnType<typeof sql> => sql`(${n}::double precision * interval '1 day')`;
  const hours = (n: number): ReturnType<typeof sql> => sql`(${n}::double precision * interval '1 hour')`;
  const builder = options.builderVersion ?? CONVERTER_VERSION;
  const backup = readBackupState(options.backupDir, options.backupMarker);
  const completedAt = backup.snapshotAt?.toISOString() ?? null;

  // 0. a derived row a live record names: made a record blob under the record key (B1; commits do this since)
  const promoted = await promoteReferencedDerived(options);

  // 1–2. orphan marking, both ways
  const marking = await inOrg(db, orgId, async (tx) => {
    const orphaned = Number(
      (
        await sql`
          UPDATE studio.blob SET state = 'orphan', orphaned_at = now()
           WHERE class = 'record' AND state <> 'orphan' AND created_at < now() - ${hours(options.graceHours ?? 24)}
             AND sha256 NOT IN (${LIVE_RECORD_BLOBS})`.execute(tx)
      ).numAffectedRows ?? 0,
    );
    const revived = Number(
      (await sql`UPDATE studio.blob SET state = 'stored', orphaned_at = NULL WHERE state = 'orphan' AND sha256 IN (${LIVE_RECORD_BLOBS})`.execute(tx)).numAffectedRows ?? 0,
    );
    return { orphaned, revived };
  });

  // 3. orphans past their wait, captured by a backup completed after they became orphans
  const doomed =
    completedAt === null
      ? []
      : await inOrg(db, orgId, async (tx) =>
          (
            await sql<{ sha256: string; object_key: string }>`
              SELECT sha256, object_key FROM studio.blob
               WHERE class = 'record' AND state = 'orphan' AND orphaned_at < now() - ${days(options.orphanDays ?? 30)}
                 AND orphaned_at < ${completedAt}::timestamptz AND backed_up_at IS NOT NULL`.execute(tx)
          ).rows,
        );
  let deletedRecord = 0;
  for (const b of doomed) if (await deleteBlob(options, b, 'record')) deletedRecord += 1;

  // 4. derived blobs no live key names, at this converter version
  const expired = await inOrg(db, orgId, async (tx) => {
    const rows = (
      await sql<{ sha256: string }>`
        DELETE FROM studio.derived_blob d
         WHERE d.built_at < now() - ${days(options.derivedDays ?? 7)}
           AND (CASE WHEN d.cache = 'thumbnail'
                     -- a photo thumbnail (thumbnails.ts): its photo is no longer an asset, or it was drawn by an older version
                     THEN d.builder_version <> ${THUMBNAIL_VERSION} OR d.key NOT IN (SELECT sha256 FROM studio.asset)
                     -- a released document render (document-cache.ts): kept until the cache version changes
                     WHEN d.cache = 'document'
                     THEN d.builder_version <> ${DOCUMENT_CACHE_VERSION}
                     ELSE d.builder_version <> ${builder}
                          OR (d.cache = 'model' AND d.key NOT IN (SELECT asset_key FROM studio.model_link WHERE imported AND asset_key IS NOT NULL)) END)
        RETURNING d.sha256`.execute(tx)
    ).rows;
    return rows.length;
  });
  const unreferencedDerived = await inOrg(db, orgId, async (tx) =>
    (
      await sql<{ sha256: string; object_key: string }>`
        SELECT b.sha256, b.object_key FROM studio.blob b
         WHERE b.class = 'derived' AND NOT EXISTS (SELECT 1 FROM studio.derived_blob d WHERE d.sha256 = b.sha256)
           AND NOT EXISTS (SELECT 1 FROM studio.tool_output o WHERE o.sha256 = b.sha256)`.execute(tx)
    ).rows,
  );
  let deletedDerived = 0;
  for (const b of unreferencedDerived) if (await deleteBlob(options, b, 'derived')) deletedDerived += 1;

  // 5. objects no row names
  let deletedObjects = 0;
  let listed = 0;
  if (options.blobs?.list !== undefined) {
    const cutoff = Date.now() - (options.rowlessHours ?? 24) * 3600_000;
    // only this org's keys: firmware bytes (`firmware/sha256/…`, firmware/store.ts) live outside the org
    // prefix and are never swept here; note attachments are studio.asset rows, so live record blobs
    const objects = await options.blobs.list(`${orgId}/`);
    listed = objects.length;
    // read after the listing: an object listed was put before its row, so its row (if any) is here
    const { keys: known, shas: named } = await inOrg(db, orgId, async (tx) => ({
      keys: new Set((await sql<{ object_key: string }>`SELECT object_key FROM studio.blob`.execute(tx)).rows.map((r) => r.object_key)),
      shas: new Set((await sql<{ sha256: string }>`SELECT sha256 FROM studio.blob UNION SELECT sha256 FROM (${LIVE_RECORD_BLOBS}) AS live`.execute(tx)).rows.map((r) => r.sha256)),
    }));
    const recordPrefix = `${orgId}/sha256/`;
    for (const o of objects) {
      if (known.has(o.key) || o.modified.getTime() > cutoff) continue;
      // a record-key object whose content a row or a live record names is never a stray, whatever key the row has
      if (o.key.startsWith(recordPrefix) && named.has(o.key.slice(o.key.lastIndexOf('/') + 1))) continue;
      await options.blobs.delete(o.key);
      deletedObjects += 1;
    }
  }
  // 6. delivery logs, independently of blob/backup retention; RLS scopes both attempts and retries.
  const prunedWebhooks = await pruneWebhookHistory(db, orgId);
  // 7. idempotency keys past their 24 hours (idempotency.ts)
  const prunedKeys = await pruneIdempotencyKeys(db, orgId);
  const result = { ...marking, promoted, prunedWebhooks, prunedKeys, completedBackup: completedAt, deletedRecord, expiredDerived: expired, deletedDerived, listed, deletedObjects };
  await context.step(`orphaned ${marking.orphaned}, revived ${marking.revived}, deleted ${deletedRecord} record + ${deletedDerived} derived blob(s) and ${deletedObjects} stray object(s); pruned ${prunedWebhooks} old webhook attempt(s) and ${prunedKeys} expired idempotency key(s)`);
  return { result };
}

/**
 * Row and object in one transaction: the row is deleted only while it still qualifies (an orphan
 * nothing names; a derived blob no cache key or tool output names) and its lock is held until the
 * object is gone, so a commit naming the same bytes again waits and then writes the row anew (and
 * puts the object back, `blob-put.ts`). A row something still references (a FK) stays with its
 * object; a failed object delete rolls the row back.
 */
async function deleteBlob(options: GcOptions, blob: { sha256: string; object_key: string }, kind: 'record' | 'derived'): Promise<boolean> {
  try {
    return await inOrg(options.db, options.orgId, async (tx) => {
      const gone = (
        kind === 'record'
          ? await sql<{ object_key: string }>`
              DELETE FROM studio.blob WHERE sha256 = ${blob.sha256} AND class = 'record' AND state = 'orphan' AND backed_up_at IS NOT NULL
                 AND sha256 NOT IN (${LIVE_RECORD_BLOBS})
              RETURNING object_key`.execute(tx)
          : await sql<{ object_key: string }>`
              DELETE FROM studio.blob b WHERE b.sha256 = ${blob.sha256} AND b.class = 'derived'
                 AND NOT EXISTS (SELECT 1 FROM studio.derived_blob d WHERE d.sha256 = b.sha256)
                 AND NOT EXISTS (SELECT 1 FROM studio.tool_output o WHERE o.sha256 = b.sha256)
                 AND b.sha256 NOT IN (${LIVE_RECORD_BLOBS})
              RETURNING object_key`.execute(tx)
      ).rows[0];
      if (gone === undefined) return false;
      // deliberately inside the transaction: the row's lock is what keeps a re-add from racing this delete
      await options.blobs?.delete(gone.object_key);
      return true;
    });
  } catch (error) {
    if ((error as { code?: string }).code === '23503') return false;
    await options.notify?.notify({ event: 'gc-error', severity: 'default', title: 'Blob GC error', message: `GC could not delete blob ${blob.sha256}: ${error instanceof Error ? error.message : String(error)}` });
    return false;
  }
}

/**
 * Derived rows whose bytes a live record names (a commit before B1 left them derived, under the
 * derived key): the object is copied to the record key when it is not there, then the row becomes
 * a stored record blob there. Returns how many.
 */
async function promoteReferencedDerived(options: GcOptions): Promise<number> {
  const { db, orgId } = options;
  const rows = await inOrg(db, orgId, async (tx) =>
    (await sql<{ sha256: string; object_key: string }>`SELECT sha256, object_key FROM studio.blob WHERE class = 'derived' AND sha256 IN (${LIVE_RECORD_BLOBS})`.execute(tx)).rows,
  );
  let promoted = 0;
  for (const row of rows) {
    try {
      const recordKey = blobObjectKey(orgId, row.sha256);
      if (options.blobs !== undefined && !(await options.blobs.has(recordKey))) {
        const bytes = await options.blobs.get(row.object_key);
        if (bytes === undefined || sha256Of(bytes) !== row.sha256) {
          await options.notify?.notify({ event: 'gc-error', severity: 'high', title: 'Blob missing', message: `A record names blob ${row.sha256}, whose bytes are in neither the record nor the derived key. Restore it from a backup.` });
          continue;
        }
        await options.blobs.put(recordKey, bytes, 'application/octet-stream');
      }
      promoted += Number(
        (await inOrg(db, orgId, async (tx) => await sql`
          UPDATE studio.blob SET class = 'record', object_key = ${recordKey}, state = 'stored', orphaned_at = NULL, created_at = now(), backed_up_at = NULL
           WHERE sha256 = ${row.sha256} AND class = 'derived'`.execute(tx))).numAffectedRows ?? 0,
      );
    } catch (error) {
      await options.notify?.notify({ event: 'gc-error', severity: 'default', title: 'Blob GC error', message: `GC could not promote blob ${row.sha256}: ${error instanceof Error ? error.message : String(error)}` });
    }
  }
  return promoted;
}

const sha256Of = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
