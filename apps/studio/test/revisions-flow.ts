/**
 * Revisions of library records over the API, one flow for both backends (`revisions.server.test.ts`,
 * `pg/revisions.server.test.ts`): save a revision, refuse an unchanged one, see a saved design
 * version built with it, change the record, save the next one under a new variant number, read one
 * in full, import a history, and list a module source's revisions beside the hub's.
 */

import { expect } from 'vitest';

import type { StudioUser } from '../server/me.ts';

export const OWNER: StudioUser = { name: 'Olive Owner', source: 'session', role: 'owner' };

export interface RevisionsFlowHooks {
  call: (method: string, path: string, body?: unknown, user?: StudioUser, headers?: Record<string, string>) => Promise<{ status: number; body: any; headers?: Record<string, string> }>;
}

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
const PATH = '/api/revisions/connectors/de9-female';

export async function runRevisionsFlow({ call }: RevisionsFlowHooks): Promise<void> {
  const none = await call('GET', PATH, undefined, OWNER);
  expect(none.status, JSON.stringify(none.body)).toBe(200);
  expect(none.body.revisions).toEqual([]);
  expect(none.body.current.rev).toBeUndefined();
  expect(none.body.whereUsed.unrecorded.map((u: any) => u.design)).toContain('de9-crossover');
  expect((await call('GET', '/api/revisions/designs/x', undefined, OWNER)).status).toBe(400);
  expect((await call('GET', '/api/revisions/connectors/no-such', undefined, OWNER)).status).toBe(404);

  // the first revision, with its art
  const first = await call('POST', PATH, { note: 'as first drawn', art: { view: 'mating-face', svg: SVG } }, OWNER);
  expect(first.status, JSON.stringify(first.body)).toBe(201);
  expect(first.body.revisions.map((r: any) => [r.rev, r.note, r.savedBy, r.hasArt])).toEqual([[1, 'as first drawn', 'Olive Owner', true]]);
  expect(first.body.current.rev).toBe(1);
  expect((await call('POST', PATH, { note: 'again' }, OWNER)).status).toBe(409);
  expect((await call('POST', PATH, { note: 'bad art', art: { view: 'x', svg: 'not svg' } }, OWNER)).status).toBe(400);

  // a saved version of a design that uses it is built with revision 1
  const version = await call('POST', '/api/designs/de9-crossover/versions', { note: 'first release' }, OWNER, { 'if-match': '*' });
  expect(version.status, JSON.stringify(version.body)).toBeLessThan(300);
  const used = await call('GET', PATH, undefined, OWNER);
  expect(used.body.whereUsed.byRev['1'].some((u: any) => u.design === 'de9-crossover' && typeof u.version === 'number')).toBe(true);

  // the record changes: it is no longer revision 1, the version still is
  const record = await call('GET', '/api/definitions/connectors/de9-female', undefined, OWNER);
  const relabelled = await call('PUT', '/api/definitions/connectors/de9-female', { ...record.body, label: `${record.body.label} (rev 2)` }, OWNER, { 'if-match': record.headers?.ETag ?? '' });
  expect(relabelled.status, JSON.stringify(relabelled.body)).toBe(200);
  const changed = await call('GET', PATH, undefined, OWNER);
  expect(changed.body.current.changedSince).toBe(1);
  expect(changed.body.whereUsed.unrecorded.some((u: any) => u.design === 'de9-crossover' && u.version === undefined)).toBe(true);
  expect(changed.body.whereUsed.byRev['1'].some((u: any) => u.design === 'de9-crossover')).toBe(true);

  // the next revision under the scheme's next variant number
  const next = await call('GET', `${PATH}/next-number`, undefined, OWNER);
  expect(next.status, JSON.stringify(next.body)).toBe(200);
  const second = await call('POST', PATH, { note: 'relabelled', renumber: true }, OWNER);
  expect(second.status, JSON.stringify(second.body)).toBe(201);
  expect(second.body.revisions.map((r: any) => r.rev)).toEqual([1, 2]);
  expect(second.body.revisions[1].partNumber).toBe(next.body.suggestion.pn);
  const stored = await call('GET', '/api/definitions/connectors/de9-female', undefined, OWNER);
  expect(stored.body.partNumber).toBe(next.body.suggestion.pn);

  // one revision in full
  const full = await call('GET', `${PATH}/1`, undefined, OWNER);
  expect(full.status).toBe(200);
  expect(full.body.record.id).toBe('de9-female');
  expect(full.body.art.svg).toBe(SVG);
  expect((await call('GET', `${PATH}/9`, undefined, OWNER)).status).toBe(404);

  // replacing a history is retired; outside revisions are appended, their names kept as source labels
  expect((await call('PUT', PATH, { kind: 'connectors', id: 'de9-female', revisions: [] }, OWNER)).status).toBe(410);
  expect((await call('POST', `${PATH}/import`, { revisions: [{ note: 'no record', savedAt: '2026-10-01T00:00:00.000Z' }] }, OWNER)).status).toBe(422);
  const imported = await call('POST', `${PATH}/import`, { revisions: [{ label: 'Rev6', note: 'from the share', savedAt: '2026-10-01T00:00:00.000Z', record: full.body.record }] }, OWNER);
  expect(imported.status, JSON.stringify(imported.body)).toBe(201);
  expect(imported.body.revisions.map((r: any) => [r.rev, r.label])).toEqual([[1, 'Rev 1-dev.1'], [2, 'Rev 1-dev.2'], [3, 'Rev6']]);

  // release is an explicit step with the design versions' rules: If-Match, never twice, never behind a newer release
  const three = imported.body.revisions[2];
  expect((await call('POST', `${PATH}/3/release`, {}, OWNER)).status).toBe(428);
  const released = await call('POST', `${PATH}/3/release`, { comment: 'as built' }, OWNER, { 'if-match': three.tag });
  expect(released.status, JSON.stringify(released.body)).toBe(200);
  expect(released.body.revisions[2]).toMatchObject({ label: 'Rev6', released: true, state: 'released' });
  expect(released.body.releasedRev).toBe(3);
  expect((await call('POST', `${PATH}/3/release`, {}, OWNER, { 'if-match': released.body.revisions[2].tag })).status).toBe(409);
  expect((await call('POST', `${PATH}/1/target`, {}, OWNER)).status).toBe(409);
  // after it the record counts on in the source's spelling
  const after = await call('POST', PATH, { note: 'after the share', force: true }, OWNER);
  expect(after.body.revisions[3].label).toBe('Rev7-dev.1');
  const marked = await call('POST', `${PATH}/4/target`, {}, OWNER);
  expect(marked.status, JSON.stringify(marked.body)).toBe(200);
  expect(marked.body.revisions[3]).toMatchObject({ label: 'Rev7-PT1', state: 'target' });
  const four = await call('POST', `${PATH}/4/release`, {}, OWNER, { 'if-match': marked.body.revisions[3].tag });
  expect(four.body.revisions.map((r: any) => [r.label, r.state])).toEqual([['Rev 1-dev.1', 'saved'], ['Rev 1-dev.2', 'saved'], ['Rev6', 'superseded'], ['Rev7', 'released']]);
  // a released revision never changes, not through the document routes either
  const doc = await call('PUT', '/api/docs/data/revisions/connectors/de9-female/4.json', { ...(await call('GET', `${PATH}/4`, undefined, OWNER)).body, note: 'rewritten' }, OWNER);
  expect(doc.status).toBeGreaterThanOrEqual(400);
}
