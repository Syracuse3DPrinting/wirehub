/**
 * A connector's removed pins (`ConnectorInstance.removedPins`): contacts
 * pulled out of the plug before it is built ("Remove pins 6, 7, 10"), and its
 * not-connected pins (`ncPins`): left in, crossed out on the drawing
 * ("X = Not connected: …"), no build step. Each pin is a toggle; a pin
 * something lands on, or in the other list, cannot be picked (the title says
 * why), and "clear" empties the list. The drawing marks both with a red X.
 */

import { useMemo, type JSX } from 'react';
import { connectionJoints, ncPinsAt, removedPinsAt, sortPins, terminalsOf } from '@wirehub/model';

import { classes, useEditorApi } from '../context.ts';
import type { EditorState } from '../store.ts';

type Kind = 'removed' | 'nc';

export function RemovedPinsSection({ state, id }: { state: EditorState; id: string }): JSX.Element | null {
  const { dispatch } = useEditorApi();
  const { design, db } = state;
  const connector = design.instances.connectors.find((c) => c.id === id);
  const pins = useMemo(() => terminalsOf(design, db, id).filter((t) => t.end === undefined), [design, db, id]);
  const joined = useMemo(() => {
    const out = new Set<string>();
    for (const j of connectionJoints(design)) {
      for (const ref of [j.a, j.b, ...(j.through === undefined ? [] : [j.through])]) if (ref.instance === id) out.add(ref.terminal);
    }
    return out;
  }, [design, id]);
  if (connector === undefined || pins.length === 0) return null;
  const lists: Record<Kind, string[]> = { removed: removedPinsAt(design, id), nc: ncPinsAt(design, id) };
  const set = (kind: Kind, next: string[]): void =>
    dispatch(kind === 'removed' ? { type: 'set-removed-pins', instance: id, pins: sortPins(next) } : { type: 'set-nc-pins', instance: id, pins: sortPins(next) });

  const row = (kind: Kind): JSX.Element => {
    const list = lists[kind];
    const other = lists[kind === 'removed' ? 'nc' : 'removed'];
    const verb = kind === 'removed' ? 'removed' : 'not connected';
    return (
      <>
        <h3 title={kind === 'removed' ? 'pulled out of the plug before it is built; nothing may land on them' : 'left in the plug, crossed out on the drawing as not connected; no build step'}>
          {kind === 'removed' ? 'removed pins' : 'not connected (X)'} <span className="cs-count">{list.length}</span>
        </h3>
        <div className="cs-bond-pins" role="group" aria-label={kind === 'removed' ? 'pins to remove' : 'pins not connected'}>
          {pins.map((t) => {
            const on = list.includes(t.terminal);
            const busy = !on && (joined.has(t.terminal) || other.includes(t.terminal));
            const label = t.label === undefined || t.label === '' ? t.terminal : `${t.terminal} ${t.label}`;
            const why = joined.has(t.terminal) ? 'something lands on this pin' : `already ${kind === 'removed' ? 'not connected' : 'removed'}`;
            return (
              <button
                key={t.key}
                type="button"
                className={classes('cs-bond-pick', 'cs-removed-pick', on && 'is-removed')}
                aria-pressed={on}
                disabled={busy}
                title={busy ? `${label}: ${why}` : on ? `${label}: ${verb} (click to undo)` : `${label}: click to mark ${verb}`}
                onClick={() => set(kind, on ? list.filter((p) => p !== t.terminal) : [...list, t.terminal])}
              >
                {t.terminal}
              </button>
            );
          })}
        </div>
        {list.length === 0 ? null : (
          <div className="cs-bridge-add">
            <button type="button" className="cs-quiet" onClick={() => set(kind, [])}>
              clear
            </button>
          </div>
        )}
      </>
    );
  };

  return (
    <section className="cs-removed-pins" aria-label="removed pins">
      {row('removed')}
      {row('nc')}
    </section>
  );
}
