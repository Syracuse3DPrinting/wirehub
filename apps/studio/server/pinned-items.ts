/**
 * Boards (and mechanical parts with a revision) as one item with revisions (`@wirehub/model`
 * `board-regroup.ts`, `specs/item-backbone.md` §4.4, `docs/board-items.md`).
 *
 *   POST /api/admin/regroup-pinned[?dryRun=1]  owners: { lists?, mapping? | proposal: true } — the
 *                                              dry run reports what each part number becomes; the
 *                                              apply writes `data/pinned-items/<list>.json`, one
 *                                              change set; the records are not touched
 *   POST /api/admin/regroup-pinned/undo        owners: remove the items again (refused once confirmed)
 *   POST /api/admin/regroup-pinned/confirm     owners: keep the regroup for good
 *   GET  /api/pinned/:list                     the items of a list
 *   GET  /api/pinned/:list/:key                the item a placement key (or item id) belongs to, with
 *                                              each revision's use and lock
 *   POST /api/pinned/:list/:item/revisions/:rev/release      { comment? } — the hub's one release rule:
 *                                              refused with approvals on or change orders required
 *   POST /api/pinned/:list/:item/revisions/:rev/submit|approve|reject   { comment } — approvals on
 *   POST /api/pinned/:list/:item/revisions/:rev/fabricated   { note? }  — sent for fabrication: locks it
 *   POST /api/pinned/:list/:item/revisions/:rev/correction   { note? }  — a new revision `Rev6.1`, its
 *                                              variants copied from this one under new keys
 *
 * A revision that is released, marked sent for fabrication, frozen by a released design version or
 * has stock is **in use**: its records are not edited in place (`refuseInUseEdit`, on the definition
 * save and delete). One never used may be fixed in place or bumped.
 */

import {
  PINNED_LISTS,
  correctionLabel,
  isReleased,
  joinPinnedRecord,
  newVariantKey,
  pinnedItemsPath,
  pinnedItemsProblems,
  pinnedKey,
  regroupRecords,
  releaseMappingProblems,
  revisionLockReasons,
  samePinnedItems,
  stableJson,
  type Db,
  type PinnedItem,
  type PinnedItemsFile,
  type PinnedList,
  type PinnedRevision,
  type RegroupResult,
  type ReleaseMapping,
  type RevisedRecord,
  type PinnedRevisionUse,
} from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import { commitUnit, publishCatalog } from './catalog-commit.ts';
import { readAllDesigns } from './designs.ts';
import { approvalRefusal, designReleases, directReleaseRefusal } from './releases.ts';
import { approvalPolicy, changeControlRequired } from './settings.ts';
import type { DocStore } from './storage/doc-store.ts';
import { UnitOfWork } from './storage/unit-of-work.ts';
import { withWriteLock } from './storage/write-lock.ts';

export const PINNED_ROUTES = [
  'POST   /api/admin/regroup-pinned[?dryRun=1]   (owner: boards and revised mechanical parts as one item with revisions; { mapping } or { proposal: true })',
  'POST   /api/admin/regroup-pinned/undo   (owner: remove the items, records untouched; refused once confirmed)',
  'POST   /api/admin/regroup-pinned/confirm   (owner: keep the regroup for good)',
  'GET    /api/pinned/:list',
  'GET    /api/pinned/:list/:key',
  'POST   /api/pinned/:list/:item/revisions/:rev/release',
  'POST   /api/pinned/:list/:item/revisions/:rev/submit|approve|reject',
  'POST   /api/pinned/:list/:item/revisions/:rev/fabricated',
  'POST   /api/pinned/:list/:item/revisions/:rev/correction',
] as const;

export const isPinnedPath = (parts: string[]): boolean => parts[0] === 'api' && parts[1] === 'pinned';
export const isRegroupPath = (path: string): boolean => /^\/api\/admin\/regroup-pinned(?:\/(?:undo|confirm))?$/.test(path.split('?')[0] ?? '');

type Route = (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>;

const fail = (status: number, error: string, hint?: string, extra?: object): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }), ...(extra ?? {}) } });
const obj = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
const isList = (value: string | undefined): value is PinnedList => (PINNED_LISTS as readonly string[]).includes(value ?? '');
const actor = (request: ApiRequest, deps: WorkbenchDeps): string => (request.user ?? deps.localUser)?.name ?? 'owner';
const now = (): string => new Date().toISOString();

/** The items of `list` as applied, or undefined (the hub has not regrouped it). */
export async function readPinnedItems(docs: DocStore | undefined, list: PinnedList): Promise<PinnedItemsFile | undefined> {
  const value = await docs?.read(pinnedItemsPath(list));
  if (value === undefined) return undefined;
  return pinnedItemsProblems(value, list).length === 0 ? (value as PinnedItemsFile) : undefined;
}

const recordsOf = (db: Db, list: PinnedList): RevisedRecord[] => ((list === 'pcbas' ? db.pcbas : (db.mechanicals ?? [])) as unknown as RevisedRecord[]);

/* ------------------------------------------------------------------ *
 * Use: released design versions and stock
 * ------------------------------------------------------------------ */

/** key → the released design versions that froze it, as `<design label> <version label>` */
async function releasedPlacements(deps: WorkbenchDeps, list: PinnedList): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (deps.versions === undefined) return out;
  for (const design of await readAllDesigns(deps.designs)) {
    const releases = await designReleases(deps, deps.versions, design.id);
    for (const s of releases.summaries) {
      if (!isReleased(s, releases.approvalsOn)) continue;
      const file = await deps.versions.read(design.id, s.rev);
      for (const def of (file?.definitions?.[list] ?? []) as { id: string }[]) {
        const name = `${design.label || design.id} ${(s as { label?: string }).label ?? `Rev ${s.rev}`}`;
        out.set(def.id, [...(out.get(def.id) ?? []), name]);
      }
    }
  }
  return out;
}

async function stockOf(deps: WorkbenchDeps, list: PinnedList, key: string): Promise<string | undefined> {
  const store = deps.inventory;
  if (store === undefined) return undefined;
  const item = { kind: list, id: key };
  const found = await store.read(async (tx) => ({
    lots: (await tx.lots({ item, empty: true })).length,
    batches: (await tx.batches({ item, limit: 1 })).length,
    movements: (await tx.movements({ item, limit: 1 })).length,
  }));
  const parts = [found.lots > 0 ? `${found.lots} lot${found.lots === 1 ? '' : 's'}` : undefined, found.batches > 0 ? 'batches' : undefined, found.movements > 0 && found.lots === 0 ? 'stock history' : undefined].filter((p) => p !== undefined);
  return parts.length === 0 ? undefined : `${key}: ${parts.join(', ')}`;
}

async function revisionUse(deps: WorkbenchDeps, list: PinnedList, revision: PinnedRevision, placements: Map<string, string[]>): Promise<PinnedRevisionUse> {
  const releasedDesignVersions = [...new Set(revision.variants.flatMap((v) => placements.get(v.key) ?? []))].sort();
  const stock: string[] = [];
  for (const v of revision.variants) {
    const s = await stockOf(deps, list, v.key);
    if (s !== undefined) stock.push(s);
  }
  return { releasedDesignVersions, stock };
}

/* ------------------------------------------------------------------ *
 * The write guard
 * ------------------------------------------------------------------ */

/** Fields a person may still change on a record of a revision in use: its lifecycle marks and tags. */
const FREE_FIELDS = ['status', 'lifecycle', 'supersededBy', 'tags'];
const withoutFree = (r: object): string => {
  const copy: Record<string, unknown> = { ...(r as Record<string, unknown>) };
  for (const f of FREE_FIELDS) delete copy[f];
  return stableJson(copy);
};

/**
 * Refuse a save (`next`) or a delete (`next` undefined) of a board or mechanical record whose
 * revision is in use. `undefined` = allowed (not regrouped, not a key, never used, or only its
 * lifecycle marks change).
 */
export async function refuseInUseEdit(deps: WorkbenchDeps, kind: string, id: string, current: object, next: object | undefined): Promise<ApiResponse | undefined> {
  if (!isList(kind)) return undefined;
  const file = await readPinnedItems(deps.docs, kind);
  const found = pinnedKey(file, id);
  if (found === undefined) return undefined;
  if (next !== undefined && withoutFree(current) === withoutFree(next)) return undefined;
  const reasons = revisionLockReasons(found.revision, await revisionUse(deps, kind, found.revision, await releasedPlacements(deps, kind)));
  if (reasons.length === 0) return undefined;
  return fail(
    409,
    `${found.item.partNumber} ${found.revision.sourceLabel} is in use (${reasons.join('; ')}), so it is not changed in place.`,
    `Nothing was saved. Make a correction revision (${correctionLabel(found.revision.sourceLabel, found.item.revisions.map((r) => r.sourceLabel))}) from the board's Revisions tab and change that; designs stay on ${found.revision.sourceLabel} until they adopt it.`,
    { code: 'revision-in-use', reasons },
  );
}

/**
 * After a board or mechanical record is added or saved: once the regroup is confirmed, a record
 * that is not a key yet joins its item (`joinPinnedRecord`: a build of its revision, or a new
 * working revision; a new part number is a new item), in the same unit of work as the save.
 */
export async function joinPinnedItems(deps: WorkbenchDeps, kind: string, record: object, by: string): Promise<void> {
  if (!isList(kind) || deps.docs === undefined) return;
  const file = await readPinnedItems(deps.docs, kind);
  if (file?.confirmed === undefined) return;
  const ids = new Set(recordsOf(await deps.loadDb(), kind).map((r) => r.id));
  const next = joinPinnedRecord(file, record as RevisedRecord, ids, now(), by);
  if (next !== undefined) await deps.docs.write(pinnedItemsPath(kind), next);
}

/* ------------------------------------------------------------------ *
 * Regroup: dry run, apply, undo, confirm
 * ------------------------------------------------------------------ */

interface RegroupAnswer {
  dryRun: boolean;
  applied: boolean;
  unchanged: string[];
  lists: Record<string, Omit<RegroupResult, 'file'> & { confirmed?: boolean }>;
}

/** `POST /api/admin/regroup-pinned[/undo|/confirm][?dryRun=1]` (owners): one change set each. */
export async function handleRegroup(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  if (request.method.toUpperCase() !== 'POST') return { status: 405, body: { error: 'This address accepts POST.' }, headers: { Allow: 'POST' } };
  const role = (request.user ?? deps.localUser)?.role;
  if (role !== undefined && role !== 'owner') return fail(403, 'Only an owner regroups boards into items.');
  if (deps.docs === undefined) return fail(501, 'This hub does not keep catalog documents by path.');
  const path = request.path.split('?')[0] ?? '';
  const dryRun = new URLSearchParams(request.path.split('?')[1] ?? '').get('dryRun') === '1';
  const body = obj(request.body);
  const lists = Array.isArray(body['lists']) ? (body['lists'] as unknown[]).filter((l): l is PinnedList => typeof l === 'string' && isList(l)) : [...PINNED_LISTS];
  if (lists.length === 0) return fail(400, `lists names none of ${PINNED_LISTS.join(', ')}.`);
  const by = actor(request, deps);

  return withWriteLock(async () => {
    const uow = new UnitOfWork(deps);
    const docs = uow.deps.docs as DocStore;
    if (path.endsWith('/undo') || path.endsWith('/confirm')) {
      const undo = path.endsWith('/undo');
      const done: string[] = [];
      for (const list of lists) {
        const file = await readPinnedItems(docs, list);
        if (file === undefined) continue;
        if (undo && file.confirmed !== undefined) return fail(409, `The ${list} regroup was confirmed on ${file.confirmed.at.slice(0, 10)} and is kept for good.`, 'Nothing was removed. Restore a database dump taken before it to go back.');
        if (!undo && file.confirmed !== undefined) continue;
        done.push(list);
        if (dryRun) continue;
        if (undo) await docs.remove(pinnedItemsPath(list));
        else await docs.write(pinnedItemsPath(list), { ...file, confirmed: { at: now(), by } });
      }
      const answer = { dryRun, [undo ? 'removed' : 'confirmed']: done };
      if (dryRun || uow.changes.length === 0) return { status: 200, body: answer };
      const committed = await commitUnit(uow, { method: 'POST', path, body: { message: undo ? `Undo the board regroup (${done.join(', ')}); records untouched` : `Confirm the board regroup (${done.join(', ')})` }, ...(request.user === undefined ? {} : { user: request.user }) }, { status: 200, body: answer });
      if (committed.status < 400) await publishCatalog(deps);
      return committed;
    }

    let mapping: ReleaseMapping | undefined;
    if (body['mapping'] !== undefined) {
      const problems = releaseMappingProblems(body['mapping']);
      if (problems.length > 0) return fail(400, 'The release mapping cannot be read.', problems.join(' '));
      mapping = body['mapping'] as ReleaseMapping;
    } else if (body['proposal'] !== true) {
      return fail(400, 'Say which revisions are released.', 'Send { mapping: { format: "wirehub/release-mapping@1", source, items: [{ partNumber, released: [labels] }] } }, or { proposal: true } to propose releases from the records\' status (a dry run shows the proposal; applying it is your confirmation).');
    }
    const db = await uow.deps.loadDb();
    const at = now();
    const answer: RegroupAnswer = { dryRun, applied: false, unchanged: [], lists: {} };
    for (const list of lists) {
      const previous = await readPinnedItems(docs, list);
      const result = regroupRecords({ list, records: recordsOf(db, list), ...(mapping === undefined ? {} : { mapping }), ...(previous === undefined ? {} : { previous }), at, by });
      // applying a proposal is the owner's confirmation: those releases are theirs from now on
      const file: PinnedItemsFile = mapping !== undefined || dryRun ? result.file : {
        ...result.file,
        items: result.file.items.map((i) => ({ ...i, revisions: i.revisions.map((r) => (r.release?.basis === 'proposal' ? { ...r, release: { ...r.release, basis: 'person' as const, src: 'status proposal, confirmed on apply' }, history: [...r.history, { action: 'confirm-release' as const, at, by }] } : r)) })),
      };
      const { file: _file, ...report } = result;
      answer.lists[list] = { ...report, ...(previous?.confirmed === undefined ? {} : { confirmed: true }) };
      if (samePinnedItems(previous, file)) {
        answer.unchanged.push(list);
        continue;
      }
      if (previous?.confirmed !== undefined && mapping === undefined) continue;
      if (!dryRun) await docs.write(pinnedItemsPath(list), file);
    }
    if (dryRun || uow.changes.length === 0) return { status: 200, body: answer };
    answer.applied = true;
    const counts = Object.entries(answer.lists).map(([l, r]) => `${l}: ${r.counts.records} records → ${r.counts.items} items, ${r.counts.revisions} revisions`).join('; ');
    const committed = await commitUnit(uow, { method: 'POST', path, body: { message: `Regroup boards into items (${counts}); records untouched` }, ...(request.user === undefined ? {} : { user: request.user }) }, { status: 200, body: answer });
    if (committed.status < 400) await publishCatalog(deps);
    return committed;
  });
}

/* ------------------------------------------------------------------ *
 * Reading and the revision steps
 * ------------------------------------------------------------------ */

async function itemView(deps: WorkbenchDeps, list: PinnedList, file: PinnedItemsFile, item: PinnedItem): Promise<object> {
  const db = await deps.loadDb();
  const records = new Map(recordsOf(db, list).map((r) => [r.id, r] as const));
  const placements = await releasedPlacements(deps, list);
  const revisions = [];
  for (const r of item.revisions) {
    const use = await revisionUse(deps, list, r, placements);
    const lockReasons = revisionLockReasons(r, use);
    revisions.push({
      ...r,
      label: r.sourceLabel,
      released: r.release !== undefined,
      use,
      locked: lockReasons.length > 0,
      lockReasons,
      variants: r.variants.map((v) => ({ ...v, recordLabel: records.get(v.key)?.label ?? v.key, missing: !records.has(v.key) })),
    });
  }
  // how a revision is released on this hub: directly, through approval, or only by a change order
  const policy = await approvalPolicy(deps.docs);
  const releaseBy = (await changeControlRequired(deps.docs)) ? 'change-order' : policy.enabled ? 'approval' : 'direct';
  return { list, basis: file.basis, confirmed: file.confirmed, releaseBy, ...(policy.enabled ? { approverRoles: policy.approverRoles, ...(policy.selfApproval === undefined ? {} : { selfApproval: policy.selfApproval }) } : {}), item: { ...item, revisions } };
}

/**
 * A correction starts as a copy of the revision it corrects: the record's board art (depiction
 * meta and its files) and its 3D model link are copied to the new key, so only the corrected facts
 * need editing. Inside the request's unit of work, so a refused correction copies nothing.
 */
async function copyArtAndModel(deps: WorkbenchDeps, list: PinnedList, from: string, to: string, label: string): Promise<void> {
  const art = deps.depictions;
  const meta = await art?.readMeta(from);
  if (art !== undefined && meta !== undefined && (await art.readMeta(to)) === undefined) {
    const views = (typeof meta['views'] === 'object' && meta['views'] !== null ? meta['views'] : {}) as Record<string, { file?: unknown }>;
    for (const file of new Set(Object.values(views).map((v) => v.file).filter((f): f is string => typeof f === 'string'))) {
      const bytes = await art.readAsset(from, file);
      if (bytes !== undefined) await art.writeAsset(to, file, bytes);
    }
    await art.writeMeta(to, { ...meta, defId: to });
  }
  const links = deps.modelLinks;
  const link = await links?.get(`${list}/${from}`);
  if (links !== undefined && link !== undefined && (await links.get(`${list}/${to}`)) === undefined) {
    await links.put({ ...link, record: `${list}/${to}`, src: `${link.src} (copied for the ${label} correction)` });
  }
}

export async function handlePinnedRequest(request: ApiRequest, parts: string[], deps: WorkbenchDeps, route: Route): Promise<ApiResponse> {
  const method = request.method.toUpperCase();
  const [, , list, key, sub, revText, step, ...rest] = parts;
  if (!isList(list)) return fail(404, `'${list ?? ''}' is not a list whose items keep revisions (${PINNED_LISTS.join(', ')}).`);
  const file = await readPinnedItems(deps.docs, list);
  if (key === undefined) {
    if (method !== 'GET') return fail(405, 'This address accepts GET.');
    return { status: 200, body: { list, regrouped: file !== undefined, ...(file === undefined ? {} : { basis: file.basis, confirmed: file.confirmed, items: file.items }) } };
  }
  if (file === undefined) return fail(404, `This hub has not regrouped its ${list} into items.`, 'An owner runs POST /api/admin/regroup-pinned (a dry run first).');
  const item = file.items.find((i) => i.id === key) ?? pinnedKey(file, key)?.item;
  if (item === undefined) return fail(404, `'${key}' is not an item or a placement key of ${list}.`);
  if (sub === undefined) return method === 'GET' ? { status: 200, body: await itemView(deps, list, file, item) } : fail(405, 'This address accepts GET.');
  if (sub !== 'revisions' || revText === undefined || step === undefined || rest.length > 0 || method !== 'POST') return fail(404, 'Not a route of /api/pinned.');
  const revision = item.revisions.find((r) => String(r.rev) === revText);
  if (revision === undefined) return fail(404, `${item.partNumber} has no revision ${revText}.`);
  const body = obj(request.body);
  const by = actor(request, deps);
  const at = now();
  const save = async (next: PinnedRevision[], answer: object): Promise<ApiResponse> => {
    const latest = (await readPinnedItems(deps.docs, list)) as PinnedItemsFile;
    await deps.docs!.write(pinnedItemsPath(list), { ...latest, items: latest.items.map((i) => (i.id === item.id ? { ...i, revisions: next } : i)) });
    return { status: 200, body: answer };
  };
  const replace = (r: PinnedRevision): PinnedRevision[] => item.revisions.map((x) => (x.rev === r.rev ? r : x));

  const user = request.user ?? deps.localUser;
  if (user?.role === 'viewer') return fail(403, 'Your role can view board revisions but not release or mark them.');
  const noun = `${item.partNumber} ${revision.sourceLabel}`;
  if (step === 'release' || step === 'approve') {
    if (revision.release !== undefined) return fail(409, `${noun} is released already.`);
    const comment = text(body['comment']);
    // the hub's one release rule (`releases.ts`): change orders when required, approvals when on
    const refused = step === 'release'
      ? await directReleaseRefusal(deps, `one of ${noun}'s board records`, 'revision')
      : await approvalRefusal(deps, user ?? { name: by, source: 'local', role: 'owner' }, 'approve', revision.approval?.state === 'submitted' ? revision.approval.by : undefined, comment, noun, `one of ${noun}'s board records`);
    if (refused !== undefined) return refused;
    if (step === 'approve' && revision.approval?.state !== 'submitted') return fail(409, `${noun} is not waiting for approval.`, 'Submit it for approval first.');
    const answer = await releasePinnedRevision(deps, list, item, revision, { by, at, ...(comment === '' ? {} : { comment }), ...(step === 'approve' ? { approved: true } : {}), ...(deps.changeRelease === undefined ? {} : { changeOrder: deps.changeRelease.number }) });
    return answer;
  }
  if (step === 'submit' || step === 'reject') {
    if (revision.release !== undefined) return fail(409, `${noun} is released already.`);
    const comment = text(body['comment']);
    const refused = await approvalRefusal(deps, user ?? { name: by, source: 'local', role: 'owner' }, step, undefined, comment, noun, `one of ${noun}'s board records`);
    if (refused !== undefined) return refused;
    if (step === 'submit' && revision.approval?.state === 'submitted') return fail(409, `${noun} is waiting for approval already.`);
    if (step === 'reject' && revision.approval?.state !== 'submitted') return fail(409, `${noun} is not waiting for approval.`);
    const next: PinnedRevision = { ...revision, approval: { state: step === 'submit' ? 'submitted' : 'rejected', at, by, comment }, history: [...revision.history, { action: step, at, by, note: comment }] };
    return save(replace(next), { [step === 'submit' ? 'submitted' : 'rejected']: revision.sourceLabel });
  }
  if (step === 'fabricated') {
    if (revision.fabricated !== undefined) return fail(409, `${item.partNumber} ${revision.sourceLabel} is marked sent for fabrication already (${revision.fabricated.at.slice(0, 10)}).`);
    const note = text(body['note']);
    const next: PinnedRevision = { ...revision, fabricated: { at, by, ...(note === '' ? {} : { note }) }, history: [...revision.history, { action: 'fabricated', at, by, ...(note === '' ? {} : { note }) }] };
    return save(replace(next), { fabricated: revision.sourceLabel });
  }
  if (step === 'correction') {
    const label = correctionLabel(revision.sourceLabel, item.revisions.map((r) => r.sourceLabel));
    const db = await deps.loadDb();
    const records = new Map(recordsOf(db, list).map((r) => [r.id, r as unknown as Record<string, unknown>] as const));
    const taken = new Set(records.keys());
    const note = text(body['note']);
    const variants = [];
    for (const v of revision.variants) {
      const source = records.get(v.key);
      if (source === undefined) return fail(409, `The record '${v.key}' of ${item.partNumber} ${revision.sourceLabel} is gone; nothing was copied.`);
      const key = newVariantKey(item, label, v.id, taken);
      taken.add(key);
      const copy: Record<string, unknown> = { ...source, id: key, revision: label, lifecycle: 'draft', src: `${String(source['src'] ?? '')} (correction of ${revision.sourceLabel})`.trim() };
      delete copy['status'];
      if (typeof source['label'] === 'string') copy['label'] = (source['label'] as string).includes(revision.sourceLabel) ? (source['label'] as string).replace(revision.sourceLabel, label) : `${source['label'] as string} ${label}`;
      const made = await route({ method: 'POST', path: `/api/definitions/${list}`, headers: {}, body: copy, ...(request.user === undefined ? {} : { user: request.user }) } as ApiRequest, deps);
      if (made.status >= 400) return made;
      await copyArtAndModel(deps, list, v.key, key, label);
      variants.push({ id: v.id, label: v.label, key });
    }
    const correction: PinnedRevision = { rev: Math.max(...item.revisions.map((r) => r.rev)) + 1, sourceLabel: label, variants, correctionOf: revision.sourceLabel, history: [{ action: 'correction', at, by, note: note === '' ? `correction of ${revision.sourceLabel}` : note }] };
    // revision order follows the labels (Rev6 < Rev6.1 < Rev7); `rev` stays the order it was made in
    return save([...item.revisions, correction], { correction: label, keys: variants.map((v) => v.key) });
  }
  return fail(404, `'${step}' is not a revision step (release, submit, approve, reject, fabricated, correction).`);
}

/**
 * Record a board revision's release (after the release rule allowed it) and the event for an
 * outside system: its records' keys, no numbered `rev` (the item keeps labels).
 */
async function releasePinnedRevision(deps: WorkbenchDeps, list: PinnedList, item: PinnedItem, revision: PinnedRevision, mark: { by: string; at: string; comment?: string; approved?: true; changeOrder?: string }): Promise<ApiResponse> {
  const { by, at, comment } = mark;
  const { approval: _approval, ...rest } = revision;
  const next: PinnedRevision = {
    ...rest,
    release: { at, by, label: revision.sourceLabel, basis: 'person', ...(comment === undefined ? {} : { comment }), ...(mark.changeOrder === undefined ? {} : { changeOrder: mark.changeOrder }), ...(mark.approved === true ? { approved: true } : {}) },
    history: [...revision.history, { action: mark.approved === true ? 'approve' : 'release', at, by, ...(comment === undefined ? {} : { note: comment }) }],
  };
  const latest = (await readPinnedItems(deps.docs, list)) as PinnedItemsFile;
  await deps.docs!.write(pinnedItemsPath(list), { ...latest, items: latest.items.map((i) => (i.id === item.id ? { ...i, revisions: i.revisions.map((x) => (x.rev === next.rev ? next : x)) } : i)) });
  const saved: ApiResponse = { status: 200, body: { released: revision.sourceLabel } };
  const first = revision.variants[0];
  if (first === undefined) return saved;
  const event = { type: 'version.released', subject: { kind: list, id: first.key, label: `${item.partNumber} ${revision.sourceLabel}`, partNumber: item.partNumber, revLabel: revision.sourceLabel }, summary: { label: revision.sourceLabel, item: item.id, keys: revision.variants.map((v) => v.key), by, ...(comment === undefined ? {} : { comment }), ...(mark.approved === true ? { approved: true } : {}), ...(mark.changeOrder === undefined ? {} : { changeOrder: mark.changeOrder }) } };
  return { ...saved, events: [event] } as ApiResponse;
}

/**
 * A change order released a saved revision of `kind/key`: when the key is a variant of a board
 * revision not yet released, that revision is released with it (by the order). Inside the order's
 * unit of work (`changes/release.ts`); `undefined` when there is nothing to release.
 */
export async function releasePinnedByChange(deps: WorkbenchDeps, kind: string, key: string, by: string): Promise<ApiResponse | undefined> {
  if (!isList(kind) || deps.changeRelease === undefined) return undefined;
  const found = pinnedKey(await readPinnedItems(deps.docs, kind), key);
  if (found === undefined || found.revision.release !== undefined) return undefined;
  return releasePinnedRevision(deps, kind, found.item, found.revision, { by, at: now(), comment: `${deps.changeRelease.number}`, changeOrder: deps.changeRelease.number });
}
