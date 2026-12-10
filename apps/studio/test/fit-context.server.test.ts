/**
 * Fit context (`docs/fit-context.md`) and the CAD publish additions (`docs/cad-publish.md`) on the
 * file backend: the context of a saved revision and its sha256; a mold, a shell and a wire stock
 * published against it and bound to their slots; the bindings going stale when the design is saved
 * again, and current when a person accepts; the scopes.
 */

import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { fitContextCanonical, type CableDesign, type FitContext, type MechanicalDefinition, type WireDefinition } from '@wirehub/model';
import { afterAll, describe, expect, it } from 'vitest';

import { scopeFor } from '../server/auth/tokens.ts';
import { IMPORTS_WRITE_SCOPE, tokenHasScope } from '../server/auth/imports-grant.ts';

const work = mkdtempSync(join(tmpdir(), 'wirehub-fit-context-'));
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
const ID = 'dc-y-splitter';
const STL = 'solid mold\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid mold\n';
const PDF = '%PDF-1.4\n% synthetic datasheet\n%%EOF\n';
const file = (role: string, name: string, content: string): Record<string, unknown> => {
  const bytes = Buffer.from(content);
  return { role, name, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.byteLength, data: bytes.toString('base64') };
};

type Item = { key: string; action: string; reason?: string; record?: { kind: string; id: string }; binding?: { design: string; target: string; state: string; revision?: number }; notes?: string[] };
type Bindings = { revision: number; bindings: { record: { kind: string; id: string }; target: string; state: string; sha256: string; current: string | null; madeAgainst: number | null; changed?: string[] }[] };

describe('fit context and bound parts', () => {
  it('serves a revision\'s context, binds published parts, goes stale and is accepted', async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const deps = defaultWorkbenchDeps({});
    const call = async (method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: unknown; headers?: Record<string, string> }> => {
      const answer = await handleWorkbenchRequest({ method, path, user: USER, ...(body === undefined ? {} : { body }), ...(headers === undefined ? {} : { headers }) }, deps);
      return { status: answer.status, body: answer.body, ...(answer.headers === undefined ? {} : { headers: answer.headers as Record<string, string> }) };
    };
    const publish = async (manifest: unknown, dry = false): Promise<Item[]> => {
      const answer = await call('POST', `/api/imports/cad${dry ? '?dryRun=1' : ''}`, manifest);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return (answer.body as { items: Item[] }).items;
    };

    // no saved revision yet: nothing to read a context from
    expect((await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1`)).status).toBe(404);
    const saved = await call('POST', `/api/designs/${ID}/versions`, { note: 'first release' }, { 'if-match': '*' });
    expect(saved.status, JSON.stringify(saved.body)).toBeLessThan(300);
    const rev1 = (saved.body as { version: { rev: number } }).version.rev;
    expect((await call('POST', `/api/designs/${ID}/versions/${rev1}/release`, { acknowledge: true }, { 'if-match': '*' })).status).toBe(200);

    // the context: the revision, the slot, its sha256 over the canonical JSON
    const got = await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1`);
    expect(got.status, JSON.stringify(got.body)).toBe(200);
    const ctx = got.body as FitContext;
    expect(ctx).toMatchObject({ schema: 'wirehub.fit-context/1', design: { id: ID, revision: rev1 }, target: { kind: 'breakout', id: 'bk1', currentPart: { instance: 'm1', def: 'overmold-y' } } });
    expect(ctx.sha256).toBe(createHash('sha256').update(fitContextCanonical(ctx), 'utf8').digest('hex'));
    expect(got.headers?.['ETag']).toBe(`"${ctx.sha256}"`);
    expect((await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1&rev=released`)).body).toEqual(ctx);
    expect((await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1&rev=${rev1}`)).body).toEqual(ctx);
    expect((await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1&rev=working`)).status).toBe(400);
    expect((await call('GET', `/api/designs/${ID}/fit-context?target=mold:bk1`)).status).toBe(400);
    expect((await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk9`)).status).toBe(404);
    expect((await call('GET', '/api/designs/no-such-design/fit-context?target=breakout:bk1')).status).toBe(404);
    expect((await call('POST', `/api/designs/${ID}/fit-context?target=breakout:bk1`, {})).status).toBe(405);
    const end = (await call('GET', `/api/designs/${ID}/fit-context?target=end:w3@b`)).body as FitContext;
    expect(end.connectors.map((c) => c.instance)).toEqual(['j3']);
    expect(end.connectors[0]).toMatchObject({ envelope: null, mating: null });
    // publish a mold (with its block), a shell for the j3 end and a custom stock, each bound to its slot
    const db = await deps.loadDb();
    const twoCore = db.wires.find((w) => w.id === 'dc-2core-24awg')!;
    const manifest = (revision: string, sha = ctx.sha256): Record<string, unknown> => ({
      schema: 'wirehub.cad-publish/1',
      source: { system: 'example-cad', project: 'y-mold', revision, revisionLabel: `Rev ${revision}`, reviewedBy: 'A. Reviewer' },
      items: [
        {
          key: 'outer',
          kind: 'mold',
          label: 'Y outer mold',
          mold: { body: 'outer', pairWith: 'inner', material: 'TPE 70A', shotMassG: 6.4, exits: [{ end: 'w1@b', positionMm: [0, 0, -18], direction: [0, 0, -2] }] },
          fitContext: { design: ID, target: 'breakout:bk1', sha256: sha },
          files: [file('stl', 'outer.stl', STL)],
        },
        { key: 'inner', kind: 'mold', label: 'Y inner mold', mold: { body: 'inner', pairWith: 'outer' }, fitContext: { design: ID, target: 'breakout:bk1', sha256: sha }, files: [file('drawing', 'inner.pdf', PDF)] },
        { key: 'j3-shell', kind: 'shell', label: 'Channel 2 plug shell', fitContext: { design: ID, target: 'end:w3@b', sha256: end.sha256 }, files: [file('stl', 'shell.stl', STL)] },
        {
          key: 'stem-stock',
          kind: 'wire',
          label: 'Custom 2-core',
          stock: {
            structure: { ...twoCore.structure, children: [...twoCore.structure.children.slice(0, -1), { kind: 'insulation', id: 'binder', role: 'binder', material: 'polyester tape', odMm: 3.3 }, ...twoCore.structure.children.slice(-1)] },
            odMm: 4.2,
            layPitch: { lengthMm: 60, hand: 'right', src: 'synthetic example' },
            bendRadius: { staticMm: 25, dynamicMm: 63, basis: 'default', src: '6 × Ø static, 15 × Ø flexing (defaults)' },
            jacketMarking: { text: 'SYNTHETIC', method: 'printed', spacingMm: 500 },
            massPerLength: { gPerM: 21, basis: 'lower-bound' },
          },
          files: [file('datasheet', 'stock.pdf', PDF)],
        },
      ],
    });
    const plan = await publish(manifest('r1'), true);
    expect(plan.map((i) => `${i.key}:${i.action}`)).toEqual(['outer:created', 'inner:created', 'j3-shell:created', 'stem-stock:created']);
    expect(plan[0]!.binding).toEqual({ design: ID, target: 'breakout:bk1', state: 'current', revision: rev1 });

    const done = await publish(manifest('r1'));
    expect(done.map((i) => `${i.key}:${i.action}`), JSON.stringify(done)).toEqual(['outer:created', 'inner:created', 'j3-shell:created', 'stem-stock:created']);
    const after = await deps.loadDb();
    const outer = after.mechanicals!.find((m) => m.id === done[0]!.record!.id) as MechanicalDefinition;
    const inner = after.mechanicals!.find((m) => m.id === done[1]!.record!.id) as MechanicalDefinition;
    // the pair is stored as the paired record's id; the direction as a unit vector in the part's STEP frame
    expect(outer.mould).toEqual({ body: 'outer', pairWith: inner.id, material: 'TPE 70A', exits: [{ end: 'w1@b', positionMm: [0, 0, -18], direction: [0, 0, -1] }] });
    expect(inner.mould).toEqual({ body: 'inner', pairWith: outer.id });
    expect(inner.id).not.toBe(outer.id);
    expect(outer.mass?.g).toBe(6.4);
    expect(outer.cadSource?.fitContext).toEqual({ design: ID, target: 'breakout:bk1', sha256: ctx.sha256, revision: rev1 });
    const stock = after.wires.find((w) => w.id === done[3]!.record!.id) as WireDefinition;
    expect(stock).toMatchObject({ label: 'Custom 2-core', odMm: 4.2, jacketMarking: { text: 'SYNTHETIC' }, massPerLength: { gPerM: 21, basis: 'lower-bound' }, layPitch: { lengthMm: 60, hand: 'right' }, bendRadius: { staticMm: 25, basis: 'default' } });
    expect(stock.structure.children.find((c) => c.id === 'binder')).toMatchObject({ kind: 'insulation', role: 'binder' });
    // the library gate refuses a malformed bend radius
    const gate = await call('PUT', `/api/definitions/wires/${stock.id}`, { ...stock, bendRadius: { staticMm: 25, dynamicMm: 10, basis: 'rated', src: 'x' } }, { 'if-match': '*' });
    expect(gate.status).toBe(400);
    expect(JSON.stringify(gate.body)).toMatch(/bend radius/);
    expect(stock.vendorDocs?.[0]?.label).toMatch(/^Datasheet Rev r1/);
    expect(done[3]!.record!.kind).toBe('wires');

    // publishing changed nothing the context reads: still the same sha256, every binding current
    expect(((await call('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1`)).body as FitContext).sha256).toBe(ctx.sha256);
    const bound = (await call('GET', `/api/designs/${ID}/fit-bindings`)).body as Bindings;
    expect(bound.bindings.map((b) => `${b.target}:${b.state}`)).toEqual(['breakout:bk1:current', 'breakout:bk1:current', 'end:w3@b:current']);

    // the same revision again: unchanged
    expect((await publish(manifest('r1'))).map((i) => i.action)).toEqual(['unchanged', 'unchanged', 'unchanged', 'unchanged']);

    // the design changes (a leg gets longer) and is saved: the mold's binding is stale, and says what moved
    const working = await call('GET', `/api/designs/${ID}`);
    const design = (working.body as { design?: CableDesign }).design ?? (working.body as CableDesign);
    design.instances.segments.find((s) => s.id === 'w2')!.lengthMm = 450;
    const put = await call('PUT', `/api/designs/${ID}`, design, { 'if-match': working.headers!['ETag']! });
    expect(put.status, JSON.stringify(put.body)).toBeLessThan(300);
    const rev2 = ((await call('POST', `/api/designs/${ID}/versions`, { note: 'longer leg' }, { 'if-match': '*' })).body as { version: { rev: number } }).version.rev;
    expect(rev2).toBe(rev1 + 1);
    const stale = (await call('GET', `/api/designs/${ID}/fit-bindings`)).body as Bindings;
    const mold = stale.bindings.find((b) => b.target === 'breakout:bk1' && b.record.id === outer.id)!;
    expect(mold).toMatchObject({ state: 'stale', madeAgainst: rev1, changed: ['ends'] });
    // the shell's end did not change: a new revision alone leaves it current
    expect(stale.bindings.find((b) => b.target === 'end:w3@b')).toMatchObject({ state: 'current', sha256: end.sha256, current: end.sha256 });

    // a person accepts the mold for the new context: only what they looked at
    const accept = (sha: string): Promise<{ status: number; body: unknown }> => call('POST', `/api/designs/${ID}/fit-bindings/accept`, { record: `mechanicals/${outer.id}`, sha256: sha });
    expect((await accept(ctx.sha256)).status).toBe(409);
    const accepted = await accept(mold.current!);
    expect(accepted.status, JSON.stringify(accepted.body)).toBe(200);
    expect((await deps.loadDb()).mechanicals!.find((m) => m.id === outer.id)!.cadSource?.fitContext?.accepted).toMatchObject({ sha256: mold.current, revision: rev2, by: USER.name });
    expect(((await call('GET', `/api/designs/${ID}/fit-bindings`)).body as Bindings).bindings.find((b) => b.record.id === outer.id)!.state).toBe('current');

    // a new revision of the part made against the old context: bound, stale, and it says so
    const late = await publish(manifest('r2'));
    expect(late[0]).toMatchObject({ action: 'updated', binding: { state: 'stale', revision: rev1 } });
    expect(late[0]!.notes?.join(' ')).toMatch(/made against Rev/);
    // a context no revision gives: bound and stale; a slot the design has not: refused
    const unknown = await publish(manifest('r3', 'e'.repeat(64)));
    expect(unknown[0]).toMatchObject({ action: 'updated', binding: { state: 'stale' } });
    const nowhere = manifest('r4') as { items: { fitContext?: { target: string } }[] };
    nowhere.items[0]!.fitContext!.target = 'breakout:bk9';
    const refusedPair = await publish(nowhere);
    expect(refusedPair[0]).toMatchObject({ action: 'refused', reason: expect.stringContaining('no slot breakout:bk9') });
    expect(refusedPair[1]!.notes?.join(' ')).toMatch(/Its pair 'outer' was refused/);

    // a connector's envelope and mating face: refused when malformed; a new revision carries them, and the shell made for that end goes stale
    const plug = await call('GET', `/api/definitions/connectors/${end.connectors[0]!.def}`);
    const geometry = { envelope: { bodyMm: [12, 6, 9], backshellZoneMm: 14, src: 'synthetic example' }, mating: { face: '-z', clearanceMm: 0.5, src: 'synthetic example' } };
    const badPlug = await call('PUT', `/api/definitions/connectors/${end.connectors[0]!.def}`, { ...(plug.body as object), mating: { face: 'front', src: 'x' } }, { 'if-match': plug.headers!['ETag']! });
    expect(badPlug.status).toBe(400);
    expect(JSON.stringify(badPlug.body)).toMatch(/mating face/);
    const goodPlug = await call('PUT', `/api/definitions/connectors/${end.connectors[0]!.def}`, { ...(plug.body as object), ...geometry }, { 'if-match': plug.headers!['ETag']! });
    expect(goodPlug.status, JSON.stringify(goodPlug.body)).toBeLessThan(300);
    // the saved revisions froze the connector as it was
    expect(((await call('GET', `/api/designs/${ID}/fit-context?target=end:w3@b`)).body as FitContext).connectors[0]).toMatchObject({ envelope: null, mating: null });
    await call('POST', `/api/designs/${ID}/versions`, { note: 'connector geometry' }, { 'if-match': '*' });
    expect(((await call('GET', `/api/designs/${ID}/fit-context?target=end:w3@b`)).body as FitContext).connectors[0]).toMatchObject(geometry);
    const shellNow = ((await call('GET', `/api/designs/${ID}/fit-bindings`)).body as Bindings).bindings.find((b) => b.target === 'end:w3@b')!;
    expect(shellNow).toMatchObject({ state: 'stale', changed: ['connectors'] });
  }, 120_000);

  it('gives a model the hub builds from source files the sha256 of its built bytes', async () => {
    const { defaultWorkbenchDeps } = await import('../server/default-deps.ts');
    const { handleWorkbenchRequest } = await import('../server/api.ts');
    const { memoryModelLinkStore } = await import('../server/models/links.ts');
    const { memoryModelCache, fileModelCache } = await import('../server/models/cache.ts');
    const key = 'c'.repeat(64);
    const cache = memoryModelCache();
    const deps = { ...defaultWorkbenchDeps({}), modelCache: cache, modelLinks: memoryModelLinkStore([{ record: 'connectors/jst-xh-2-dc', asset: key, files: [{ path: 'boards/plug.kicad_pcb', sha256: 'd'.repeat(64) }], sourceKind: 'kicad-board', src: 'synthetic example' }]) };
    const read = async (): Promise<FitContext> => {
      const answer = await handleWorkbenchRequest({ method: 'GET', path: `/api/designs/${ID}/fit-context?target=end:w2@b`, user: USER }, deps);
      if (answer.status === 404) await handleWorkbenchRequest({ method: 'POST', path: `/api/designs/${ID}/versions`, user: USER, body: { note: 'models' }, headers: { 'if-match': '*' } }, deps);
      return (answer.status === 404 ? (await handleWorkbenchRequest({ method: 'GET', path: `/api/designs/${ID}/fit-context?target=end:w2@b`, user: USER }, deps)).body : answer.body) as FitContext;
    };
    // not built yet: no bytes, so no hash
    expect((await read()).connectors[0]!.model).toMatchObject({ asset: key, sha256: null, format: 'glb' });
    const glb = Buffer.from('glTF synthetic model bytes');
    cache.put(key, glb);
    const built = (await read()).connectors[0]!.model!;
    expect(built.sha256).toBe(createHash('sha256').update(glb).digest('hex'));
    // the file cache hashes the bytes it serves, again after a rebuild
    const files = fileModelCache(join(work, 'hash-cache'));
    expect(files.sha256?.(key)).toBeUndefined();
    files.put(key, glb);
    expect(files.sha256?.(key)).toBe(built.sha256);
  });

  it('refuses a misplaced stock or mold block before writing anything', async () => {
    const { readManifest } = await import('../server/cad-publish.ts');
    const base = { schema: 'wirehub.cad-publish/1', source: { system: 'cad', project: 'p', revision: 'r1' } };
    const item = (extra: Record<string, unknown>): unknown => ({ ...base, items: [{ key: 'k', label: 'Part', files: [], ...extra }] });
    expect(readManifest(item({ kind: 'shell', stock: { structure: {} } }))).toMatchObject({ ok: false, error: expect.stringContaining('goes with kind wire') });
    expect(readManifest(item({ kind: 'wire' }))).toMatchObject({ ok: false, error: expect.stringContaining('stock is the stock') });
    expect(readManifest(item({ kind: 'wire', stock: { structure: { kind: 'group' }, label: 'x' } }))).toMatchObject({ ok: false, error: expect.stringContaining('stock.label') });
    expect(readManifest(item({ kind: 'wire', stock: { structure: { kind: 'group' }, lay: { lengthMm: 60 } } }))).toMatchObject({ ok: false, error: expect.stringContaining('layPitch') });
    expect(readManifest(item({ kind: 'shell', mold: { body: 'outer' } }))).toMatchObject({ ok: false, error: expect.stringContaining('goes with kind mold') });
    expect(readManifest(item({ kind: 'mold', mold: { body: 'middle' } }))).toMatchObject({ ok: false, error: expect.stringContaining('mold.body') });
    expect(readManifest(item({ kind: 'mold', fitContext: { design: ID, target: 'mold:bk1', sha256: 'a'.repeat(64) } }))).toMatchObject({ ok: false, error: expect.stringContaining('fitContext') });
    expect(readManifest(item({ kind: 'mold', mold: { body: 'inner', shotMassG: 3 }, fitContext: { design: ID, target: 'breakout:bk1', sha256: 'a'.repeat(64), revision: 2 } }))).toMatchObject({ ok: true });
    // a pair must be another mold of this publish; a direction must have a length
    expect(readManifest(item({ kind: 'mold', mold: { body: 'inner', pairWith: 'elsewhere' } }))).toMatchObject({ ok: false, error: expect.stringContaining('not an item of this publish') });
    expect(readManifest(item({ kind: 'mold', mold: { body: 'inner', pairWith: 'k' } }))).toMatchObject({ ok: false, error: expect.stringContaining('names the item itself') });
    expect(readManifest(item({ kind: 'mold', mold: { body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], direction: [0, 0, 0] }] } }))).toMatchObject({ ok: false, error: expect.stringContaining('no length') });
    expect(readManifest(item({ kind: 'mold', mold: { body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], directionDeg: [90] }] } }))).toMatchObject({ ok: false, error: expect.stringContaining('replaced by direction') });
  });

  it('reads with the read scope; accepting is a catalog write', () => {
    expect(scopeFor('GET', `/api/designs/${ID}/fit-context?target=breakout:bk1`)).toBe('read');
    expect(scopeFor('GET', `/api/designs/${ID}/fit-bindings`)).toBe('read');
    const accept = scopeFor('POST', `/api/designs/${ID}/fit-bindings/accept`)!;
    expect(accept).toBe('catalog:write');
    expect(tokenHasScope(['read', IMPORTS_WRITE_SCOPE], accept)).toBe(false);
  });
});
