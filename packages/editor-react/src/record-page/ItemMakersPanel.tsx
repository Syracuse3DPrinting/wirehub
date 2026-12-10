/**
 * The record page's "Makers" and "Other numbers" panels (Overview): the manufacturer parts approved
 * for the item, each with a status, and the customers' own numbers for it. Edited as a draft and saved
 * together; the old single manufacturer + mpn reads as a maker row (`makersOf`).
 */

import { IconPlus, IconX } from '@tabler/icons-react';
import { MAKER_STATUSES, makersOf, type ApprovedMaker, type CustomerNumber } from '@wirehub/model';
import { useState, type JSX } from 'react';

import { Button, IconButton, Input, Section, Select } from '../ui/index.ts';

export const MAKER_STATUS_LABELS: Readonly<Record<ApprovedMaker['status'], string>> = {
  preferred: 'Preferred',
  approved: 'Approved',
  alternate: 'Alternate',
  'not-recommended': 'Not for new use',
  obsolete: 'Obsolete',
};

const STATUS_OPTIONS = MAKER_STATUSES.map((value) => ({ value, label: MAKER_STATUS_LABELS[value] }));

type Source = Parameters<typeof makersOf>[0] & { customerNumbers?: readonly CustomerNumber[] | undefined };

export function ItemMakersPanels(props: {
  record: Source;
  readOnly: boolean;
  disabled?: boolean;
  onSaveMakers: (makers: ApprovedMaker[]) => void;
  onSaveNumbers: (numbers: CustomerNumber[]) => void;
}): JSX.Element | null {
  const savedMakers = makersOf(props.record);
  const savedNumbers = props.record.customerNumbers ?? [];
  if (props.readOnly && savedMakers.length === 0 && savedNumbers.length === 0) return null;
  return (
    <div className="cs-item-makers" data-testid="item-makers">
      <MakersPanel saved={savedMakers} readOnly={props.readOnly} disabled={props.disabled === true} onSave={props.onSaveMakers} />
      <NumbersPanel saved={savedNumbers} readOnly={props.readOnly} disabled={props.disabled === true} onSave={props.onSaveNumbers} />
    </div>
  );
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** A draft of a list that follows the saved one: re-seeded whenever the saved list changes. */
function useDraft<T>(saved: readonly T[]): [T[], (next: T[]) => void, boolean] {
  const key = JSON.stringify(saved);
  const [seen, setSeen] = useState(key);
  const [draft, setDraft] = useState<T[]>([...saved]);
  if (seen !== key) {
    setSeen(key);
    setDraft([...saved]);
  }
  return [draft, setDraft, !sameJson(draft, saved)];
}

function SaveBar(props: { dirty: boolean; disabled: boolean; onSave: () => void; onReset: () => void; label: string }): JSX.Element | null {
  if (!props.dirty) return null;
  return (
    <span className="cs-item-makers-save">
      <Button size="xs" variant="primary" disabled={props.disabled} onClick={props.onSave}>Save</Button>
      <Button size="xs" variant="ghost" disabled={props.disabled} onClick={props.onReset} aria-label={`Discard ${props.label} changes`}>Discard</Button>
    </span>
  );
}

function MakersPanel(props: { saved: ApprovedMaker[]; readOnly: boolean; disabled: boolean; onSave: (makers: ApprovedMaker[]) => void }): JSX.Element {
  const [draft, setDraft, dirty] = useDraft(props.saved);
  const set = (i: number, patch: Partial<ApprovedMaker>): void => setDraft(draft.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  return (
    <Section
      id="makers"
      title="Makers"
      testId="makers-panel"
      summary={props.saved.length === 0 ? undefined : String(props.saved.length)}
      forceOpen={dirty}
      actions={
        <>
          <SaveBar dirty={dirty} disabled={props.disabled} onSave={() => props.onSave(draft)} onReset={() => setDraft([...props.saved])} label="makers" />
          {props.readOnly ? null : (
            <IconButton label="Add maker" icon={<IconPlus size={14} />} size="xs" disabled={props.disabled} onClick={() => setDraft([...draft, { manufacturer: '', mpn: '', status: draft.some((m) => m.status === 'preferred') ? 'approved' : 'preferred' }])} />
          )}
        </>
      }
    >
      {draft.length === 0 ? null : (
        <div className="cs-item-makers-grid" role="table" aria-label="approved makers">
          {draft.map((m, i) => (
            <div className="cs-item-makers-row" role="row" key={i}>
              <Input aria-label="Manufacturer" placeholder="Manufacturer" value={m.manufacturer} readOnly={props.readOnly} onChange={(e) => set(i, { manufacturer: e.target.value })} />
              <Input aria-label="Manufacturer part number" placeholder="Part number" mono value={m.mpn} readOnly={props.readOnly} onChange={(e) => set(i, { mpn: e.target.value })} />
              <Select aria-label="Maker status" value={m.status} options={STATUS_OPTIONS} disabled={props.readOnly} onValueChange={(v) => set(i, { status: v as ApprovedMaker['status'] })} />
              {props.readOnly ? <span /> : <IconButton label="Remove maker" icon={<IconX size={14} />} size="xs" onClick={() => setDraft(draft.filter((_, j) => j !== i))} />}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

function NumbersPanel(props: { saved: readonly CustomerNumber[]; readOnly: boolean; disabled: boolean; onSave: (numbers: CustomerNumber[]) => void }): JSX.Element {
  const [draft, setDraft, dirty] = useDraft<CustomerNumber>(props.saved);
  const set = (i: number, patch: Partial<CustomerNumber>): void => setDraft(draft.map((n, j) => (j === i ? { ...n, ...patch } : n)));
  return (
    <Section
      id="other-numbers"
      title="Other numbers"
      testId="other-numbers-panel"
      summary={props.saved.length === 0 ? undefined : String(props.saved.length)}
      forceOpen={dirty}
      actions={
        <>
          <SaveBar dirty={dirty} disabled={props.disabled} onSave={() => props.onSave(draft)} onReset={() => setDraft([...props.saved])} label="numbers" />
          {props.readOnly ? null : <IconButton label="Add customer number" icon={<IconPlus size={14} />} size="xs" disabled={props.disabled} onClick={() => setDraft([...draft, { customer: '', number: '' }])} />}
        </>
      }
    >
      {draft.length === 0 ? null : (
        <div className="cs-item-makers-grid" role="table" aria-label="customer numbers">
          {draft.map((n, i) => (
            <div className="cs-item-makers-row cs-item-numbers-row" role="row" key={i}>
              <Input aria-label="Customer" placeholder="Customer" value={n.customer} readOnly={props.readOnly} onChange={(e) => set(i, { customer: e.target.value })} />
              <Input aria-label="Customer's number" placeholder="Their number" mono value={n.number} readOnly={props.readOnly} onChange={(e) => set(i, { number: e.target.value })} />
              <Input aria-label="Their revision" placeholder="Rev" mono value={n.revision ?? ''} readOnly={props.readOnly} onChange={(e) => set(i, { revision: e.target.value === '' ? undefined : e.target.value } as Partial<CustomerNumber>)} />
              {props.readOnly ? <span /> : <IconButton label="Remove customer number" icon={<IconX size={14} />} size="xs" onClick={() => setDraft(draft.filter((_, j) => j !== i))} />}
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}
