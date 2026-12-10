/**
 * Fit context on Postgres (`docs/fit-context.md`): a saved revision's context, a mold published
 * against it and bound (one change set), stale after the design is saved again, and accepted.
 */

import { createHash } from 'node:crypto';

import { dataPath } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { createRegistry } from '@wirehub/modules';
import type { CableDesign, FitContext } from '@wirehub/model';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../../server/api.ts';
import { openPg, type PgHandle } from '../../server/pg/db.ts';
import { pgWorkbenchDeps } from '../../server/pg/deps.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { SnapshotCache } from '../../server/pg/snapshot.ts';
import { describePg, freshDatabase, type TestDatabase, testBlobs } from './harness.ts';

const ID = 'dc-y-splitter';
const USER = { name: 'Cad Person', email: 'cad@example.com', source: 'session' as const };
const PDF = Buffer.from('%PDF-1.4\n% synthetic mold drawing\n%%EOF\n');

describePg('fit context on Postgres', () => {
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

  it('binds a published mold to its breakout, goes stale on a new revision, and is accepted', async () => {
    const blobs = testBlobs();
    const { orgId } = await importCatalog(pgh.db, { org: { slug: 'fit', create: true }, files: readCatalogTree(dataPath('..')), blobs });
    const cache = new SnapshotCache(pgh.db, orgId, { reuseMs: 0 });
    const deps: WorkbenchDeps = pgWorkbenchDeps({ cache, db: pgh.db, blobs });
    deps.modules = createRegistry([]);
    const call = async (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      (await handleWorkbenchRequest({ method, path, user: USER, ...(body === undefined ? {} : { body }), ...(headers === undefined ? {} : { headers }) }, deps)) as { status: number; body: any; headers?: Record<string, string> };

    const first = await call('POST', `/api/designs/${ID}/versions`, { note: 'first' }, { 'if-match': '*' });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const ctx = (await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1`)).body as FitContext;
    expect(ctx.design.revision).toBeTypeOf('number');

    const manifest = {
      schema: 'wirehub.cad-publish/1',
      source: { system: 'example-cad', project: 'y-mold', revision: 'r1' },
      items: [
        {
          key: 'inner',
          kind: 'mold',
          label: 'Y inner mold',
          mold: { body: 'inner', pairWith: 'outer', material: 'hot-melt polyamide' },
          fitContext: { design: ID, target: 'breakout:bk1', sha256: ctx.sha256 },
          files: [{ role: 'drawing', name: 'inner.pdf', sha256: createHash('sha256').update(PDF).digest('hex'), bytes: PDF.byteLength, data: PDF.toString('base64') }],
        },
        {
          key: 'outer',
          kind: 'mold',
          label: 'Y outer mold',
          mold: { body: 'outer', pairWith: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, -18], direction: [0, 0, -5] }] },
          files: [{ role: 'drawing', name: 'outer.pdf', sha256: createHash('sha256').update(PDF).digest('hex'), bytes: PDF.byteLength }],
        },
      ],
    };
    const v0 = BigInt(await cache.version());
    const done = await call('POST', '/api/imports/cad', manifest);
    expect(done.body.items[0], JSON.stringify(done.body)).toMatchObject({ action: 'created', binding: { state: 'current' } });
    expect(done.body.items[1], JSON.stringify(done.body)).toMatchObject({ action: 'created' });
    // one change set per item
    expect(BigInt(await cache.version())).toBe(v0 + 2n);
    const id = done.body.items[0].record.id as string;
    const outerId = done.body.items[1].record.id as string;
    // each mold names its pair by record id; the exit direction is a unit vector
    expect((await call('GET', `/api/definitions/mechanicals/${outerId}`)).body.mould).toEqual({ body: 'outer', pairWith: id, exits: [{ end: 'w1@b', positionMm: [0, 0, -18], direction: [0, 0, -1] }] });
    expect((await call('GET', `/api/definitions/mechanicals/${id}`)).body).toMatchObject({ mould: { body: 'inner', pairWith: outerId }, cadSource: { fitContext: { target: 'breakout:bk1', sha256: ctx.sha256 } } });
    expect((await call('GET', `/api/designs/${ID}/fit-bindings`)).body.bindings).toMatchObject([{ record: { id }, state: 'current' }]);

    // the trunk gets longer and the design is saved again: stale, with what changed
    const working = await call('GET', `/api/designs/${ID}`);
    const design = working.body as CableDesign;
    design.instances.segments.find((s) => s.id === 'w1')!.lengthMm = 1800;
    expect((await call('PUT', `/api/designs/${ID}`, design, { 'if-match': working.headers!['ETag']! })).status).toBeLessThan(300);
    expect((await call('POST', `/api/designs/${ID}/versions`, { note: 'longer stem' }, { 'if-match': '*' })).status).toBe(201);
    const stale = (await call('GET', `/api/designs/${ID}/fit-bindings`)).body.bindings[0];
    expect(stale).toMatchObject({ state: 'stale', changed: ['ends'] });

    const accepted = await call('POST', `/api/designs/${ID}/fit-bindings/accept`, { record: `mechanicals/${id}`, sha256: stale.current });
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect((await call('GET', `/api/designs/${ID}/fit-bindings`)).body.bindings[0].state).toBe('current');

    // a built model's sha256 is the derived blob's: the bytes the model cache serves
    const key = 'e'.repeat(64);
    const glb = Buffer.from('glTF synthetic built model');
    expect(await deps.modelCache!.sha256!(key)).toBeUndefined();
    await deps.modelCache!.put(key, glb);
    expect(await deps.modelCache!.sha256!(key)).toBe(createHash('sha256').update(glb).digest('hex'));
  }, 120_000);
});
