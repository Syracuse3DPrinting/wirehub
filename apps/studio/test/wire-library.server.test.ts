/**
 * The wire builder's endpoints: parts in, stocks compiled from
 * recipes out, the whole library validated before anything is written.
 */

import { loadDb, loadStripPractice, loadWireLibrary } from '@wirehub/catalog';
import type { WirePart } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { readFileSync } from 'node:fs';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { memoryAssetStore } from '../server/assets.ts';
import { brandingView } from '../server/settings.ts';
import type { DesignStore } from '../server/designs.ts';
import { memoryWireLibraryStore, type WireLibraryStore } from '../server/wire-library.ts';
import { withLoadedVersion } from './loaded-version.ts';

const CATALOG = loadDb();
const LIBRARY = loadWireLibrary();

const noDesigns: DesignStore = {
  list: () => [],
  has: () => false,
  read: () => undefined,
  write: () => ({ changed: false }),
  remove: () => undefined,
};

let store: WireLibraryStore;
let deps: WorkbenchDeps;

beforeEach(async () => {
  store = memoryWireLibraryStore(LIBRARY, CATALOG.wires);
  deps = { designs: noDesigns, loadDb: async () => ({ ...CATALOG, wires: await store.wires() }), wireLibrary: store };
});

const call = async (method: string, path: string, body?: unknown) => await handleWorkbenchRequest(await withLoadedVersion({ method, path, body }, deps), deps);

describe('/api/wire-library', () => {
  it('serves the strip practice read-only, and an empty list without it', async () => {
    const practice = loadStripPractice();
    const withPractice: WorkbenchDeps = { ...deps, wireLibrary: memoryWireLibraryStore(LIBRARY, CATALOG.wires, practice) };
    const read = await handleWorkbenchRequest(await withLoadedVersion({ method: 'GET', path: '/api/wire-library/strip-practice' }, withPractice), withPractice);
    expect(read.status).toBe(200);
    expect((read.body as { id: string }[]).map((p) => p.id)).toEqual(practice.map((p) => p.id));
    expect((await call('GET', '/api/wire-library/strip-practice')).body).toEqual([]);
    expect((await call('PUT', '/api/wire-library/strip-practice', [])).status).toBe(405);
  });

  it('adds a part, keeps an uncited one with a finding, and refuses a duplicate', async () => {
    const part: WirePart = { kind: 'conductor', id: 'c-test', label: 'Test', material: 'tinned copper', strands: 7, strandMm: 0.1, src: 'bench' };
    expect((await call('POST', '/api/wire-library/parts', { part })).status).toBe(201);
    expect((await store.read()).parts.some((p) => p.id === 'c-test')).toBe(true);
    expect((await call('POST', '/api/wire-library/parts', { part })).status).toBe(409);
    const uncited = await call('POST', '/api/wire-library/parts', { part: { ...part, id: 'c-other', src: '' } });
    expect(uncited.status).toBe(201);
    expect(uncited.headers?.['X-WireHub-Findings']).toContain('warning');
  });

  it('keeps a jacket marking font the hub holds, hands its face to the sheets, and refuses one it does not', async () => {
    const assets = memoryAssetStore();
    const bytes = readFileSync(new URL('../../../packages/docs/fonts/LiberationSans-Regular.ttf', import.meta.url));
    const font = (await assets.put(bytes, 'font/ttf', 'Marking.ttf', 'test font')).id;
    const withFonts: WorkbenchDeps = { ...deps, assets };
    const recipe = { id: 'marking-test', label: 'Marking test', src: 'synthetic', cores: [{ id: 'core-red', colour: 'red', part: 'c-marking-test' }] };
    const save = async (marking: object, create: boolean) =>
      await handleWorkbenchRequest(await withLoadedVersion({ method: 'PUT', path: `/api/wire-library/stocks/${recipe.id}`, body: { recipe: { ...recipe, jacketMarking: marking }, create } }, withFonts), withFonts);
    const refused = await save({ text: 'EXAMPLE CABLE CO', font: 'f'.repeat(64) }, true);
    expect(refused.status).toBe(400);
    expect((refused.body as { error: string }).error).toBe('The marking font is not one this hub holds.');
    expect((await store.wires()).some((w) => w.id === recipe.id)).toBe(false);
    const kept = await save({ text: 'EXAMPLE CABLE CO', method: 'pressed', font }, true);
    expect(kept.status, JSON.stringify(kept.body)).toBe(201);
    const wire = (await store.wires()).find((w) => w.id === recipe.id)!;
    expect(wire.jacketMarking).toEqual({ text: 'EXAMPLE CABLE CO', method: 'pressed', font });
    // the branding the sheets register carries the face the stock names
    const view = await brandingView(undefined, assets, { db: { ...CATALOG, wires: await store.wires() } });
    expect(Object.keys(view.markingFonts ?? {})).toEqual([font]);
    expect(view.markingFonts?.[font]?.family).toBe('Liberation Sans');
  });
});
