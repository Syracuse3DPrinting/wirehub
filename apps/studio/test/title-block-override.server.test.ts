/**
 * `?titleBlock=` on the document routes: one render's frame in another layout than the hub's
 * (Settings › Documents: the studio block on here), nothing saved; junk refused; a saved
 * revision asked in another layout is rendered fresh as a preview and never read from or
 * written to the document cache, so the stored release render keeps its bytes.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { memoryDocumentCache } from '../server/document-cache.ts';
import { revisionRenderName } from '../server/documents.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { BRANDING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';

const db = loadDb();
const ID = 'de9-crossover';

function memoryDesigns(seed: CableDesign[]): DesignStore {
  const files = new Map(seed.map((d) => [d.id, formatDesignJson(d)]));
  return {
    list: () => [...files.keys()].sort().map((id) => ({ id, label: (JSON.parse(files.get(id) as string) as CableDesign).label })),
    has: (id) => files.has(id),
    read: (id) => (files.has(id) ? (JSON.parse(files.get(id) as string) as CableDesign) : undefined),
    write: (id, design) => {
      files.set(id, formatDesignJson(design));
      return { changed: true };
    },
    remove: (id) => void files.delete(id),
  };
}

let deps: WorkbenchDeps;
let cache: ReturnType<typeof memoryDocumentCache>;

beforeEach(async () => {
  cache = memoryDocumentCache();
  const drawings = memoryDrawingStore();
  drawings.writeMeta(ID, { revision: '1', title: 'DE-9 crossover lead' });
  const docs = memoryDocStore();
  // the hub's default: the studio block
  await docs.write(BRANDING_PATH, { studioBlock: true, organisation: 'Example Works' });
  deps = { designs: memoryDesigns([loadDesign(ID)]), loadDb: () => db, drawings, docs, versions: memoryVersionStore(), documentCache: cache, localUser: { name: 'Owner', source: 'local' } };
});

const get = (path: string): Promise<ApiResponse> => routeWorkbenchRequest({ method: 'GET', path }, deps);
const text = (answer: ApiResponse): string => new TextDecoder().decode(answer.bytes as Uint8Array);
/** the studio block's own captions; the standards draw a revision table instead */
const studio = (svg: string): boolean => svg.includes('>TOLERANCES<') && !svg.includes('wh-revisions');

describe('?titleBlock= on a document', () => {
  it('draws the hub’s studio block by default and the asked layout over it, on the drawing and on an HTML sheet', async () => {
    const hub = await get(`/api/designs/${ID}/documents/drawing?format=svg`);
    expect(hub.status).toBe(200);
    expect(studio(text(hub))).toBe(true);
    expect(text(await get(`/api/designs/${ID}/documents/drawing?format=svg&titleBlock=default`))).toBe(text(hub));

    const ansi = await get(`/api/designs/${ID}/documents/drawing?format=svg&titleBlock=ansi`);
    expect(ansi.status).toBe(200);
    expect(studio(text(ansi))).toBe(false);
    expect(ansi.headers?.['X-WireHub-Preview']).toBe('title-block=ansi');
    expect(hub.headers?.['X-WireHub-Preview']).toBeUndefined();

    const bomHub = text(await get(`/api/designs/${ID}/documents/bom?format=html`));
    const bomIso = text(await get(`/api/designs/${ID}/documents/bom?format=html&titleBlock=ISO`));
    expect(bomIso).not.toBe(bomHub);
    // the studio block names its designer; the ISO block says who issues it instead
    expect(bomHub).toContain('>DESIGNER<');
    expect(bomIso).toContain('>ISSUED BY<');
    expect(bomIso).not.toContain('>DESIGNER<');
  });

  it('refuses a layout it does not know, on a design and on the wire spec', async () => {
    const junk = await get(`/api/designs/${ID}/documents/drawing?format=svg&titleBlock=din`);
    expect(junk.status).toBe(400);
    expect((junk.body as { error: string }).error).toContain('default, ansi, iso, studio');
    const wire = db.wires[0]!.id;
    expect((await get(`/api/definitions/wires/${wire}/wire-spec?titleBlock=din`)).status).toBe(400);
    const spec = await get(`/api/definitions/wires/${wire}/wire-spec?format=html&titleBlock=ansi`);
    expect(spec.status).toBe(200);
    expect(spec.headers?.['X-WireHub-Preview']).toBe('title-block=ansi');
  });

  it('a saved revision in another layout is a fresh preview: the cached release render is neither read nor replaced', async () => {
    expect((await routeWorkbenchRequest({ method: 'POST', path: `/api/designs/${ID}/versions`, body: { note: 'first' }, headers: { 'if-match': '*' } }, deps)).status).toBe(201);
    // only the hub's layout is the stored render's name
    expect(revisionRenderName('documents', 'drawing', new URLSearchParams('rev=1&format=svg&titleBlock=default'))).toBe('documents/drawing.svg');
    expect(revisionRenderName('documents', 'drawing', new URLSearchParams('rev=1&format=svg&titleBlock=ansi'))).toBeUndefined();

    const stored = await get(`/api/designs/${ID}/documents/drawing?format=svg&rev=1`);
    const key = stored.headers?.['X-WireHub-Render-Key'];
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(studio(text(stored))).toBe(true);
    const puts = cache.puts;

    const preview = await get(`/api/designs/${ID}/documents/drawing?format=svg&rev=1&titleBlock=ansi`);
    expect(preview.status).toBe(200);
    expect(studio(text(preview))).toBe(false);
    expect(preview.headers?.['X-WireHub-Preview']).toBe('title-block=ansi');
    expect(preview.headers?.['X-WireHub-Render-Key']).toBeUndefined();
    expect(cache.puts).toBe(puts);

    const again = await get(`/api/designs/${ID}/documents/drawing?format=svg&rev=1&titleBlock=default`);
    expect(again.headers?.['X-WireHub-Render-Key']).toBe(key);
    expect(text(again)).toBe(text(stored));
    expect(cache.puts).toBe(puts);
  });
});
