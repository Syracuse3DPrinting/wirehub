/**
 * The lines of an item with authored structure (a generic assembly, `specs/item-backbone.md` §5.6):
 * one dense row per line — the child by name and part number, quantity, unit, reference
 * designators, alternates, note — and an add row that searches every item the way Quick open does
 * (`item-search.ts`). Keyboard: type in the add box, Up/Down, Enter adds the line and puts the caret
 * in its quantity; Alt+Up / Alt+Down move the focused line; Delete on an empty field is never a
 * removal (the row's × button is).
 */

import { IconArrowDown, IconArrowUp, IconX } from '@tabler/icons-react';
import { useMemo, useRef, useState, type JSX, type KeyboardEvent } from 'react';

import { UOM_LIST, itemTypeById, newLine, parseRefs, uomLabel, type Db, type ItemRef, type StructureLine, type Uom } from '@wirehub/model';

import { designItemEntries, libraryItemEntries, searchItems, type ItemSearchEntry } from '../item-search.ts';
import { ShowObsoleteToggle, useShowObsolete } from '../picker-lifecycle.tsx';
import { IconButton } from '../ui/Button.tsx';
import { Chip } from '../ui/Chip.tsx';
import { Combobox, type ComboboxOption } from '../ui/Combobox.tsx';
import { Input } from '../ui/Field.tsx';
import { NumberInput } from '../ui/NumberInput.tsx';
import { Popover } from '../ui/Overlays.tsx';
import { Select } from '../ui/Select.tsx';

export interface StructureLinesEditorProps {
  lines: readonly StructureLine[];
  onChange: (next: StructureLine[]) => void;
  db: Db;
  /** the designs a line may name (cables, sub-assemblies) */
  designs?: readonly { id: string; label?: string; kind?: string; productRef?: string }[];
  /** the item being edited: never offered as its own child */
  self?: string;
  readOnly?: boolean;
}

const UNITS = UOM_LIST.map((u) => ({ value: u, label: uomLabel(u) }));
const valueOf = (e: Pick<ItemSearchEntry, 'type' | 'id'>): string => `${e.type}\u0000${e.id}`;

/** The search a line's child is picked with: every item, best match first. */
function useItemSearch(db: Db, designs: StructureLinesEditorProps['designs'], self: string | undefined): { entries: ItemSearchEntry[]; search: (q: string) => ComboboxOption[] } {
  const [showObsolete] = useShowObsolete();
  const entries = useMemo(() => [...designItemEntries(designs ?? []), ...libraryItemEntries(db)].filter((e) => !(e.kind === 'items' && e.id === self)), [db, designs, self]);
  const offered = useMemo(() => (showObsolete ? entries : entries.filter((e) => e.lifecycle !== 'obsolete')), [entries, showObsolete]);
  const search = useMemo(
    () => (q: string): ComboboxOption[] =>
      searchItems(offered, q, 40).map((e) => ({ value: valueOf(e), label: e.label, hint: [e.pn, e.typeLabel ?? itemTypeById(db, e.type)?.label, e.lifecycleNote].filter((t) => t !== undefined && t !== '').join(' · ') })),
    [offered, db],
  );
  return { entries, search };
}

export function StructureLinesEditor(props: StructureLinesEditorProps): JSX.Element {
  const { lines, onChange, db, readOnly } = props;
  const { entries, search } = useItemSearch(db, props.designs, props.self);
  const byValue = useMemo(() => new Map(entries.map((e) => [valueOf(e), e] as const)), [entries]);
  const nameOf = (ref: ItemRef): { label: string; pn?: string; type: string } => {
    const e = byValue.get(valueOf(ref)) ?? byValue.get(valueOf({ type: ref.type === 'subassembly' ? 'cable' : ref.type === 'cable' ? 'subassembly' : ref.type, id: ref.id }));
    return { label: e?.label ?? ref.id, ...(e?.pn === undefined ? {} : { pn: e.pn }), type: e?.typeLabel ?? itemTypeById(db, ref.type)?.label ?? ref.type };
  };
  const [addKey, setAddKey] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const focusQty = (key: string): void => {
    requestAnimationFrame(() => root.current?.querySelector<HTMLInputElement>(`tr[data-line="${CSS.escape(key)}"] input`)?.focus());
  };
  const set = (index: number, next: StructureLine): void => onChange(lines.map((l, i) => (i === index ? next : l)));
  const move = (index: number, by: -1 | 1): void => {
    const to = index + by;
    if (to < 0 || to >= lines.length) return;
    const next = [...lines];
    [next[index], next[to]] = [next[to]!, next[index]!];
    onChange(next);
    focusQty(lines[index]!.key);
  };
  const add = (value: string): void => {
    const e = byValue.get(value);
    if (e === undefined) return;
    const uom = (itemTypeById(db, e.type)?.uom ?? 'ea') as Uom;
    const line = newLine(lines, { type: e.type, id: e.id }, uom);
    onChange([...lines, line]);
    setAddKey((n) => n + 1);
    focusQty(line.key);
  };
  const rowKeys = (index: number) => (event: KeyboardEvent<HTMLTableRowElement>): void => {
    if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    move(index, event.key === 'ArrowUp' ? -1 : 1);
  };

  return (
    <div ref={root} className="cs-lines" data-testid="structure-lines">
      {lines.length === 0 ? null : <table className="cs-used-table cs-lines-table">
        <thead>
          <tr>
            <th className="cs-num" title="Line, in the order the BOM prints">#</th>
            <th>Item</th>
            <th>PN</th>
            <th className="cs-num">Qty</th>
            <th>Unit</th>
            <th title="Reference designators, separated by spaces or commas">Refs</th>
            <th title="Parts that may be used in its place, in preference order">Alt</th>
            <th>Note</th>
            {readOnly === true ? null : <th aria-label="Line actions" />}
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => {
            const name = nameOf(line.child);
            return (
              <tr key={line.key} data-line={line.key} onKeyDown={rowKeys(index)}>
                <td className="cs-num cs-mono text-dim">{index + 1}</td>
                <td title={`${name.type}${line.child.rev === undefined ? '' : ` · pinned to revision ${line.child.rev}`}`}>
                  <span>{name.label}</span> <Chip tone="neutral">{name.type}</Chip>
                </td>
                <td className="cs-mono">{name.pn ?? '—'}</td>
                <td className="cs-lines-qty">
                  <NumberInput aria-label={`Quantity of ${name.label}`} value={line.qty} min={0} disabled={readOnly} onChange={(n) => (n === null || n <= 0 ? undefined : set(index, { ...line, qty: n }))} />
                </td>
                <td className="cs-lines-unit">
                  <Select aria-label={`Unit of ${name.label}`} value={line.uom} options={UNITS} disabled={readOnly} onValueChange={(u) => set(index, { ...line, uom: u as Uom })} />
                </td>
                <td>
                  <Input
                    aria-label={`Reference designators of ${name.label}`}
                    mono
                    disabled={readOnly}
                    key={(line.refs ?? []).join(' ')}
                    defaultValue={(line.refs ?? []).join(' ')}
                    onBlur={(e) => {
                      const refs = parseRefs(e.target.value);
                      const { refs: _old, ...rest } = line;
                      if (refs.join(' ') !== (line.refs ?? []).join(' ')) set(index, refs.length === 0 ? rest : { ...rest, refs });
                    }}
                  />
                </td>
                <td>
                  <Alternates line={line} search={search} byValue={byValue} nameOf={nameOf} readOnly={readOnly === true} onChange={(next) => set(index, next)} />
                </td>
                <td>
                  <Input
                    aria-label={`Note on ${name.label}`}
                    disabled={readOnly}
                    key={line.note ?? ''}
                    defaultValue={line.note ?? ''}
                    onBlur={(e) => {
                      const note = e.target.value.trim();
                      const { note: _old, ...rest } = line;
                      if (note !== (line.note ?? '')) set(index, note === '' ? rest : { ...rest, note });
                    }}
                  />
                </td>
                {readOnly === true ? null : (
                  <td className="cs-lines-actions">
                    <IconButton label="Move up (Alt+Up)" icon={<IconArrowUp size={14} />} disabled={index === 0} onClick={() => move(index, -1)} />
                    <IconButton label="Move down (Alt+Down)" icon={<IconArrowDown size={14} />} disabled={index === lines.length - 1} onClick={() => move(index, 1)} />
                    <IconButton label={`Remove ${name.label}`} icon={<IconX size={14} />} onClick={() => onChange(lines.filter((_, i) => i !== index))} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>}
      {readOnly === true ? null : (
        <div className="cs-lines-add">
          <Combobox key={addKey} aria-label="Add a line" placeholder="Add a line: name or part number…" options={[]} search={search} value={null} onValueChange={add} />
          <ShowObsoleteToggle />
        </div>
      )}
    </div>
  );
}

function Alternates(props: {
  line: StructureLine;
  search: (q: string) => ComboboxOption[];
  byValue: ReadonlyMap<string, ItemSearchEntry>;
  nameOf: (ref: ItemRef) => { label: string; pn?: string };
  readOnly: boolean;
  onChange: (next: StructureLine) => void;
}): JSX.Element {
  const { line } = props;
  const alts = line.alternates ?? [];
  const [key, setKey] = useState(0);
  const write = (next: NonNullable<StructureLine['alternates']>): void => {
    const { alternates: _old, ...rest } = line;
    props.onChange(next.length === 0 ? rest : { ...rest, alternates: next });
  };
  const text = alts.map((a) => props.nameOf(a.child).label).join(', ');
  return (
    <Popover
      aria-label="Alternates"
      trigger={
        <button type="button" className="cs-small" title={alts.length === 0 ? 'No alternates' : text} disabled={props.readOnly && alts.length === 0}>
          {alts.length === 0 ? '—' : alts.length}
        </button>
      }
    >
      <div className="cs-lines-alts">
        {alts.map((a, i) => (
          <div key={`${a.child.type}/${a.child.id}`} className="cs-lines-alt">
            <span>{props.nameOf(a.child).label}</span>
            <span className="cs-mono text-dim">{props.nameOf(a.child).pn ?? ''}</span>
            {props.readOnly ? null : <IconButton label="Remove alternate" icon={<IconX size={12} />} onClick={() => write(alts.filter((_, j) => j !== i))} />}
          </div>
        ))}
        {props.readOnly ? null : (
          <Combobox
            key={key}
            aria-label="Add an alternate"
            placeholder="Add an alternate…"
            options={[]}
            search={props.search}
            value={null}
            onValueChange={(v) => {
              const e = props.byValue.get(v);
              if (e === undefined || alts.some((a) => a.child.id === e.id && a.child.type === e.type)) return;
              write([...alts, { child: { type: e.type, id: e.id } }]);
              setKey((n) => n + 1);
            }}
          />
        )}
      </div>
    </Popover>
  );
}
