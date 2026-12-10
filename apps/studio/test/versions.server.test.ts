/**
 * Design versions over the workbench API: save, list,
 * unlock with a reason, edit + re-lock, branch (the displaced working copy is
 * kept), restore, delete/rename rules — memory stores, no disk; plus the file
 * store's bytes against a temp directory.
 */

import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { dataPath, loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, DesignVersionFile } from '@wirehub/model';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { handleWorkbenchRequest, type ApiRequest, type WorkbenchDeps } from '../server/api.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { memoryDrawingStore } from '../server/drawings.ts';
import { fileVersionStore, memoryVersionStore, type VersionListing } from '../server/versions.ts';
import { withLoadedVersion } from './loaded-version.ts';
import { ENGINEERING_PATH } from '../server/settings.ts';
import { memoryDocStore } from '../server/storage/doc-store.ts';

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
let clock = 0;

beforeEach(async () => {
  clock = 0;
  const drawings = memoryDrawingStore();
  drawings.writeMeta(ID, { revision: '1', title: 'DE-9 crossover lead' });
  deps = {
    designs: memoryDesigns([loadDesign(ID)]),
    loadDb: () => db,
    drawings,
    versions: memoryVersionStore(),
    now: () => `2026-09-25T10:00:0${clock++}.000Z`,
    localUser: { name: 'Owner', source: 'local' },
  };
});

async function call(method: string, path: string, body?: unknown, user?: string): Promise<{ status: number; body: any }> {
  const request: ApiRequest = { method, path, ...(body === undefined ? {} : { body }), ...(user === undefined ? {} : { user: { name: user, source: 'session' } }) };
  return await handleWorkbenchRequest(await withLoadedVersion(request, deps), deps) as { status: number; body: any };
}

const base = `/api/designs/${ID}/versions`;

describe('save version', () => {
  it('takes the drawing revision first, then counts up; a missing note says what changed', async () => {
    const first = await call('POST', base, { note: 'first release' });
    expect(first.status).toBe(201);
    expect(first.body.version).toMatchObject({ rev: 1, savedBy: 'Owner', note: 'first release', locked: true });
    expect(first.body.working).toMatchObject({ basedOnRev: 1, unreleased: false, nextRev: 2 });
    // nothing new to release
    expect((await call('POST', base, { note: 'again' })).status).toBe(409);
    const edited = { ...loadDesign(ID), label: 'changed' };
    deps.designs.write(ID, edited);
    expect(((await call('GET', base)).body as VersionListing).working.unreleased).toBe(true);
    const second = await call('POST', base, { note: ' ' });
    expect(second.body.version).toMatchObject({ rev: 2, basedOnRev: 1, note: 'label changed' });
    // the drawing's revision is its own: saving never rewrites it
    expect((await deps.drawings?.read(ID))?.meta.revision).toBe('1');
    const file = (await call('GET', `${base}/1`)).body as DesignVersionFile;
    expect(file.design.label).toBe(loadDesign(ID).label);
    expect(file.definitions.connectors.length).toBeGreaterThan(0);
  });

  it('carries a sub-assembly\'s kind into the released version file', async () => {
    deps.designs.write(ID, { ...loadDesign(ID), kind: 'subassembly' });
    expect((await call('POST', base, { note: 'partial' })).status).toBe(201);
    const file = (await call('GET', `${base}/1`)).body as DesignVersionFile;
    expect(file.design.kind).toBe('subassembly');
  });

  it('releases as a recorded step; a released version never changes', async () => {
    await call('POST', base, { note: 'first release' });
    // saved is not released: no released revision, the label belongs to the next release
    let listing = (await call('GET', base)).body as VersionListing;
    expect(listing.revisions[0]).toMatchObject({ rev: 1, released: false, label: 'Rev 1-dev.1' });
    expect(listing.working.releasedRev).toBeUndefined();
    const released = await call('POST', `${base}/1/release`, { comment: 'first batch' }, 'Alex');
    expect(released.status).toBe(200);
    expect(released.body.version).toMatchObject({ rev: 1, released: true, label: 'Rev 1', release: { by: 'Alex', label: 'Rev 1' } });
    expect(released.body.working).toMatchObject({ releasedRev: 1, releasedLabel: 'Rev 1' });
    expect((await call('POST', `${base}/1/unlock`, { reason: 'typo' })).status).toBe(409);
    expect((await call('POST', `${base}/1/release`, {}, 'Alex')).status).toBe(409);
    // the next one: a plain save, then a working target
    deps.designs.write(ID, { ...loadDesign(ID), label: 'changed' });
    await call('POST', base, { note: 'second' });
    expect((await call('POST', `${base}/2/target`, {})).body.version).toMatchObject({ label: 'Rev 2-PT1', released: false });
    listing = (await call('GET', base)).body as VersionListing;
    expect(listing.revisions.map((r) => r.label)).toEqual(['Rev 1', 'Rev 2-PT1']);
  });

  it('a changed record the design uses is a change: Save is allowed and its note names it', async () => {
    await call('POST', base, { note: 'first release' });
    const frozen = ((await call('GET', `${base}/1`)).body as DesignVersionFile).definitions.connectors[0]!;
    deps.loadDb = () => ({ ...db, connectors: db.connectors.map((c) => (c.id === frozen.id ? { ...c, label: 'Synthetic relabelled' } : c)) });
    const listing = (await call('GET', base)).body as VersionListing;
    expect(listing.working).toMatchObject({ unreleased: true, inputsChanged: ['Synthetic relabelled'] });
    const second = await call('POST', base, {});
    expect(second.status).toBe(201);
    expect(second.body.version).toMatchObject({ rev: 2, note: 'Changed Synthetic relabelled' });
    expect(second.body.working).toMatchObject({ unreleased: false });
  });

  it('the cable list carries the rev and the unreleased chip', async () => {
    await call('POST', base, { note: 'first release' });
    const row = ((await call('GET', '/api/designs')).body.designs as { id: string; rev?: number; unreleased?: boolean }[]).find((d) => d.id === ID);
    expect(row).toMatchObject({ rev: 1, unreleased: false });
  });
});

describe('locking', () => {
  it('a locked version refuses edits; unlock needs a reason; edit re-locks with history', async () => {
    await call('POST', base, { note: 'first release' });
    const design = { ...loadDesign(ID), notes: ['a note'] };
    expect((await call('PUT', `${base}/1`, { design })).status).toBe(409);
    expect((await call('POST', `${base}/1/unlock`, { reason: '' })).status).toBe(400);
    expect((await call('POST', `${base}/1/unlock`, { reason: 'typo on the sheet' }, 'Alex')).status).toBe(200);
    expect((await call('POST', `${base}/1/unlock`, { reason: 'again' })).status).toBe(409);
    const edited = await call('PUT', `${base}/1`, { design }, 'Alex');
    expect(edited.status).toBe(200);
    const file = edited.body as DesignVersionFile;
    expect(file.unlocked).toBeUndefined();
    expect(file.history.map((h) => [h.action, h.by])).toEqual([
      ['save', 'Owner'],
      ['unlock', 'Alex'],
      ['edit', 'Alex'],
    ]);
    expect(file.history[2]).toMatchObject({ note: 'typo on the sheet', changes: ['~ notes'] });
  });

  it('lock without an edit is recorded', async () => {
    await call('POST', base, { note: 'first release' });
    await call('POST', `${base}/1/unlock`, { reason: 'look' });
    const file = (await call('POST', `${base}/1/lock`)).body as DesignVersionFile;
    expect(file.history.map((h) => h.action)).toEqual(['save', 'unlock', 'relock']);
    expect((await call('POST', `${base}/1/lock`)).status).toBe(409);
  });
});

describe('new version from an old one', () => {
  it('replaces the working copy, keeps the displaced one as a draft, never touches the versions', async () => {
    await call('POST', base, { note: 'first release' });
    deps.designs.write(ID, { ...loadDesign(ID), label: 'rev 2 label' });
    await call('POST', base, { note: 'second' });
    deps.designs.write(ID, { ...loadDesign(ID), label: 'work in progress' });
    const before = JSON.stringify((await call('GET', `${base}/2`)).body);
    expect((await call('POST', `${base}/1/branch`, {})).status).toBe(400);
    const branched = await call('POST', `${base}/1/branch`, { confirm: 1 });
    expect(branched.status).toBe(200);
    expect(branched.body.keptDraft).toBe(1);
    expect((await deps.designs.read(ID))?.label).toBe(loadDesign(ID).label);
    expect(branched.body.working).toMatchObject({ basedOnRev: 1, unreleased: false, nextRev: 3 });
    expect(JSON.stringify((await call('GET', `${base}/2`)).body)).toBe(before);
    expect(branched.body.drafts).toMatchObject([{ n: 1, basedOnRev: 2 }]);

    const restored = await call('POST', `${base}/drafts/1/restore`, { confirm: 1 });
    expect(restored.status).toBe(200);
    expect((await deps.designs.read(ID))?.label).toBe('work in progress');
    expect(restored.body.working).toMatchObject({ basedOnRev: 2, unreleased: true });
    // the copy it displaced (identical to Rev 1) … was different from the draft, so it is kept
    expect(restored.body.drafts.map((d: { n: number }) => d.n)).toEqual([2]);
  });
});

describe('design lifecycle', () => {
  it('a design with saved versions cannot be deleted; rename moves its versions', async () => {
    await call('POST', base, { note: 'first release' });
    expect((await call('DELETE', `/api/designs/${ID}`, { confirm: ID })).status).toBe(409);
    expect((await call('POST', `/api/designs/${ID}/rename`, { newId: 'de9-crossover-renamed' })).status).toBe(200);
    const moved = (await call('GET', '/api/designs/de9-crossover-renamed/versions/1')).body as DesignVersionFile;
    expect(moved.designId).toBe('de9-crossover-renamed');
    expect(moved.design.id).toBe('de9-crossover-renamed');
  });

  it('refuses paths and numbers that are not ids', async () => {
    expect((await call('GET', '/api/designs/..%2Fx/versions')).status).toBe(400);
    expect((await call('GET', `${base}/abc`)).status).toBe(400);
    expect((await call('GET', `${base}/7`)).status).toBe(404);
  });
});

describe('the file store', () => {
  let dir: string;
  afterEach(async () => rmSync(dir, { recursive: true, force: true }));

  it('writes deterministic files, the working pointer and drafts', async () => {
    dir = mkdtempSync(join(tmpdir(), 'versions-'));
    const store = fileVersionStore((id) => join(dir, id), undefined);
    deps.versions = store;
    await call('POST', base, { note: 'first release' });
    const text = readFileSync(join(dir, ID, '1.json'), 'utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ format: 'wirehub/design-version@3', rev: 1 });
    expect(readFileSync(join(dir, ID, 'working.json'), 'utf8')).toBe('{\n  "basedOnRev": 1\n}\n');
    expect(store.revisions(ID)).toEqual([1]);
  });

});

describe('release approvals (cs-5k1.11)', () => {
  const base = `/api/designs/${ID}/versions`;
  const as = async (role: 'owner' | 'editor' | 'viewer', method: string, path: string, body?: unknown) => {
    const request: ApiRequest = { method, path, ...(body === undefined ? {} : { body }), user: { name: `${role}-person`, source: 'session', role } };
    return (await handleWorkbenchRequest(await withLoadedVersion(request, deps), deps)) as { status: number; body: any };
  };
  const turnOn = async (roles?: string[]) => {
    await deps.docs!.write(ENGINEERING_PATH, { approvals: { enabled: true, ...(roles === undefined ? {} : { approverRoles: roles }) }, src: 'test' });
  };

  beforeEach(() => {
    deps.docs = memoryDocStore();
  });

  it('is off until the hub turns it on', async () => {
    await call('POST', base, { note: 'first' });
    const refused = await as('owner', 'POST', `${base}/1/submit`, { comment: 'please' });
    expect(refused.status).toBe(409);
    expect((await call('GET', base)).body.working.approvals).toBeUndefined();
  });

  it('submits, approves with a comment, records the trail, and names the released revision', async () => {
    await turnOn();
    await call('POST', base, { note: 'first' });
    expect((await as('editor', 'POST', `${base}/1/submit`, {})).status).toBe(400); // a comment is required
    expect((await as('viewer', 'POST', `${base}/1/submit`, { comment: 'x' })).status).toBe(403);
    expect((await as('owner', 'POST', `${base}/1/approve`, { comment: 'ok' })).status).toBe(409); // not submitted yet
    const sub = await as('editor', 'POST', `${base}/1/submit`, { comment: 'check pin 3' });
    expect(sub.status).toBe(200);
    expect(sub.body.version.approval).toMatchObject({ state: 'submitted', by: 'editor-person', comment: 'check pin 3' });
    expect(sub.body.working.releasedRev).toBeUndefined();
    expect((await as('editor', 'POST', `${base}/1/approve`, { comment: 'ok' })).status).toBe(403); // owners only by default
    expect((await as('owner', 'POST', `${base}/1/approve`, {})).status).toBe(400);
    const ok = await as('owner', 'POST', `${base}/1/approve`, { comment: 'checked against the drawing' });
    expect(ok.status).toBe(200);
    expect(ok.body.version.approval).toMatchObject({ state: 'approved', by: 'owner-person', submittedBy: 'editor-person' });
    expect(ok.body.working).toMatchObject({ approvals: true, releasedRev: 1 });
    const file = (await call('GET', `${base}/1`)).body as DesignVersionFile;
    expect(file.history.map((h) => h.action)).toEqual(['save', 'submit', 'approve']);
    expect((await as('owner', 'POST', `${base}/1/submit`, { comment: 'again' })).status).toBe(409);
  });

  it('a rejected version can be resubmitted; an approved one is released and stays as it is; editors may approve when allowed', async () => {
    await turnOn(['owner', 'editor']);
    await call('POST', base, { note: 'first' });
    await as('owner', 'POST', `${base}/1/submit`, { comment: 'go' });
    const rej = await as('editor', 'POST', `${base}/1/reject`, { comment: 'wrong pin' });
    expect(rej.body.version.approval.state).toBe('rejected');
    expect((await as('owner', 'POST', `${base}/1/submit`, { comment: 'fixed' })).status).toBe(200);
    expect((await as('editor', 'POST', `${base}/1/approve`, { comment: 'good' })).body.version.approval.state).toBe('approved');
    expect((await call('POST', `${base}/1/unlock`, { reason: 'typo' })).status).toBe(409);
    const listing = (await call('GET', base)).body as VersionListing;
    expect(listing.revisions[0]).toMatchObject({ released: true, label: 'Rev 1' });
    expect(listing.working.releasedRev).toBe(1);
  });

  it('whoever submitted a version does not approve it, unless the hub allows it', async () => {
    await turnOn();
    await call('POST', base, { note: 'first' });
    await as('owner', 'POST', `${base}/1/submit`, { comment: 'go' });
    expect((await as('owner', 'POST', `${base}/1/approve`, { comment: 'ok' })).status).toBe(403);
    await deps.docs!.write(ENGINEERING_PATH, { approvals: { enabled: true, selfApproval: true }, src: 'test' });
    expect((await as('owner', 'POST', `${base}/1/approve`, { comment: 'ok' })).status).toBe(200);
  });

  it('documents of a version say it is approved by whom, and an unapproved one is marked', async () => {
    await turnOn();
    await call('POST', base, { note: 'first' });
    const sheet = async () => (await call('GET', `/api/designs/${ID}/documents/build-sheet?rev=1&format=html`)) as { status: number; bytes?: Uint8Array };
    const text = async () => new TextDecoder().decode((await sheet()).bytes);
    let html = await text();
    expect(html).toContain('UNAPPROVED');
    expect(html).toContain('not approved');
    await as('editor', 'POST', `${base}/1/submit`, { comment: 'go' });
    await as('owner', 'POST', `${base}/1/approve`, { comment: 'ok' });
    html = await text();
    expect(html).toContain('approved by owner-person');
    expect(html).not.toContain('UNAPPROVED');
    expect((await call('GET', `/api/designs/${ID}/documents/build-sheet?rev=released&format=html`)).status).toBe(200);
  });
});

describe('captured engineering facts', () => {
  const exported = async (name: string, rev?: number): Promise<string> => {
    const res = (await call('GET', `/api/designs/${ID}/exports/${name}${rev === undefined ? '' : `?rev=${rev}`}`)) as { status: number; bytes?: Uint8Array };
    expect(res.status).toBe(200);
    return new TextDecoder().decode(res.bytes);
  };

  it('Rev 1 processes.json stays as saved after the live vocabulary changes; the working copy follows', async () => {
    const shells = { id: 'synthetic-backshell-fit', label: 'Backshell fit', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'shell'] as [{ path: string }, string] } }], src: 'synthetic example' };
    deps.loadDb = () => ({ ...db, processes: [shells] });
    expect((await call('POST', base, { note: 'first' })).status).toBe(201);
    const rev1 = await exported('processes.json', 1);
    expect(JSON.parse(rev1)).toMatchObject({
      format: 'wirehub.processes',
      design: { id: ID, rev: 1 },
      vocabulary: 'captured',
      processes: [{ id: 'synthetic-backshell-fit', label: 'Backshell fit', known: true, source: 'derived', derived: { matches: [{ each: 'mechanical', subject: 'm1' }, { each: 'mechanical', subject: 'm3' }], more: 0 } }],
    });
    // the live process is renamed and now derives from boots only (none here)
    deps.loadDb = () => ({ ...db, processes: [{ ...shells, label: 'Renamed', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'boot'] as [{ path: string }, string] } }] }] });
    expect(await exported('processes.json', 1)).toBe(rev1);
    expect(JSON.parse(await exported('processes.json'))).toMatchObject({ vocabulary: 'live', processes: [] });
  });

  it('a version lists the processes it captured as inputs, against today\'s vocabulary', async () => {
    const shells = { id: 'synthetic-backshell-fit', label: 'Backshell fit', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'shell'] as [{ path: string }, string] } }], src: 'synthetic example' };
    const unused = { id: 'synthetic-overmold', label: 'Overmold', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'boot'] as [{ path: string }, string] } }], src: 'synthetic example' };
    const processInputs = async () => {
      const out = (await call('GET', `${base}/1/inputs`)).body as { inputs: { kind: string; id: string; label?: string; state: string; changed?: string[]; fields?: string[] }[]; stale: number };
      return out.inputs.filter((i) => i.kind === 'processes');
    };
    deps.loadDb = () => ({ ...db, processes: [shells, unused] });
    expect((await call('POST', base, { note: 'first' })).status).toBe(201);
    // only the process the design needs is an input
    expect(await processInputs()).toEqual([expect.objectContaining({ id: 'synthetic-backshell-fit', label: 'Backshell fit', state: 'same' })]);
    deps.loadDb = () => ({ ...db, processes: [{ ...shells, label: 'Backshell fit and torque' }, unused] });
    expect(await processInputs()).toEqual([expect.objectContaining({ state: 'changed', changed: ['record'], fields: ['label'] })]);
    // switched off or removed: gone from the vocabulary; the version keeps its copy
    deps.loadDb = () => ({ ...db, processes: [{ ...shells, enabled: false }, unused] });
    expect(await processInputs()).toEqual([expect.objectContaining({ state: 'gone' })]);
    deps.loadDb = () => ({ ...db, processes: [unused] });
    expect(await processInputs()).toEqual([expect.objectContaining({ state: 'gone' })]);
  });

  it('a required-process vocabulary change the design is affected by marks the working copy inputs changed', async () => {
    const shells = { id: 'synthetic-backshell-fit', label: 'Backshell fit', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'shell'] as [{ path: string }, string] } }], src: 'synthetic example' };
    const unused = { id: 'synthetic-overmold', label: 'Overmold', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'boot'] as [{ path: string }, string] } }], src: 'synthetic example' };
    const working = async () => ((await call('GET', base)).body as VersionListing).working;
    deps.loadDb = () => ({ ...db, processes: [shells, unused] });
    expect((await call('POST', base, { note: 'first' })).status).toBe(201);
    expect(await working()).toMatchObject({ unreleased: false });
    expect((await working()).inputsChanged).toBeUndefined();
    // a process the design does not need changes: not an input
    deps.loadDb = () => ({ ...db, processes: [shells, { ...unused, label: 'Overmold (2-shot)' }] });
    expect(await working()).toMatchObject({ unreleased: false });
    // the entry it captured is edited
    deps.loadDb = () => ({ ...db, processes: [{ ...shells, label: 'Backshell fit and torque' }, unused] });
    expect(await working()).toMatchObject({ unreleased: true, inputsChanged: ['Backshell fit and torque'] });
    // switched off: the captured one is gone (named as it was saved)
    deps.loadDb = () => ({ ...db, processes: [{ ...shells, enabled: false }, unused] });
    expect(await working()).toMatchObject({ unreleased: true, inputsChanged: ['Backshell fit'] });
    // a new process the design now matches
    const fitted = { id: 'synthetic-shell-check', label: 'Shell check', derive: [{ each: 'mechanical' as const, where: { eq: [{ path: 'kind' }, 'shell'] as [{ path: string }, string] } }], src: 'synthetic example' };
    deps.loadDb = () => ({ ...db, processes: [shells, unused, fitted] });
    expect(await working()).toMatchObject({ unreleased: true, inputsChanged: ['Shell check'] });
    // saving captures it; the copy is current again
    const second = await call('POST', base, {});
    expect(second.status).toBe(201);
    expect(second.body.version).toMatchObject({ rev: 2, note: 'Changed Shell check' });
    expect(((await call('GET', `${base}/2`)).body as DesignVersionFile).definitions.processes?.map((p) => p.id)).toEqual(['synthetic-backshell-fit', 'synthetic-shell-check']);
    expect(await working()).toMatchObject({ unreleased: false });
  });

  it('Rev 1 mass.json stays as saved after a live record mass changes; the working copy follows', async () => {
    const weighed = (g: number) => ({ ...db, mechanicals: (db.mechanicals ?? []).map((m) => ({ ...m, mass: { g } })) });
    deps.loadDb = () => weighed(2);
    expect((await call('POST', base, { note: 'first' })).status).toBe(201);
    const rev1 = await exported('mass.json', 1);
    expect(JSON.parse(rev1)).toMatchObject({ format: 'wirehub.mass', design: { id: ID, rev: 1 } });
    deps.loadDb = () => weighed(5);
    expect(await exported('mass.json', 1)).toBe(rev1);
    expect(JSON.parse(await exported('mass.json')).total).not.toEqual(JSON.parse(rev1).total);
  });
});
