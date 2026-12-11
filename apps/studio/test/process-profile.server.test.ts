/**
 * The bench build sheet's process profile on the server: the design's own choice (its drawing
 * details), else the hub's (Settings, Documents), else the standard sheet; and the build quantity
 * the document route already takes (`?quantity=`) multiplying the hand-built sheet's kit.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { brandingArt } from '../module-art.ts';
import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { renderDocument } from '../server/render/index.ts';
import { BRANDING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';

const db = loadDb();
const ID = 'dc-y-splitter';
const OWN = 'de9-crossover';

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
let docs: ReturnType<typeof memoryDocStore>;
let drawings: ReturnType<typeof memoryDrawingStore>;

beforeEach(() => {
  docs = memoryDocStore();
  drawings = memoryDrawingStore();
  deps = { designs: memoryDesigns([loadDesign(ID), loadDesign(OWN)]), loadDb: () => db, drawings, docs, versions: memoryVersionStore(), localUser: { name: 'Owner', source: 'local' } };
});

const get = (path: string): Promise<ApiResponse> => routeWorkbenchRequest({ method: 'GET', path }, deps);
const text = (answer: ApiResponse): string => new TextDecoder().decode(answer.bytes as Uint8Array);
const stages = (html: string): string[] => [...html.matchAll(/data-stage="([^"]+)"/g)].map((m) => m[1] as string);

describe('the process profile of the rendered build sheet', () => {
  it('the hub setting becomes drawing art, and no setting none', () => {
    expect(brandingArt({ processProfile: 'hand-built' })).toMatchObject({ titleBlock: { processProfile: 'hand-built' } });
    expect(brandingArt({})?.titleBlock?.processProfile).toBeUndefined();
  });

  it('follows the design\'s choice, then the hub\'s, and is the standard sheet otherwise', async () => {
    const design = loadDesign(ID);
    const hub = brandingArt({ processProfile: 'hand-built' });
    const sheet = async (request: Partial<Parameters<typeof renderDocument>[0]> = {}): Promise<string> => {
      const result = await renderDocument({ kind: 'build-sheet', format: 'html', design, db, ...request });
      if (!result.ok) throw new Error(JSON.stringify(result));
      return typeof result.output.body === 'string' ? result.output.body : new TextDecoder().decode(result.output.body);
    };
    const plain = await sheet();
    expect(plain).not.toContain('data-profile="hand-built"');
    expect(await sheet({ drawing: { processProfile: 'standard' } })).toBe(plain);
    expect(await sheet({ drawing: { processProfile: 'hand-built' } })).toContain('data-profile="hand-built"');
    expect(await sheet({ ...(hub === undefined ? {} : { branding: hub }) })).toContain('data-profile="hand-built"');
    expect(await sheet({ ...(hub === undefined ? {} : { branding: hub }), drawing: { processProfile: 'standard' } })).toBe(plain);
    // the quantity reaches the kit and the header
    const five = await sheet({ drawing: { processProfile: 'hand-built' }, buildQty: 5 });
    expect(five).toMatch(/Build quantity<\/span><span class="cs-fact__v cs-mono">5</);
    expect(five).toContain('for 5 units');
  });

  it('the document route prints the standard sheet while nothing is set, whatever the quantity', async () => {
    const plain = text(await get(`/api/designs/${ID}/documents/build-sheet?format=html`));
    expect(plain).not.toContain('data-profile="hand-built"');
    expect(plain).not.toContain('Build quantity');
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet?format=html&quantity=5`))).toBe(plain);
  });

  it('the hub setting orders every design\'s sheet as built, and ?quantity= multiplies the kit', async () => {
    await docs.write(BRANDING_PATH, { processProfile: 'hand-built', src: 'test' });
    const answer = await get(`/api/designs/${ID}/documents/build-sheet?format=html&quantity=5`);
    expect(answer.status).toBe(200);
    const html = text(answer);
    expect(html).toContain('data-profile="hand-built"');
    expect(stages(html)[0]).toBe('Kit');
    expect(stages(html).at(-1)).toBe('Test');
    expect(html).toContain('for 5 units');
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet?format=html`))).toContain('for one unit');
  });

  it('a design that sets its own profile keeps it', async () => {
    await docs.write(BRANDING_PATH, { processProfile: 'hand-built', src: 'test' });
    await drawings.writeMeta(OWN, { processProfile: 'standard' });
    expect(text(await get(`/api/designs/${OWN}/documents/build-sheet?format=html`))).not.toContain('data-profile="hand-built"');
    expect(text(await get(`/api/designs/${ID}/documents/build-sheet?format=html`))).toContain('data-profile="hand-built"');
  });
});
