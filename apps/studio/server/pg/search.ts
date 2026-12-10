/**
 * Server search on Postgres (`search.ts`, `GET /api/search`): the records whose own fields contain
 * a pattern, read with the database's indexes — the trigram indexes on `entity.slug`,
 * `record.label` and `item_attr.text_value` (0003, 0042) — plus the part numbers, maker and
 * customer numbers, aliases and tags of the same rows. Case is ignored. The rank is not here: the
 * caller ranks what matched, so the patterns only need to find every record it might accept.
 */

import { sql, type RawBuilder } from 'kysely';

import { entityRefKey, type SearchCandidate, type SearchIndex } from '../search.ts';
import { inOrg, type Db as PgDb } from './db.ts';

/** at most this many records per query: a query that matches more is too broad to rank usefully */
const MAX_CANDIDATES = 2000;

/** `jsonb` array `field` of the record (an empty one when it is not an array) */
const arrayOf = (field: string): RawBuilder<unknown> => sql`CASE WHEN jsonb_typeof(r.doc -> ${field}) = 'array' THEN r.doc -> ${field} ELSE '[]'::jsonb END`;

function matches(pattern: string): RawBuilder<unknown> {
  return sql`(
    e.slug ILIKE ${pattern} OR r.label ILIKE ${pattern}
    OR r.doc ->> 'partNumber' ILIKE ${pattern} OR r.doc ->> 'sku' ILIKE ${pattern} OR r.doc ->> 'productRef' ILIKE ${pattern} OR r.doc ->> 'mpn' ILIKE ${pattern}
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(${arrayOf('makers')}) m WHERE m ->> 'mpn' ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(${arrayOf('customerNumbers')}) c WHERE c ->> 'number' ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(${arrayOf('aliases')}) a WHERE a ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(${arrayOf('tags')}) t WHERE t ILIKE ${pattern})
    OR EXISTS (SELECT 1 FROM studio.item_attr ia WHERE ia.record = r.id AND ia.text_value ILIKE ${pattern})
  )`;
}

export function pgSearchIndex(db: PgDb, orgId: string): SearchIndex {
  return {
    records: async (patterns, kinds): Promise<SearchCandidate[]> => {
      if (patterns.length === 0 || kinds.length === 0) return [];
      return inOrg(db, orgId, async (tx) =>
        (
          await sql<SearchCandidate>`
            SELECT e.kind, e.slug, r.body::text AS body, e.id::text AS uuid
              FROM studio.record r JOIN studio.entity e ON e.id = r.entity_id
             WHERE r.collection = '' AND e.kind = ANY(${[...kinds]}::text[])
               AND (${sql.join(patterns.map(matches), sql` OR `)})
             LIMIT ${MAX_CANDIDATES}`.execute(tx)
        ).rows,
      );
    },
    changes: async (patterns) => {
      if (patterns.length === 0) return [];
      return inOrg(db, orgId, async (tx) =>
        (
          await sql<{ number: string; title: string; kind: string; status: string }>`
            SELECT number, title, kind, status FROM studio.change_record
             WHERE ${sql.join(patterns.map((p) => sql`(number ILIKE ${p} OR title ILIKE ${p})`), sql` OR `)}
             LIMIT 200`.execute(tx)
        ).rows,
      );
    },
    ids: async (refs) => {
      const out = new Map<string, { uuid: string; revUuid?: string }>();
      if (refs.length === 0) return out;
      const rows = await inOrg(db, orgId, async (tx) =>
        (
          await sql<{ kind: string; slug: string; rev: number | null; uuid: string; rev_uuid: string | null }>`
            SELECT t.kind, t.slug, t.rev, e.id::text AS uuid,
                   CASE WHEN t.rev IS NULL THEN NULL
                        WHEN e.kind = 'design' THEN (SELECT d.id::text FROM studio.design_revision d WHERE d.design_id = e.id AND d.rev = t.rev)
                        ELSE (SELECT i.id::text FROM studio.item_revision i WHERE i.item_id = e.id AND i.rev = t.rev) END AS rev_uuid
              FROM unnest(${refs.map((r) => r.kind)}::text[], ${refs.map((r) => r.slug)}::text[], ${refs.map((r) => r.rev ?? null)}::int[]) AS t(kind, slug, rev)
              JOIN studio.entity e ON e.kind = t.kind AND e.slug = t.slug`.execute(tx)
        ).rows,
      );
      for (const row of rows) out.set(entityRefKey({ kind: row.kind, slug: row.slug, ...(row.rev === null ? {} : { rev: row.rev }) }), { uuid: row.uuid, ...(row.rev_uuid === null ? {} : { revUuid: row.rev_uuid }) });
      return out;
    },
  };
}
