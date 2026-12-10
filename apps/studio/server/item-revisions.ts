/**
 * Saved revisions of library items on the revision engine (`@wirehub/model` `item-revisions.ts`,
 * `specs/item-backbone.md` §4.2–4.3, `docs/revisions.md`).
 *
 * One revision is one catalog document, `data/revisions/<list>/<id>/<rev>.json`, written through the
 * unit of work like any document; on Postgres the codec keeps it in `studio.item_revision` (0040),
 * whose guard refuses a delete and any change but a release step. Revisions are numbered 1, 2, 3 …
 * and never removed, so the store reads them by number.
 *
 * Histories saved before the engine (`data/revisions/<list>/<id>.json`, one document per record)
 * stay readable: an item with no revision of its own reads its old history converted in memory
 * (`itemRevisionsFromLegacy`: same numbers, same snapshots), so a hub reads the same revisions
 * before and after the conversion. `convertLegacyHistories` writes the converted revisions in one
 * change set (an owner's `POST /api/admin/convert-revisions`, and once at start); the old document
 * stays as it was; a commit removing it is refused unless every revision it holds is on the
 * engine unchanged.
 */

import { SNAPSHOT_LISTS, itemRevisionsFromLegacy, stableJson } from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import { commitUnit, publishCatalog } from './catalog-commit.ts';
import type { DocStore } from './storage/doc-store.ts';
import { engineRevisions, readLegacyHistory, writeItemRevisions } from './storage/item-revision-store.ts';
import { UnitOfWork } from './storage/unit-of-work.ts';
import { withWriteLock } from './storage/write-lock.ts';

export { readItemRevisions, readLegacyHistory, writeItemRevisions, type ItemHistory } from './storage/item-revision-store.ts';

/* ------------------------------------------------------------------ *
 * Conversion
 * ------------------------------------------------------------------ */

export interface ConversionReport {
  /** the item histories converted (or, on a dry run, to convert) */
  converted: { list: string; id: string; revisions: number }[];
  /** items whose revisions are on the engine already */
  already: number;
  /** items whose engine revisions differ from their old history (left as they are; listed for a person) */
  differ: { list: string; id: string; revs: number[] }[];
  applied: boolean;
}

/**
 * Convert every old history of a library record into item revisions, staged on `docs` (a unit of
 * work's). Pure in what it writes (`itemRevisionsFromLegacy`) and idempotent: an item that already
 * has revisions on the engine is left alone (and compared). Histories of records no longer in the
 * library are not found here; they stay readable through `readItemRevisions`.
 */
export async function convertLegacyHistories(deps: Pick<WorkbenchDeps, 'loadDb'> & { docs?: DocStore }, apply: boolean): Promise<ConversionReport> {
  const report: ConversionReport = { converted: [], already: 0, differ: [], applied: false };
  if (deps.docs === undefined) return report;
  const db = await deps.loadDb();
  for (const list of SNAPSHOT_LISTS) {
    const records = ((db as unknown as Record<string, readonly { id?: string; sku?: string }[] | undefined>)[list] ?? []);
    const ids = [...new Set(records.map((r) => r.id ?? r.sku).filter((id): id is string => typeof id === 'string'))].sort();
    for (const id of ids) {
      const old = await readLegacyHistory(deps.docs, list, id);
      if (old === undefined || old.revisions.length === 0) continue;
      const converted = itemRevisionsFromLegacy(old, list, id);
      const own = await engineRevisions(deps.docs, list, id, converted.at(-1)?.rev ?? 0);
      if (own.length > 0) {
        report.already += 1;
        const byRev = new Map(own.map((r) => [r.rev, r] as const));
        const revs = converted.filter((r) => byRev.get(r.rev) === undefined || stableJson(byRev.get(r.rev)!.record) !== stableJson(r.record)).map((r) => r.rev);
        if (revs.length > 0) report.differ.push({ list, id, revs });
        continue;
      }
      report.converted.push({ list, id, revisions: converted.length });
      if (apply) await writeItemRevisions(deps.docs, list, converted);
    }
  }
  report.applied = apply && report.converted.length > 0;
  return report;
}

/** `POST /api/admin/convert-revisions[?dryRun=1]` (owners): one change set. */
export async function handleConvertRevisions(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  if (request.method.toUpperCase() !== 'POST') return { status: 405, body: { error: 'This address accepts POST.' }, headers: { Allow: 'POST' } };
  const role = (request.user ?? deps.localUser)?.role;
  if (role !== undefined && role !== 'owner') return { status: 403, body: { error: 'Only an owner converts revision histories.' } };
  if (deps.docs === undefined) return { status: 501, body: { error: 'This hub does not keep catalog documents by path.' } };
  const dryRun = new URLSearchParams(request.path.split('?')[1] ?? '').get('dryRun') === '1';
  return withWriteLock(async () => {
    const uow = new UnitOfWork(deps);
    const report = await convertLegacyHistories(uow.deps, !dryRun);
    if (dryRun) return { status: 200, body: { ...report, dryRun: true } };
    if (uow.changes.length === 0) return { status: 200, body: report };
    const n = report.converted.reduce((s, c) => s + c.revisions, 0);
    const done = await commitUnit(uow, { method: 'POST', path: '/api/admin/convert-revisions', body: { message: `Convert ${report.converted.length} revision histories (${n} revisions) to the revision engine` }, ...(request.user === undefined ? {} : { user: request.user }) }, { status: 200, body: report });
    if (done.status < 400) await publishCatalog(deps);
    return done;
  });
}

/** Run the conversion once at start (a hub that has nothing to convert commits nothing). Never throws. */
export async function convertRevisionsAtStart(deps: WorkbenchDeps, log: (line: string) => void = console.log): Promise<void> {
  try {
    const answer = await handleConvertRevisions({ method: 'POST', path: '/api/admin/convert-revisions', headers: {} } as unknown as ApiRequest, { ...deps, localUser: { ...(deps.localUser ?? { name: 'WireHub', email: '' }), role: 'owner' } as NonNullable<WorkbenchDeps['localUser']> });
    const report = answer.body as Partial<ConversionReport> & { error?: string };
    if (answer.status >= 400) log(`[revisions] conversion not committed: ${report.error ?? answer.status}`);
    else if ((report.converted?.length ?? 0) > 0 || (report.differ?.length ?? 0) > 0) {
      log(`[revisions] converted ${report.converted?.length ?? 0} histories to the revision engine; ${report.already ?? 0} already; ${report.differ?.length ?? 0} differ (left as they are)`);
    }
  } catch (error) {
    log(`[revisions] conversion failed, old histories stay readable: ${error instanceof Error ? error.message : String(error)}`);
  }
}
