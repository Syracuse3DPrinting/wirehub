/**
 * Generic items (`specs/item-backbone.md` §3, §6.2): records of a custom item type — a bracket, a
 * label, a document, a firmware release — kept in the catalog's `items.json`, one list for every
 * custom type, each record naming its `type`. Their fields are the envelope plus the attributes the
 * type's schema declares (`AttributeDef`); a value that no longer fits the schema is a finding on
 * the record, never a rewrite.
 *
 * Custom types are not placeable in a cable design (owner decision, Q5): they go in kits and,
 * later, generic assemblies.
 *
 * Pure: records in, findings out.
 */

import { isLifecycleState, isItemRef, type AttributeValue, type ItemEnvelope } from './items.ts';
import { BUILT_IN_TYPES, itemTypeById, itemTypes, type AttributeDef, type ItemTypeDef } from './item-types.ts';
import type { Db, Issue } from './model.ts';
import { recordMetaIssues } from './provenance.ts';
import type { StructureLine } from './structure.ts';
import { authoredLineProblems, authoredStructureIssues } from './authored-structure.ts';
import { isDimension, isUnitOf } from './units.ts';

/** A record of a custom item type. */
export interface GenericItem extends ItemEnvelope {
  /** the custom item type's id (`item-types.json`), or a built-in kept here (`assembly`) */
  type: string;
  /** a type with `structure: 'authored'`: the lines a person writes (`authored-structure.ts`) */
  structure?: StructureLine[];
}

export const ATTRIBUTE_KINDS: readonly AttributeDef['kind'][] = ['text', 'number', 'quantity', 'boolean', 'enum', 'date', 'item'];

export function findItem(db: Pick<Db, 'items'>, id: string): GenericItem | undefined {
  return (db.items ?? []).find((item) => item.id === id);
}

/** The custom types: the hub's own rows that are not built-ins (they live in `items`). */
export function customItemTypes(db: Pick<Db, 'itemTypes'>): ItemTypeDef[] {
  return itemTypes(db).filter((t) => t.builtIn !== true);
}

/** The part-number kind an item is numbered as: its type's `numbering`; undefined = not numbered. */
export function itemNumberingKind(db: Pick<Db, 'itemTypes'>, item: { type?: string }): string | undefined {
  return item.type === undefined ? undefined : itemTypeById(db, item.type)?.numbering;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

/** Why `value` does not fit `def`; undefined when it does (an absent or null value always fits). */
export function attributeValueProblem(def: AttributeDef, value: AttributeValue | undefined): string | undefined {
  if (value === undefined || value === null) return undefined;
  switch (def.kind) {
    case 'text':
      return typeof value === 'string' ? undefined : 'is not text';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? undefined : 'is not a number';
    case 'boolean':
      return typeof value === 'boolean' ? undefined : 'is not yes or no';
    case 'date':
      return typeof value === 'string' && ISO_DATE.test(value) ? undefined : 'is not a date (2026-11-26)';
    case 'enum':
      return typeof value === 'string' && (def.options ?? []).some((o) => o.value === value) ? undefined : `is not one of ${(def.options ?? []).map((o) => o.label).join(', ')}`;
    case 'quantity': {
      if (typeof value !== 'object' || isItemRef(value) || typeof (value as { value?: unknown }).value !== 'number') return 'is not a quantity { value, unit }';
      const q = value as { value: number; unit: string };
      if (def.quantity !== undefined && !isUnitOf(def.quantity.dimension, q.unit)) return `has unit '${q.unit}', not a ${def.quantity.dimension} unit`;
      return undefined;
    }
    case 'item':
      return isItemRef(value) && (def.itemType === undefined || value.type === def.itemType) ? undefined : `does not name ${def.itemType === undefined ? 'an item' : `a ${def.itemType}`}`;
  }
}

/** The findings on one item against its type: unknown type, values that do not fit, required ones missing. */
export function itemIssues(db: Pick<Db, 'itemTypes'>, item: GenericItem): Issue[] {
  const where = `items/${item.id}`;
  const out: Issue[] = [];
  const type = itemTypeById(db, item.type);
  if (type === undefined || type.list !== 'items') {
    out.push({ code: 'item-type-unknown', severity: 'warning', message: `item '${item.id}' is of type '${item.type}', which this hub does not define as a custom type`, where });
    return out;
  }
  const attrs = item.attributes ?? {};
  for (const def of type.attributes) {
    const value = attrs[def.key];
    if (def.required === true && (value === undefined || value === null || value === '')) {
      out.push({ code: 'item-attribute-missing', severity: 'warning', message: `${type.label} '${item.label}' has no ${def.label}`, where });
      continue;
    }
    const problem = attributeValueProblem(def, value);
    if (problem !== undefined) out.push({ code: 'item-attribute-value', severity: 'warning', message: `${type.label} '${item.label}': ${def.label} ${problem}`, where });
  }
  const known = new Set(type.attributes.map((a) => a.key));
  for (const key of Object.keys(attrs)) {
    if (!known.has(key)) out.push({ code: 'item-attribute-unknown', severity: 'warning', message: `${type.label} '${item.label}' keeps '${key}', which the type no longer declares`, where });
  }
  if (type.lifecycle !== undefined && item.lifecycle !== undefined && !type.lifecycle.includes(item.lifecycle)) {
    out.push({ code: 'item-lifecycle-not-allowed', severity: 'warning', message: `${type.label} '${item.label}' is ${item.lifecycle}, which the type does not allow`, where });
  }
  return out;
}

/** `duplicate-id`, `missing-src`, the envelope's shape, and each item against its type. */
export function validateItems(db: Pick<Db, 'items' | 'itemTypes'> & Partial<Db>): Issue[] {
  const out: Issue[] = [];
  const seen = new Set<string>();
  for (const item of db.items ?? []) {
    const where = `items/${item.id}`;
    if (seen.has(item.id)) out.push({ code: 'duplicate-id', severity: 'error', message: `duplicate item id '${item.id}'`, where });
    seen.add(item.id);
    if (!item.src) out.push({ code: 'missing-src', severity: 'warning', message: `record '${where}' has no src citation`, where });
    out.push(...recordMetaIssues(item, where));
    out.push(...itemIssues(db, item));
    for (const problem of authoredLineProblems(item.structure)) out.push({ code: 'structure-line-invalid', severity: 'error', message: `'${item.label}' ${problem}`, where });
    // children are checked against the lists the caller has (a full library: every one)
    if (db.connectors !== undefined && authoredLineProblems(item.structure).length === 0) out.push(...authoredStructureIssues(db as Db, item));
  }
  for (const type of db.itemTypes ?? []) {
    for (const problem of itemTypeProblems(type)) out.push({ code: 'item-type-invalid', severity: 'warning', message: `item type '${String(type?.id)}': ${problem}`, where: `item-types/${String(type?.id)}` });
  }
  return out;
}

const BUILT_IN_IDS = new Set<string>(BUILT_IN_TYPES.map((t) => t.id));

/**
 * What is wrong with one item type row as an owner would save it (empty = fine). A row with a
 * built-in's id overlays it: only its label, plural, attributes and lifecycle are read.
 */
export function itemTypeProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['an item type is an object { id, label, attributes }'];
  const t = value as Record<string, unknown>;
  const out: string[] = [];
  if (typeof t['id'] !== 'string' || !KEBAB.test(t['id']) || t['id'].length > 60) out.push('id must be kebab-case, like bracket or firmware-release');
  if (!isText(t['label'])) out.push('label must be a name');
  if (t['plural'] !== undefined && !isText(t['plural'])) out.push('plural must be a name');
  const builtIn = typeof t['id'] === 'string' && BUILT_IN_IDS.has(t['id']);
  if (!builtIn && t['numbering'] !== undefined && (typeof t['numbering'] !== 'string' || !KEBAB.test(t['numbering']))) out.push('numbering must be a part-number kind (kebab-case)');
  if (t['lifecycle'] !== undefined && (!Array.isArray(t['lifecycle']) || t['lifecycle'].length === 0 || t['lifecycle'].some((s) => !isLifecycleState(s)))) out.push('lifecycle lists the allowed states: draft, released, superseded, obsolete');
  if (t['src'] !== undefined && typeof t['src'] !== 'string') out.push('src must be text');
  if (!builtIn && t['structure'] !== undefined && t['structure'] !== 'authored') out.push("structure is 'authored' (its records keep lines) or absent");
  const files = t['files'] as Record<string, unknown> | undefined;
  if (files !== undefined && (typeof files !== 'object' || files === null || typeof files['role'] !== 'string' || !KEBAB.test(files['role']))) out.push('files.role must be a kebab-case file role (drawing, firmware)');
  const attributes = t['attributes'];
  if (!Array.isArray(attributes)) {
    out.push('attributes must be a list (empty is fine)');
    return out;
  }
  if (attributes.length > 100) out.push('at most 100 attributes');
  const keys = new Set<string>();
  attributes.forEach((a, i) => {
    const at = `attribute ${i + 1}`;
    if (typeof a !== 'object' || a === null) return void out.push(`${at} must be { key, label, kind }`);
    const d = a as Record<string, unknown>;
    if (typeof d['key'] !== 'string' || !KEBAB.test(d['key'])) out.push(`${at}: key must be kebab-case`);
    else if (keys.has(d['key'])) out.push(`${at}: key '${d['key']}' is used twice`);
    else keys.add(d['key']);
    if (!isText(d['label'])) out.push(`${at}: label must be a name`);
    if (!(ATTRIBUTE_KINDS as readonly unknown[]).includes(d['kind'])) out.push(`${at}: kind must be one of ${ATTRIBUTE_KINDS.join(', ')}`);
    if (d['kind'] === 'quantity') {
      const q = d['quantity'] as Record<string, unknown> | undefined;
      if (typeof q !== 'object' || q === null || !isDimension(q['dimension']) || !isUnitOf(q['dimension'], q['unit'])) out.push(`${at}: a quantity names its dimension and a unit of it ({ dimension: 'length', unit: 'mm' })`);
    }
    if (d['kind'] === 'enum') {
      const options = d['options'];
      if (!Array.isArray(options) || options.length === 0 || options.some((o) => typeof o !== 'object' || o === null || !isText((o as Record<string, unknown>)['value']) || !isText((o as Record<string, unknown>)['label']))) {
        out.push(`${at}: a choice lists its options as { value, label }`);
      }
    }
    if (d['itemType'] !== undefined && !(typeof d['itemType'] === 'string' && KEBAB.test(d['itemType']))) out.push(`${at}: itemType must be an item type id`);
    for (const flag of ['required', 'revisionControlled'] as const) if (d[flag] !== undefined && typeof d[flag] !== 'boolean') out.push(`${at}: ${flag} must be true or false`);
    if (d['help'] !== undefined && typeof d['help'] !== 'string') out.push(`${at}: help must be text`);
  });
  return out;
}
