/**
 * The attribute index (`specs/item-backbone.md` §6.3): what a record's custom attributes look like
 * to a search — one entry per attribute, text and/or a number, a quantity normalised to the SI
 * base unit of its dimension so `3 mm` and `0.3 cm` compare equal. Postgres keeps these entries as
 * `studio.item_attr` rows (maintained at commit); the file backend and anything staged read them
 * from the records with the same function, so both answer a filter the same way.
 *
 * Filters (`/api/items?attr.<key>=…`): a list of values (`red,blue`: any of them, case ignored; an
 * item reference by `type/id` or `id`), or a range `<min>..<max>` (either side may be empty), each
 * side a number with an optional unit (`10mm..2cm`); a bare number reads in the attribute's shown
 * unit when the type declares one, else in the base unit.
 *
 * Pure: values in, entries and verdicts out.
 */

import type { AttributeDef } from './item-types.ts';
import { DIMENSIONS, UNITS, toBaseUnit } from './units.ts';

export interface AttributeIndexEntry {
  key: string;
  /** text, an enum value, a date, `true`/`false`, `type/id` of an item, `3.2 mm` of a quantity */
  text?: string;
  /** a number, or a quantity in its dimension's base unit */
  num?: number;
}

/** A quantity's value in the base unit, found by its unit (units are unique across dimensions). */
export function quantityToBase(value: number, unit: string): number | undefined {
  for (const d of DIMENSIONS) if (UNITS[d].some((u) => u.unit === unit)) return toBaseUnit(d, value, unit);
  return undefined;
}

const round = (n: number): number => Number(n.toPrecision(12));

/** The index entries of a record's `attributes` (anything else reads as none), sorted by key. */
export function attributeIndexEntries(attributes: unknown): AttributeIndexEntry[] {
  if (typeof attributes !== 'object' || attributes === null || Array.isArray(attributes)) return [];
  const out: AttributeIndexEntry[] = [];
  for (const [key, value] of Object.entries(attributes as Record<string, unknown>)) {
    if (value === null || value === undefined) continue;
    if (typeof value === 'string') out.push({ key, text: value });
    else if (typeof value === 'number' && Number.isFinite(value)) out.push({ key, num: value });
    else if (typeof value === 'boolean') out.push({ key, text: String(value) });
    else if (typeof value === 'object') {
      const v = value as Record<string, unknown>;
      if (typeof v['value'] === 'number' && typeof v['unit'] === 'string') {
        const base = quantityToBase(v['value'], v['unit']);
        out.push({ key, text: `${v['value']} ${v['unit']}`, ...(base === undefined ? {} : { num: round(base) }) });
      } else if (typeof v['type'] === 'string' && typeof v['id'] === 'string') out.push({ key, text: `${v['type']}/${v['id']}` });
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** One filter on one attribute. */
export type AttributeFilter =
  | { key: string; values: string[]; nums: number[] }
  | { key: string; min?: number; max?: number };

const NUMBER = /^\s*(-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)\s*([^\d\s.][^\s]*)?\s*$/i;

/** A side of a range, in the base unit; undefined for an empty side, 'bad' when it does not read. */
function side(text: string, def: AttributeDef | undefined): number | undefined | 'bad' {
  if (text.trim() === '') return undefined;
  const m = NUMBER.exec(text);
  if (m === null) return 'bad';
  const n = Number(m[1]);
  const unit = m[2];
  if (unit !== undefined) return quantityToBase(n, unit) ?? 'bad';
  if (def?.kind === 'quantity' && def.quantity !== undefined) return toBaseUnit(def.quantity.dimension, n, def.quantity.unit) ?? n;
  return n;
}

/** The filter `raw` stands for, or why it does not read. */
export function parseAttributeFilter(key: string, raw: string, def?: AttributeDef): AttributeFilter | { error: string } {
  if (raw.includes('..')) {
    const [lo = '', hi = '', ...more] = raw.split('..');
    if (more.length > 0) return { error: `attr.${key}: a range is <min>..<max>` };
    const min = side(lo, def);
    const max = side(hi, def);
    if (min === 'bad' || max === 'bad') return { error: `attr.${key}: '${raw}' is not a range of numbers (10..20, 10mm..2cm)` };
    if (min === undefined && max === undefined) return { error: `attr.${key}: a range needs a minimum or a maximum` };
    return { key, ...(min === undefined ? {} : { min: round(min) }), ...(max === undefined ? {} : { max: round(max) }) };
  }
  const values = raw.split(',').map((v) => v.trim()).filter((v) => v !== '');
  if (values.length === 0) return { error: `attr.${key}: give a value or a range` };
  const nums = values.flatMap((v) => {
    const n = side(v, def);
    return typeof n === 'number' ? [round(n)] : [];
  });
  return { key, values, nums };
}

/** Whether one record's entries pass a filter. */
export function entryMatches(entries: readonly AttributeIndexEntry[], filter: AttributeFilter): boolean {
  const entry = entries.find((e) => e.key === filter.key);
  if (entry === undefined) return false;
  if ('values' in filter) {
    const text = entry.text?.toLowerCase();
    if (text !== undefined && filter.values.some((v) => v.toLowerCase() === text || text.endsWith(`/${v.toLowerCase()}`))) return true;
    return entry.num !== undefined && filter.nums.includes(entry.num);
  }
  if (entry.num === undefined) return false;
  return (filter.min === undefined || entry.num >= filter.min) && (filter.max === undefined || entry.num <= filter.max);
}

/** What a record sorts by on an attribute: its number, else its text (lower case); undefined sorts last. */
export function attributeSortValue(entries: readonly AttributeIndexEntry[], key: string): number | string | undefined {
  const entry = entries.find((e) => e.key === key);
  return entry === undefined ? undefined : (entry.num ?? entry.text?.toLowerCase());
}
