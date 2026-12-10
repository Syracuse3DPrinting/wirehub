/**
 * What a change record needs to know about an affected item, read through the existing routes
 * (`/api/designs/:id/versions`, `/api/revisions/:kind/:id`) so labels, the released rule and where
 * used are exactly what the record's own pages show.
 */

import { createHash } from 'node:crypto';

import { stableJson } from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from '../api.ts';
import { parseRecordKey } from './types.ts';

export type Route = (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>;

export interface RevisionFact {
  rev: number;
  label: string;
  released: boolean;
  state?: 'saved' | 'target' | 'released' | 'superseded';
  /** the change order that released it */
  changeOrder?: string;
  savedAt?: string;
  note?: string;
  /** an approval step is waiting */
  submitted?: { by: string; at: string; comment?: string };
}

export interface ItemFacts {
  record: string;
  type: 'design' | 'definition';
  /** the list kind (`connectors` …) or `designs` */
  kind: string;
  id: string;
  label: string;
  partNumber?: string;
  revisions: RevisionFact[];
  releasedRev?: number;
  /** the record no longer exists */
  missing?: true;
}

const stateOf = (released: boolean, later: boolean, target: boolean): RevisionFact['state'] => (released ? (later ? 'superseded' : 'released') : target ? 'target' : 'saved');

interface Summary { rev: number; label?: string; released?: boolean; state?: RevisionFact['state']; target?: unknown; savedAt?: string; note?: string; release?: { changeOrder?: string }; approval?: { state?: string; by?: string; at?: string; comment?: string } }

function facts(summaries: readonly Summary[]): RevisionFact[] {
  return summaries.map((s) => {
    const later = summaries.some((o) => o.rev > s.rev && o.released === true);
    return {
      rev: s.rev,
      label: s.label ?? `Rev ${s.rev}`,
      released: s.released === true,
      state: s.state ?? stateOf(s.released === true, later, s.target !== undefined),
      ...(s.release?.changeOrder === undefined ? {} : { changeOrder: s.release.changeOrder }),
      ...(s.savedAt === undefined ? {} : { savedAt: s.savedAt }),
      ...(s.note === undefined || s.note === '' ? {} : { note: s.note }),
      ...(s.approval?.state === 'submitted' && s.released !== true ? { submitted: { by: s.approval.by ?? '', at: s.approval.at ?? '', ...(s.approval.comment === undefined ? {} : { comment: s.approval.comment }) } } : {}),
    };
  });
}

const get = (route: Route, deps: WorkbenchDeps, path: string, user?: ApiRequest['user']): Promise<ApiResponse> => route({ method: 'GET', path, ...(user === undefined ? {} : { user }) }, deps);

/** The facts of one affected item; `undefined` for a key that names no kind of record with revisions. */
export async function itemFacts(deps: WorkbenchDeps, route: Route, record: string): Promise<ItemFacts | undefined> {
  const key = parseRecordKey(record);
  if (key === undefined) return undefined;
  if (key.type === 'design') {
    const design = await deps.designs.read(key.id);
    if (design === undefined) return { record, type: 'design', kind: 'designs', id: key.id, label: key.id, revisions: [], missing: true };
    const answer = await get(route, deps, `/api/designs/${encodeURIComponent(key.id)}/versions`);
    const summaries = answer.status === 200 ? ((answer.body as { revisions?: Summary[] }).revisions ?? []) : [];
    const revisions = facts(summaries);
    const releasedRev = revisions.filter((r) => r.released).at(-1)?.rev;
    return { record, type: 'design', kind: 'designs', id: key.id, label: design.label, ...(design.productRef === undefined || design.productRef === '' ? {} : { partNumber: design.productRef }), revisions, ...(releasedRev === undefined ? {} : { releasedRev }) };
  }
  const answer = await get(route, deps, `/api/revisions/${encodeURIComponent(key.kind)}/${encodeURIComponent(key.id)}`);
  if (answer.status !== 200) return { record, type: 'definition', kind: key.kind, id: key.id, label: key.id, revisions: [], missing: true };
  const body = answer.body as { label?: string; current?: { partNumber?: string; gone?: boolean }; revisions?: Summary[]; releasedRev?: number };
  return {
    record, type: 'definition', kind: key.kind, id: key.id, label: body.label ?? key.id,
    ...(body.current?.partNumber === undefined ? {} : { partNumber: body.current.partNumber }),
    revisions: facts(body.revisions ?? []),
    ...(body.releasedRev === undefined ? {} : { releasedRev: body.releasedRev }),
    ...(body.current?.gone === true ? { missing: true as const } : {}),
  };
}

export const contentHash = (value: unknown): string => createHash('sha256').update(stableJson(value ?? null), 'utf8').digest('hex').slice(0, 40);

/** One saved revision of an item: its content tag (what a release quotes) and the hash of what it holds. */
export async function revisionContent(deps: WorkbenchDeps, route: Route, record: string, rev: number): Promise<{ tag: string; hash: string } | undefined> {
  const key = parseRecordKey(record);
  if (key === undefined) return undefined;
  const path = key.type === 'design'
    ? `/api/designs/${encodeURIComponent(key.id)}/versions/${rev}`
    : `/api/revisions/${encodeURIComponent(key.kind)}/${encodeURIComponent(key.id)}/${rev}`;
  const answer = await get(route, deps, path);
  if (answer.status !== 200) return undefined;
  const body = answer.body as { design?: unknown; record?: unknown };
  const tag = answer.headers?.['ETag'] ?? '';
  return { tag, hash: contentHash(key.type === 'design' ? body.design : body.record) };
}

/** The path of an item revision's release step. */
export function releasePath(record: string, rev: number): string | undefined {
  const key = parseRecordKey(record);
  if (key === undefined) return undefined;
  return key.type === 'design'
    ? `/api/designs/${encodeURIComponent(key.id)}/versions/${rev}/release`
    : `/api/revisions/${encodeURIComponent(key.kind)}/${encodeURIComponent(key.id)}/${rev}/release`;
}
