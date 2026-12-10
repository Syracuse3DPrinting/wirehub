/**
 * Where used from the stored structure lines (`structure_line`, 0041) answers what the model's
 * `definitionUsage` answers, over the starter with every bundled pack — with each board's
 * connectors fitted separately (a design then carries `connector|<id>|fitted to <board>` lines,
 * which are not a use of the connector) and an assembly naming a connector and a design (its
 * lines are not a design's use). A regression here reached a rehearsal on real data.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createCatalog, fsCatalogSource } from '@wirehub/catalog';
import { readCatalogTree } from '@wirehub/catalog/src/codec/tree.ts';
import { codePointCompare } from '@wirehub/catalog/src/codec/index.ts';
import { definitionUsage, type UsageKind } from '@wirehub/model';
import { afterAll, beforeAll, expect, it } from 'vitest';

import { fsBlobStore } from '../../server/blobs.ts';
import { DEFINITION_KINDS } from '../../server/definition-store.ts';
import { openPg, type PgHandle } from '../../server/pg/db.ts';
import { importCatalog } from '../../server/pg/import.ts';
import { SnapshotCache } from '../../server/pg/snapshot.ts';
import { ensureLines, whereUsedDesigns } from '../../server/pg/structure.ts';
import { describePg, freshDatabase, type TestDatabase } from './harness.ts';
import { starterWithPacks } from './synthetic.ts';

describePg('where used from the structure lines', () => {
  let database: TestDatabase;
  let pgh: PgHandle;
  let work: string;

  beforeAll(async () => {
    database = await freshDatabase();
    pgh = openPg(database.appUrl, { max: 4 });
    work = mkdtempSync(join(tmpdir(), 'wirehub-pg-where-used-'));
  });
  afterAll(async () => {
    await pgh?.close();
    await database?.drop();
    if (work !== undefined) rmSync(work, { recursive: true, force: true });
  }, 60_000);

  it('equals the model for every definition of the starter with every bundled pack', async () => {
    const root = starterWithPacks(join(work, 'packs'));
    const data = join(root, 'data');
    const read = (file: string): unknown => JSON.parse(readFileSync(join(data, file), 'utf8'));
    // every board connector fitted separately
    const pcbas = read('pcbas.json') as { integratedConnectors?: { fitted?: string }[] }[];
    let fitted = 0;
    for (const board of pcbas) for (const entry of board.integratedConnectors ?? []) { entry.fitted = 'separately'; fitted += 1; }
    expect(fitted).toBeGreaterThan(0);
    writeFileSync(join(data, 'pcbas.json'), `${JSON.stringify(pcbas, null, 2)}\n`);
    // an assembly whose lines name a connector and a design
    const starter = createCatalog(fsCatalogSource(data));
    const connector = starter.loadDb().connectors[0]!.id;
    const design = starter.loadDesigns()[0]!.id;
    writeFileSync(join(data, 'items.json'), `${JSON.stringify([{
      id: 'boxed-kit', label: 'Boxed kit', type: 'assembly', src: 'synthetic example',
      structure: [
        { key: 'l1', child: { type: 'connector', id: connector }, qty: 2, uom: 'ea' },
        { key: 'l2', child: { type: 'cable', id: design }, qty: 1, uom: 'ea' },
      ],
    }], null, 2)}\n`);

    const catalog = createCatalog(fsCatalogSource(data));
    const db = catalog.loadDb();
    const designs = catalog.loadDesigns();
    const report = await importCatalog(pgh.db, { org: { slug: 'where-used', create: true }, files: readCatalogTree(root), blobs: fsBlobStore(join(work, 'blobs')) });
    const cache = new SnapshotCache(pgh.db, report.orgId);
    const version = await cache.version();
    await ensureLines(pgh.db, report.orgId, async () => catalog);

    const diffs: string[] = [];
    let compared = 0;
    for (const kind of DEFINITION_KINDS) {
      const ids = ((db as unknown as Record<string, { id: string }[] | undefined>)[kind] ?? []).map((r) => r.id);
      for (const id of ids) {
        compared += 1;
        const want = [...new Set(definitionUsage(db, designs, kind as UsageKind, id).designs.map((d) => d.id))].sort(codePointCompare);
        const got = await whereUsedDesigns(pgh.db, report.orgId, kind, id, version);
        if (got === undefined || JSON.stringify(want) !== JSON.stringify([...got].sort(codePointCompare))) diffs.push(`${kind}/${id}: model ${JSON.stringify(want)} ≠ lines ${JSON.stringify(got)}`);
      }
    }
    expect(compared).toBeGreaterThan(100);
    expect(diffs).toEqual([]);
  }, 120_000);
});
