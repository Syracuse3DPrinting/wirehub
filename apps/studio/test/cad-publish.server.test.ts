/**
 * CAD publish (`docs/cad-publish.md`) on the file backend: a dry run plans and
 * writes nothing; a publish creates the records with their provenance and
 * model; the same revision again is unchanged (no bytes needed); a new
 * revision updates the board through its importer; a hash mismatch is
 * refused; and the `imports:write` scope reaches this route only.
 */

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { kicadPcb } from '@wirehub/module-board-import/test/synthetic.ts';
import { afterAll, describe, expect, it } from 'vitest';

import { scopeFor } from '../server/auth/tokens.ts';
import { IMPORTS_WRITE_SCOPE, tokenHasScope } from '../server/auth/imports-grant.ts';

const work = mkdtempSync(join(tmpdir(), 'wirehub-cad-publish-'));
const catalogPackage = fileURLToPath(new URL('../../../packages/catalog', import.meta.url));
cpSync(join(catalogPackage, 'data'), join(work, 'catalog', 'data'), { recursive: true });
cpSync(join(catalogPackage, 'depictions'), join(work, 'catalog', 'depictions'), { recursive: true });
process.env.WIREHUB_CATALOG_DIR = join(work, 'catalog', 'data');
process.env.MODEL_CACHE_DIR = join(work, 'model-cache');
afterAll(() => {
  delete process.env.WIREHUB_CATALOG_DIR;
  delete process.env.MODEL_CACHE_DIR;
  rmSync(work, { recursive: true, force: true });
});

const USER = { name: 'Cad Person', email: 'cad@example.com', source: 'session' as const };
const STL = 'solid shell\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid shell\n';
const file = (role: string, name: string, content: string, withData = true): Record<string, unknown> => {
  const bytes = Buffer.from(content);
  return { role, name, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, ...(withData ? { data: bytes.toString('base64') } : {}) };
};
const manifest = (revision: string, board: string, withData = true): Record<string, unknown> => ({
  schema: 'wirehub.cad-publish/1',
  source: { system: 'example-cad', project: 'adapter', revision, revisionLabel: `Rev ${revision}`, url: 'https://cad.example.com/p/adapter' },
  items: [
    { key: 'main-board', kind: 'pcba', label: 'Synthetic adapter', revision: '2', files: [file('kicad_pcb', 'adapter.kicad_pcb', board, withData)] },
    { key: 'case', kind: 'shell', label: 'Adapter case', files: [file('stl', 'case.stl', STL, withData)] },
  ],
});

type Result = { items: { key: string; action: string; reason?: string; record?: { kind: string; id: string; url: string }; impact?: { designs: string[] }; needs?: string[] }[]; dryRun: boolean };

describe('CAD publish', () => {
  it('plans, creates, keeps, updates and refuses', async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { boardImportRegistry } = await import('./board-import-scenario.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const deps = defaultWorkbenchDeps({ modules: boardImportRegistry });
    const post = async (body: unknown, dry = false): Promise<{ status: number; body: Result }> => {
      const answer = await handleWorkbenchRequest({ method: 'POST', path: `/api/imports/cad${dry ? '?dryRun=1' : ''}`, body, user: USER }, deps);
      return { status: answer.status, body: answer.body as Result };
    };
    const board = kicadPcb();

    // a dry run: the plan, nothing written
    const plan = await post(manifest('r1', board), true);
    expect(plan.status).toBe(200);
    expect(plan.body.dryRun).toBe(true);
    expect(plan.body.items.map((i) => `${i.key}:${i.action}`)).toEqual(['main-board:created', 'case:created']);
    const boardId = plan.body.items[0]!.record!.id;
    expect((await deps.loadDb()).pcbas.some((p) => p.id === boardId)).toBe(false);

    // the publish: records with their provenance, drafts, and the board's model linked
    const done = await post(manifest('r1', board));
    expect(done.body.items.map((i) => `${i.key}:${i.action}`), JSON.stringify(done.body)).toEqual(['main-board:created', 'case:created']);
    const db = await deps.loadDb();
    const pcba = db.pcbas.find((p) => p.id === boardId)!;
    expect(pcba.lifecycle).toBe('draft');
    expect(pcba.cadSource).toMatchObject({ system: 'example-cad', project: 'adapter', item: 'main-board', revision: 'r1', revisionLabel: 'Rev r1' });
    const shell = db.mechanicals!.find((m) => m.id === done.body.items[1]!.record!.id)!;
    expect(shell.kind).toBe('shell');
    expect((await deps.modelLinks!.get(`pcbas/${boardId}`))?.sourceKind).toBe('kicad-board');
    expect((await deps.modelLinks!.get(`mechanicals/${shell.id}`))?.asset).toMatch(/^[0-9a-f]{64}$/);

    // the same revision again, without the bytes: unchanged
    const again = await post(manifest('r1', board, false));
    expect(again.body.items.map((i) => `${i.key}:${i.action}`)).toEqual(['main-board:unchanged', 'case:unchanged']);

    // a new revision with a changed board file: updated through the board importer, same record
    const changed = board.replace('(kicad_pcb', '(kicad_pcb\n\t(generator "example-cad")');
    const next = await post(manifest('r2', changed));
    expect(next.body.items.map((i) => `${i.key}:${i.action}`), JSON.stringify(next.body)).toEqual(['main-board:updated', 'case:updated']);
    expect(next.body.items[0]!.record!.id).toBe(boardId);
    expect(next.body.items[0]!.impact).toMatchObject({ designs: [] });
    expect((await deps.loadDb()).pcbas.find((p) => p.id === boardId)!.cadSource?.revision).toBe('r2');

    // bytes that do not hash to the sha256 given: refused, nothing written
    const bad = manifest('r3', changed) as { items: { files: { data?: string }[] }[] };
    bad.items[0]!.files[0]!.data = Buffer.from(`${changed}\n`).toString('base64');
    const refused = await post(bad);
    expect(refused.body.items[0]).toMatchObject({ action: 'refused', reason: expect.stringContaining('hash mismatch') });
    expect((await deps.loadDb()).pcbas.find((p) => p.id === boardId)!.cadSource?.revision).toBe('r2');
  }, 120_000);

  it("serves a published drawing from the record's vendor documents", async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { boardImportRegistry } = await import('./board-import-scenario.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const deps = defaultWorkbenchDeps({ modules: boardImportRegistry });
    const call = (method: string, path: string, body?: unknown) => handleWorkbenchRequest({ method, path, user: USER, ...(body === undefined ? {} : { body }) }, deps);
    const PDF = '%PDF-1.4\n% synthetic drawing\n%%EOF\n';
    const drawing = file('drawing', 'bracket.pdf', PDF);
    const done = await call('POST', '/api/imports/cad', {
      schema: 'wirehub.cad-publish/1',
      source: { system: 'example-cad', project: 'bracket', revision: 'r1', revisionLabel: 'Rev A' },
      items: [
        { key: 'board', kind: 'pcba', label: 'Synthetic bracket board', files: [file('kicad_pcb', 'bracket.kicad_pcb', kicadPcb()), drawing] },
        { key: 'bracket', kind: 'shell', label: 'Synthetic bracket', files: [file('stl', 'bracket.stl', STL), drawing] },
      ],
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    const items = (done.body as Result).items;
    expect(items.map((i) => i.action), JSON.stringify(items)).toEqual(['created', 'created']);
    const db = await deps.loadDb();
    const pcba = db.pcbas.find((p) => p.id === items[0]!.record!.id)!;
    const shell = db.mechanicals!.find((m) => m.id === items[1]!.record!.id)!;
    for (const record of [pcba, shell]) {
      expect(record.vendorDocs).toEqual([{ asset: drawing['sha256'], label: 'Drawing Rev A (bracket.pdf)', src: expect.stringContaining('example-cad') }]);
    }
    // the PDF opens from the asset store by its content address, as a PDF
    const got = await call('GET', `/api/assets/${drawing['sha256'] as string}`);
    expect(got.status).toBe(200);
    expect(got.contentType).toBe('application/pdf');
    expect(Buffer.from(got.bytes!).toString()).toBe(PDF);
    expect((await call('GET', `/api/assets/${'0'.repeat(64)}`)).status).toBe(404);
    expect((await call('GET', '/api/assets/not-an-id')).status).toBe(400);
    // read-guarded like every other asset: a read scope, behind the sign-in gate
    expect(scopeFor('GET', `/api/assets/${drawing['sha256'] as string}`)).toBe('read');
  }, 120_000);

  it('gives imports:write this route only', () => {
    expect(scopeFor('POST', '/api/imports/cad')).toBe(IMPORTS_WRITE_SCOPE);
    expect(scopeFor('POST', '/api/imports/cad?dryRun=1')).toBe(IMPORTS_WRITE_SCOPE);
    const grant = ['read', IMPORTS_WRITE_SCOPE];
    expect(tokenHasScope(grant, scopeFor('POST', '/api/imports/cad')!)).toBe(true);
    for (const [m, p] of [['POST', '/api/definitions/pcbas'], ['PUT', '/api/definitions/mechanicals/x'], ['POST', '/api/models/pcbas/x/upload'], ['POST', '/api/batch'], ['PUT', '/api/docs/a/b.json'], ['DELETE', '/api/definitions/pcbas/x']] as const) {
      expect(tokenHasScope(grant, scopeFor(m, p)!), `${m} ${p}`).toBe(false);
    }
    expect(tokenHasScope(grant, scopeFor('GET', '/api/definitions/pcbas')!)).toBe(true);
    // a catalog:write token may publish too
    expect(tokenHasScope(['read', 'catalog:write'], IMPORTS_WRITE_SCOPE)).toBe(true);
  });
});
