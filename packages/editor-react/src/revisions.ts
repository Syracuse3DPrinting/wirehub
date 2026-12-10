/**
 * How a host keeps revisions of library records (`@wirehub/model` `record-revisions.ts`,
 * `docs/revisions.md`): the list with where each is used, one revision in full, saving the next,
 * and the scheme's next variant number. The studio's adapter speaks `/api/revisions/…`.
 */

import type { ExternalRevision, ItemRevisionFile, ItemRevisionSummary, RevisionArt, RevisionState, RevisionWhereUsed, VersionLabel } from '@wirehub/model';

import type { Outcome } from './persistence.ts';

/** A saved revision in the list: labelled by the hub's scheme (`revisionLabels`), with its derived state. */
export type RevisionSummary = ItemRevisionSummary & {
  label: string;
  labelKind: VersionLabel['kind'];
  released: boolean;
  state: RevisionState;
  /** its content tag: what a release or an approval quotes as If-Match */
  tag: string;
  /** submitted, and the viewer may not take these steps on it: why (the server refuses them too) */
  blocked?: { approve?: string; reject?: string };
};

/** One revision in full, labelled. */
export type FullRevision = ItemRevisionFile & { label?: string; labelKind?: VersionLabel['kind']; released?: boolean; state?: RevisionState; revisionTag?: string };

/** The release steps of a revision (`POST /api/revisions/:kind/:id/:rev/<step>`). */
export type RevisionStep = 'release' | 'target' | 'submit' | 'approve' | 'reject';

export interface RevisionsView {
  kind: string;
  id: string;
  label: string;
  current: { record?: Record<string, unknown>; partNumber?: string; rev?: number; label?: string; changedSince?: number; changedSinceLabel?: string; gone?: boolean };
  revisions: RevisionSummary[];
  /** the latest released revision */
  releasedRev?: number;
  scheme?: 'rev' | 'semver';
  /** release approvals are on: a revision is released by approving it */
  approvals?: boolean;
  external: { module: string; source: string; label: string; revisions: ExternalRevision[]; error?: string }[];
  whereUsed: RevisionWhereUsed;
  etag: string;
}

export interface SaveRevisionInput {
  note: string;
  /** an outside system's name for it (`Rev6`): kept as its source label, and used as its label */
  label?: string;
  art?: RevisionArt;
  model?: { asset: string; mime?: string };
  /** give the record the scheme's next variant number first */
  renumber?: boolean;
  /** save it although nothing changed since the last revision */
  force?: boolean;
}

export interface RevisionsAdapter {
  list(kind: string, id: string): Promise<Outcome<RevisionsView>>;
  read(kind: string, id: string, rev: number): Promise<Outcome<FullRevision>>;
  save(kind: string, id: string, input: SaveRevisionInput): Promise<Outcome<RevisionsView>>;
  /** release, mark a target, or an approval step; `tag` is the revision's (`RevisionSummary.tag`). Optional: a host without it shows no release actions. */
  step?(kind: string, id: string, rev: number, step: RevisionStep, input: { comment?: string; bump?: 'major' | 'minor' | 'patch' }, tag: string): Promise<Outcome<RevisionsView>>;
  nextNumber(kind: string, id: string): Promise<Outcome<{ suggestion: { pn: string; explanation?: string } }>>;
}

/**
 * A compare side: a record as it is, one of its revisions (`<kind>/<id>@<rev>`), or the copy a
 * saved design version froze (`<kind>/<id>@<design>:<rev>`).
 */
export interface CompareSide {
  kind: string;
  id: string;
  rev?: number;
  /** the saved design version whose frozen copy this side is */
  version?: { design: string; rev: number };
}

/** Reads the copy of a record a saved design version froze, with its 2D art as an image source. */
export interface FrozenRecordsAdapter {
  read(side: { kind: string; id: string; design: string; rev: number }): Promise<Outcome<{ record: unknown; art?: string }>>;
}

export function parseCompareSide(item: string | undefined): CompareSide | undefined {
  if (item === undefined) return undefined;
  const slash = item.indexOf('/');
  if (slash <= 0) return undefined;
  const kind = item.slice(0, slash);
  const rest = item.slice(slash + 1);
  const at = rest.lastIndexOf('@');
  if (at > 0 && /^\d+$/.test(rest.slice(at + 1))) return { kind, id: rest.slice(0, at), rev: Number(rest.slice(at + 1)) };
  const frozen = at > 0 ? /^([^@:]+):(\d+)$/.exec(rest.slice(at + 1)) : null;
  if (frozen !== null) return { kind, id: rest.slice(0, at), version: { design: frozen[1]!, rev: Number(frozen[2]) } };
  return { kind, id: rest };
}

export const compareSideId = (side: CompareSide): string =>
  `${side.kind}/${side.id}${side.version !== undefined ? `@${side.version.design}:${side.version.rev}` : side.rev === undefined ? '' : `@${side.rev}`}`;
