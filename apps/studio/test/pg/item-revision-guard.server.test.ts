/**
 * The data-loss boundary of the revision engine on Postgres (`docs/revisions.md`, migration 0040):
 * an old revision history converts to `item_revision` rows without losing a revision (dry run
 * writes nothing; a second run is a no-op), and the table's guard refuses to delete a saved
 * revision or to change a released one, whatever the application does.
 */

import { dataPath } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { createRegistry } from '@wirehub/modules';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../../server/api.ts';
import { inOrg, openPg, type PgHandle } from '../../server/pg/db.ts';
import { pgWorkbenchDeps } from '../../server/pg/deps.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { pgSetupDeps } from '../../server/pg/setup.ts';
import { SnapshotCache } from '../../server/pg/snapshot.ts';
import { OWNER } from '../revisions-flow.ts';
import { describePg, freshDatabase, type TestDatabase, testBlobs } from './harness.ts';

const PATH = '/api/revisions/connectors/de9-male';

describePg('item revisions on Postgres: conversion and guard', () => {
  let database: TestDatabase;
  let pgh: PgHandle;
  beforeAll(async () => {
    database = await freshDatabase();
    pgh = openPg(database.appUrl, { max: 2 });
  }, 60_000);
  afterAll(async () => {
    await pgh?.close();
    await database?.drop();
  }, 60_000);

  it('converts an old history without losing a revision, and never deletes or rewrites a released one', async () => {
    const files = new Map(readCatalogTree(dataPath('..')));
    const connectors = JSON.parse(String(files.get('data/connectors.json'))) as { id: string }[];
    const record = connectors.find((c) => c.id === 'de9-male')!;
    const legacy = {
      kind: 'connectors',
      id: 'de9-male',
      revisions: [
        { rev: 1, label: 'Rev A', note: 'first cut', savedAt: '2026-09-01T10:00:00.000Z', savedBy: 'Olive Owner', record },
        { rev: 2, note: 'label', savedAt: '2026-09-02T10:00:00.000Z', record: { ...record, label: 'DE-9 male (changed)' } },
      ],
    };
    files.set('data/revisions/connectors/de9-male.json', `${JSON.stringify(legacy, null, 2)}\n`);
    const { orgId } = await importCatalog(pgh.db, { org: { slug: 'item-revision-guard', create: true }, files, blobs: testBlobs() });
    const cache = new SnapshotCache(pgh.db, orgId, { reuseMs: 0 });
    const deps: WorkbenchDeps = pgWorkbenchDeps({ cache, db: pgh.db, blobs: testBlobs() });
    deps.setup = pgSetupDeps(deps, cache, { prompt: false, now: () => '2026-10-05T12:00:00.000Z' });
    deps.modules = createRegistry([]);
    const call = async (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      (await handleWorkbenchRequest({ method, path, user: OWNER, ...(headers === undefined ? {} : { headers }), ...(body === undefined ? {} : { body }) }, deps)) as { status: number; body: any };
    const rows = () => inOrg(pgh.db, orgId, async (tx) => (await sql<{ rev: number; body: string }>`SELECT v.rev, v.body::text AS body FROM studio.item_revision v JOIN studio.entity e ON e.id = v.item_id WHERE e.kind = 'connector' AND e.slug = 'de9-male' ORDER BY v.rev`.execute(tx)).rows);

    // the old history reads as it was
    const before = await call('GET', PATH);
    expect(before.status).toBe(200);
    expect(before.body.legacyHistory).toBe(true);
    expect(before.body.revisions.map((r: { rev: number }) => r.rev)).toEqual([1, 2]);

    // a dry run reports and writes nothing
    const dry = await call('POST', '/api/admin/convert-revisions?dryRun=1');
    expect(dry.status, JSON.stringify(dry.body)).toBe(200);
    expect(dry.body.converted).toContainEqual({ list: 'connectors', id: 'de9-male', revisions: 2 });
    expect(await rows()).toEqual([]);

    // the conversion keeps every revision: same rev, snapshot, note, time; the label as source label; not released
    const run = await call('POST', '/api/admin/convert-revisions');
    expect(run.status, JSON.stringify(run.body)).toBe(200);
    const stored = (await rows()).map((r) => ({ rev: r.rev, file: JSON.parse(r.body) }));
    expect(stored.map((r) => r.rev)).toEqual([1, 2]);
    for (const [i, old] of legacy.revisions.entries()) {
      expect(stored[i]!.file.record).toEqual(old.record);
      expect(stored[i]!.file.note).toBe(old.note);
      expect(stored[i]!.file.savedAt).toBe(old.savedAt);
      expect(stored[i]!.file.release).toBeUndefined();
    }
    expect(stored[0]!.file.sourceLabel).toBe('Rev A');
    const after = await call('GET', PATH);
    expect(after.body.legacyHistory).toBeUndefined();
    expect(after.body.revisions.map((r: { rev: number; note: string }) => [r.rev, r.note])).toEqual([[1, 'first cut'], [2, 'label']]);

    // a second run converts nothing
    const again = await call('POST', '/api/admin/convert-revisions');
    expect(again.status).toBe(200);
    expect(again.body.converted).toEqual([]);
    expect((await rows()).length).toBe(2);

    // release revision 2 through the API
    const two = after.body.revisions.find((r: { rev: number }) => r.rev === 2);
    const released = await call('POST', `${PATH}/2/release`, { comment: 'as built' }, { 'if-match': two.tag });
    expect(released.status, JSON.stringify(released.body)).toBe(200);

    // the guard, below the application: no delete, no change to a released revision, no rewrite of a saved one
    // (the app role may not delete at all; the schema owner meets the trigger)
    await expect(inOrg(pgh.db, orgId, (tx) => sql`DELETE FROM studio.item_revision WHERE rev = 1`.execute(tx))).rejects.toThrow(/permission denied/);
    const owner = openPg(database.ownerUrl, { max: 1 });
    const attempt = (statement: (tx: Parameters<Parameters<typeof inOrg>[2]>[0]) => Promise<unknown>) => inOrg(owner.db, orgId, statement);
    await expect(attempt((tx) => sql`DELETE FROM studio.item_revision WHERE rev = 1`.execute(tx))).rejects.toThrow(/cannot be deleted/);
    await expect(attempt((tx) => sql`UPDATE studio.item_revision SET body = (jsonb_set(body::jsonb, '{note}', '"rewritten"'))::json WHERE rev = 2`.execute(tx))).rejects.toThrow(/released/);
    await expect(attempt((tx) => sql`UPDATE studio.item_revision SET body = (jsonb_set(body::jsonb, '{record,label}', '"other"'))::json WHERE rev = 1`.execute(tx))).rejects.toThrow(/only a release/);
    await expect(inOrg(pgh.db, orgId, (tx) => sql`UPDATE studio.item_revision SET body = (jsonb_set(body::jsonb, '{note}', '"rewritten"'))::json WHERE rev = 2`.execute(tx))).rejects.toThrow(/released/);
    await owner.close();
    const kept = (await rows()).map((r) => JSON.parse(r.body));
    expect(kept.map((f) => f.note)).toEqual(['first cut', 'label']);
    expect(kept[1].release?.label).toBeDefined();
  }, 120_000);
});
