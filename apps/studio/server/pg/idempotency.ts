/**
 * The idempotency keys on Postgres (`../idempotency.ts`; migration 0044). A claim inserts the key
 * as `running`; an expired row (older than 24 hours) or an abandoned claim (running for more than
 * ten minutes: its process died) is taken over. `pruneIdempotencyKeys` runs in the daily `blob-gc`.
 */

import { sql } from 'kysely';

import { ABANDONED_MINUTES, IDEMPOTENCY_HOURS, type Claim, type IdempotencyStore, type KeptAnswer } from '../idempotency.ts';
import { inOrg, type Db } from './db.ts';

export function pgIdempotencyStore(db: Db, orgId: string): IdempotencyStore {
  return {
    claim: (caller, key, fingerprint) =>
      inOrg(db, orgId, async (tx): Promise<Claim> => {
        // a dead row gives way: expired, or a claim nobody finished
        await sql`DELETE FROM studio.idempotency_key
                   WHERE caller = ${caller} AND key = ${key}
                     AND (created_at < now() - make_interval(hours => ${IDEMPOTENCY_HOURS})
                          OR (state = 'running' AND created_at < now() - make_interval(mins => ${ABANDONED_MINUTES})))`.execute(tx);
        const taken = await sql<{ key: string }>`
          INSERT INTO studio.idempotency_key (org_id, caller, key, fingerprint, state)
          VALUES (${orgId}::uuid, ${caller}, ${key}, ${fingerprint}, 'running')
          ON CONFLICT DO NOTHING RETURNING key`.execute(tx);
        if (taken.rows.length > 0) return { state: 'claimed' };
        const row = (await sql<{ fingerprint: string; state: string; status: number | null; answer: { body: unknown; headers?: Record<string, string> } | null }>`
          SELECT fingerprint, state, status, answer FROM studio.idempotency_key WHERE caller = ${caller} AND key = ${key}`.execute(tx)).rows[0];
        // gone between the insert and the read (another claim finished with a refusal): ours now
        if (row === undefined) return { state: 'claimed' };
        if (row.state !== 'done' || row.answer === null || row.status === null) return { state: 'running', fingerprint: row.fingerprint };
        return { state: 'done', fingerprint: row.fingerprint, answer: { status: row.status, body: row.answer.body, ...(row.answer.headers === undefined ? {} : { headers: row.answer.headers }) } };
      }),
    finish: (caller, key, answer: KeptAnswer | undefined) =>
      inOrg(db, orgId, async (tx) => {
        if (answer === undefined) {
          await sql`DELETE FROM studio.idempotency_key WHERE caller = ${caller} AND key = ${key} AND state = 'running'`.execute(tx);
          return;
        }
        const kept = JSON.stringify({ body: answer.body, ...(answer.headers === undefined ? {} : { headers: answer.headers }) });
        await sql`UPDATE studio.idempotency_key SET state = 'done', status = ${answer.status}, answer = ${kept}::jsonb
                   WHERE caller = ${caller} AND key = ${key}`.execute(tx);
      }),
  };
}

/** Remove keys older than 24 hours (the daily `blob-gc` job). */
export async function pruneIdempotencyKeys(db: Db, orgId: string): Promise<number> {
  return inOrg(db, orgId, async (tx) =>
    Number((await sql`DELETE FROM studio.idempotency_key WHERE created_at < now() - make_interval(hours => ${IDEMPOTENCY_HOURS})`.execute(tx)).numAffectedRows ?? 0),
  );
}
