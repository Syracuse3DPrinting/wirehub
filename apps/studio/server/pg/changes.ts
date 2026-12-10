/**
 * Change orders and deviations on Postgres (migration 0043, `server/changes/`): a record's header,
 * its affected items and its append-only thread, written in one transaction under the org's
 * row-level security. A save over a stale `version` changes nothing and answers 409.
 */

import { sql } from 'kysely';

import { ChangeError, type ChangeEvent, type ChangeItem, type ChangeRecord, type ChangeStore, type DeviationScope, type Person } from '../changes/types.ts';
import { inOrg, type Db, type Tx } from './db.ts';

interface RecordRow {
  id: string; kind: ChangeRecord['kind']; number: string; title: string; reason: string; status: ChangeRecord['status']; reviewers: Person[];
  scope: DeviationScope | null; expires: string | null; created_by: string; created_email: string | null; created_at: Date; updated_at: Date; released_at: Date | null; version: number;
}
interface ItemRow { change_id: string; record: string; from_rev: number | null; to_rev: number | null; disposition: ChangeItem['disposition'] | null; note: string | null; to_hash: string | null }
interface EventRow { change_id: string; at: Date; actor: string; actor_email: string | null; action: ChangeEvent['action']; comment: string | null }

const iso = (d: Date): string => d.toISOString();

async function read(tx: Tx, number?: string): Promise<ChangeRecord[]> {
  const records = (await (number === undefined
    ? sql<RecordRow>`SELECT id, kind, number, title, reason, status, reviewers, scope, to_char(expires, 'YYYY-MM-DD') AS expires, created_by, created_email, created_at, updated_at, released_at, version FROM studio.change_record ORDER BY created_at DESC`
    : sql<RecordRow>`SELECT id, kind, number, title, reason, status, reviewers, scope, to_char(expires, 'YYYY-MM-DD') AS expires, created_by, created_email, created_at, updated_at, released_at, version FROM studio.change_record WHERE number = ${number}`
  ).execute(tx)).rows;
  if (records.length === 0) return [];
  const ids = records.map((r) => r.id);
  const items = (await sql<ItemRow>`SELECT change_id, record, from_rev, to_rev, disposition, note, to_hash FROM studio.change_item WHERE change_id = ANY(${ids}::text[]) ORDER BY change_id, position`.execute(tx)).rows;
  const events = (await sql<EventRow>`SELECT change_id, at, actor, actor_email, action, comment FROM studio.change_event WHERE change_id = ANY(${ids}::text[]) ORDER BY change_id, seq`.execute(tx)).rows;
  return records.map((r): ChangeRecord => ({
    id: r.id, kind: r.kind, number: r.number, title: r.title, reason: r.reason, status: r.status, reviewers: r.reviewers,
    ...(r.scope === null ? {} : { scope: r.scope }), ...(r.expires === null ? {} : { expires: r.expires }),
    createdBy: { name: r.created_by, ...(r.created_email === null ? {} : { email: r.created_email }) },
    createdAt: iso(r.created_at), updatedAt: iso(r.updated_at), ...(r.released_at === null ? {} : { releasedAt: iso(r.released_at) }), version: r.version,
    items: items.filter((i) => i.change_id === r.id).map((i): ChangeItem => ({
      record: i.record, ...(i.from_rev === null ? {} : { fromRev: i.from_rev }), ...(i.to_rev === null ? {} : { toRev: i.to_rev }),
      ...(i.disposition === null ? {} : { disposition: i.disposition }), ...(i.note === null ? {} : { note: i.note }), ...(i.to_hash === null ? {} : { toHash: i.to_hash }),
    })),
    events: events.filter((e) => e.change_id === r.id).map((e): ChangeEvent => ({
      at: iso(e.at), by: { name: e.actor, ...(e.actor_email === null ? {} : { email: e.actor_email }) }, action: e.action, ...(e.comment === null ? {} : { comment: e.comment }),
    })),
  }));
}

export function pgChangeStore(db: Db, orgId: string): ChangeStore {
  return {
    backend: 'pg',
    list: () => inOrg(db, orgId, (tx) => read(tx), { snapshot: true }),
    get: async (number) => (await inOrg(db, orgId, (tx) => read(tx, number), { snapshot: true }))[0],
    save: (record, expected, events) =>
      inOrg(db, orgId, async (tx) => {
        const scope = record.scope === undefined ? null : JSON.stringify(record.scope);
        const reviewers = JSON.stringify(record.reviewers);
        if (expected === undefined) {
          const taken = (await sql<{ n: number }>`SELECT 1 AS n FROM studio.change_record WHERE number = ${record.number}`.execute(tx)).rows.length > 0;
          if (taken) throw new ChangeError(409, `${record.number} exists already.`, 'Nothing was written. Try again: a new number is drawn.');
          await sql`INSERT INTO studio.change_record (org_id, id, kind, number, title, reason, status, reviewers, scope, expires, created_by, created_email, created_at, updated_at, released_at, version)
            VALUES (${orgId}::uuid, ${record.id}, ${record.kind}, ${record.number}, ${record.title}, ${record.reason}, ${record.status}, ${reviewers}::jsonb, ${scope}::jsonb, ${record.expires ?? null}::date,
              ${record.createdBy.name}, ${record.createdBy.email ?? null}, ${record.createdAt}::timestamptz, ${record.updatedAt}::timestamptz, ${record.releasedAt ?? null}::timestamptz, 1)`.execute(tx);
        } else {
          const updated = await sql`UPDATE studio.change_record SET title = ${record.title}, reason = ${record.reason}, status = ${record.status}, reviewers = ${reviewers}::jsonb, scope = ${scope}::jsonb,
              expires = ${record.expires ?? null}::date, updated_at = ${record.updatedAt}::timestamptz, released_at = ${record.releasedAt ?? null}::timestamptz, version = version + 1
            WHERE number = ${record.number} AND version = ${expected}`.execute(tx);
          if (Number(updated.numAffectedRows ?? 0) !== 1) {
            const exists = (await sql`SELECT 1 FROM studio.change_record WHERE number = ${record.number}`.execute(tx)).rows.length > 0;
            if (!exists) throw new ChangeError(404, `There is no ${record.number}.`);
            throw new ChangeError(409, `${record.number} was changed by someone else.`, 'Nothing was written. Reload it and try again.');
          }
          await sql`DELETE FROM studio.change_item WHERE change_id = ${record.id}`.execute(tx);
        }
        for (const [position, item] of record.items.entries()) {
          await sql`INSERT INTO studio.change_item (org_id, change_id, position, record, from_rev, to_rev, disposition, note, to_hash)
            VALUES (${orgId}::uuid, ${record.id}, ${position}, ${item.record}, ${item.fromRev ?? null}, ${item.toRev ?? null}, ${item.disposition ?? null}, ${item.note ?? null}, ${item.toHash ?? null})`.execute(tx);
        }
        for (const e of events) {
          await sql`INSERT INTO studio.change_event (org_id, change_id, at, actor, actor_email, action, comment)
            VALUES (${orgId}::uuid, ${record.id}, ${e.at}::timestamptz, ${e.by.name}, ${e.by.email ?? null}, ${e.action}, ${e.comment ?? null})`.execute(tx);
        }
        return (await read(tx, record.number))[0]!;
      }),
  };
}
