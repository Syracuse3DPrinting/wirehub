/**
 * Derived read results kept per catalog snapshot: the list endpoints that recompute from every
 * design (GET designs, a kind's records, items and item types, structure and compare, products and
 * lineup, where-used, home) answer the same
 * thing until the catalog moves, so their result is kept under `deps.snapshotVersion` (Postgres:
 * the head version, which every change set moves) and recomputed after a commit.
 *
 * Only a request's own unit of work with nothing staged reads from it: a batch that has staged a
 * change reads through to its own writes, so it computes. A deps the memo does not know (no unit of
 * work, or a backend without `snapshotVersion`, such as the file backend) always computes.
 * Memory: one catalog version per backend, at most `LIMIT` results; a new version drops them all.
 *
 * A kept result must be a pure function of that version, the live module registry's generation
 * (a runtime module loaded or removed changes what `modules.validate` finds, without a commit) and
 * its `key`: anything else it reads (today's date, offers outside the catalog) goes in the key.
 * A library item's revisions list is not kept: it asks module revision sources outside the catalog.
 */

import type { WorkbenchDeps } from '../api.ts';

const LIMIT = 64;

/** a unit of work's staged deps → its backend's deps, and whether it has staged anything */
const units = new WeakMap<object, { base: WorkbenchDeps; clean: () => boolean }>();
const memos = new WeakMap<WorkbenchDeps, { version: string; results: Map<string, unknown> }>();

/** the catalog head plus the module registry's generation; undefined when the backend has no head version */
async function versionOf(base: WorkbenchDeps): Promise<string | undefined> {
  const head = await base.snapshotVersion?.();
  return head === undefined ? undefined : `${head}#${(base.modules as { generation?: number } | undefined)?.generation ?? 0}`;
}

/** Called by the unit of work for the deps it hands its handler. */
export function registerUnit(staged: object, base: WorkbenchDeps, clean: () => boolean): void {
  units.set(staged, { base, clean });
}

/** Whether `deps` is a unit of work that has staged a change: its reads must see its own writes, not the database's. */
export function hasStaged(deps: object): boolean {
  return units.get(deps)?.clean() === false;
}

/**
 * `compute()`, or its earlier result at the same catalog version. `key` names everything else the
 * result depends on (the route and its parameters). Each caller gets its own copy.
 */
export async function memoised<T>(deps: object, key: string, compute: () => Promise<T>): Promise<T> {
  const unit = units.get(deps);
  const version = unit === undefined || !unit.clean() ? undefined : await versionOf(unit.base);
  if (unit === undefined || version === undefined) return compute();
  const memo = memos.get(unit.base);
  if (memo?.version === version && memo.results.has(key)) return structuredClone(memo.results.get(key) as T);
  const value = await compute();
  // kept only when the catalog did not move while it was computed, and nothing was staged meanwhile
  if (unit.clean() && (await versionOf(unit.base)) === version) {
    let current = memos.get(unit.base);
    if (current?.version !== version) memos.set(unit.base, (current = { version, results: new Map() }));
    if (current.results.size >= LIMIT) current.results.delete(current.results.keys().next().value as string);
    current.results.set(key, structuredClone(value));
  }
  return value;
}
