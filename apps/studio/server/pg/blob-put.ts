/**
 * Writing a blob next to the rows that name it, without holding a transaction across the
 * blob store (`specs/postgres-backend.md` §5.2, §5.4):
 *
 * 1. the object is put under its key (a HEAD first: keys are content addresses);
 * 2. the rows are written in one short transaction;
 * 3. once they are committed, every object they name is checked again and put back if it went.
 *
 * Step 3 closes the window in which GC (`gc.ts`) deleted the object — it does so only while it
 * holds the row it deletes, and only when nothing names it — between step 1 and step 2: once the
 * rows are committed GC no longer deletes it, so a re-put now stays.
 */

import { sql } from 'kysely';

import type { BlobStore } from '../blobs.ts';
import { inOrg, type Db, type Tx } from './db.ts';
import { derivedObjectKey } from './keys.ts';

export interface PendingObject {
  sha256: string;
  bytes: Uint8Array;
  /** the content type the object is put with */
  contentType: string;
}

/** The object key a blob row has for `sha256` now, if there is one. */
export async function objectKeyOf(db: Db, orgId: string, sha256: string): Promise<string | undefined> {
  return inOrg(db, orgId, async (tx) => (await sql<{ object_key: string }>`SELECT object_key FROM studio.blob WHERE sha256 = ${sha256}`.execute(tx)).rows[0]?.object_key);
}

/**
 * After the rows are committed: every object the rows of `items` name is in the store, put
 * again from the bytes in hand when it is not. Returns how many were put back.
 */
export async function ensureObjects(db: Db, orgId: string, blobs: BlobStore, items: readonly PendingObject[]): Promise<number> {
  if (items.length === 0) return 0;
  const rows = await inOrg(db, orgId, async (tx) =>
    (await sql<{ sha256: string; object_key: string }>`SELECT sha256, object_key FROM studio.blob WHERE sha256 = ANY(${items.map((i) => i.sha256)}::text[])`.execute(tx)).rows,
  );
  const keyOf = new Map(rows.map((r) => [r.sha256, r.object_key] as const));
  let restored = 0;
  for (const item of items) {
    const key = keyOf.get(item.sha256);
    if (key === undefined || (await blobs.has(key))) continue;
    await blobs.put(key, Buffer.from(item.bytes), item.contentType);
    restored += 1;
  }
  return restored;
}

/**
 * A derived blob (a built model, a thumbnail, a document render): the bytes under the key the
 * blob's row already has (a record blob with the same bytes keeps its own), else the derived
 * prefix; then `rows` writes the `studio.blob` row and whatever names it, in one transaction.
 */
export async function putDerivedBlob<T>(
  db: Db,
  orgId: string,
  blobs: BlobStore,
  blob: PendingObject & { size: number; mediaType: string },
  rows: (tx: Tx, objectKey: string) => Promise<T>,
): Promise<T> {
  const objectKey = (await objectKeyOf(db, orgId, blob.sha256)) ?? derivedObjectKey(orgId, blob.sha256);
  if (!(await blobs.has(objectKey))) await blobs.put(objectKey, Buffer.from(blob.bytes), blob.contentType);
  const out = await inOrg(db, orgId, async (tx) => {
    await sql`
      INSERT INTO studio.blob (org_id, sha256, size, media_type, class, object_key, state)
      VALUES (${orgId}::uuid, ${blob.sha256}, ${blob.size}, ${blob.mediaType}, 'derived', ${objectKey}, 'stored')
      ON CONFLICT (org_id, sha256) DO NOTHING`.execute(tx);
    return rows(tx, objectKey);
  });
  await ensureObjects(db, orgId, blobs, [blob]);
  return out;
}
