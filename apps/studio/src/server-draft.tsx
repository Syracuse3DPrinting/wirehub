/**
 * A form's draft of a server record (a Settings section), kept honest across
 * background refetches.
 *
 * A refetch (window focus, a live event, another section's save) brings a
 * new server value. Seeding the draft from every one of them threw away
 * whatever the person had half-typed. Here a new server value is folded in
 * three-way instead: a field the person has not touched follows the server,
 * a field they have touched keeps their typing. When the server changed a
 * field they also changed (to something else), the draft stays on its old
 * base — so a Save quotes the old version and is refused as a stale write
 * rather than silently reverting the other change — and `conflict` says so,
 * with Discard (take theirs) or Keep mine (save over theirs knowingly).
 */

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type JSX, type SetStateAction } from 'react';
import { Button } from '@wirehub/editor-react';

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const plain = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Fold `theirs` (a new server value) into `mine` (the draft), both made from
 * `base`. Plain objects merge per key; anything else is one value. A value
 * changed on both sides to different things is a conflict: `mine` wins it,
 * unless `prefer` is `'theirs'`.
 */
export function rebaseDraft<D>(base: D, mine: D, theirs: D, prefer: 'mine' | 'theirs' = 'mine'): { value: D; conflict: boolean } {
  if (same(mine, base) || same(mine, theirs)) return { value: theirs, conflict: false };
  if (same(base, theirs)) return { value: mine, conflict: false };
  if (plain(base) && plain(mine) && plain(theirs)) {
    const out: Record<string, unknown> = {};
    let conflict = false;
    for (const key of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
      const merged = rebaseDraft(base[key], mine[key], theirs[key], prefer);
      if (merged.value !== undefined) out[key] = merged.value;
      conflict ||= merged.conflict;
    }
    return { value: out as D, conflict };
  }
  return prefer === 'theirs' ? { value: theirs, conflict: false } : { value: mine, conflict: true };
}

export interface ServerDraft<S, D> {
  draft: D;
  setDraft: Dispatch<SetStateAction<D>>;
  /** the server value the draft is based on: a save quotes *its* version */
  base: S | undefined;
  /** the draft says something its base does not */
  dirty: boolean;
  /** a field edited here was changed elsewhere too; Save is refused until Discard or Keep mine */
  conflict: boolean;
  /** a save went through: the next server value becomes the base, and wins where it disagrees */
  saved: () => void;
  /** drop the edits: the latest server value as is */
  discard: () => void;
  /** keep the edits over the other change: the latest server value becomes the base */
  keepMine: () => void;
}

interface State<S, D> {
  base: S | undefined;
  latest: S | undefined;
  draft: D;
  conflict: boolean;
}

export function useServerDraft<S, D>(source: S | undefined, toDraft: (source: S) => D, empty: D): ServerDraft<S, D> {
  const project = useRef(toDraft);
  project.current = toDraft;
  const [state, setState] = useState<State<S, D>>(() =>
    source === undefined ? { base: undefined, latest: undefined, draft: empty, conflict: false } : { base: source, latest: source, draft: toDraft(source), conflict: false },
  );
  const ownSave = useRef(false);

  useEffect(() => {
    if (source === undefined) return;
    const prefer = ownSave.current ? 'theirs' : 'mine';
    ownSave.current = false;
    setState((s) => {
      if (s.base === source) return s;
      const theirs = project.current(source);
      if (s.base === undefined) return { base: source, latest: source, draft: theirs, conflict: false };
      const merged = rebaseDraft(project.current(s.base), s.draft, theirs, prefer);
      return merged.conflict
        ? { base: s.base, latest: source, draft: merged.value, conflict: true }
        : { base: source, latest: source, draft: merged.value, conflict: false };
    });
  }, [source]);

  const setDraft = useCallback<Dispatch<SetStateAction<D>>>((next) => {
    // typing after a save: these edits are new, the next server value must not win over them
    ownSave.current = false;
    setState((s) => ({ ...s, draft: typeof next === 'function' ? (next as (d: D) => D)(s.draft) : next }));
  }, []);
  const saved = useCallback(() => { ownSave.current = true; }, []);
  const discard = useCallback(() => {
    setState((s) => (s.latest === undefined ? s : { base: s.latest, latest: s.latest, draft: project.current(s.latest), conflict: false }));
  }, []);
  const keepMine = useCallback(() => setState((s) => ({ ...s, base: s.latest, conflict: false })), []);

  const dirty = useMemo(() => state.base !== undefined && !same(state.draft, project.current(state.base)), [state.base, state.draft]);
  return { draft: state.draft, setDraft, base: state.base, dirty, conflict: state.conflict, saved, discard, keepMine };
}

/** The one-line note for a draft in conflict: what happened, and the two ways out. */
export function ChangedElsewhere({ draft, what = 'These settings' }: { draft: Pick<ServerDraft<unknown, unknown>, 'conflict' | 'discard' | 'keepMine'>; what?: string }): JSX.Element | null {
  if (!draft.conflict) return null;
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-warn" data-testid="changed-elsewhere">
      <span>{what} changed elsewhere while you were editing the same fields. Saving now would be refused.</span>
      <Button onClick={draft.discard}>Discard mine</Button>
      <Button onClick={draft.keepMine}>Keep mine</Button>
    </div>
  );
}
