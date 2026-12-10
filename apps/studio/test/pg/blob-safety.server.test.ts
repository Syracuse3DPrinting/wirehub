/**
 * The data-loss boundaries of blob storage on Postgres (code review 2026-11-13, B1/B2): a record
 * that names bytes a derived blob already had keeps them through GC, and a record blob counts as
 * backed up — so GC may delete it as an orphan — only once a successful mirror run copied it
 * before a snapshot.
 */

import { cpSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { describePg, freshDatabase, type TestDatabase, testBlobs } from './harness.ts';

const work = mkdtempSync(join(tmpdir(), 'wirehub-pg-blob-safety-'));
const catalogPackage = fileURLToPath(new URL('../../../../packages/catalog', import.meta.url));
cpSync(join(catalogPackage, 'data'), join(work, 'catalog', 'data'), { recursive: true });
afterAll(() => rmSync(work, { recursive: true, force: true }));

const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const job = { id: '00000000-0000-7000-8000-00000000000b', kind: 'blob-gc' as const, status: 'running' as const, request: {}, steps: [], createdAt: '' };
const context = { job, step: async () => {} };

describePg('blob safety on Postgres', () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await freshDatabase();
  }, 120_000);
  afterAll(async () => {
    await database?.drop();
  }, 60_000);

  async function org(slug: string) {
    const { openPg } = await import('../../server/pg/db.ts');
    const { importCatalog } = await import('../../server/pg/import.ts');
    const { SnapshotCache } = await import('../../server/pg/snapshot.ts');
    const { pgWorkbenchDeps } = await import('../../server/pg/deps.ts');
    const { fsBlobStore } = await import('../../server/blobs.ts');
    const handle = openPg(database.appUrl, { max: 4 });
    const { orgId } = await importCatalog(handle.db, { org: { slug, create: true }, files: readCatalogTree(catalogPackage), blobs: testBlobs() });
    const dir = join(work, `blobs-${slug}`);
    const blobs = fsBlobStore(dir);
    const cache = new SnapshotCache(handle.db, orgId, { reuseMs: 0 });
    return { handle, orgId, blobs, dir, deps: pgWorkbenchDeps({ cache, db: handle.db, blobs }) };
  }

  it('B1: a record naming a derived blob’s bytes promotes it, and GC keeps the object', async () => {
    const { runBlobGcJob } = await import('../../server/pg/gc.ts');
    const { inOrg } = await import('../../server/pg/db.ts');
    const { blobObjectKey, derivedObjectKey } = await import('../../server/pg/keys.ts');
    const { UnitOfWork } = await import('../../server/storage/unit-of-work.ts');
    const { handle, orgId, blobs, dir, deps } = await org('promote');
    try {
      // a derived blob (a render of an old version, expired by GC) whose bytes someone then uploads as an asset
      const bytes = Buffer.from('%PDF-1.4 synthetic example: the same bytes as a cached render');
      const s = sha(bytes);
      await blobs.put(derivedObjectKey(orgId, s), bytes, 'application/pdf');
      await inOrg(handle.db, orgId, async (tx) => {
        await sql`INSERT INTO studio.blob (org_id, sha256, size, media_type, class, object_key, state, created_at)
                  VALUES (${orgId}::uuid, ${s}, ${bytes.byteLength}, 'application/pdf', 'derived', ${derivedObjectKey(orgId, s)}, 'stored', now() - interval '40 days')`.execute(tx);
        await sql`INSERT INTO studio.derived_blob (org_id, cache, key, sha256, builder_version, inputs, built_at)
                  VALUES (${orgId}::uuid, 'document', ${'d'.repeat(64)}, ${s}, 'old-version', '[]', now() - interval '10 days')`.execute(tx);
      });
      const uow = new UnitOfWork(deps);
      await uow.deps.assets!.put(bytes, 'application/pdf', 'vendor-sheet.pdf', 'synthetic example');
      await uow.commit({ method: 'POST', path: '/api/assets' });
      const row = async () => inOrg(handle.db, orgId, async (tx) => (await sql<{ class: string; object_key: string; state: string }>`SELECT class, object_key, state FROM studio.blob WHERE sha256 = ${s}`.execute(tx)).rows[0]);
      expect(await row()).toEqual({ class: 'record', object_key: blobObjectKey(orgId, s), state: 'stored' });

      // a day on: the record-key object is old enough to look like a stray; GC expires the render, keeps the bytes
      const old = new Date(Date.now() - 48 * 3600_000);
      utimesSync(join(dir, ...blobObjectKey(orgId, s).split('/')), old, old);
      const gc = await runBlobGcJob(context, { db: handle.db, orgId, blobs, orphanDays: 0 });
      expect(gc.result).toMatchObject({ expiredDerived: 1, deletedDerived: 0 });
      expect(await blobs.has(blobObjectKey(orgId, s))).toBe(true);
      expect((await row())?.class).toBe('record');

      // a row left derived by a commit before this fix: GC copies the bytes to the record key and promotes it
      const legacy = Buffer.from('%PDF-1.4 synthetic example: committed before the fix');
      const l = sha(legacy);
      await blobs.put(derivedObjectKey(orgId, l), legacy, 'application/pdf');
      await inOrg(handle.db, orgId, async (tx) => {
        await sql`INSERT INTO studio.blob (org_id, sha256, size, media_type, class, object_key, state)
                  VALUES (${orgId}::uuid, ${l}, ${legacy.byteLength}, 'application/pdf', 'derived', ${derivedObjectKey(orgId, l)}, 'stored')`.execute(tx);
        await sql`INSERT INTO studio.asset (org_id, sha256, mime, original_name, src) VALUES (${orgId}::uuid, ${l}, 'application/pdf', 'old.pdf', 'synthetic example')`.execute(tx);
      });
      expect((await runBlobGcJob(context, { db: handle.db, orgId, blobs, orphanDays: 0 })).result['promoted']).toBe(1);
      expect((await blobs.get(blobObjectKey(orgId, l)))?.equals(legacy)).toBe(true);
    } finally {
      await handle.close();
    }
  }, 120_000);

  it('B2: only a successful mirror run before a snapshot lets GC delete an orphan', async () => {
    const { runBackupJob, runBlobGcJob } = await import('../../server/pg/gc.ts');
    const { inOrg } = await import('../../server/pg/db.ts');
    const { blobObjectKey } = await import('../../server/pg/keys.ts');
    const { handle, orgId, blobs } = await org('mirror');
    try {
      const bytes = Buffer.from('synthetic example: an upload nothing names any more');
      const s = sha(bytes);
      await blobs.put(blobObjectKey(orgId, s), bytes, 'application/octet-stream');
      await inOrg(handle.db, orgId, async (tx) => {
        await sql`INSERT INTO studio.blob (org_id, sha256, size, media_type, class, object_key, state, created_at, orphaned_at)
                  VALUES (${orgId}::uuid, ${s}, ${bytes.byteLength}, 'application/octet-stream', 'record', ${blobObjectKey(orgId, s)}, 'orphan', now() - interval '50 days', now() - interval '40 days')`.execute(tx);
      });
      const backups = join(work, 'backups-mirror');
      mkdirSync(join(backups, 'postgres'), { recursive: true });
      writeFileSync(join(backups, '.last-snapshot'), '');
      const iso = (offsetMs: number): string => new Date(Date.now() + offsetMs).toISOString();
      const backedUp = async () => inOrg(handle.db, orgId, async (tx) => (await sql<{ at: Date | null }>`SELECT backed_up_at AS at FROM studio.blob WHERE sha256 = ${s}`.execute(tx)).rows[0]?.at ?? null);
      const sweep = async () => (await runBlobGcJob(context, { db: handle.db, orgId, blobs, backupDir: backups, orphanDays: 0 })).result['deletedRecord'];

      // the mirror failed: nothing is marked, the watch reports it, the orphan stays
      writeFileSync(join(backups, 'blob-mirror.status'), `failed ${iso(-60_000)}\n`);
      const failed = await runBackupJob({ ...context, job: { ...job, kind: 'backup' } }, { db: handle.db, orgId, dir: backups });
      expect(failed.result).toMatchObject({ marked: 0, mirrorOk: false });
      expect(failed.result['failed']).toContain('blob-mirror-failed');
      expect(await backedUp()).toBeNull();
      expect(await sweep()).toBe(0);
      expect(await blobs.has(blobObjectKey(orgId, s))).toBe(true);

      // a successful run that finished after the snapshot is not in it
      writeFileSync(join(backups, 'blob-mirror.status'), `ok ${iso(120_000)}\n`);
      writeFileSync(join(backups, 'blob-mirror.history'), `ok ${iso(60_000)} ${iso(120_000)}\n`);
      expect((await runBackupJob(context, { db: handle.db, orgId, dir: backups })).result['marked']).toBe(0);
      expect(await sweep()).toBe(0);

      // one that finished before it: marked, and the orphan goes
      writeFileSync(join(backups, 'blob-mirror.history'), `ok ${iso(-120_000)} ${iso(-60_000)}\n`);
      const ok = await runBackupJob(context, { db: handle.db, orgId, dir: backups });
      expect(ok.result['failed']).toEqual([]);
      expect(await backedUp()).not.toBeNull();
      expect(await sweep()).toBe(1);
      expect(await blobs.has(blobObjectKey(orgId, s))).toBe(false);
    } finally {
      await handle.close();
    }
  }, 120_000);
});
