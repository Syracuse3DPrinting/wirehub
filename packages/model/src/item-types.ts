/**
 * Item types as data (`specs/item-backbone.md` §3): one registry that says, for every kind of
 * record, which list it lives in, which editor opens it, how it is numbered and what it may be.
 *
 * The built-in types describe the record kinds that exist today; the lists the code used to
 * spell out by hand (`REVISION_KINDS`, `UsageKind`, `ADOPT_KINDS`, `PN_KINDS`,
 * `LIBRARY_RULE_SUBJECTS`, the importer's definition lists) are computed from them, so a new
 * built-in is added in one place. A hub may overlay a built-in's label, attributes and lifecycle
 * states, and add custom types, through `Db.itemTypes` (storage and editing arrive with custom
 * items; until then the overlay is read only by `itemTypes`).
 *
 * Pure: no IO.
 */

import type { CableDesign, Db } from './model.ts';
import type { LifecycleState } from './items.ts';

/** Where an item type's records live: a built-in list of the catalog, or the generic `items`. */
export type ItemList =
  | 'connectors'
  | 'wires'
  | 'components'
  | 'pcbas'
  | 'mechanicals'
  | 'bodies'
  | 'interfaces'
  | 'kits'
  | 'designs'
  | 'devices'
  | 'products'
  | 'items';

/** What a quantity attribute measures. */
export type Dimension = 'length' | 'mass' | 'volume' | 'area' | 'current' | 'voltage' | 'resistance' | 'capacitance' | 'temperature' | 'time';

import type { Uom } from './uom.ts';

/** The unit an item is counted in as a child of a structure (`uom.ts`). */
export type { Uom };

export interface AttributeDef {
  /** kebab, unique in the type */
  key: string;
  label: string;
  kind: 'text' | 'number' | 'quantity' | 'boolean' | 'enum' | 'date' | 'item';
  /** the unit shown: `{ dimension: 'length', unit: 'mm' }` */
  quantity?: { dimension: Dimension; unit: string };
  options?: readonly { value: string; label: string }[];
  /** `item`: the type it names */
  itemType?: string;
  required?: boolean;
  /** default true; false = editable on a released item */
  revisionControlled?: boolean;
  /** tooltip */
  help?: string;
}

export interface ItemTypeDef {
  /** kebab: `connector`, `bracket`, `firmware-release` */
  id: string;
  label: string;
  plural?: string;
  /** code supplies it; an owner may change its label, attributes and lifecycle states */
  builtIn?: true;
  list: ItemList;
  /** the part-number kind a new record is numbered as (`part-numbers.ts`); absent = not numbered */
  numbering?: string;
  attributes: readonly AttributeDef[];
  /** the lifecycle states it allows; absent = all four */
  lifecycle?: readonly LifecycleState[];
  /** a built-in editor id, or `generic` (attributes, files, structure) */
  editor: string;
  structure?: 'authored' | 'derived';
  /** the unit it is counted in as a child; absent = `ea` */
  uom?: Uom;
  /** a revision holds named variants (a board's builds) */
  variants?: true;
  /** placements pin a revision; others follow the working copy */
  pinned?: true;
  /** files attached to its records: the role a new file gets (`drawing`, `firmware`); absent = `datasheet` */
  files?: { role: string };
  /** where the definition comes from (a starter type, a pack) */
  src?: string;
}

/**
 * A built-in type, with what the code does with it today (until the one revision engine and the
 * generic rule subject replace these, `specs/item-backbone.md` §9 P3/P5).
 */
export interface BuiltInTypeDef extends ItemTypeDef {
  builtIn: true;
  /** how it keeps revisions today: design versions or library snapshots; absent = none */
  revisions?: 'versions' | 'snapshots';
  /** every part-number kind its records may be numbered as (a mechanical by its `kind`, a board also as its bare PCB) */
  numberingKinds?: readonly string[];
  /** the library validation-rule subject for its records (`rules.ts`) */
  ruleSubject?: string;
  /** an importer (`ImportResult.definitions`) may propose records of this list */
  importable?: true;
}

const NONE: readonly AttributeDef[] = [];

/**
 * The built-in item types, in the order lists and settings show them. Several types may share a
 * list (`cable` and `subassembly` are both designs); the first one of a list is its default type.
 */
export const BUILT_IN_TYPES = [
  { id: 'connector', label: 'Connector', builtIn: true, list: 'connectors', numbering: 'connector', numberingKinds: ['connector'], attributes: NONE, editor: 'connector', revisions: 'snapshots', ruleSubject: 'connector-def', importable: true },
  { id: 'component', label: 'Component', builtIn: true, list: 'components', numbering: 'component', numberingKinds: ['component'], attributes: NONE, editor: 'component', revisions: 'snapshots', ruleSubject: 'component-def', importable: true },
  { id: 'wire', label: 'Stock', plural: 'Stock', builtIn: true, list: 'wires', numbering: 'wire', numberingKinds: ['wire'], attributes: NONE, editor: 'wire', uom: 'm', revisions: 'snapshots', ruleSubject: 'wire-def', importable: true },
  { id: 'pcba', label: 'Board', builtIn: true, list: 'pcbas', numbering: 'pcba', numberingKinds: ['pcba', 'bare-pcb'], attributes: NONE, editor: 'pcba', structure: 'derived', variants: true, pinned: true, revisions: 'snapshots', ruleSubject: 'pcba-def', importable: true },
  { id: 'mechanical', label: 'Hardware', builtIn: true, list: 'mechanicals', numbering: 'mechanical-other', numberingKinds: ['shell', 'fastener', 'mechanical-other'], attributes: NONE, editor: 'mechanical', pinned: true, revisions: 'snapshots', ruleSubject: 'mechanical-def', importable: true },
  { id: 'kit', label: 'Kit', builtIn: true, list: 'kits', numbering: 'kit', numberingKinds: ['kit'], attributes: NONE, editor: 'kit', structure: 'derived', revisions: 'snapshots', importable: true },
  // a parent with lines a person writes (any child: a cable, a board, a label, packaging); kept in `items` (§5.6)
  { id: 'assembly', label: 'Assembly', plural: 'Assemblies', builtIn: true, list: 'items', numbering: 'assembly', numberingKinds: ['assembly'], attributes: NONE, editor: 'generic', structure: 'authored' },
  { id: 'body', label: 'Body', plural: 'Bodies', builtIn: true, list: 'bodies', attributes: NONE, editor: 'connector', revisions: 'snapshots' },
  { id: 'interface', label: 'Pinout', builtIn: true, list: 'interfaces', attributes: NONE, editor: 'connector', revisions: 'snapshots' },
  { id: 'cable', label: 'Cable', builtIn: true, list: 'designs', numbering: 'design', numberingKinds: ['design'], attributes: NONE, editor: 'design', structure: 'derived', revisions: 'versions' },
  { id: 'subassembly', label: 'Sub-assembly', builtIn: true, list: 'designs', numbering: 'design', numberingKinds: ['design'], attributes: NONE, editor: 'design', structure: 'derived', revisions: 'versions' },
  { id: 'device', label: 'Device', builtIn: true, list: 'devices', attributes: NONE, editor: 'device', structure: 'derived' },
  { id: 'product', label: 'Product', builtIn: true, list: 'products', numbering: 'design', numberingKinds: ['design'], attributes: NONE, editor: 'product', structure: 'derived' },
] as const satisfies readonly BuiltInTypeDef[];

type BuiltIn = (typeof BUILT_IN_TYPES)[number];

/** The id of a built-in type. */
export type BuiltInTypeId = BuiltIn['id'];
/** The catalog lists whose records keep library snapshots (`record-revisions.ts`). */
export type SnapshotList = Extract<BuiltIn, { revisions: 'snapshots' }>['list'];
/** The lists whose records a design may pin to a revision (`revision-adopt.ts`). */
export type PinnedList = Extract<BuiltIn, { pinned: true }>['list'];
/** Every part-number kind a built-in type numbers (`part-numbers.ts`). */
export type BuiltInNumberingKind = Extract<BuiltIn, { numberingKinds: readonly string[] }>['numberingKinds'][number];
/** The library validation-rule subjects (`rules.ts`). */
export type LibraryRuleSubject = Extract<BuiltIn, { ruleSubject: string }>['ruleSubject'];
/** The lists an importer may propose records for. */
export type ImportList = Extract<BuiltIn, { importable: true }>['list'];

const BUILT_INS: readonly BuiltInTypeDef[] = BUILT_IN_TYPES;
const distinct = <T>(values: readonly T[]): T[] => [...new Set(values)];

/** The catalog lists that keep library snapshots, in registry order. */
export const SNAPSHOT_LISTS: readonly SnapshotList[] = distinct(BUILT_INS.filter((t) => t.revisions === 'snapshots').map((t) => t.list)) as SnapshotList[];
/** The lists whose placements pin a revision. */
export const PINNED_LISTS: readonly PinnedList[] = distinct(BUILT_INS.filter((t) => t.pinned === true).map((t) => t.list)) as PinnedList[];
/** The built-in part-number kinds, in registry order. */
export const BUILT_IN_NUMBERING_KINDS: readonly BuiltInNumberingKind[] = distinct(BUILT_INS.flatMap((t) => t.numberingKinds ?? [])) as BuiltInNumberingKind[];
/** The library validation-rule subjects, in registry order. */
export const LIBRARY_RULE_SUBJECT_LIST: readonly LibraryRuleSubject[] = BUILT_INS.flatMap((t) => (t.ruleSubject === undefined ? [] : [t.ruleSubject])) as LibraryRuleSubject[];
/** The lists an importer may propose records for. */
export const IMPORT_LISTS: readonly ImportList[] = distinct(BUILT_INS.filter((t) => t.importable === true).map((t) => t.list)) as ImportList[];

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The hub's item types: the built-ins, each overlaid by the hub's own row of the same id (label,
 * plural, attributes and lifecycle only), then the hub's custom types, which always live in the
 * generic `items` list with the generic editor. A custom row with a malformed id is skipped.
 */
export function itemTypes(db: Pick<Db, 'itemTypes'>): ItemTypeDef[] {
  const own = new Map((db.itemTypes ?? []).filter((t) => typeof t?.id === 'string' && ID.test(t.id)).map((t) => [t.id, t]));
  const out: ItemTypeDef[] = BUILT_INS.map((b) => {
    const o = own.get(b.id);
    if (o === undefined) return b;
    return {
      ...b,
      ...(typeof o.label === 'string' && o.label.trim() !== '' ? { label: o.label } : {}),
      ...(typeof o.plural === 'string' && o.plural.trim() !== '' ? { plural: o.plural } : {}),
      ...(Array.isArray(o.attributes) ? { attributes: o.attributes } : {}),
      ...(Array.isArray(o.lifecycle) && o.lifecycle.length > 0 ? { lifecycle: o.lifecycle } : {}),
    };
  });
  const builtIn = new Set(BUILT_INS.map((b) => b.id));
  for (const t of own.values()) {
    if (builtIn.has(t.id)) continue;
    const { builtIn: _never, ...rest } = t;
    out.push({ ...rest, attributes: Array.isArray(t.attributes) ? t.attributes : [], list: 'items', editor: 'generic' });
  }
  return out;
}

/** A type by id, built-in or the hub's own. */
export function itemTypeById(db: Pick<Db, 'itemTypes'>, id: string): ItemTypeDef | undefined {
  return itemTypes(db).find((t) => t.id === id);
}

/** The built-in default type of a list (`designs` → `cable`); undefined for `items` (every record there names its type) and unknown lists. */
export function itemTypeByList(list: string): BuiltInTypeDef | undefined {
  return list === 'items' ? undefined : BUILT_INS.find((t) => t.list === list);
}

/** Whether a type's records keep lines a person writes (the generic assembly, a custom type with `structure: 'authored'`). */
export function hasAuthoredStructure(db: Pick<Db, 'itemTypes'>, type: string): boolean {
  return itemTypeById(db, type)?.structure === 'authored';
}

/** A design's item type: its `type`, else its `kind`, else `cable`. */
export function itemTypeOf(design: Pick<CableDesign, 'kind'> & { type?: string }): string {
  return design.type ?? design.kind ?? 'cable';
}

/** Any record's item type, from the list it lives in: its own `type` wins, then the list's default. */
export function itemTypeFor(list: ItemList, record: { type?: unknown; kind?: unknown }): string | undefined {
  if (typeof record.type === 'string' && record.type !== '') return record.type;
  if (list === 'designs') return itemTypeOf(record as Pick<CableDesign, 'kind'>);
  return itemTypeByList(list)?.id;
}

/** Every part-number kind the hub numbers: the built-in kinds, then the custom types' `numbering`. */
export function numberingKinds(db: Pick<Db, 'itemTypes'>): string[] {
  return distinct([...BUILT_IN_NUMBERING_KINDS, ...itemTypes(db).flatMap((t) => (t.numbering === undefined ? [] : [t.numbering]))]);
}
