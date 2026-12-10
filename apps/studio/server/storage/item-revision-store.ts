/**
 * Reading and guarding saved item revisions (`../item-revisions.ts` has the whole story): one
 * document per revision, `data/revisions/<list>/<id>/<rev>.json`, and the old whole-history
 * documents read alongside until they are converted.
 */

import {
  SNAPSHOT_LISTS,
  itemRevisionChangeProblem,
  itemRevisionPath,
  itemRevisionsFromLegacy,
  parseItemRevisionPath,
  revisionFilePath,
  stableJson,
  type ItemRevisionFile,
  type RecordRevisionFile,
} from '@wirehub/model';

import type { WorkbenchDeps } from '../api.ts';
import { CommitRefusedError, type RecordChange } from './change-set.ts';
import type { DocStore } from './doc-store.ts';

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The old whole-history document of a record, when there is one. */
export async function readLegacyHistory(docs: DocStore | undefined, list: string, id: string): Promise<RecordRevisionFile | undefined> {
  const stored = await docs?.read(revisionFilePath(list, id));
  return isObject(stored) && Array.isArray(stored['revisions']) ? (stored as unknown as RecordRevisionFile) : undefined;
}

/** The item's revisions on the engine only (no old history), in order. */
export async function engineRevisions(docs: DocStore | undefined, list: string, id: string, upTo = 0): Promise<ItemRevisionFile[]> {
  const out: ItemRevisionFile[] = [];
  if (docs === undefined) return out;
  // numbered without gaps from 1 (an old history may have had gaps: read up to its highest number)
  for (let rev = 1; ; rev += 1) {
    const value = await docs.read(itemRevisionPath(list, id, rev));
    if (isObject(value)) out.push(value as unknown as ItemRevisionFile);
    else if (rev > upTo) break;
  }
  return out;
}

export interface ItemHistory {
  revisions: ItemRevisionFile[];
  /** read from the old history document, not yet converted */
  legacy: boolean;
}

/** Every saved revision of an item, in order: its own, else its old history converted (unsaved). */
export async function readItemRevisions(docs: DocStore | undefined, list: string, id: string): Promise<ItemHistory> {
  const old = await readLegacyHistory(docs, list, id);
  const upTo = old?.revisions.reduce((n, r) => Math.max(n, r.rev), 0) ?? 0;
  const own = await engineRevisions(docs, list, id, upTo);
  if (own.length > 0 || old === undefined) return { revisions: own, legacy: false };
  return { revisions: itemRevisionsFromLegacy(old, list, id), legacy: true };
}

/** Write revisions through `docs` (a unit of work's): each at its own path. */
export async function writeItemRevisions(docs: DocStore, list: string, files: readonly ItemRevisionFile[]): Promise<void> {
  for (const file of files) await docs.write(itemRevisionPath(list, file.id, file.rev), file);
}

/* ------------------------------------------------------------------ *
 * The commit guard
 * ------------------------------------------------------------------ */

/**
 * Throws `CommitRefusedError` (403) when `changes` would remove or rewrite a saved item revision
 * (`itemRevisionChangeProblem`), or rewrite an old history document, or remove one whose revisions
 * are not all on the engine unchanged. Runs with `refuseAppendOnlyRewrites`, in front of every live
 * commit.
 */
export async function refuseItemRevisionRewrites(base: Pick<WorkbenchDeps, 'docs'>, changes: readonly RecordChange[]): Promise<void> {
  const last = new Map<string, RecordChange>();
  for (const change of changes) if (change.kind === 'doc') last.set(change.key, change);
  for (const [key, change] of last) {
    const after = change.op === 'put' ? change.value : undefined;
    const item = parseItemRevisionPath(key);
    if (item !== undefined) {
      const before = await base.docs?.read(key);
      if (!isObject(before)) continue;
      const problem = itemRevisionChangeProblem(before as unknown as ItemRevisionFile, isObject(after) ? (after as unknown as ItemRevisionFile) : undefined);
      if (problem !== undefined) throw new CommitRefusedError(403, `${problem} Nothing was saved.`, 'Saved revisions only gain a release, a target mark, an approval step or a standing; a change is a new revision.');
      continue;
    }
    const old = /^data\/revisions\/([a-z]+)\/([^/]+)\.json$/.exec(key);
    if (old === null || !(SNAPSHOT_LISTS as readonly string[]).includes(old[1]!)) continue;
    const before = await readLegacyHistory(base.docs, old[1]!, old[2]!);
    if (before === undefined) continue;
    if (after !== undefined) {
      if (stableJson(after) === stableJson(before)) continue;
      throw new CommitRefusedError(403, `${key} is an old revision history and is not written any more. Nothing was saved.`, 'Save a revision (POST /api/revisions/:kind/:id) or import outside ones (POST /api/revisions/:kind/:id/import).');
    }
    // removal: only once every revision it holds is on the engine as converted
    const own = await engineRevisions(base.docs, old[1]!, old[2]!, before.revisions.reduce((n, r) => Math.max(n, r.rev), 0));
    const byRev = new Map(own.map((r) => [r.rev, r] as const));
    const missing = itemRevisionsFromLegacy(before, old[1]!, old[2]!).filter((r) => {
      const saved = byRev.get(r.rev);
      return saved === undefined || stableJson(saved.record) !== stableJson(r.record) || saved.note !== r.note || saved.savedAt !== r.savedAt;
    });
    if (missing.length > 0) throw new CommitRefusedError(403, `${key} still holds ${missing.length} revision(s) not converted. Nothing was removed.`, 'Run POST /api/admin/convert-revisions first.');
  }
}

