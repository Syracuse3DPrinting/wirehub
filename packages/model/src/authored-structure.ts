/**
 * Authored structure (`specs/item-backbone.md` §5.6): the lines a person writes for an item of a
 * type with `structure: 'authored'` — the built-in generic assembly, or a custom type that asks
 * for it. A line names any item (a cable or sub-assembly design, a board, a kit, a stock, a custom
 * item, another assembly) with a quantity in a unit, reference designators, alternates and a note.
 * It is "a box containing a cable, a board, a label and a manual".
 *
 * The lines live on the record (`structure`), so files, packs and the git mirror carry them with
 * no new format. A saved revision freezes them with every child resolved to the revision it used
 * (`pinLines`): a working line that names no revision follows the child's newest released
 * revision (else its newest saved one) at the moment of the save, so a released assembly never
 * changes when a child does. A line may also pin a revision by itself.
 *
 * Pure: records in, lines and findings out.
 */

import type { GenericItem } from './generic-items.ts';
import { itemTypeById } from './item-types.ts';
import { isItemRef, lifecycleOf, type ItemRef, type LifecycleCarrier } from './items.ts';
import type { Db, Issue } from './model.ts';
import type { StructureLine } from './structure.ts';
import { isUom, type Uom } from './uom.ts';

/** The authored lines of a record, as stored (an absent or malformed list reads as none). */
export function authoredLines(record: { structure?: unknown }): StructureLine[] {
  return Array.isArray(record.structure) ? (record.structure as StructureLine[]).filter((l) => typeof l === 'object' && l !== null && isItemRef((l as StructureLine).child)) : [];
}

/** The next free host-assigned line key (`l1`, `l2` …): stable once given, never reused within the list. */
export function nextLineKey(lines: readonly Pick<StructureLine, 'key'>[]): string {
  let n = 0;
  for (const line of lines) {
    const m = /^l(\d+)$/.exec(line.key);
    if (m !== null) n = Math.max(n, Number(m[1]));
  }
  return `l${n + 1}`;
}

/** A new line for `child`, counted in `uom` (the child type's unit; default `ea`). */
export function newLine(lines: readonly Pick<StructureLine, 'key'>[], child: ItemRef, uom: Uom = 'ea'): StructureLine {
  return { key: nextLineKey(lines), child: { type: child.type, id: child.id, ...(child.variant === undefined ? {} : { variant: child.variant }) }, qty: 1, uom };
}

/** Reference designators as typed: split on commas and spaces, empty ones dropped, order kept. */
export function parseRefs(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((r) => r.trim()).filter((r) => r !== ''))];
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

/** What is wrong with a list of authored lines, as a person would save it (empty = fine). */
export function authoredLineProblems(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return ['structure is a list of lines { key, child, qty, uom }'];
  if (value.length > 2000) return ['at most 2000 lines'];
  const out: string[] = [];
  const keys = new Set<string>();
  value.forEach((raw, i) => {
    const at = `line ${i + 1}`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return void out.push(`${at} must be { key, child, qty, uom }`);
    const l = raw as Record<string, unknown>;
    if (typeof l['key'] !== 'string' || !KEY.test(l['key'])) out.push(`${at}: key must be a short id (l1)`);
    else if (keys.has(l['key'])) out.push(`${at}: key '${l['key']}' is used twice`);
    else keys.add(l['key']);
    if (!isItemRef(l['child'])) out.push(`${at}: child names an item as { type, id }`);
    else {
      const rev = (l['child'] as ItemRef).rev;
      if (rev !== undefined && !(Number.isInteger(rev) && rev >= 0)) out.push(`${at}: child.rev is a saved revision number`);
    }
    if (typeof l['qty'] !== 'number' || !Number.isFinite(l['qty']) || l['qty'] <= 0) out.push(`${at}: qty must be a number above 0`);
    if (!isUom(l['uom'])) out.push(`${at}: uom must be one of ea, set, mm, m, g, kg, ml, l, cm2`);
    if (l['refs'] !== undefined && (!Array.isArray(l['refs']) || l['refs'].some((r) => typeof r !== 'string'))) out.push(`${at}: refs must be a list of designators`);
    if (l['note'] !== undefined && typeof l['note'] !== 'string') out.push(`${at}: note must be text`);
    if (l['find'] !== undefined && typeof l['find'] !== 'string') out.push(`${at}: find must be text`);
    if (l['alternates'] !== undefined && (!Array.isArray(l['alternates']) || l['alternates'].some((a) => typeof a !== 'object' || a === null || !isItemRef((a as { child?: unknown }).child)))) {
      out.push(`${at}: alternates must be a list of { child: { type, id }, note? }`);
    }
    for (const k of ['from', 'within']) if (l[k] !== undefined) out.push(`${at}: ${k} is derived, not written`);
  });
  return out;
}

/** Whether a child reference names the same item (and variant) as another; a design's `cable`/`subassembly` are one list. */
export function sameItem(a: ItemRef, b: ItemRef): boolean {
  const t = (type: string): string => (type === 'subassembly' ? 'cable' : type);
  return t(a.type) === t(b.type) && a.id === b.id && (a.variant ?? '') === (b.variant ?? '');
}

/** Every generic item whose authored lines name `ref` (the line and the parent): where it is used in an assembly. */
export function authoredParents(db: Pick<Db, 'items' | 'itemTypes'>, ref: ItemRef): { parent: GenericItem; line: StructureLine; alternate?: true }[] {
  const out: { parent: GenericItem; line: StructureLine; alternate?: true }[] = [];
  for (const item of db.items ?? []) {
    for (const line of authoredLines(item)) {
      if (sameItem(line.child, ref)) out.push({ parent: item, line });
      else if ((line.alternates ?? []).some((a) => sameItem(a.child, ref))) out.push({ parent: item, line, alternate: true });
    }
  }
  return out;
}

/**
 * The lines with every child resolved to a revision: a line that pins one keeps it; another gets
 * `pinOf(child)` (the child's newest released revision, else its newest saved one); a child that
 * keeps no revisions, or has none saved, stays unpinned (it follows its working copy).
 */
export function pinLines(lines: readonly StructureLine[], pinOf: (child: ItemRef) => number | undefined): StructureLine[] {
  return lines.map((line) => {
    if (line.child.rev !== undefined) return line;
    const rev = pinOf(line.child);
    return rev === undefined ? line : { ...line, child: { ...line.child, rev } };
  });
}

/** The lines of a revision whose children are not pinned to a saved revision (what a release would leave following a working copy). */
export function unpinnedLines(lines: readonly StructureLine[], keepsRevisions: (child: ItemRef) => boolean): StructureLine[] {
  return lines.filter((l) => l.child.rev === undefined && keepsRevisions(l.child));
}

/**
 * The findings on the authored lines of one item: a line naming the item itself or a parent above
 * it (a cycle), and a child the library does not have. Designs are not in a `Db`; a design child
 * is checked only when `designIds` is given.
 */
export function authoredStructureIssues(db: Db, item: GenericItem, designIds?: ReadonlySet<string>): Issue[] {
  const type = itemTypeById(db, item.type);
  if (type?.structure !== 'authored' && item.structure === undefined) return [];
  const where = `items/${item.id}`;
  const out: Issue[] = [];
  const label = item.label;
  const lines = authoredLines(item);
  if (type?.structure !== 'authored' && lines.length > 0) {
    out.push({ code: 'structure-not-authored', severity: 'warning', message: `'${label}' keeps lines, but its type ${type?.label ?? item.type} has no structure of its own`, where });
  }
  // a cycle: following item children (assemblies) leads back to this item
  const itemsById = new Map((db.items ?? []).map((i) => [i.id, i] as const));
  const reaches = (start: string, seen: Set<string>): boolean => {
    if (start === item.id) return true;
    if (seen.has(start)) return false;
    seen.add(start);
    const next = itemsById.get(start);
    return next !== undefined && authoredLines(next).some((l) => isGenericChild(db, l.child) && reaches(l.child.id, seen));
  };
  for (const line of lines) {
    const child = line.child;
    if (isGenericChild(db, child) && reaches(child.id, new Set())) {
      out.push({ code: 'structure-cycle', severity: 'error', message: `'${label}' contains ${child.id === item.id ? 'itself' : `'${itemsById.get(child.id)?.label ?? child.id}', which contains it`}`, where });
      continue;
    }
    if (!childExists(db, child, designIds)) out.push({ code: 'structure-child-missing', severity: 'warning', message: `'${label}' line ${line.find ?? line.key} names ${child.type} '${child.id}', which this hub does not have`, where });
    const record = childRecord(db, child);
    if (record !== undefined && lifecycleOf(record) === 'obsolete') out.push({ code: 'uses-obsolete', severity: 'warning', message: `'${label}' line ${line.find ?? line.key} uses ${[record.partNumber ?? record.sku, record.label].filter(Boolean).join(' ') || record.id}, which is Obsolete`, where });
  }
  return out;
}

/** Whether a child is a record of the generic `items` list (an assembly, a custom item). */
export function isGenericChild(db: Pick<Db, 'itemTypes'>, child: ItemRef): boolean {
  return child.type === 'item' || itemTypeById(db, child.type)?.list === 'items';
}

function childExists(db: Db, child: ItemRef, designIds: ReadonlySet<string> | undefined): boolean {
  if (child.type === 'cable' || child.type === 'subassembly' || child.type === 'design') return designIds === undefined || designIds.has(child.id);
  const known = ['connector', 'component', 'wire', 'pcba', 'mechanical', 'kit', 'device'].includes(child.type) || isGenericChild(db, child);
  return !known || childRecord(db, child) !== undefined;
}

/** The library record an item reference names (not a design), or undefined. */
export function childRecord(db: Db, child: ItemRef): (LifecycleCarrier & { id: string; label?: string; partNumber?: string; sku?: string }) | undefined {
  type Row = LifecycleCarrier & { id: string; label?: string; partNumber?: string; sku?: string };
  const find = (list: readonly object[] | undefined): Row | undefined => (list as readonly Row[] | undefined)?.find((r) => r.id === child.id);
  switch (child.type) {
    case 'connector': return find(db.connectors);
    case 'component': return find(db.components);
    case 'wire': return find(db.wires);
    case 'pcba': return find(db.pcbas);
    case 'mechanical': return find(db.mechanicals);
    case 'kit': return find(db.kits);
    case 'device': return find(db.devices);
    default: return isGenericChild(db, child) ? find(db.items) : undefined;
  }
}

/** "Superseded by <part number> <name>" of a record that names its successor, or undefined. */
export function supersededByName(db: Db, record: { supersededBy?: ItemRef | undefined }): string | undefined {
  const ref = record.supersededBy;
  if (ref === undefined) return undefined;
  const r = childRecord(db, ref);
  const pn = r?.partNumber ?? r?.sku;
  return r === undefined ? ref.id : [pn, r.label].filter((t) => t !== undefined && t !== '').join(' ') || r.id;
}

/* ------------------------------------------------------------------ *
 * Roll-up
 * ------------------------------------------------------------------ */

/** One child's figure for a roll-up, per one of the child in the line's unit; undefined = not known. */
export interface LineFigure {
  /** price of the line's whole quantity */
  amount?: number;
  currency?: string;
  /** mass of the line's whole quantity, grams */
  g?: number;
  /** the mass is only a lower bound (something inside it has none) */
  floor?: true;
}

export interface StructureRollUp {
  /** the currency the total is in (the organisation's, or the one every price shares) */
  currency?: string;
  /** sum of the priced lines in that currency */
  cost?: number;
  /** lines without a price */
  unpriced: string[];
  /** lines priced in another currency, left out of the total (no exchange rates here) */
  foreign: string[];
  /** grams, the sum of the lines that have a mass */
  g?: number;
  /** exact: every line has one; floor: some do; unknown: none */
  massBound: 'exact' | 'floor' | 'unknown';
  /** lines without a mass */
  unweighed: string[];
}

/**
 * The cost and mass of one of an item, summed over its bought lines from each line's own figure
 * (the existing roll-ups give them: a library record's price at the line's quantity, a design's
 * BOM cost and derived mass, a nested assembly's own roll-up). A line without a figure is listed,
 * never counted as zero; a price in another currency is listed beside the total, never converted.
 */
export function rollUpStructure(lines: readonly StructureLine[], figureOf: (line: StructureLine) => LineFigure, currency?: string): StructureRollUp {
  const bought = lines.filter((l) => l.within === undefined);
  const figures = bought.map((line) => ({ line, f: figureOf(line) }));
  const currencies = [...new Set(figures.flatMap(({ f }) => (f.amount === undefined || f.currency === undefined ? [] : [f.currency])))];
  const own = currency ?? (currencies.length === 1 ? currencies[0] : undefined);
  const out: StructureRollUp = { unpriced: [], foreign: [], unweighed: [], massBound: 'unknown' };
  let cost = 0;
  let priced = 0;
  let g = 0;
  let weighed = 0;
  let floor = false;
  for (const { line, f } of figures) {
    if (f.amount === undefined) out.unpriced.push(line.key);
    else if (f.currency !== undefined && own !== undefined && f.currency !== own) out.foreign.push(line.key);
    else {
      cost += f.amount;
      priced += 1;
    }
    if (f.g === undefined) out.unweighed.push(line.key);
    else {
      g += f.g;
      weighed += 1;
      if (f.floor === true) floor = true;
    }
  }
  if (own !== undefined) out.currency = own;
  if (priced > 0) out.cost = Math.round(cost * 10000) / 10000;
  if (weighed > 0) {
    out.g = Math.round(g * 1e6) / 1e6;
    out.massBound = weighed === bought.length && !floor ? 'exact' : 'floor';
  } else if (bought.length === 0) {
    out.g = 0;
    out.massBound = 'exact';
  }
  return out;
}
