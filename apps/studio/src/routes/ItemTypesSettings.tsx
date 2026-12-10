/**
 * Settings › Item types (`server/items-api.ts`, `specs/item-backbone.md` §3): the hub's item types —
 * the built-ins (an owner may rename them and add attributes) and its own (a bracket, a label, a
 * document) with their attribute schema, numbering kind, file role and allowed lifecycle states.
 * No code: a custom type's records live in the Library's Items tab with the generic editor.
 */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';

import { LIFECYCLE_LABELS, LIFECYCLE_STATES, type AttributeDef, type Dimension, type ItemTypeDef, type LifecycleState } from '@wirehub/model';
import { Button, Checkbox, Chip, Input, Select } from '@wirehub/editor-react';

import { newRecordId } from '../display.ts';
import { createItemType, deleteItemType, itemTypesKey, loadItemTypes, saveItemType, type ItemTypeRow, type ItemTypesView } from '../items.browser.ts';
import { useStudio } from '../studio-context.tsx';

const KIND_LABEL: Record<AttributeDef['kind'], string> = {
  text: 'Text',
  number: 'Number',
  quantity: 'Quantity',
  boolean: 'Yes / no',
  enum: 'Choice',
  date: 'Date',
  item: 'Item',
};
const NOT_NUMBERED = '__none__';

const optionsText = (a: AttributeDef): string => (a.options ?? []).map((o) => o.label).join(', ');
const optionsOf = (text: string): { value: string; label: string }[] =>
  text.split(',').map((t) => t.trim()).filter((t) => t !== '').map((label) => ({ value: newRecordId(label, [], 'option'), label }));

function AttributeRows(props: { value: AttributeDef[]; units: Record<string, string[]>; types: readonly ItemTypeRow[]; onChange: (next: AttributeDef[]) => void }): JSX.Element {
  const { value, onChange } = props;
  const set = (i: number, patch: Partial<AttributeDef>): void => onChange(value.map((a, at) => (at === i ? ({ ...a, ...patch } as AttributeDef) : a)));
  const setKind = (i: number, kind: AttributeDef['kind']): void => {
    const { quantity: _q, options: _o, itemType: _t, ...rest } = value[i]!;
    onChange(value.map((a, at) => (at !== i ? a : { ...rest, kind, ...(kind === 'quantity' ? { quantity: { dimension: 'length' as Dimension, unit: 'mm' } } : {}), ...(kind === 'enum' ? { options: [] } : {}) })));
  };
  const move = (i: number, by: number): void => {
    const j = i + by;
    if (j < 0 || j >= value.length) return;
    const next = [...value];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };
  return (
    <table className="cs-rows w-full" aria-label="Attributes">
      <thead>
        <tr>
          <th scope="col">Name</th>
          <th scope="col">Kind</th>
          <th scope="col" title="The unit of a quantity, the options of a choice, the type an item attribute names">Unit / options</th>
          <th scope="col" title="A record without it gets a finding (never a refusal)">Required</th>
          <th scope="col">Tooltip</th>
          <th scope="col"><span className="cs-visually-hidden">Order</span></th>
        </tr>
      </thead>
      <tbody>
        {value.map((a, i) => (
          <tr key={i} data-attribute={a.key}>
            <td>
              <Input
                aria-label={`Attribute ${i + 1} name`}
                value={a.label}
                onChange={(e) => {
                  const label = e.target.value;
                  const follows = a.key === '' || a.key === newRecordId(a.label, value.filter((_, at) => at !== i).map((x) => x.key), 'attribute');
                  set(i, { label, ...(follows ? { key: newRecordId(label, value.filter((_, at) => at !== i).map((x) => x.key), 'attribute') } : {}) });
                }}
              />
            </td>
            <td>
              <Select aria-label={`Attribute ${i + 1} kind`} value={a.kind} options={(Object.keys(KIND_LABEL) as AttributeDef['kind'][]).map((k) => ({ value: k, label: KIND_LABEL[k] }))} onValueChange={(k) => setKind(i, k as AttributeDef['kind'])} />
            </td>
            <td>
              {a.kind === 'quantity' ? (
                <span className="flex gap-1">
                  <Select
                    className="w-32"
                    aria-label={`Attribute ${i + 1} dimension`}
                    value={a.quantity?.dimension ?? 'length'}
                    options={Object.keys(props.units).map((d) => ({ value: d, label: d }))}
                    onValueChange={(d) => set(i, { quantity: { dimension: d as Dimension, unit: props.units[d]?.[0] ?? '' } })}
                  />
                  <Select
                    aria-label={`Attribute ${i + 1} unit`}
                    value={a.quantity?.unit ?? 'mm'}
                    options={(props.units[a.quantity?.dimension ?? 'length'] ?? []).map((u) => ({ value: u, label: u }))}
                    onValueChange={(unit) => set(i, { quantity: { dimension: a.quantity?.dimension ?? 'length', unit } })}
                  />
                </span>
              ) : a.kind === 'enum' ? (
                <Input aria-label={`Attribute ${i + 1} options`} placeholder="Steel, Aluminium, Plastic" defaultValue={optionsText(a)} onBlur={(e) => set(i, { options: optionsOf(e.target.value) })} />
              ) : a.kind === 'item' ? (
                <Select
                  aria-label={`Attribute ${i + 1} item type`}
                  value={a.itemType ?? NOT_NUMBERED}
                  options={[{ value: NOT_NUMBERED, label: 'Any item' }, ...props.types.filter((t) => t.list === 'items').map((t) => ({ value: t.id, label: t.label }))]}
                  onValueChange={(t) => { const { itemType: _t, ...rest } = a; onChange(value.map((x, at) => (at === i ? (t === NOT_NUMBERED ? rest : { ...rest, itemType: t }) : x))); }}
                />
              ) : (
                <span className="text-faint">—</span>
              )}
            </td>
            <td>
              <Checkbox aria-label={`Attribute ${i + 1} required`} checked={a.required === true} onCheckedChange={(c) => { const { required: _r, ...rest } = a; onChange(value.map((x, at) => (at === i ? (c ? { ...rest, required: true } : rest) : x))); }} />
            </td>
            <td>
              <Input aria-label={`Attribute ${i + 1} tooltip`} value={a.help ?? ''} onChange={(e) => { const { help: _h, ...rest } = a; onChange(value.map((x, at) => (at === i ? (e.target.value === '' ? rest : { ...rest, help: e.target.value }) : x))); }} />
            </td>
            <td className="whitespace-nowrap">
              <Button type="button" variant="ghost" size="xs" aria-label={`Move attribute ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
              <Button type="button" variant="ghost" size="xs" aria-label={`Move attribute ${i + 1} down`} disabled={i === value.length - 1} onClick={() => move(i, 1)}>↓</Button>
              <Button type="button" variant="ghost" size="xs" aria-label={`Remove attribute ${i + 1}`} onClick={() => onChange(value.filter((_, at) => at !== i))}>✕</Button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TypeForm(props: { value: ItemTypeDef; builtIn: boolean; isNew: boolean; view: ItemTypesView; onChange: (next: ItemTypeDef) => void }): JSX.Element {
  const { value, onChange, view } = props;
  const states = value.lifecycle ?? LIFECYCLE_STATES;
  const toggleState = (s: LifecycleState, on: boolean): void => {
    const next = LIFECYCLE_STATES.filter((x) => (x === s ? on : states.includes(x)));
    const { lifecycle: _l, ...rest } = value;
    onChange(next.length === LIFECYCLE_STATES.length || next.length === 0 ? rest : { ...rest, lifecycle: next });
  };
  const numberingOptions = [{ value: NOT_NUMBERED, label: 'Not numbered' }, ...[...new Set([...view.numberingKinds, ...(value.id === '' ? [] : [value.id])])].map((k) => ({ value: k, label: k === value.id ? `${k} (its own)` : k }))];
  return (
    <div className="space-y-2" aria-label="Item type form">
      <div className="grid grid-cols-3 gap-2">
        <label className="flex min-w-0 flex-col gap-0.5">
          <span>Name</span>
          <Input aria-label="Type name" value={value.label} onChange={(e) => onChange({ ...value, label: e.target.value, ...(props.isNew ? { id: newRecordId(e.target.value, view.types.map((t) => t.id), 'type') } : {}) })} />
        </label>
        <label className="flex min-w-0 flex-col gap-0.5">
          <span>Plural</span>
          <Input aria-label="Type plural" placeholder={`${value.label || 'Item'}s`} value={value.plural ?? ''} onChange={(e) => { const { plural: _p, ...rest } = value; onChange(e.target.value === '' ? rest : { ...rest, plural: e.target.value }); }} />
        </label>
        {props.builtIn ? null : (
          <label className="flex min-w-0 flex-col gap-0.5" title="The part-number kind the numbering scheme numbers it as (Settings › Part numbering gives a kind its prefix)">
            <span>Numbered as</span>
            <Select aria-label="Numbered as" value={value.numbering ?? NOT_NUMBERED} options={numberingOptions} onValueChange={(k) => { const { numbering: _n, ...rest } = value; onChange(k === NOT_NUMBERED ? rest : { ...rest, numbering: k }); }} />
          </label>
        )}
      </div>
      {props.builtIn ? null : (
        <span className="inline-flex" title="Its records list what they are made of, as an assembly does (Structure tab, BOM)">
          <Checkbox
            label="Has lines"
            checked={value.structure === 'authored'}
            onCheckedChange={(on) => { const { structure: _s, ...rest } = value; onChange(on ? { ...rest, structure: 'authored' } : rest); }}
          />
        </span>
      )}
      {props.builtIn ? null : (
        <label className="flex max-w-xs min-w-0 flex-col gap-0.5" title="The role a newly attached file gets: drawing, datasheet, firmware">
          <span>File role</span>
          <Input aria-label="File role" placeholder="datasheet" value={value.files?.role ?? ''} onChange={(e) => { const { files: _f, ...rest } = value; const role = e.target.value.trim().toLowerCase(); onChange(role === '' ? rest : { ...rest, files: { role } }); }} />
        </label>
      )}
      <div className="flex flex-wrap items-center gap-3" aria-label="Lifecycle states">
        <span title="The states its records may be in">Lifecycle</span>
        {LIFECYCLE_STATES.map((s) => (
          <Checkbox key={s} label={LIFECYCLE_LABELS[s]} checked={states.includes(s)} onCheckedChange={(on) => toggleState(s, on)} />
        ))}
      </div>
      <AttributeRows value={[...value.attributes]} units={view.units} types={view.types} onChange={(attributes) => onChange({ ...value, attributes })} />
      <Button type="button" variant="ghost" size="xs" onClick={() => onChange({ ...value, attributes: [...value.attributes, { key: '', label: '', kind: 'text' }] })}>Add attribute</Button>
    </div>
  );
}

/** What is stored for a row: the fields the form edits, nothing derived. */
function rowOf(t: ItemTypeDef & Partial<Pick<ItemTypeRow, 'own' | 'records' | 'etag'>>): ItemTypeDef {
  const { own: _o, records: _r, etag: _e, builtIn: _b, ...rest } = t as ItemTypeRow & { builtIn?: true };
  return { ...rest, attributes: rest.attributes.filter((a) => a.label.trim() !== '') };
}

export function ItemTypesSettings(): JSX.Element {
  const client = useQueryClient();
  const { me } = useStudio();
  const owner = me?.role === undefined || me.role === 'owner';
  const query = useQuery({ queryKey: itemTypesKey, queryFn: async () => { const out = await loadItemTypes(); if (!out.ok) throw new Error(out.message); return out.value; } });
  const view = query.data;
  const [editing, setEditing] = useState<{ value: ItemTypeDef; row?: ItemTypeRow } | undefined>(undefined);
  const [busy, setBusy] = useState(false);

  const after = async (out: { ok: boolean; message?: string; hint?: string }, done: string): Promise<boolean> => {
    if (!out.ok) {
      toast.error(out.message ?? 'Not saved.', { description: out.hint });
      return false;
    }
    await client.invalidateQueries({ queryKey: itemTypesKey });
    // the Library, the palette and every editor read the types from the catalog
    void client.invalidateQueries({ queryKey: ['studio', 'db'] });
    toast.success(done);
    return true;
  };
  const save = async (): Promise<void> => {
    if (editing === undefined) return;
    const row = rowOf(editing.value);
    setBusy(true);
    const out = editing.row === undefined ? await createItemType(row) : await saveItemType(row, editing.row.etag);
    setBusy(false);
    if (await after(out, `Saved ${row.label}.`)) setEditing(undefined);
  };
  const remove = async (t: ItemTypeRow): Promise<void> => {
    setBusy(true);
    const out = await deleteItemType(t.id, t.etag);
    setBusy(false);
    await after(out, t.builtIn === true ? `${t.label} reset.` : `Removed ${t.label}.`);
  };

  if (view === undefined) return <div className="text-faint">{query.isError ? 'The item types could not be read.' : 'Loading…'}</div>;
  const custom = view.types.filter((t) => t.builtIn !== true);
  const builtIn = view.types.filter((t) => t.builtIn === true);
  const row = (t: ItemTypeRow): JSX.Element => (
    <li key={t.id} className="my-1 flex flex-wrap items-center gap-2 border border-line p-2" data-item-type={t.id}>
      <b>{t.label}</b>
      <span className="text-faint">{t.records} record{t.records === 1 ? '' : 's'}</span>
      {t.attributes.length > 0 ? <Chip title={t.attributes.map((a) => a.label).join(', ')}>{t.attributes.length} attribute{t.attributes.length === 1 ? '' : 's'}</Chip> : null}
      {t.numbering === undefined || t.list !== 'items' ? null : <Chip title="Part-number kind">{t.numbering}</Chip>}
      {t.lifecycle === undefined ? null : <Chip title="Allowed lifecycle states">{t.lifecycle.map((s) => LIFECYCLE_LABELS[s]).join(' · ')}</Chip>}
      {t.builtIn === true && t.own ? <Chip title="Its label, attributes or states are this hub's">changed</Chip> : null}
      {owner ? (
        <span className="ml-auto flex gap-1">
          <Button type="button" variant="ghost" size="xs" onClick={() => setEditing({ value: rowOf(t), row: t })}>Edit…</Button>
          {t.own && (t.builtIn === true || t.records === 0) ? (
            <Button type="button" variant="ghost" size="xs" disabled={busy} title={t.builtIn === true ? 'Back to the built-in label and attributes' : undefined} onClick={() => void remove(t)}>
              {t.builtIn === true ? 'Reset' : 'Remove'}
            </Button>
          ) : null}
        </span>
      ) : null}
    </li>
  );
  return (
    <section className="max-w-4xl" data-testid="item-types-settings">
      <h3 className="mt-0">Your types</h3>
      {custom.length === 0 ? <div className="text-faint">None yet.</div> : <ul>{custom.map(row)}</ul>}
      {owner && editing === undefined ? (
        <Button type="button" className="mt-2" size="xs" onClick={() => setEditing({ value: { id: '', label: '', list: 'items', editor: 'generic', attributes: [] } })}>New item type</Button>
      ) : null}
      {editing === undefined ? null : (
        <div className="mt-2 border border-line p-2" data-testid="item-type-editor">
          <TypeForm value={editing.value} builtIn={editing.row?.builtIn === true} isNew={editing.row === undefined} view={view} onChange={(value) => setEditing({ ...editing, value })} />
          <div className="mt-2 flex gap-2">
            <Button type="button" variant="primary" disabled={busy || editing.value.label.trim() === ''} onClick={() => void save()}>Save type</Button>
            <Button type="button" variant="ghost" size="xs" onClick={() => setEditing(undefined)}>Cancel</Button>
          </div>
        </div>
      )}
      <h3>Built in</h3>
      <ul>{builtIn.map(row)}</ul>
    </section>
  );
}
