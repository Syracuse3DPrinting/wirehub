/**
 * The `structure_line` projection (`specs/item-backbone.md` §5.2–§5.3; migration 0041): the
 * structure lines every parent emits — a design's folded parts (`designStructure`), a kit's
 * contents, a board's own connectors — derived from the records, never truth. The commit rebuilds
 * the lines of every parent it writes, and of every design whose fold a written library record can
 * change (the designs that reach it through `ref_edge`, transitively); a saved design revision's
 * lines are written once, when it is saved, against its frozen library. `structure_state` names
 * the catalog version they are current at; a reader that finds them behind answers from the model.
 *
 * Where used (`whereUsedDesigns`) reads them: the designs whose working copy has the item as a
 * child, and for a body or pinout the designs of every connector on it and of every board those
 * connectors are soldered to — the same answer as the model's `definitionUsage` (the gate's
 * `structure-vs-usage` check holds the two equal).
 */

import { sql } from 'kysely';

import type { Catalog } from '@wirehub/catalog';
import type { EntityKind } from '@wirehub/catalog/src/codec/index.ts';
import { authoredLines, kitStructure, pcbaStructure, versionDb, type CableDesign, type Db, type StructureLine } from '@wirehub/model';

import { designLines } from '../structure.ts';

import { inOrg, type Db as PgDb, type Tx } from './db.ts';

/** The entity kind of a structure line's child type (a design is placed as `cable` or `subassembly`). */
const ENTITY_OF_TYPE: Readonly<Record<string, EntityKind>> = {
  connector: 'connector',
  wire: 'wire',
  component: 'component',
  pcba: 'pcba',
  mechanical: 'mechanical',
  kit: 'kit',
  item: 'item',
  cable: 'design',
  subassembly: 'design',
  body: 'body',
  interface: 'interface',
};

/** A child type's entity kind: a built-in's own, else a generic item (the assembly, a custom type: kept in `items`). */
export const entityKindOfType = (type: string): EntityKind | undefined => ENTITY_OF_TYPE[type] ?? (type === 'device' || type === 'product' ? undefined : 'item');

/** The `parent_rev` of a working copy's lines (saved design versions are numbered from 0). */
export const WORKING = -1;

/** One parent's lines, at a revision (`WORKING` = the working copy). */
export interface ParentLines {
  kind: EntityKind;
  slug: string;
  rev: number;
  lines: StructureLine[];
}


/** A saved revision's lines, against the library it froze. */
function revisionLines(catalog: Catalog, live: Db, design: string, rev: number): StructureLine[] | undefined {
  const file = catalog.loadDesignVersion(design, rev);
  if (file === undefined) return undefined;
  return designLines(file.design, versionDb(file.definitions, live));
}

/** What to derive: every parent, or the named ones. */
export interface StructureScope {
  designs: readonly string[];
  revisions: readonly { design: string; rev: number }[];
  kits: readonly string[];
  pcbas: readonly string[];
  /** generic items with authored lines (their working copies, as written: unpinned lines stay unpinned) */
  items?: readonly string[];
}

/** The lines of `scope` (or of every parent) over `catalog`. A design that will not load emits none. */
export function linesOf(catalog: Catalog, scope: StructureScope | 'all'): ParentLines[] {
  const db = catalog.loadDb();
  const out: ParentLines[] = [];
  const designs = scope === 'all' ? catalog.listDesignIds() : scope.designs;
  for (const id of designs) {
    let design: CableDesign | undefined;
    try {
      design = catalog.designExists(id) ? catalog.loadDesign(id) : undefined;
    } catch {
      design = undefined;
    }
    out.push({ kind: 'design', slug: id, rev: WORKING, lines: design === undefined ? [] : designLines(design, db) });
  }
  const revisions = scope === 'all' ? catalog.listDesignIds().flatMap((design) => catalog.listDesignRevisions(design).map((rev) => ({ design, rev }))) : scope.revisions;
  for (const { design, rev } of revisions) {
    let lines: StructureLine[] | undefined;
    try {
      lines = revisionLines(catalog, db, design, rev);
    } catch {
      lines = undefined;
    }
    if (lines !== undefined) out.push({ kind: 'design', slug: design, rev, lines });
  }
  const kits = scope === 'all' ? (db.kits ?? []).map((k) => k.id) : scope.kits;
  for (const id of kits) {
    const kit = (db.kits ?? []).find((k) => k.id === id);
    out.push({ kind: 'kit', slug: id, rev: WORKING, lines: kit === undefined ? [] : kitStructure(kit) });
  }
  const pcbas = scope === 'all' ? db.pcbas.map((p) => p.id) : scope.pcbas;
  for (const id of pcbas) {
    const pcba = db.pcbas.find((p) => p.id === id);
    out.push({ kind: 'pcba', slug: id, rev: WORKING, lines: pcba === undefined ? [] : pcbaStructure(pcba) });
  }
  const items = scope === 'all' ? (db.items ?? []).filter((i) => i.structure !== undefined).map((i) => i.id) : (scope.items ?? []);
  for (const id of items) {
    const item = (db.items ?? []).find((i) => i.id === id);
    out.push({ kind: 'item', slug: id, rev: WORKING, lines: item === undefined ? [] : authoredLines(item) });
  }
  return out;
}

/** Replace the lines of each parent (one with no entity is skipped: a curated board shown but not stored). */
export async function writeLines(tx: Tx, orgId: string, parents: readonly ParentLines[], ids: ReadonlyMap<string, string>): Promise<number> {
  let n = 0;
  for (const p of parents) {
    const parent = ids.get(`${p.kind}\u0000${p.slug}`);
    if (parent === undefined) continue;
    await sql`DELETE FROM studio.structure_line WHERE parent = ${parent}::uuid AND parent_rev = ${p.rev}`.execute(tx);
    const rows = p.lines.flatMap((line, ord) => {
      const kind = entityKindOfType(line.child.type);
      return kind === undefined ? [] : [{ line, ord, kind, child: ids.get(`${kind}\u0000${line.child.id}`) ?? null }];
    });
    if (rows.length === 0) continue;
    n += rows.length;
    await sql`
      INSERT INTO studio.structure_line (org_id, parent, parent_rev, line_key, ord, child, child_kind, child_slug, child_rev, child_variant, qty, uom, refs, within_key, line)
      SELECT ${orgId}::uuid, ${parent}::uuid, ${p.rev}, k, o, c, ck, cs, cr, cv, q, u, CASE WHEN r IS NULL THEN NULL ELSE ARRAY(SELECT json_array_elements_text(r::json)) END, w, l::json
        FROM unnest(${rows.map((r) => r.line.key)}::text[], ${rows.map((r) => r.ord)}::int[], ${rows.map((r) => r.child)}::uuid[], ${rows.map((r) => r.kind)}::text[], ${rows.map((r) => r.line.child.id)}::text[],
                    ${rows.map((r) => r.line.child.rev ?? null)}::int[], ${rows.map((r) => r.line.child.variant ?? null)}::text[], ${rows.map((r) => r.line.qty)}::numeric[],
                    ${rows.map((r) => r.line.uom)}::text[], ${rows.map((r) => (r.line.refs === undefined ? null : JSON.stringify(r.line.refs)))}::text[],
                    ${rows.map((r) => r.line.within ?? null)}::text[], ${rows.map((r) => JSON.stringify(r.line))}::text[]) AS t(k, o, c, ck, cs, cr, cv, q, u, r, w, l)
      ON CONFLICT (parent, parent_rev, line_key) DO NOTHING`.execute(tx);
  }
  return n;
}

async function entityIds(tx: Tx): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const row of (await sql<{ id: string; kind: string; slug: string }>`SELECT id::text AS id, kind, slug FROM studio.entity`.execute(tx)).rows) out.set(`${row.kind}\u0000${row.slug}`, row.id);
  return out;
}

async function markCurrent(tx: Tx, orgId: string, version: string): Promise<void> {
  await sql`INSERT INTO studio.structure_state (org_id, version) VALUES (${orgId}::uuid, ${version}::bigint)
            ON CONFLICT (org_id) DO UPDATE SET version = EXCLUDED.version`.execute(tx);
}

/** Every parent's lines, from scratch (an import, or a hub that has none yet). */
export async function rebuildAllLines(tx: Tx, orgId: string, catalog: Catalog, version: string): Promise<number> {
  await sql`DELETE FROM studio.structure_line`.execute(tx);
  const n = await writeLines(tx, orgId, linesOf(catalog, 'all'), await entityIds(tx));
  await markCurrent(tx, orgId, version);
  return n;
}

/** What a commit wrote, for `refreshLines`. */
export interface CommitTouch {
  /** records written or removed, by entity kind and slug (collection '' only) */
  records: readonly { kind: EntityKind; slug: string }[];
  revisionsAdded: readonly { design: string; rev: number }[];
  revisionsRemoved: readonly { design: string; rev: number }[];
  newEntityIds: readonly string[];
}

/**
 * Inside a commit, after its records and edges are written: rebuild the lines the change can
 * move, resolve lines that named a record that now exists, and mark them current at `version`.
 * A hub whose lines were never built (or are behind: a commit by an older build) gets them all.
 */
export async function refreshLines(tx: Tx, orgId: string, catalog: Catalog, touch: CommitTouch, before: string, version: string): Promise<void> {
  const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.structure_state`.execute(tx)).rows[0];
  if (state?.version !== before) {
    await rebuildAllLines(tx, orgId, catalog, version);
    return;
  }
  const ids = await entityIds(tx);
  const written = touch.records.flatMap((r) => {
    const id = ids.get(`${r.kind}\u0000${r.slug}`);
    return id === undefined ? [] : [id];
  });
  // the designs whose fold a written record can change: those that reach it through the edges, transitively
  const reached = written.length === 0
    ? []
    : (
        await sql<{ slug: string }>`
          WITH RECURSIVE up(entity) AS (
            SELECT unnest(${written}::uuid[])
            UNION
            SELECT r.entity_id FROM studio.ref_edge e JOIN studio.record r ON r.id = e.from_record JOIN up ON e.to_entity = up.entity
          )
          SELECT DISTINCT en.slug FROM up JOIN studio.entity en ON en.id = up.entity WHERE en.kind = 'design'`.execute(tx)
      ).rows.map((r) => r.slug);
  const designs = new Set([...touch.records.filter((r) => r.kind === 'design').map((r) => r.slug), ...reached]);
  const scope: StructureScope = {
    designs: [...designs].sort(),
    revisions: touch.revisionsAdded,
    kits: touch.records.filter((r) => r.kind === 'kit').map((r) => r.slug),
    pcbas: touch.records.filter((r) => r.kind === 'pcba').map((r) => r.slug),
    items: touch.records.filter((r) => r.kind === 'item').map((r) => r.slug),
  };
  for (const r of touch.revisionsRemoved) {
    const id = ids.get(`design\u0000${r.design}`);
    if (id !== undefined) await sql`DELETE FROM studio.structure_line WHERE parent = ${id}::uuid AND parent_rev = ${r.rev}`.execute(tx);
  }
  if (scope.designs.length + scope.revisions.length + scope.kits.length + scope.pcbas.length + (scope.items?.length ?? 0) > 0) await writeLines(tx, orgId, linesOf(catalog, scope), ids);
  if (touch.newEntityIds.length > 0) {
    await sql`
      UPDATE studio.structure_line l SET child = e.id FROM studio.entity e
       WHERE l.child IS NULL AND e.id = ANY(${[...touch.newEntityIds]}::uuid[]) AND e.kind = l.child_kind AND e.slug = l.child_slug`.execute(tx);
  }
  await markCurrent(tx, orgId, version);
}

/** Build the lines of a hub that has none current (first start after 0041), under the writers' lock. */
export async function ensureLines(db: PgDb, orgId: string, catalogAt: (version: string) => Promise<Catalog>): Promise<'current' | 'built'> {
  return inOrg(
    db,
    orgId,
    async (tx) => {
      const head = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.catalog_head FOR UPDATE`.execute(tx)).rows[0];
      if (head === undefined) return 'current';
      const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.structure_state`.execute(tx)).rows[0];
      if (state?.version === head.version) return 'current';
      await rebuildAllLines(tx, orgId, await catalogAt(head.version), head.version);
      return 'built';
    },
    { statementTimeoutMs: 120_000 },
  );
}

const PLURAL_KIND: Readonly<Record<string, EntityKind>> = {
  connectors: 'connector',
  components: 'component',
  wires: 'wire',
  pcbas: 'pcba',
  mechanicals: 'mechanical',
  bodies: 'body',
  interfaces: 'interface',
  kits: 'kit',
  // a custom item or assembly is never a design's line (the model: no design uses one), so its answer is []
  items: 'item',
};

/**
 * The designs whose working copy uses a library record (`usageKind` is the list, `connectors` …),
 * by slug, sorted — or undefined when the lines are not current at `version` (the caller asks the
 * model). A body or pinout is used through the connectors on it and the boards they are soldered to.
 */
export async function whereUsedDesigns(db: PgDb, orgId: string, usageKind: string, slug: string, version: string): Promise<string[] | undefined> {
  const kind = PLURAL_KIND[usageKind];
  if (kind === undefined) return undefined;
  return inOrg(db, orgId, async (tx) => {
    const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.structure_state`.execute(tx)).rows[0];
    if (state?.version !== version) return undefined;
    const rows =
      kind === 'body' || kind === 'interface'
        ? await sql<{ slug: string }>`
            WITH target AS (SELECT id FROM studio.entity WHERE kind = ${kind} AND slug = ${slug}),
                 conn AS (SELECT r.entity_id AS id FROM studio.ref_edge e JOIN studio.record r ON r.id = e.from_record JOIN studio.entity en ON en.id = r.entity_id
                           WHERE e.to_entity IN (SELECT id FROM target) AND e.role = ${kind} AND en.kind = 'connector'),
                 board AS (SELECT r.entity_id AS id FROM studio.ref_edge e JOIN studio.record r ON r.id = e.from_record JOIN studio.entity en ON en.id = r.entity_id
                            WHERE e.to_entity IN (SELECT id FROM conn) AND e.role = 'connector' AND en.kind = 'pcba')
            SELECT DISTINCT p.slug FROM studio.structure_line l JOIN studio.entity p ON p.id = l.parent
             WHERE l.parent_rev = -1 AND p.kind = 'design' AND (l.child IN (SELECT id FROM conn) OR l.child IN (SELECT id FROM board))
             ORDER BY p.slug`.execute(tx)
        : // a board's connector fitted separately (`connector|<id>|fitted to <board>`) is the board's line, not the
          // design's own use: the model counts it under the connector's mounting (straddle), not as a user
          await sql<{ slug: string }>`
            SELECT DISTINCT p.slug FROM studio.structure_line l JOIN studio.entity p ON p.id = l.parent JOIN studio.entity c ON c.id = l.child
             WHERE l.parent_rev = -1 AND p.kind = 'design' AND c.kind = ${kind} AND c.slug = ${slug}
               AND l.line_key NOT LIKE 'connector|%|fitted to %'
             ORDER BY p.slug`.execute(tx);
    return rows.rows.map((r) => r.slug);
  });
}

/** The lines of one parent at a revision, as stored, or undefined when they are not current. */
export async function storedLines(db: PgDb, orgId: string, kind: EntityKind, slug: string, rev: number, version: string): Promise<StructureLine[] | undefined> {
  return inOrg(db, orgId, async (tx) => {
    const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.structure_state`.execute(tx)).rows[0];
    if (state?.version !== version) return undefined;
    const rows = await sql<{ line: StructureLine }>`
      SELECT l.line FROM studio.structure_line l JOIN studio.entity p ON p.id = l.parent
       WHERE p.kind = ${kind} AND p.slug = ${slug} AND l.parent_rev = ${rev} ORDER BY l.ord`.execute(tx);
    return rows.rows.map((r) => r.line);
  });
}
