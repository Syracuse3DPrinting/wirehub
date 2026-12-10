/**
 * The record head's lifecycle: the shared chip (`ui/LifecycleChip.tsx`) fed by the model's
 * `lifecycleOf(record)`, which also reads an old `status`. Given `onChange`, it is the
 * `LifecycleMenu` that sets the state (forward only; the owner may bring a Superseded or Obsolete
 * record back to Released). Moving to Superseded asks, optionally, which item supersedes it
 * (`supersededBy` on the envelope); the head then reads "Superseded by …".
 */

import { lifecycleOf, supersededByName, type Db, type ItemRef, type LifecycleState } from '@wirehub/model';
import { useMemo, useState, type JSX } from 'react';

import { libraryItemEntries, refOfEntry, searchItems } from '../item-search.ts';
import { Button } from '../ui/Button.tsx';
import { Combobox } from '../ui/Combobox.tsx';
import { LifecycleChip, LifecycleMenu } from '../ui/LifecycleChip.tsx';
import { Dialog } from '../ui/Overlays.tsx';

export function LifecycleSlot({ record, onChange, owner = false, disabled = false, db }: {
  record: object | undefined;
  onChange?: (next: LifecycleState, supersededBy?: ItemRef) => void;
  owner?: boolean;
  disabled?: boolean;
  /** the library: names the successor, and lets the person pick one */
  db?: Db;
}): JSX.Element | null {
  const [asking, setAsking] = useState(false);
  const [successor, setSuccessor] = useState<string | null>(null);
  const self = (record as { id?: string } | undefined)?.id;
  const entries = useMemo(() => (db === undefined ? [] : libraryItemEntries(db).filter((e) => e.id !== self && e.lifecycle !== 'obsolete')), [db, self]);
  if (record === undefined) return null;
  const lifecycle = lifecycleOf(record as Parameters<typeof lifecycleOf>[0]);
  const by = lifecycle === 'superseded' && db !== undefined ? supersededByName(db, record as { supersededBy?: ItemRef }) : undefined;
  const pick = (next: LifecycleState): void => {
    if (next === 'superseded' && db !== undefined) {
      setSuccessor(null);
      setAsking(true);
    } else onChange?.(next);
  };
  const chosen = entries.find((e) => `${e.kind}/${e.id}` === successor);
  return (
    <span data-testid="record-lifecycle" className="shrink-0 inline-flex items-center gap-1">
      {onChange === undefined ? <LifecycleChip lifecycle={lifecycle} /> : <LifecycleMenu lifecycle={lifecycle} onChange={pick} owner={owner} disabled={disabled} />}
      {by === undefined ? null : <span className="text-2xs text-dim" data-testid="superseded-by">Superseded by {by}</span>}
      {onChange === undefined ? null : (
        <Dialog
          open={asking}
          onOpenChange={setAsking}
          title="Mark Superseded"
          testId="supersede-dialog"
          footer={
            <>
              <Button variant="ghost" onClick={() => setAsking(false)}>Cancel</Button>
              <Button variant="primary" onClick={() => { setAsking(false); onChange('superseded', chosen === undefined ? undefined : refOfEntry(chosen)); }}>Mark Superseded</Button>
            </>
          }
        >
          <Combobox
            aria-label="Superseded by"
            placeholder="Superseded by (optional): name or part number…"
            options={chosen === undefined ? [] : [{ value: `${chosen.kind}/${chosen.id}`, label: chosen.label }]}
            search={(q) => searchItems(entries, q, 30).map((e) => ({ value: `${e.kind}/${e.id}`, label: e.label, ...(e.pn === undefined ? {} : { hint: e.pn }) }))}
            value={successor}
            onValueChange={setSuccessor}
          />
        </Dialog>
      )}
    </span>
  );
}
