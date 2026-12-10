/**
 * The authored structure of generic items over the API (`specs/item-backbone.md` §5.6,
 * `@wirehub/model` `authored-structure.ts`): an assembly's lines at its working copy or a saved
 * revision, each child resolved to the revision it uses; where an item is used in assemblies; the
 * cost and mass roll-up of an assembly from the existing roll-ups of its children; and its BOM
 * document (`@wirehub/docs` `item-bom.ts`, printed by the BOM sheet's renderer).
 *
 * A working copy's line that names no revision follows the child's newest released revision, else
 * its newest saved one (`pinLines`), so a working copy and its next saved revision read the same
 * lines, and Compare shows only what really changed. A saved revision keeps the lines it was saved
 * with (`ItemRevisionFile.structure`), so a released assembly never changes when a child does.
 */

import { deriveBomSheet, deriveMass } from '@wirehub/docs';
import {
  authoredLines,
  authoredParents,
  convertQty,
  costUnit,
  effectivePieceMass,
  isGenericChild,
  itemTypeById,
  labelSummaries,
  pinLines,
  releasedRevision,
  revisionLabels,
  rollUpStructure,
  versionDb,
  wireMassPerMetre,
  type CableDesign,
  type Db,
  type GenericItem,
  type ItemRef,
  type ItemRevisionFile,
  type LineFigure,
  type PartCost,
  type StructureLine,
  type StructureRollUp,
  unitPriceAt,
} from '@wirehub/model';

import type { WorkbenchDeps } from './api.ts';
import { withDesignLibrary } from './assemblies.ts';
import { readItemRevisions } from './item-revisions.ts';
import { designReleases } from './releases.ts';
import { approvalPolicy, revisionLabelScheme } from './settings.ts';

const isDesignType = (type: string): boolean => type === 'cable' || type === 'subassembly' || type === 'design';

/** The catalog list a child's revisions are kept under (library snapshots), or undefined (designs, devices, products). */
const LIBRARY_LIST: Readonly<Record<string, string>> = {
  connector: 'connectors',
  component: 'components',
  wire: 'wires',
  pcba: 'pcbas',
  mechanical: 'mechanicals',
  kit: 'kits',
  body: 'bodies',
  interface: 'interfaces',
};

/** Where a child's revisions live: `designs`, a library list, `items`, or nowhere (it keeps none). */
export function revisionListOf(db: Pick<Db, 'itemTypes'>, ref: ItemRef): string | undefined {
  if (isDesignType(ref.type)) return 'designs';
  if (LIBRARY_LIST[ref.type] !== undefined) return LIBRARY_LIST[ref.type];
  return isGenericChild(db, ref) ? 'items' : undefined;
}

/** A child's saved revisions (number and label) and the released one: what a line may pin. */
export interface ChildRevisions {
  revs: { rev: number; label?: string; released?: boolean }[];
  released?: number;
}

/** Revisions of every child a request reads, read once each. */
export function childRevisionReader(deps: WorkbenchDeps, db: Db): (ref: ItemRef) => Promise<ChildRevisions> {
  const seen = new Map<string, Promise<ChildRevisions>>();
  const read = async (ref: ItemRef): Promise<ChildRevisions> => {
    const list = revisionListOf(db, ref);
    if (list === undefined) return { revs: [] };
    if (list === 'designs') {
      const r = await designReleases(deps, deps.versions, ref.id);
      return { revs: r.summaries.map((s) => ({ rev: s.rev, ...(s.label === undefined ? {} : { label: s.label }), ...(s.released === true ? { released: true } : {}) })), ...(r.releasedRev === undefined ? {} : { released: r.releasedRev }) };
    }
    if (deps.docs === undefined) return { revs: [] };
    const history = (await readItemRevisions(deps.docs, list, ref.id)).revisions;
    const approvalsOn = (await approvalPolicy(deps.docs)).enabled;
    const labels = revisionLabels(history, await revisionLabelScheme(deps.docs), approvalsOn);
    const released = releasedRevision(history, approvalsOn);
    return { revs: history.map((h) => ({ rev: h.rev, ...(labels.get(h.rev)?.label === undefined ? {} : { label: labels.get(h.rev)!.label }), ...(labels.get(h.rev)?.kind === 'release' ? { released: true } : {}) })), ...(released === undefined ? {} : { released }) };
  };
  return (ref) => {
    const k = `${revisionListOf(db, ref) ?? ref.type}\u0000${ref.id}`;
    let p = seen.get(k);
    if (p === undefined) seen.set(k, (p = read(ref)));
    return p;
  };
}

/** The lines with every unpinned child resolved to its newest released revision, else its newest saved one. */
export async function pinnedLines(lines: readonly StructureLine[], revisionsOf: (ref: ItemRef) => Promise<ChildRevisions>): Promise<StructureLine[]> {
  const pins = new Map<ItemRef, number | undefined>();
  for (const line of lines) {
    if (line.child.rev !== undefined) continue;
    const r = await revisionsOf(line.child);
    pins.set(line.child, r.released ?? r.revs.at(-1)?.rev);
  }
  return pinLines(lines, (child) => pins.get(child));
}

/** A generic item with lines (working copy), or undefined. */
export function genericItem(db: Db, id: string): GenericItem | undefined {
  return (db.items ?? []).find((i) => i.id === id);
}

/** Whether a type keeps authored lines here (the generic assembly, a custom type that asks for them). */
export function isAuthored(db: Db, type: string): boolean {
  return itemTypeById(db, type)?.structure === 'authored';
}

/** A generic item's saved revision file, by number. */
async function itemRevision(deps: WorkbenchDeps, id: string, rev: number): Promise<ItemRevisionFile | undefined> {
  if (deps.docs === undefined) return undefined;
  return (await readItemRevisions(deps.docs, 'items', id)).revisions.find((r) => r.rev === rev);
}

/**
 * An authored item's lines: at a saved revision, as it froze them (older revisions saved before
 * lines were pinned read their snapshot's lines); the working copy, pinned as a save would pin it.
 */
export async function authoredLinesOf(deps: WorkbenchDeps, db: Db, ref: ItemRef, revisionsOf = childRevisionReader(deps, db)): Promise<StructureLine[] | undefined> {
  if (ref.rev !== undefined) {
    const file = await itemRevision(deps, ref.id, ref.rev);
    if (file === undefined) return undefined;
    return file.structure ?? authoredLines(file.record as { structure?: unknown });
  }
  const item = genericItem(db, ref.id);
  if (item === undefined) return undefined;
  return pinnedLines(authoredLines(item), revisionsOf);
}

/* ------------------------------------------------------------------ *
 * Where used
 * ------------------------------------------------------------------ */

export interface AuthoredUse {
  parent: { type: string; id: string; label: string; partNumber?: string };
  /** the line's quantity and unit, and whether the item is only an alternate there */
  qty: number;
  uom: string;
  alternate?: true;
  /** the revision of the child the parent's line pins; absent: it follows the newest */
  rev?: number;
  /** the parent's saved revisions that use the item, with the child revision each froze */
  revisions: { rev: number; label?: string; childRev?: number }[];
}

/** The assemblies (and other authored items) whose lines name `ref`: working copies, and the saved revisions that froze it. */
export async function authoredWhereUsed(deps: WorkbenchDeps, db: Db, ref: ItemRef): Promise<AuthoredUse[]> {
  const out: AuthoredUse[] = [];
  for (const use of authoredParents(db, ref)) {
    const history = deps.docs === undefined ? [] : (await readItemRevisions(deps.docs, 'items', use.parent.id)).revisions;
    const labels = new Map((await authoredRevisions(deps, use.parent.id)).map((r) => [r.rev, r.label] as const));
    const revisions = history.flatMap((h) => {
      const line = (h.structure ?? authoredLines(h.record as { structure?: unknown })).find((l: StructureLine) => l.child.id === ref.id && revisionListOf(db, l.child) === revisionListOf(db, ref));
      const label = labels.get(h.rev);
      return line === undefined ? [] : [{ rev: h.rev, ...(label === undefined ? {} : { label }), ...(line.child.rev === undefined ? {} : { childRev: line.child.rev }) }];
    });
    out.push({
      parent: { type: use.parent.type, id: use.parent.id, label: use.parent.label, ...(use.parent.partNumber === undefined ? {} : { partNumber: use.parent.partNumber }) },
      qty: use.line.qty,
      uom: use.line.uom,
      ...(use.alternate === true ? { alternate: true as const } : {}),
      ...(use.line.child.rev === undefined ? {} : { rev: use.line.child.rev }),
      revisions,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * Roll-up
 * ------------------------------------------------------------------ */

/** A library record's price for `qty` of the line, in the record's cost unit. */
function priced(cost: PartCost | undefined, line: StructureLine, isWire: boolean, currency: string | undefined): Pick<LineFigure, 'amount' | 'currency'> {
  if (cost === undefined) return {};
  const unit = costUnit(cost, isWire);
  const qty = unit === 'm' ? convertQty(line.qty, line.uom, 'm') : line.uom === 'ea' ? line.qty : undefined;
  if (qty === undefined) return {};
  const c = cost.currency ?? currency;
  return { amount: unitPriceAt(cost, qty) * qty, ...(c === undefined ? {} : { currency: c }) };
}

const recordOf = (list: readonly { id: string; cost?: PartCost; mass?: { g?: number } }[] | undefined, id: string) => (list ?? []).find((r) => r.id === id);

/**
 * The cost and mass of one of an authored item, from each child's own figure: a library record's
 * price at the line's quantity and its recorded mass (`effectivePieceMass`, a stock's grams per
 * metre); a design's BOM cost and derived mass at the revision the line pins; a generic item's own
 * `cost` and `mass`, or, for one with lines, its own roll-up. A child without a figure is listed.
 */
export async function authoredRollUp(deps: WorkbenchDeps, db: Db, ref: ItemRef, stack: readonly string[] = []): Promise<StructureRollUp | undefined> {
  const lines = await authoredLinesOf(deps, db, ref);
  if (lines === undefined) return undefined;
  const currency = db.rules?.costing?.currency;
  const figures = new Map<string, LineFigure>();
  for (const line of lines) {
    const child = line.child;
    const each = line.uom === 'ea' ? line.qty : undefined;
    let f: LineFigure = {};
    try {
      if (isDesignType(child.type)) {
        const file = child.rev === undefined ? undefined : await deps.versions?.read(child.id, child.rev);
        const design: CableDesign | undefined = file === undefined ? await deps.designs.read(child.id) : { ...file.design, id: child.id };
        if (design !== undefined && each !== undefined) {
          const base = await withDesignLibrary(deps, design, file === undefined ? db : versionDb(file.definitions, db));
          const cost = deriveBomSheet(design, base, { depictions: false }).cost;
          const mass = deriveMass(design, base).total;
          f = {
            ...(cost === undefined ? {} : { amount: cost.total * each, ...(cost.currency === undefined ? {} : { currency: cost.currency }) }),
            ...(mass.g === null ? {} : { g: mass.g * each, ...(mass.bound === 'exact' ? {} : { floor: true as const }) }),
          };
        }
      } else if (child.type === 'wire') {
        const wire = db.wires.find((w) => w.id === child.id);
        const m = convertQty(line.qty, line.uom, 'm');
        const rate = wireMassPerMetre(db, child.id);
        f = { ...priced(wire?.cost, line, true, currency), ...(rate === undefined || m === undefined ? {} : { g: rate.gPerM * m, ...(rate.lowerBound === true ? { floor: true as const } : {}) }) };
      } else if (LIBRARY_LIST[child.type] !== undefined) {
        const list = LIBRARY_LIST[child.type]!;
        const record = recordOf((db as unknown as Record<string, { id: string; cost?: PartCost }[] | undefined>)[list], child.id);
        const piece = list === 'kits' || list === 'interfaces' ? undefined : effectivePieceMass(db, list as never, child.id);
        f = { ...priced(record?.cost, line, false, currency), ...(piece === undefined || each === undefined ? {} : { g: piece.g * each }) };
      } else if (isGenericChild(db, child)) {
        const item = genericItem(db, child.id);
        if (item !== undefined && isAuthored(db, item.type) && !stack.includes(item.id) && each !== undefined) {
          const inner = await authoredRollUp(deps, db, { type: item.type, id: item.id, ...(child.rev === undefined ? {} : { rev: child.rev }) }, [...stack, ref.id]);
          f = {
            ...(inner?.cost === undefined || inner.foreign.length + inner.unpriced.length > 0 ? {} : { amount: inner.cost * each, ...(inner.currency === undefined ? {} : { currency: inner.currency }) }),
            ...(inner?.g === undefined ? {} : { g: inner.g * each, ...(inner.massBound === 'exact' ? {} : { floor: true as const }) }),
          };
        } else if (item !== undefined) {
          const g = (item as { mass?: { g?: number } }).mass?.g;
          f = { ...priced(item.cost, line, false, currency), ...(g === undefined || each === undefined ? {} : { g: g * each }) };
        }
      }
    } catch {
      f = {};
    }
    figures.set(line.key, f);
  }
  return rollUpStructure(lines, (line) => figures.get(line.key) ?? {}, currency);
}

/** Every saved revision of an authored item, labelled (for Compare and the head's picker). */
export async function authoredRevisions(deps: WorkbenchDeps, id: string): Promise<{ rev: number; label?: string }[]> {
  if (deps.docs === undefined) return [];
  const history = (await readItemRevisions(deps.docs, 'items', id)).revisions;
  const approvalsOn = (await approvalPolicy(deps.docs)).enabled;
  return labelSummaries(history as (ItemRevisionFile & { label?: string })[], await revisionLabelScheme(deps.docs), approvalsOn).map((s) => ({ rev: s.rev, ...(s.label === undefined ? {} : { label: s.label }) }));
}
