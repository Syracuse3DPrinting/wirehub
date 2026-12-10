/**
 * The one item search: what Quick open (Ctrl+K) lists for library records, and what an assembly's
 * line editor offers when a line is added — every record by name, id, part number (a family PN
 * `CBL-00012-3X` finds its lengths), maker part numbers and customers' numbers, best match first.
 *
 * Pure and IO-free: the host hands in the library and the designs.
 */

import { itemTypeById, lifecycleOf, makersOf, supersededByName, type Db, type ItemRef, type LifecycleState } from '@wirehub/model';

import type { LibraryKind } from './definitions.ts';

export interface ItemSearchEntry {
  /** the Library tab it opens in; `designs` for a cable or sub-assembly design */
  kind: LibraryKind | 'designs';
  /** its item type (`connector`, `pcba`, `cable`, `assembly`, a custom type) */
  type: string;
  id: string;
  label: string;
  /** its part number (a kit's SKU, a board's with its revision), shown and searched */
  pn?: string;
  /** maker part numbers and customers' numbers, searched too */
  others?: string[];
  /** the type's name, for a result row */
  typeLabel?: string;
  /** set when not Released or Draft: `superseded` or `obsolete`, with `Superseded by …` */
  lifecycle?: LifecycleState;
  lifecycleNote?: string;
}

/** `cbl-000 12` → `CBL-00012`: upper case, no whitespace. */
export function normalizePn(text: string): string {
  return text.toUpperCase().replace(/\s+/g, '');
}

const FAMILY = /^(.+-)([0-9X]?)X$/;
const FULL = /^(.+-)([0-9]?)[0-9]$/;

/**
 * Does `pn` answer to `query`? A substring of the PN (`00012`, `CBL-00012`),
 * a family query (`CBL-00012-3X` finds `-30`…`-39`), or a length inside a
 * family PN (`CBL-00012-35` finds the drawing's `CBL-00012-3X`).
 */
export function pnMatches(query: string, pn: string): boolean {
  const q = normalizePn(query);
  const t = normalizePn(pn);
  if (q === '' || t === '') return false;
  if (t.includes(q)) return true;
  const lead = (m: RegExpExecArray): string => (m[2] === 'X' ? '' : (m[2] as string));
  const family = FAMILY.exec(q);
  if (family !== null && FULL.test(t) && t.startsWith(`${family[1]}${lead(family)}`)) return true;
  const tFamily = FAMILY.exec(t);
  const full = FULL.exec(q);
  return tFamily !== null && full !== null && full[1] === tFamily[1] && (lead(tFamily) === '' || full[2] === lead(tFamily));
}

function othersOf(record: Parameters<typeof makersOf>[0] & { customerNumbers?: readonly { customer: string; number: string }[] }): { others?: string[] } {
  const others = [...makersOf(record).filter((m) => m.mpn !== '').map((m) => m.mpn), ...(record.customerNumbers ?? []).map((c) => c.number)];
  return others.length === 0 ? {} : { others };
}

const pnOf = (pn: string | undefined): { pn?: string } => (pn === undefined || pn.trim() === '' ? {} : { pn: pn.trim() });

/** Every library record as a search entry. */
export function libraryItemEntries(db: Db): ItemSearchEntry[] {
  return withLifecycle(db, [
    ...db.connectors.map((d): ItemSearchEntry => ({ kind: 'connectors', type: 'connector', id: d.id, label: d.label, ...pnOf(d.partNumber), ...othersOf(d) })),
    ...db.components.map((d): ItemSearchEntry => ({ kind: 'components', type: 'component', id: d.id, label: d.label, ...pnOf(d.partNumber), ...othersOf(d) })),
    ...db.wires.map((d): ItemSearchEntry => ({ kind: 'wires', type: 'wire', id: d.id, label: d.label, ...pnOf(d.partNumber), ...othersOf(d) })),
    ...db.pcbas.map((d): ItemSearchEntry => ({ kind: 'pcbas', type: 'pcba', id: d.id, label: d.label || 'Unnamed board', ...pnOf(d.partNumber === '' ? undefined : `${d.partNumber}${d.revision === '' ? '' : ` ${d.revision}`}`), ...othersOf(d) })),
    ...(db.mechanicals ?? []).map((d): ItemSearchEntry => ({ kind: 'mechanicals', type: 'mechanical', id: d.id, label: d.label, ...pnOf(d.partNumber), ...othersOf(d) })),
    ...(db.kits ?? []).map((d): ItemSearchEntry => ({ kind: 'kits', type: 'kit', id: d.id, label: d.label, ...pnOf(d.sku) })),
    ...(db.items ?? []).map((d): ItemSearchEntry => ({ kind: 'items', type: d.type, id: d.id, label: d.label, ...pnOf(d.partNumber), ...othersOf(d), ...(itemTypeById(db, d.type) === undefined ? {} : { typeLabel: itemTypeById(db, d.type)!.label }) })),
  ]);
}

/** Each entry with its record's lifecycle when Superseded or Obsolete (pickers hide Obsolete by default). */
function withLifecycle(db: Db, entries: ItemSearchEntry[]): ItemSearchEntry[] {
  return entries.map((e) => {
    const list = (db as unknown as Record<string, readonly { id: string; lifecycle?: LifecycleState; status?: string; supersededBy?: ItemRef }[] | undefined>)[e.kind];
    const record = list?.find((r) => r.id === e.id);
    if (record === undefined) return e;
    const lifecycle = lifecycleOf(record);
    if (lifecycle === 'obsolete') return { ...e, lifecycle, lifecycleNote: 'Obsolete' };
    if (lifecycle !== 'superseded') return e;
    const by = supersededByName(db, record);
    return { ...e, lifecycle, lifecycleNote: by === undefined ? 'Superseded' : `Superseded by ${by}` };
  });
}

/** The designs as search entries (a cable, or a design kept as a sub-assembly). */
export function designItemEntries(designs: readonly { id: string; label?: string; kind?: string; productRef?: string }[]): ItemSearchEntry[] {
  return designs.map((d) => ({ kind: 'designs', type: d.kind === 'subassembly' ? 'subassembly' : 'cable', id: d.id, label: d.label ?? d.id, ...pnOf(d.productRef), typeLabel: d.kind === 'subassembly' ? 'Sub-assembly' : 'Cable' }));
}

/**
 * How well a row answers the query, best first: 0 its own PN, id or name exactly; 1 its own PN
 * contains it; 2 anything else.
 */
export function itemSearchRank(query: string, own: { id: string; label: string; pn?: string | undefined }): number {
  const q = query.trim().toLowerCase();
  if (q === '') return 2;
  const pn = own.pn === undefined ? '' : normalizePn(own.pn.split(' ')[0] ?? '');
  const nq = normalizePn(q);
  if (own.id.toLowerCase() === q || own.label.toLowerCase() === q || (nq !== '' && pn === nq)) return 0;
  if (nq !== '' && pn.includes(nq)) return 1;
  return 2;
}

/** Case-insensitive substring match over any field. */
export function textMatches(fields: readonly string[], query: string): boolean {
  if (query === '') return true;
  const needle = query.toLowerCase();
  return fields.some((field) => field.toLowerCase().includes(needle));
}

/** Whether an entry answers to the query. */
export function itemEntryMatches(entry: ItemSearchEntry, query: string): boolean {
  return textMatches([entry.label, entry.id, entry.pn ?? '', ...(entry.others ?? [])], query) || (entry.pn !== undefined && pnMatches(query, entry.pn));
}

/** The entries that answer to the query, best first, at most `limit`. */
export function searchItems(entries: readonly ItemSearchEntry[], query: string, limit = 20): ItemSearchEntry[] {
  return entries
    .filter((e) => itemEntryMatches(e, query))
    .map((entry, i) => ({ entry, i, score: itemSearchRank(query, entry) }))
    .sort((a, b) => a.score - b.score || a.i - b.i)
    .map(({ entry }) => entry)
    .slice(0, limit);
}

/** The child reference a search entry stands for. */
export function refOfEntry(entry: ItemSearchEntry): ItemRef {
  return { type: entry.type, id: entry.id };
}
