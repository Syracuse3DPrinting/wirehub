/**
 * The `item_attr` projection (`specs/item-backbone.md` §6.3; migration 0042): every record's
 * custom attributes as rows, text and/or a number (a quantity in its SI base unit), derived from
 * the record bodies by `attributeIndexEntries` — the same function the model-side filter uses, so
 * a filter answers the same from either. The commit rewrites the rows of every record it writes
 * (a removed record takes its rows along: ON DELETE CASCADE); `item_attr_state` names the catalog
 * version they are current at, and a hub whose rows are behind (first start after 0042, an import,
 * a commit by an older build) rebuilds them all. A reader that finds them behind filters from the
 * records instead.
 */

import { sql } from 'kysely';

import { attributeIndexEntries, type AttributeFilter } from '@wirehub/model';

import { inOrg, type Db as PgDb, type Tx } from './db.ts';

/** Replace the rows of each record (collection '' only: the records that carry attributes). */
export async function writeItemAttrs(tx: Tx, orgId: string, records: readonly { id: string; collection: string; body: string }[]): Promise<void> {
  const own = records.filter((r) => r.collection === '');
  if (own.length === 0) return;
  await sql`DELETE FROM studio.item_attr WHERE record = ANY(${own.map((r) => r.id)}::uuid[])`.execute(tx);
  const rows = own.flatMap((r) => {
    let body: unknown;
    try {
      body = JSON.parse(r.body);
    } catch {
      return [];
    }
    return attributeIndexEntries((body as { attributes?: unknown } | null)?.attributes).map((e) => ({ record: r.id, ...e }));
  });
  if (rows.length === 0) return;
  await sql`
    INSERT INTO studio.item_attr (org_id, record, key, text_value, num_value)
    SELECT ${orgId}::uuid, r, k, t, n FROM unnest(${rows.map((r) => r.record)}::uuid[], ${rows.map((r) => r.key)}::text[],
                                                ${rows.map((r) => r.text ?? null)}::text[], ${rows.map((r) => r.num ?? null)}::float8[]) AS x(r, k, t, n)`.execute(tx);
}

async function markCurrent(tx: Tx, orgId: string, version: string): Promise<void> {
  await sql`INSERT INTO studio.item_attr_state (org_id, version) VALUES (${orgId}::uuid, ${version}::bigint)
            ON CONFLICT (org_id) DO UPDATE SET version = EXCLUDED.version`.execute(tx);
}

/** Every record's rows, from scratch. */
export async function rebuildItemAttrs(tx: Tx, orgId: string, version: string): Promise<void> {
  await sql`DELETE FROM studio.item_attr`.execute(tx);
  const records = (
    await sql<{ id: string; body: string }>`
      SELECT id::text AS id, body::text AS body FROM studio.record WHERE collection = '' AND json_typeof(body -> 'attributes') = 'object'`.execute(tx)
  ).rows;
  await writeItemAttrs(tx, orgId, records.map((r) => ({ ...r, collection: '' })));
  await markCurrent(tx, orgId, version);
}

/** Inside a commit: the written records' rows, current at `version` (all of them when they were behind `before`). */
export async function refreshItemAttrs(tx: Tx, orgId: string, written: readonly { id: string; collection: string; body: string }[], before: string, version: string): Promise<void> {
  const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.item_attr_state`.execute(tx)).rows[0];
  if (state?.version !== before) return rebuildItemAttrs(tx, orgId, version);
  await writeItemAttrs(tx, orgId, written);
  await markCurrent(tx, orgId, version);
}

/** Build the rows of a hub that has none current (first start after 0042), under the writers' lock. */
export async function ensureItemAttrs(db: PgDb, orgId: string): Promise<'current' | 'built'> {
  return inOrg(
    db,
    orgId,
    async (tx) => {
      const head = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.catalog_head FOR UPDATE`.execute(tx)).rows[0];
      if (head === undefined) return 'current';
      const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.item_attr_state`.execute(tx)).rows[0];
      if (state?.version === head.version) return 'current';
      await rebuildItemAttrs(tx, orgId, head.version);
      return 'built';
    },
    { statementTimeoutMs: 120_000 },
  );
}

/**
 * The records (`<entity kind>\0<slug>`) whose attributes pass every filter, or undefined when the
 * rows are not current at `version` (the caller filters from the records). The same rules as
 * `entryMatches`: any of the values (case ignored; an item reference by `type/id` or by `id`; a
 * number equal), or a number in the range.
 */
export async function matchItemAttrs(db: PgDb, orgId: string, filters: readonly AttributeFilter[], version: string): Promise<Set<string> | undefined> {
  return inOrg(db, orgId, async (tx) => {
    const state = (await sql<{ version: string }>`SELECT version::text AS version FROM studio.item_attr_state`.execute(tx)).rows[0];
    if (state?.version !== version) return undefined;
    let out: Set<string> | undefined;
    for (const f of filters) {
      const rows =
        'values' in f
          ? await sql<{ kind: string; slug: string }>`
              SELECT e.kind, e.slug FROM studio.item_attr a JOIN studio.record r ON r.id = a.record JOIN studio.entity e ON e.id = r.entity_id
               WHERE a.key = ${f.key} AND (lower(a.text_value) = ANY(${f.values.map((v) => v.toLowerCase())}::text[])
                  OR EXISTS (SELECT 1 FROM unnest(${f.values.map((v) => `/${v.toLowerCase()}`)}::text[]) s(suffix) WHERE right(lower(a.text_value), length(s.suffix)) = s.suffix)
                  OR a.num_value = ANY(${f.nums}::float8[]))`.execute(tx)
          : await sql<{ kind: string; slug: string }>`
              SELECT e.kind, e.slug FROM studio.item_attr a JOIN studio.record r ON r.id = a.record JOIN studio.entity e ON e.id = r.entity_id
               WHERE a.key = ${f.key} AND a.num_value IS NOT NULL
                 AND (${f.min ?? null}::float8 IS NULL OR a.num_value >= ${f.min ?? null}::float8)
                 AND (${f.max ?? null}::float8 IS NULL OR a.num_value <= ${f.max ?? null}::float8)`.execute(tx);
      const found = new Set(rows.rows.map((r) => `${r.kind}\u0000${r.slug}`));
      out = out === undefined ? found : new Set([...out].filter((k) => found.has(k)));
      if (out.size === 0) break;
    }
    return out ?? new Set();
  });
}
