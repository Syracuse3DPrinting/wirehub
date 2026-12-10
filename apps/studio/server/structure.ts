/**
 * Structure routes (`specs/item-backbone.md` §5.4, §7.1): the indented multi-level BOM of an item
 * and the comparison of two versions of a design, as JSON or CSV.
 *
 *   GET /api/structure/:type/:id?rev=<n>&levels=1|all&format=csv
 *   GET /api/structure/:type/:id/compare?a=<rev|working>&b=<rev|working>&format=csv
 *   GET /api/structure/:type/:id/where-used          the assemblies whose lines name the item (and their saved revisions)
 *   GET /api/structure/:type/:id/rollup?rev=         an authored item's cost and mass for one, from its children's
 *   GET /api/structure/:type/:id/bom?rev=&format=md  an authored item's BOM document (HTML, or markdown)
 *
 * `:type` is an item type (`cable`, `subassembly`, `kit`, `pcba` …). Lines come from the backend's
 * stored projection while it is current (Postgres: `structure_line`), else from the model. Every
 * row names its item by label and part number; ids stay in the `child` ref for links.
 * Designs compare saved versions; kits and boards compare saved library revisions (their snapshots,
 * `item-revisions.ts`); an assembly (any type with authored lines) its saved revisions, each line
 * pinned to the child revision it used (`item-structure.ts`).
 */

import { renderItemBomMarkdown, renderItemBomSheet, suppliedEnds } from '@wirehub/docs';
import { toCsv } from '@wirehub/docs/src/exports/table.ts';
import {
  compareStructure,
  designStructure,
  explode,
  kitStructure,
  pcbaStructure,
  versionDb,
  type CableDesign,
  type Db,
  type ItemRef,
  type StructureChange,
  type StructureLine,
  isGenericChild,
  lifecycleOf,
} from '@wirehub/model';

import type { ApiResponse, WorkbenchDeps } from './api.ts';
import { readItemRevisions } from './item-revisions.ts';
import { authoredLinesOf, authoredRevisions, authoredRollUp, authoredWhereUsed, childRevisionReader, genericItem, isAuthored } from './item-structure.ts';
import { hasStaged, memoised } from './storage/read-memo.ts';

/** Where-used and stored lines, as a backend keeps them; each answers undefined while not current. */
export interface StructureSource {
  /** the designs (by id) whose working copy uses the record `id` of list `kind` (`connectors` …) */
  whereUsed(kind: string, id: string): Promise<string[] | undefined>;
  /** a parent's stored lines at a saved version, or the working copy (`rev` undefined); `kind` is the entity kind */
  lines(kind: string, id: string, rev?: number): Promise<StructureLine[] | undefined>;
}

/** A design's lines: the BOM's own fold, with the supplied ends the BOM reads. */
export function designLines(design: CableDesign, db: Db): StructureLine[] {
  return designStructure(design, db, { supplied: suppliedEnds(design, db) });
}

/** The backend's projection, when this request reads the committed catalog (nothing staged). */
export function committedStructure(deps: object & { structure?: StructureSource }): StructureSource | undefined {
  return deps.structure !== undefined && !hasStaged(deps) ? deps.structure : undefined;
}

const isDesignType = (type: string): boolean => type === 'cable' || type === 'subassembly' || type === 'design';

/** An item's lines at the revision its ref pins (a design: a saved version; others: the working record). */
async function linesOfRef(deps: WorkbenchDeps, db: Db, ref: ItemRef): Promise<StructureLine[] | undefined> {
  const stored = committedStructure(deps);
  if (isDesignType(ref.type)) {
    const rev = ref.rev;
    const kept = await stored?.lines('design', ref.id, rev);
    if (kept !== undefined && kept.length > 0) return kept;
    if (rev === undefined) {
      const design = await deps.designs.read(ref.id);
      return design === undefined ? undefined : designLines(design, db);
    }
    const file = await deps.versions?.read(ref.id, rev);
    return file === undefined ? undefined : designLines(file.design, versionDb(file.definitions, db));
  }
  if (isAuthored(db, ref.type)) return authoredLinesOf(deps, db, ref);
  if (ref.type !== 'kit' && ref.type !== 'pcba') return undefined;
  const list = ref.type === 'kit' ? 'kits' : 'pcbas';
  // a saved library revision: its snapshot's lines
  let record: unknown = (ref.type === 'kit' ? (db.kits ?? []) : db.pcbas).find((r) => r.id === ref.id);
  if (ref.rev !== undefined) {
    if (deps.docs === undefined) return undefined;
    record = (await readItemRevisions(deps.docs, list, ref.id)).revisions.find((r) => r.rev === ref.rev)?.record;
  }
  if (record === undefined) return undefined;
  return ref.type === 'kit' ? kitStructure(record as Parameters<typeof kitStructure>[0]) : pcbaStructure(record as Parameters<typeof pcbaStructure>[0]);
}

/** What a person reads for an item: its label and part number (and a board's revision and build). */
export interface ItemName {
  label: string;
  partNumber?: string;
  detail?: string;
}

async function namer(deps: WorkbenchDeps, db: Db): Promise<(ref: ItemRef) => Promise<ItemName>> {
  const designs = new Map<string, CableDesign | undefined>();
  const revisionsOf = childRevisionReader(deps, db);
  return async (ref) => {
    // a pinned revision of a library or generic item reads by its label (`Rev 2`)
    const revLabel = ref.rev === undefined ? undefined : ((await revisionsOf(ref)).revs.find((r) => r.rev === ref.rev)?.label ?? `Rev ${ref.rev}`);
    const pick = (label: string | undefined, partNumber: string | undefined, detail?: string): ItemName => {
      const said = [detail, revLabel].filter((t) => t !== undefined && t !== '').join(' · ');
      return {
        label: label ?? ref.id,
        ...(partNumber === undefined || partNumber === '' ? {} : { partNumber }),
        ...(said === '' ? {} : { detail: said }),
      };
    };
    switch (ref.type) {
      case 'connector': {
        const r = db.connectors.find((x) => x.id === ref.id);
        return pick(r?.label, r?.partNumber);
      }
      case 'wire': {
        const r = db.wires.find((x) => x.id === ref.id);
        return pick(r?.label, r?.partNumber);
      }
      case 'component': {
        const r = db.components.find((x) => x.id === ref.id);
        return pick(r?.label, r?.partNumber, r?.value);
      }
      case 'pcba': {
        const r = db.pcbas.find((x) => x.id === ref.id);
        return pick(r?.label, r?.partNumber, [r?.revision, r?.build].filter((t) => t !== undefined && t !== '').join(' · '));
      }
      case 'mechanical': {
        const r = (db.mechanicals ?? []).find((x) => x.id === ref.id);
        return pick(r?.label, r?.partNumber);
      }
      case 'kit': {
        const r = (db.kits ?? []).find((x) => x.id === ref.id);
        return pick(r?.label, r?.sku);
      }
      case 'item': {
        const r = (db.items ?? []).find((x) => x.id === ref.id);
        return pick(r?.label, r?.partNumber);
      }
      default: {
        if (isGenericChild(db, ref)) {
          const r = (db.items ?? []).find((x) => x.id === ref.id);
          return pick(r?.label, r?.partNumber);
        }
        if (!designs.has(ref.id)) designs.set(ref.id, await deps.designs.read(ref.id));
        const d = designs.get(ref.id);
        return pick(d?.label, d?.productRef);
      }
    }
  };
}

function fail(status: number, error: string, hint?: string): ApiResponse {
  return { status, body: { error, ...(hint === undefined ? {} : { hint }) } };
}

const csv = (name: string, text: string): ApiResponse => ({
  status: 200,
  body: text,
  bytes: new TextEncoder().encode(text),
  contentType: 'text/csv; charset=utf-8',
  headers: { 'Content-Disposition': `attachment; filename="${name}"` },
});

const slug = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'structure';

/** `working` / absent → the working copy; a positive integer → that saved version. */
function revParam(value: string | null): number | undefined | 'bad' {
  if (value === null || value === '' || value === 'working') return undefined;
  return /^(0|[1-9][0-9]*)$/.test(value) ? Number(value) : 'bad';
}

export const isStructurePath = (parts: readonly string[]): boolean => parts[0] === 'api' && parts[1] === 'structure';

export async function handleStructureRequest(method: string, parts: readonly string[], query: URLSearchParams, deps: WorkbenchDeps): Promise<ApiResponse> {
  if (method !== 'GET') return { status: 405, body: { error: `${method} is not allowed here.`, hint: 'Use GET.' }, headers: { Allow: 'GET' } };
  // designs, versions, library revisions and the projection are all catalog: kept per catalog version
  // (`read-memo.ts`) under the path and the parameters the routes read, nothing else
  const declared = [...parts, ...['rev', 'levels', 'format', 'a', 'b'].map((k) => query.get(k) ?? '')];
  return memoised(deps, `structure:${JSON.stringify(declared)}`, () => structureResponse(parts, query, deps));
}

async function structureResponse(parts: readonly string[], query: URLSearchParams, deps: WorkbenchDeps): Promise<ApiResponse> {
  const [, , type, id, action, ...extra] = parts;
  if (type === undefined || id === undefined || extra.length > 0 || (action !== undefined && !['compare', 'where-used', 'rollup', 'bom'].includes(action))) {
    return fail(404, 'No such structure route.', 'GET /api/structure/:type/:id, …/compare, …/where-used, …/rollup or …/bom.');
  }
  const db = await deps.loadDb();
  const name = await namer(deps, db);
  const format = query.get('format');

  if (action === 'where-used') return { status: 200, body: { assemblies: await authoredWhereUsed(deps, db, { type, id }) } };
  if (action === 'rollup' || action === 'bom') {
    if (!isAuthored(db, type)) return fail(400, `A ${type} has no lines of its own to roll up.`, 'Assemblies (and custom types with lines) do.');
    const r = revParam(query.get('rev'));
    if (r === 'bad') return fail(400, 'rev is a saved revision number or `working`.');
    const ref: ItemRef = { type, id, ...(r === undefined ? {} : { rev: r }) };
    if (action === 'rollup') {
      const rolled = await authoredRollUp(deps, db, ref);
      return rolled === undefined ? fail(404, `No such revision of '${id}'.`) : { status: 200, body: rolled };
    }
    return bomDocument(deps, db, ref, name, query.get('format'));
  }

  if (action === 'compare') {
    if (!isDesignType(type) && type !== 'kit' && type !== 'pcba' && !isAuthored(db, type)) return fail(400, `A ${type} has no structure to compare.`, 'Designs compare saved versions; kits and boards compare saved revisions, or one with the working record.');
    const a = revParam(query.get('a'));
    const b = revParam(query.get('b'));
    if (a === 'bad' || b === 'bad') return fail(400, 'a and b are a saved version number or `working`.');
    const left = await linesOfRef(deps, db, { type, id, ...(a === undefined ? {} : { rev: a }) });
    const right = await linesOfRef(deps, db, { type, id, ...(b === undefined ? {} : { rev: b }) });
    if (left === undefined || right === undefined) return fail(404, `No such version of '${id}'.`);
    const changes = compareStructure(left, right);
    // a moved pin names both revisions by label (`Rev 1 → Rev 2`), the working copy as such
    const revisionsOf = childRevisionReader(deps, db);
    const revName = async (child: ItemRef, rev: number | undefined): Promise<string> => (rev === undefined ? 'working' : ((await revisionsOf(child)).revs.find((r) => r.rev === rev)?.label ?? `Rev ${rev}`));
    const named = await Promise.all(changes.map(async (c: StructureChange) => ({
      ...c,
      name: await name((({ rev: _rev, ...plain }) => plain)(c.child)),
      ...(c.revision === undefined ? {} : { revisionLabels: { from: await revName(c.child, c.revision.from), to: await revName(c.child, c.revision.to) } }),
    })));
    if (format === 'csv') {
      const rows = named.map((c) => [
        c.kind,
        c.name.label,
        c.name.partNumber ?? '',
        c.qty?.from ?? '',
        c.qty?.to ?? '',
        c.qty === undefined ? '' : `${c.qty.uom}${c.qty.toUom === undefined ? '' : ` → ${c.qty.toUom}`}`,
        c.revision === undefined ? '' : `${c.revision.from ?? 'working'} → ${c.revision.to ?? 'working'}`,
        (c.refs?.added ?? []).join(' '),
        (c.refs?.removed ?? []).join(' '),
      ]);
      const text = toCsv({ headers: ['Change', 'Item', 'Part number', 'From qty', 'To qty', 'Unit', 'Revision', 'Refs added', 'Refs removed'], rows });
      return csv(`${slug(id)}-compare-${a ?? 'working'}-${b ?? 'working'}.csv`, text);
    }
    return { status: 200, body: { a: a ?? 'working', b: b ?? 'working', changes: named } };
  }

  const rev = revParam(query.get('rev'));
  if (rev === 'bad') return fail(400, 'rev is a saved version number or `working`.');
  const levelsParam = query.get('levels') ?? 'all';
  if (levelsParam !== 'all' && !/^[1-9][0-9]*$/.test(levelsParam)) return fail(400, 'levels is a positive number or `all`.');
  const root: ItemRef = { type, id, ...(rev === undefined ? {} : { rev }) };
  // the resolver is synchronous: read every reachable item's lines first, breadth first
  const cache = new Map<string, StructureLine[] | undefined>();
  const k = (ref: ItemRef): string => `${isDesignType(ref.type) ? 'design' : ref.type}\u0000${ref.id}\u0000${ref.rev ?? 'working'}`;
  const queue: ItemRef[] = [root];
  while (queue.length > 0 && cache.size < 2000) {
    const ref = queue.shift()!;
    if (cache.has(k(ref))) continue;
    const lines = await linesOfRef(deps, db, ref);
    cache.set(k(ref), lines);
    for (const line of lines ?? []) if (!cache.has(k(line.child))) queue.push(line.child);
  }
  if (cache.get(k(root)) === undefined) return fail(404, `'${id}' has no structure here.`, 'Designs, kits and boards have structure.');
  const rows = explode(root, (ref) => cache.get(k(ref)), levelsParam === 'all' ? {} : { levels: Number(levelsParam) });
  const named = await Promise.all(rows.map(async (row) => ({ ...row, name: await name(row.line.child) })));
  if (format === 'csv') {
    const table = named.map((r) => [
      r.level,
      `${'  '.repeat(r.level - 1)}${r.name.label}`,
      r.name.partNumber ?? '',
      r.name.detail ?? '',
      r.line.qty,
      r.extended,
      r.line.uom,
      (r.line.refs ?? []).join(' '),
      r.line.within === undefined ? '' : 'inside',
      r.line.note ?? '',
    ]);
    const text = toCsv({ headers: ['Level', 'Item', 'Part number', 'Detail', 'Qty', 'Extended qty', 'Unit', 'Refs', 'Supplied', 'Note'], rows: table });
    return csv(`${slug(id)}${rev === undefined ? '' : `-v${rev}`}-structure.csv`, text);
  }
  return { status: 200, body: { root: { ...root, name: await name(root) }, rows: named } };
}

/** An authored item's BOM document: its lines, named, in the BOM sheet's frame. */
async function bomDocument(deps: WorkbenchDeps, db: Db, ref: ItemRef, name: (ref: ItemRef) => Promise<ItemName>, format: string | null): Promise<ApiResponse> {
  const item = genericItem(db, ref.id);
  const lines = await authoredLinesOf(deps, db, ref);
  if (item === undefined || lines === undefined) return fail(404, `No such revision of '${ref.id}'.`);
  const revisions = await authoredRevisions(deps, ref.id);
  const history = deps.docs === undefined ? [] : (await readItemRevisions(deps.docs, 'items', ref.id)).revisions;
  const file = ref.rev === undefined ? undefined : history.find((h) => h.rev === ref.rev);
  const record = (file?.record ?? item) as typeof item;
  const named = await Promise.all(lines.map(async (line) => {
    const n = await name(line.child);
    return { line, label: n.label, ...(n.partNumber === undefined ? {} : { partNumber: n.partNumber }), ...(n.detail === undefined ? {} : { detail: n.detail }) };
  }));
  const input = {
    id: ref.id,
    title: record.label,
    ...(record.partNumber === undefined ? {} : { partNumber: file?.partNumber ?? record.partNumber }),
    ...(ref.rev === undefined ? {} : { revision: revisions.find((r) => r.rev === ref.rev)?.label ?? `Rev ${ref.rev}` }),
    released: file?.release !== undefined || file?.approval?.state === 'approved',
    lifecycle: lifecycleOf(record),
    lines: named,
  };
  const slugged = `${slug(ref.id)}${ref.rev === undefined ? '' : `-rev${ref.rev}`}-bom`;
  if (format === 'md') {
    const text = renderItemBomMarkdown(input);
    return { status: 200, body: text, bytes: new TextEncoder().encode(text), contentType: 'text/markdown; charset=utf-8', headers: { 'Content-Disposition': `inline; filename="${slugged}.md"` } };
  }
  const html = renderItemBomSheet(input);
  return { status: 200, body: html, bytes: new TextEncoder().encode(html), contentType: 'text/html; charset=utf-8', headers: { 'Content-Disposition': `inline; filename="${slugged}.html"` } };
}
