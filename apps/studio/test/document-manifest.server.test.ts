/**
 * The released document manifest (`docs/document-manifest.md`): every hash is the hash of the
 * bytes its URL returns, a revision's renders are kept (no re-render, untouched by a newer
 * revision or live edits), approving moves the keys, an unlocked revision has no manifest, and
 * `released` resolves to a number. Memory stores and a memory document cache.
 */

import { createHash } from 'node:crypto';

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { beforeEach, describe, expect, it } from 'vitest';

import { routeWorkbenchRequest, type ApiResponse, type WorkbenchDeps } from '../server/api.ts';
import { memoryDocumentCache } from '../server/document-cache.ts';
import type { DocumentManifest } from '../server/document-manifest.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { ENGINEERING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';
import { memoryVersionStore } from '../server/versions.ts';
import { withLoadedVersion } from './loaded-version.ts';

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
let clock = 0;

beforeEach(() => {
  clock = 0;
  cache = memoryDocumentCache();
  const drawings = memoryDrawingStore();
  drawings.writeMeta(ID, { revision: '1', title: 'DE-9 crossover lead' });
  deps = {
    designs: memoryDesigns([loadDesign(ID)]),
    loadDb: () => db,
    drawings,
    docs: memoryDocStore(),
    versions: memoryVersionStore(),
    documentCache: cache,
    now: () => `2026-09-25T10:00:0${clock++}.000Z`,
    localUser: { name: 'Owner', source: 'local' },
  };
});

// a version save / approval quotes what it loaded, as the editor does
const call = async (method: string, path: string, body?: unknown): Promise<ApiResponse> => routeWorkbenchRequest(await withLoadedVersion({ method, path, ...(body === undefined ? {} : { body }) }, deps), deps);
const manifest = async (rev: string | number): Promise<DocumentManifest> => {
  const answer = await call('GET', `/api/designs/${ID}/versions/${rev}/documents`);
  expect(answer.status).toBe(200);
  return answer.body as DocumentManifest;
};
const hashes = (m: DocumentManifest): Record<string, string> => Object.fromEntries(m.documents.map((d) => [d.name, d.sha256]));
const keys = (m: DocumentManifest): Record<string, string> => Object.fromEntries(m.documents.map((d) => [d.name, d.renderKey]));

describe('released document manifest', () => {
  it('hashes the bytes each URL returns; a second call renders nothing; a newer revision and live edits leave it alone', async () => {
    expect((await call('POST', `/api/designs/${ID}/versions`, { note: 'first' })).status).toBe(201);
    expect((await call('GET', `/api/designs/${ID}/versions/released/documents`)).status).toBe(404);
    expect((await call('POST', `/api/designs/${ID}/versions/1/release`, {})).status).toBe(200);
    const first = await manifest('released');
    expect(first.rev).toBe(1);
    expect(first.released).toBe(true);
    expect(first.unavailable).toEqual([]);
    expect(first.documents.map((d) => d.name)).toContain('documents/drawing.pdf');
    expect(first.documents.map((d) => d.name)).toContain('exports/bom.csv');
    for (const doc of first.documents) {
      const got = await call('GET', doc.url);
      expect(got.status).toBe(200);
      expect(createHash('sha256').update(got.bytes as Uint8Array).digest('hex'), doc.name).toBe(doc.sha256);
      expect(got.headers?.['ETag']).toBe(`"sha256:${doc.sha256}"`);
      // a drawing's caveats are kept with its render, for agents; nothing else carries them
      if (doc.kind === 'drawing') expect(got.headers?.['X-WireHub-Drawing-Caveats'], doc.name).toBe(String(doc.caveats?.length));
      else expect(doc.caveats, doc.name).toBeUndefined();
    }
    const puts = cache.puts;
    expect(puts).toBe(first.documents.length);
    // the caveats' text, for agents: a revision's are its stored render's (no new render), the working copy's derived now
    const listed = await call('GET', `/api/designs/${ID}/documents/drawing/caveats?rev=1`);
    expect((listed.body as { caveats: string[] }).caveats).toEqual(first.documents.find((d) => d.name === 'documents/drawing.svg')?.caveats);
    expect(cache.puts).toBe(puts);
    expect((await call('GET', `/api/designs/${ID}/documents/drawing/caveats`)).body).toMatchObject({ rev: 'working', caveats: expect.any(Array) });
    expect((await manifest(1)).packageHash).toBe(first.packageHash);
    expect(cache.puts).toBe(puts);

    // a live edit, Rev 2 saved and released, the library changed under it
    deps.designs.write(ID, { ...loadDesign(ID), label: 'changed after Rev 1' });
    expect((await call('POST', `/api/designs/${ID}/versions`, { note: 'second' })).status).toBe(201);
    expect((await call('POST', `/api/designs/${ID}/versions/2/release`, {})).status).toBe(200);
    deps.loadDb = () => ({ ...db, wires: [] });
    const again = await manifest(1);
    expect(hashes(again)).toEqual(hashes(first));
    expect(keys(again)).toEqual(keys(first));
    const caveats = (m: DocumentManifest) => m.documents.filter((d) => d.kind === 'drawing').map((d) => d.caveats);
    expect(caveats(again)).toEqual(caveats(first));
    expect(again.packageHash).toBe(first.packageHash);
    expect(again.released).toBe(false);
    expect(cache.puts).toBe(puts);
  });

  it('approving moves the keys and the printed hashes; released resolves to the approved number; an approved revision cannot be unlocked', async () => {
    await deps.docs!.write(ENGINEERING_PATH, { approvals: { enabled: true }, src: 'test' });
    expect((await call('POST', `/api/designs/${ID}/versions`, { note: 'first' })).status).toBe(201);
    expect((await call('GET', `/api/designs/${ID}/versions/released/documents`)).status).toBe(404);
    const draft = await manifest(1);
    expect(draft.released).toBe(false);
    expect((await call('POST', `/api/designs/${ID}/versions/1/submit`, { comment: 'check it' })).status).toBe(200);
    expect((await call('POST', `/api/designs/${ID}/versions/1/approve`, { comment: 'checked' })).status).toBe(200);
    const approved = await manifest('released');
    expect(approved.rev).toBe(1);
    expect(approved.released).toBe(true);
    expect(approved.approval).toMatchObject({ state: 'approved', by: 'Owner' });
    for (const doc of approved.documents) expect(doc.renderKey).not.toBe(keys(draft)[doc.name]);
    expect(hashes(approved)['documents/drawing.svg']).not.toBe(hashes(draft)['documents/drawing.svg']);
    expect(approved.packageHash).not.toBe(draft.packageHash);

    expect((await call('POST', `/api/designs/${ID}/versions/1/unlock`, { reason: 'fix a note' })).status).toBe(409);
  });

  it('a saved revision prints the drawing details frozen with it; editing them afterwards needs a new version', async () => {
    delete deps.documentCache; // every request renders: nothing cached can hide the answer
    expect((await call('POST', `/api/designs/${ID}/versions`, { note: 'first' })).status).toBe(201);
    deps.drawings!.writeMeta(ID, { revision: '1', title: 'Retitled for Rev 2' });
    const drawing = await call('GET', `/api/designs/${ID}/documents/drawing?format=svg&rev=1`);
    const svg = new TextDecoder().decode(drawing.bytes);
    expect(svg).toContain('DE-9 crossover lead');
    expect(svg).not.toContain('Retitled for Rev 2');
    expect(drawing.headers?.['X-WireHub-Drawing-Details']).toBe('frozen');
    expect((await manifest(1)).drawingDetails).toBe('frozen');
    // the edited details are a change the next version captures
    expect((await call('POST', `/api/designs/${ID}/versions`, {})).status).toBe(201);
    const second = await call('GET', `/api/designs/${ID}/documents/drawing?format=svg&rev=2`);
    expect(new TextDecoder().decode(second.bytes)).toContain('Retitled for Rev 2');

    // a version saved before details were frozen prints today's and says so
    const legacy = (await deps.versions!.read(ID, 1))!;
    delete legacy.drawing;
    await deps.versions!.write(legacy);
    const old = await manifest(1);
    expect(old.drawingDetails).toBe('live');
    expect(old.drawingNote).toMatch(/not frozen/);
  });
});
