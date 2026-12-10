/**
 * A connector's pin bonds (`ConnectorInstance.bonds`): pins that are simply
 * common — its ground returns bonded in the hood — as one node, not a chain
 * of pin-to-pin bridges. The canvas draws each as one labelled bus; here they
 * are edited: each bond's pins (remove one, add one), its name and note, the
 * bond itself deleted; a new bond made from picked pins ("pick grounds" picks
 * the pins the interface says are grounds); and the part's same-pin bridges
 * turned into bonds in one step.
 */

import { useMemo, useState, type JSX } from 'react';
import { bondText, isGroundPin, sortPins, terminalsOf } from '@wirehub/model';

import { classes, useEditorApi } from '../context.ts';
import type { EditorState } from '../store.ts';
import { Chip } from '../ui/Chip.tsx';
import { Select } from '../ui/Select.tsx';
import { Term } from '../ui/Term.tsx';

function TextField({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (value: string) => void }): JSX.Element {
  const [text, setText] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) {
    setWas(value);
    setText(value);
  }
  const commit = (): void => {
    if (text !== value) onCommit(text);
  };
  return (
    <input
      className="cs-input"
      aria-label={label}
      value={text}
      placeholder={placeholder ?? ''}
      maxLength={130}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit();
      }}
    />
  );
}

export function BondsSection({ state, id }: { state: EditorState; id: string }): JSX.Element | null {
  const { dispatch } = useEditorApi();
  const { design, db, selection } = state;
  const connector = design.instances.connectors.find((c) => c.id === id);
  const pins = useMemo(() => terminalsOf(design, db, id).filter((t) => t.end === undefined), [design, db, id]);
  const [picked, setPicked] = useState<string[]>([]);
  if (connector === undefined) return null;
  const bonds = connector.bonds ?? [];
  const labelOf = (pin: string): string => {
    const label = pins.find((t) => t.terminal === pin)?.label;
    return label === undefined || label === '' ? pin : `${pin} ${label}`;
  };
  const bridges = design.joints.flatMap((joint, index) => (joint.a.instance === id && joint.b.instance === id && joint.through === undefined ? [index] : []));
  const selected = new Set(selection?.kind === 'joint' ? [selection.index] : selection?.kind === 'joints' ? selection.indices : []);
  const chosenBridges = bridges.filter((index) => selected.has(index));
  const toggle = (pin: string): void => setPicked((now) => (now.includes(pin) ? now.filter((p) => p !== pin) : sortPins([...now, pin])));
  const grounds = pins.map((t) => t.terminal).filter((pin) => isGroundPin(db, connector.def, pin));

  return (
    <section className="cs-bonds" aria-label="bonds">
      <h3>
        <Term id="bond">bonds</Term> <span className="cs-count">{bonds.length}</span>
      </h3>
      {bonds.length === 0 ? <p className="cs-empty">no pins bonded on this connector</p> : null}
      {bonds.map((bond, index) => {
        const free = pins.filter((t) => !bond.pins.includes(t.terminal));
        return (
          <div key={index} className="cs-bond" data-bond={index} title={bond.note ?? ''}>
            <div className="cs-bond-head">
              <TextField
                label={`bond ${index + 1} name`}
                value={bond.label ?? ''}
                placeholder="name (GND)"
                onCommit={(v) => dispatch({ type: 'update-bond', instance: id, index, patch: { label: v } })}
              />
              <button
                type="button"
                className="cs-icon-button cs-bridge-remove"
                aria-label={`delete bond ${bondText(bond)}`}
                title="delete bond"
                onClick={() => dispatch({ type: 'delete-bond', instance: id, index })}
              >
                ×
              </button>
            </div>
            <div className="cs-bond-pins">
              {bond.pins.map((pin) => (
                <Chip key={pin} mono title={labelOf(pin)} removeLabel={`unbond pin ${pin}`} onRemove={() => dispatch({ type: 'remove-bond-pin', instance: id, index, pin })}>
                  {pin}
                </Chip>
              ))}
              {free.length === 0 ? null : (
                <Select
                  aria-label={`add a pin to bond ${index + 1}`}
                  value=""
                  placeholder="+ pin"
                  size="xs"
                  options={free.map((t) => ({ value: t.terminal, label: labelOf(t.terminal) }))}
                  onValueChange={(pin) => dispatch({ type: 'add-bond-pin', instance: id, index, pin })}
                />
              )}
            </div>
            <TextField
              label={`bond ${index + 1} note`}
              value={bond.note ?? ''}
              placeholder="note for the builder"
              onCommit={(v) => dispatch({ type: 'update-bond', instance: id, index, patch: { note: v } })}
            />
          </div>
        );
      })}
      <div className="cs-bond-new" aria-label="new bond">
        <div className="cs-bond-pins" role="group" aria-label="pins to bond">
          {pins.map((t) => (
            <button
              key={t.key}
              type="button"
              className={classes('cs-bond-pick', picked.includes(t.terminal) && 'is-picked')}
              aria-pressed={picked.includes(t.terminal)}
              title={labelOf(t.terminal)}
              onClick={() => toggle(t.terminal)}
            >
              {t.terminal}
            </button>
          ))}
        </div>
        <div className="cs-bridge-add">
          {grounds.length < 2 ? null : (
            <button type="button" className="cs-quiet" onClick={() => setPicked(sortPins(grounds))}>
              pick grounds
            </button>
          )}
          <button
            type="button"
            className="cs-quiet"
            disabled={picked.length < 2}
            onClick={() => {
              const label = picked.every((pin) => grounds.includes(pin)) ? 'GND' : undefined;
              dispatch({ type: 'add-bond', instance: id, pins: picked, ...(label === undefined ? {} : { label }) });
              setPicked([]);
            }}
          >
            {picked.length < 2 ? 'bond pins' : `bond ${picked.length} pins`}
          </button>
          {bridges.length === 0 ? null : (
            <button
              type="button"
              className="cs-quiet"
              title="the part's pin-to-pin bridges become bonds: one node per connected group, how they are joined left to the builder"
              onClick={() => dispatch({ type: 'joints-to-bond', indices: chosenBridges.length > 0 ? chosenBridges : bridges })}
            >
              {chosenBridges.length > 0 ? `bridges ${chosenBridges.length} → bond` : 'bridges → bond'}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
