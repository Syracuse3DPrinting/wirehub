/**
 * The generic item editor (`specs/item-backbone.md` §3.1): a record of a custom item type — a
 * bracket, a label, a document — as its type's attribute schema describes it. Each attribute is a
 * typed field: text, a number, a quantity with its unit, yes/no, a choice, a date, or another item.
 * A value that does not fit the schema is saved as it is and reported as a finding, never refused.
 */

import type { JSX } from 'react';

import { UNITS, itemNumberingKind, itemTypes, type AttributeDef, type AttributeValue, type Db, type ItemRef } from '@wirehub/model';

import { itemOf, type ItemDraft } from '../library.ts';
import { slugify } from '../persistence.ts';
import { NumberInput } from '../ui/NumberInput.tsx';
import { NONE, Select, fromNone, toNone } from '../ui/Select.tsx';
import { Choice, Field, FormSection, SrcField } from './fields.tsx';
import { PartNumberField } from './PartNumberField.tsx';
import { Pick } from './Pick.tsx';
import { StructureLinesEditor } from './StructureLinesEditor.tsx';

export interface GenericItemEditorProps {
  draft: ItemDraft;
  onChange: (next: ItemDraft) => void;
  idLocked: boolean;
  /** the library: the types, and the items an `item` attribute may name */
  db: Db;
  /** the designs an assembly's line may name */
  designs?: readonly { id: string; label?: string; kind?: string; productRef?: string }[];
}

const YES_NO = [
  { value: '', label: '—' },
  { value: 'true', label: 'Yes' },
  { value: 'false', label: 'No' },
];

/** One attribute's field. */
function AttributeField(props: { def: AttributeDef; value: AttributeValue | undefined; db: Db; onChange: (next: AttributeValue | undefined) => void }): JSX.Element {
  const { def, value, onChange } = props;
  const say = def.help;
  const common = { label: def.label, ...(say === undefined ? {} : { say }) };
  switch (def.kind) {
    case 'number':
    case 'quantity': {
      const q = typeof value === 'object' && value !== null && 'unit' in value ? value : undefined;
      const number = typeof value === 'number' ? value : (q?.value ?? null);
      const unit = q?.unit ?? def.quantity?.unit;
      const units = def.quantity === undefined ? [] : UNITS[def.quantity.dimension].map((u) => ({ value: u.unit, label: u.unit }));
      return (
        <label className="cs-field" {...(say === undefined ? {} : { title: say })}>
          <span>{def.label}</span>
          <div className="cs-item-qty">
            <NumberInput
              aria-label={def.label}
              value={number}
              onChange={(n) => onChange(n === null ? undefined : def.kind === 'quantity' && unit !== undefined ? { value: n, unit } : n)}
            />
            {def.kind === 'quantity' && unit !== undefined ? (
              <div className="cs-item-unit">
                <Select aria-label={`${def.label} unit`} value={unit} options={units} onValueChange={(u) => onChange(number === null ? undefined : { value: number, unit: u })} />
              </div>
            ) : null}
          </div>
        </label>
      );
    }
    case 'boolean':
      return <Choice {...common} value={typeof value === 'boolean' ? String(value) : ''} onChange={(v) => onChange(v === '' ? undefined : v === 'true')} choices={YES_NO} />;
    case 'enum':
      return <Choice {...common} value={typeof value === 'string' ? value : ''} onChange={(v) => onChange(v === '' ? undefined : v)} choices={[{ value: '', label: '—' }, ...(def.options ?? [])]} />;
    case 'item': {
      const ref = typeof value === 'object' && value !== null && 'id' in value && !('unit' in value) ? (value as ItemRef) : undefined;
      const options = (props.db.items ?? []).filter((i) => def.itemType === undefined || i.type === def.itemType).map((i) => ({ value: i.id, label: i.label, ...(i.partNumber === undefined ? {} : { hint: i.partNumber }) }));
      const typeOf = (id: string): string => props.db.items?.find((i) => i.id === id)?.type ?? def.itemType ?? '';
      return (
        <Pick
          label={def.label}
          {...(say === undefined ? {} : { say })}
          options={options}
          value={ref?.id ?? ''}
          clearable
          placeholder="Pick an item"
          onChange={(id) => onChange(id === '' ? undefined : { type: typeOf(id), id })}
        />
      );
    }
    case 'date':
      return <Field {...common} value={typeof value === 'string' ? value : ''} onChange={(v) => onChange(v.trim() === '' ? undefined : v.trim())} placeholder="2026-11-26" mono />;
    case 'text':
    default:
      return <Field {...common} value={typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value)} onChange={(v) => onChange(v === '' ? undefined : v)} />;
  }
}

export function GenericItemEditor(props: GenericItemEditorProps): JSX.Element {
  const { draft, onChange, db } = props;
  const types = itemTypes(db).filter((t) => t.list === 'items');
  const type = types.find((t) => t.id === draft.type);
  const set = <K extends keyof ItemDraft>(key: K, value: ItemDraft[K]): void => onChange({ ...draft, [key]: value });
  const setLabel = (label: string): void => {
    const follows = !props.idLocked && (draft.id === '' || draft.id === slugify(draft.label));
    onChange({ ...draft, label, ...(follows ? { id: slugify(label) } : {}) });
  };
  const setAttribute = (key: string, value: AttributeValue | undefined): void => {
    const { [key]: _old, ...rest } = draft.attributes;
    onChange({ ...draft, attributes: value === undefined ? rest : { ...rest, [key]: value } });
  };
  const numbering = itemNumberingKind(db, draft);
  // values the type no longer declares are kept as they are and shown read-only
  const declared = new Set(type?.attributes.map((a) => a.key) ?? []);
  const leftover = Object.entries(draft.attributes).filter(([key]) => !declared.has(key));
  return (
    <>
      <FormSection title={`What this ${type?.label.toLowerCase() ?? 'item'} is`}>
        <div className="cs-form-grid">
          <Field label="Name" value={draft.label} onChange={setLabel} placeholder={`${type?.label ?? 'Item'} name`} autoFocus wide />
          {props.idLocked ? null : (
            <label className="cs-field">
              <span>Type</span>
              <Select
                aria-label="Item type"
                value={toNone(draft.type)}
                placeholder="Pick a type"
                options={[...(draft.type === '' ? [{ value: NONE, label: 'Pick a type' }] : []), ...types.map((t) => ({ value: t.id, label: t.label }))]}
                onValueChange={(v) => set('type', fromNone(v))}
              />
            </label>
          )}
          {numbering === undefined ? (
            <Field label="Part number" value={draft.partNumber} onChange={(v) => set('partNumber', v)} mono />
          ) : (
            <PartNumberField value={draft.partNumber} onChange={(v) => set('partNumber', v)} kind={numbering} target={() => ({ kind: 'item', def: itemOf(draft) })} />
          )}
        </div>
      </FormSection>
      {type === undefined || (type.attributes.length === 0 && leftover.length === 0) ? null : (
        <FormSection title="Attributes" right={<span className="cs-count">{type.attributes.length}</span>}>
          <div className="cs-form-grid">
            {type.attributes.map((def) => (
              <AttributeField key={def.key} def={def} value={draft.attributes[def.key]} db={db} onChange={(v) => setAttribute(def.key, v)} />
            ))}
            {leftover.map(([key, value]) => (
              <Field key={key} label={key} say="Kept from before: the type no longer declares it" value={JSON.stringify(value)} onChange={() => undefined} readOnly mono />
            ))}
          </div>
        </FormSection>
      )}
      {type?.structure !== 'authored' ? null : (
        <FormSection title="Lines" right={<span className="cs-count">{(draft.structure ?? []).length}</span>}>
          <StructureLinesEditor
            lines={draft.structure ?? []}
            db={db}
            {...(props.designs === undefined ? {} : { designs: props.designs })}
            {...(draft.id === '' ? {} : { self: draft.id })}
            onChange={(structure) => onChange({ ...draft, structure })}
          />
        </FormSection>
      )}
      <FormSection title="Reference">
        <SrcField value={draft.src} onChange={(v) => set('src', v)} />
      </FormSection>
    </>
  );
}
