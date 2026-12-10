/**
 * Revisions of library items over the API, on the revision engine (`@wirehub/model`
 * `item-revisions.ts`, `server/item-revisions.ts`, `docs/revisions.md`):
 *
 *   GET  /api/revisions/:kind/:id                 the item's revisions (summaries, labelled), the one it equals now,
 *                                                 where each is used, and the revisions modules supply
 *   GET  /api/revisions/:kind/:id/:rev            one revision in full (snapshot, art, model), labelled; ETag
 *   POST /api/revisions/:kind/:id                 { note, label?, art?, model?, renumber?, force? } — save the record as
 *                                                 the next revision; `renumber` first gives the record the scheme's next
 *                                                 variant of its number (one change set); `label` is kept as `sourceLabel`
 *   POST /api/revisions/:kind/:id/import          { revisions: [{ label?, note, savedAt, savedBy?, partNumber?, record, art?, model? }] }
 *                                                 — append revisions built elsewhere; their labels are kept as `sourceLabel`
 *   POST /api/revisions/:kind/:id/:rev/release    { comment? }  release it (approvals off; If-Match: the revision's ETag)
 *   POST /api/revisions/:kind/:id/:rev/target     { bump? }     mark it a working target of the next release
 *   POST /api/revisions/:kind/:id/:rev/submit     { comment }   ask for release approval (approvals on)
 *   POST /api/revisions/:kind/:id/:rev/approve    { comment }   approver roles; releases it (If-Match)
 *   POST /api/revisions/:kind/:id/:rev/reject     { comment }
 *   GET  /api/revisions/:kind/:id/next-number     the scheme's next variant of the record's number (a proposal)
 *
 * `PUT /api/revisions/:kind/:id` (replace a history) is retired: 410. Labels, the released rule and
 * the refusals are the design versions' (`revisionLabels`, `isReleased`, `revisionStepProblem`).
 */

import { createHash } from 'node:crypto';

import {
  approvalStep,
  authoredLines,
  definitionUsage,
  unpinnedLines,
  findLibraryRecord,
  isReleased,
  isRevisionKind,
  itemRevisionSummary,
  itemTypeByList,
  knownPartNumbers,
  labelSummaries,
  markRevisionTarget,
  newItemRevision,
  nextReleaseLabel,
  releaseRevision,
  releasedRevision,
  revisionApprovalProblem,
  revisionLabels,
  revisionOfRecord,
  revisionState,
  revisionStepProblem,
  revisionsWhereUsed,
  stableJson,
  type CableDesign,
  type DesignVersionFile,
  type ExternalRevision,
  type ItemRevisionFile,
  type PnKind,
  type ReleaseBump,
  type RevisionArt,
} from '@wirehub/model';

import type { ApiResponse, WorkbenchDeps } from './api.ts';
import { handleDefinitionRequest } from './definitions.ts';
import { readAllDesigns } from './designs.ts';
import { checkIfMatch, contentETag } from './etag.ts';
import { readItemRevisions, writeItemRevisions } from './item-revisions.ts';
import { childRevisionReader, isAuthored, pinnedLines, revisionListOf } from './item-structure.ts';
import { LOCAL_FALLBACK, type StudioUser } from './me.ts';
import { partNumberSchemeOf } from './part-number-scheme.ts';
import { releasedOf } from './products.ts';
import { approvalRefusal, directReleaseRefusal } from './releases.ts';
import { approvalPolicy, revisionLabelScheme } from './settings.ts';
import type { DomainEvent } from './webhooks/events.ts';

export const REVISION_ROUTES = [
  'GET    /api/revisions/:kind/:id',
  'POST   /api/revisions/:kind/:id',
  'POST   /api/revisions/:kind/:id/import',
  'GET    /api/revisions/:kind/:id/:rev',
  'POST   /api/revisions/:kind/:id/:rev/release',
  'POST   /api/revisions/:kind/:id/:rev/target',
  'POST   /api/revisions/:kind/:id/:rev/submit',
  'POST   /api/revisions/:kind/:id/:rev/approve',
  'POST   /api/revisions/:kind/:id/:rev/reject',
  'GET    /api/revisions/:kind/:id/next-number',
  'POST   /api/admin/convert-revisions[?dryRun=1]   (owner: old revision histories onto the revision engine)',
] as const;

export const isRevisionsPath = (parts: string[]): boolean => parts[0] === 'api' && parts[1] === 'revisions';

const fail = (status: number, error: string, hint?: string, extra?: object): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }), ...(extra ?? {}) } });

const BUMPS: readonly ReleaseBump[] = ['major', 'minor', 'patch'];
const objectBody = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : {});
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** A revision's content tag: what a release or an approval quotes as If-Match. */
export function itemRevisionTag(file: ItemRevisionFile): string {
  return `"${createHash('sha256').update(stableJson(file), 'utf8').digest('hex').slice(0, 32)}"`;
}

/** The rules the labels are read under, and every revision labelled. */
async function labelled(deps: WorkbenchDeps, revisions: readonly ItemRevisionFile[]) {
  const approvalsOn = (await approvalPolicy(deps.docs)).enabled;
  const scheme = await revisionLabelScheme(deps.docs);
  const labels = revisionLabels(revisions, scheme, approvalsOn);
  const summaries = labelSummaries(revisions.map(itemRevisionSummary), scheme, approvalsOn);
  return { approvalsOn, scheme, labels, summaries, releasedRev: releasedRevision(revisions, approvalsOn) };
}

/** The item type a revision records: a custom item's own `type`, else its list's built-in type. */
const revisionType = (kind: string, record: Record<string, unknown> | undefined): string =>
  kind === 'items' && typeof record?.['type'] === 'string' ? record['type'] : (itemTypeByList(kind)?.id ?? kind);

/** The number kind a record of `kind` is numbered as (`undefined`: the scheme does not number it). */
function pnKindOf(kind: string, record: Record<string, unknown>): PnKind | undefined {
  switch (kind) {
    case 'connectors':
    case 'bodies':
      return 'connector';
    case 'components':
      return 'component';
    case 'wires':
      return 'wire';
    case 'pcbas':
      return 'pcba';
    case 'kits':
      return 'kit';
    case 'mechanicals':
      return record['kind'] === 'shell' ? 'shell' : record['kind'] === 'fastener' ? 'fastener' : 'mechanical-other';
    default:
      return undefined;
  }
}

async function versionFiles(deps: WorkbenchDeps, designs: readonly CableDesign[]): Promise<DesignVersionFile[]> {
  const out: DesignVersionFile[] = [];
  if (deps.versions === undefined) return out;
  for (const d of designs) {
    for (const rev of await deps.versions.revisions(d.id)) {
      const file = await deps.versions.read(d.id, rev);
      if (file !== undefined) out.push(file);
    }
  }
  return out;
}

/** The revisions every module source knows for the record (a source that throws is reported, not fatal). */
async function external(deps: WorkbenchDeps, kind: string, id: string, record: Record<string, unknown> | undefined): Promise<{ module: string; source: string; label: string; revisions: readonly ExternalRevision[]; error?: string }[]> {
  const out: { module: string; source: string; label: string; revisions: readonly ExternalRevision[]; error?: string }[] = [];
  const db = await deps.loadDb();
  for (const source of deps.modules?.revisionSources(kind) ?? []) {
    try {
      const revisions = await source.list({ kind, id, ...(record === undefined ? {} : { record }) }, db);
      out.push({ module: source.module, source: source.id, label: source.label, revisions });
    } catch (error) {
      out.push({ module: source.module, source: source.id, label: source.label, revisions: [], error: error instanceof Error ? error.message : String(error) });
    }
  }
  return out;
}

/** Why `user` may not approve or reject a submitted revision (the refusals `approvalRefusal` makes), so the button can say it first. */
async function approvalBlocks(deps: WorkbenchDeps, user: StudioUser | undefined, submittedBy: string | undefined): Promise<{ approve?: string; reject?: string } | undefined> {
  if (user === undefined || submittedBy === undefined) return undefined;
  const policy = await approvalPolicy(deps.docs);
  if (user.role !== undefined && user.role !== 'viewer' && !policy.approverRoles.includes(user.role)) {
    const why = `Only ${policy.approverRoles.join(' or ')} can approve or reject a release`;
    return { approve: why, reject: why };
  }
  if (submittedBy === user.name && !(policy.selfApproval ?? user.source === 'local')) return { approve: 'You submitted it, so someone else approves it (Settings › Release approvals can allow self-approval)' };
  return undefined;
}

async function view(deps: WorkbenchDeps, kind: string, id: string, given?: readonly ItemRevisionFile[], user?: StudioUser): Promise<ApiResponse> {
  const db = await deps.loadDb();
  const record = findLibraryRecord(db, kind, id);
  const history = given === undefined ? await readItemRevisions(deps.docs, kind, id) : { revisions: [...given], legacy: false };
  if (record === undefined && history.revisions.length === 0) return fail(404, `There is no ${kind} record '${id}'.`);
  const file = { revisions: history.revisions };
  const designs = await readAllDesigns(deps.designs);
  const users = definitionUsage(db, designs, kind as never, id).designs;
  const versions = await versionFiles(deps, designs);
  const released = await releasedOf(deps, designs.filter((d) => versions.some((v) => v.designId === d.id)));
  const matching = record === undefined ? undefined : revisionOfRecord(file, record);
  const latest = history.revisions.at(-1);
  const rules = await labelled(deps, history.revisions);
  const etag = contentETag(history.revisions.length === 0 ? null : history.revisions);
  return {
    status: 200,
    body: {
      kind,
      id,
      label: typeof record?.['label'] === 'string' ? record['label'] : id,
      current: {
        ...(record === undefined ? { gone: true } : { record }),
        ...(typeof record?.['partNumber'] === 'string' ? { partNumber: record['partNumber'] } : {}),
        ...(matching === undefined ? {} : { rev: matching.rev, label: rules.labels.get(matching.rev)?.label }),
        ...(matching === undefined && latest !== undefined ? { changedSince: latest.rev, changedSinceLabel: rules.labels.get(latest.rev)?.label } : {}),
      },
      revisions: await Promise.all(rules.summaries.map(async (s, i) => {
        const saved = history.revisions[i]!;
        const blocked = rules.approvalsOn && saved.approval?.state === 'submitted' ? await approvalBlocks(deps, user, saved.approval.by) : undefined;
        return { ...s, tag: itemRevisionTag(saved), labelKind: rules.labels.get(s.rev)?.kind ?? 'save', state: revisionState(s, history.revisions, rules.approvalsOn), ...(blocked === undefined ? {} : { blocked }) };
      })),
      ...(rules.releasedRev === undefined ? {} : { releasedRev: rules.releasedRev }),
      scheme: rules.scheme,
      ...(rules.approvalsOn ? { approvals: true } : {}),
      ...(history.legacy ? { legacyHistory: true } : {}),
      external: await external(deps, kind, id, record),
      whereUsed: revisionsWhereUsed(file, kind, id, record, users, versions, released),
      etag,
    },
    headers: { ETag: etag },
  };
}

function readArt(value: unknown): RevisionArt | undefined | 'bad' {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'object' || typeof (value as RevisionArt).view !== 'string' || typeof (value as RevisionArt).svg !== 'string') return 'bad';
  const art = value as RevisionArt;
  return /<svg[\s>/]/i.test(art.svg) && art.svg.length <= 512 * 1024 ? { view: art.view, svg: art.svg } : 'bad';
}

async function nextNumber(deps: WorkbenchDeps, kind: string, id: string): Promise<{ pn?: string; explanation?: string; reason?: string }> {
  const db = await deps.loadDb();
  const record = findLibraryRecord(db, kind, id);
  if (record === undefined) return { reason: `there is no ${kind} record '${id}'` };
  const current = typeof record['partNumber'] === 'string' ? record['partNumber'] : typeof record['sku'] === 'string' ? record['sku'] : undefined;
  const pnKind = pnKindOf(kind, record);
  if (pnKind === undefined) return { reason: `the numbering scheme does not number ${kind}` };
  const scheme = await partNumberSchemeOf(deps);
  const suggestion = scheme.suggest({ kind: pnKind, label: String(record['label'] ?? id), id, ...(current === undefined ? {} : { variantOf: current }) }, knownPartNumbers(db, await readAllDesigns(deps.designs)));
  if (suggestion === undefined) return { reason: 'the numbering scheme proposes no number' };
  return { pn: suggestion.pn, explanation: suggestion.explanation };
}

/** A revision named in the path, with every revision of the item. */
async function revisionAt(deps: WorkbenchDeps, kind: string, id: string, revText: string): Promise<{ ok: true; file: ItemRevisionFile; all: ItemRevisionFile[]; legacy: boolean } | { ok: false; response: ApiResponse }> {
  const history = await readItemRevisions(deps.docs, kind, id);
  const file = /^\d+$/.test(revText) ? history.revisions.find((r) => r.rev === Number(revText)) : undefined;
  if (file === undefined) return { ok: false, response: fail(404, `${kind}/${id} has no saved revision ${revText}.`) };
  return { ok: true, file, all: history.revisions, legacy: history.legacy };
}

/** Write `next` (and, for an item still on its old history, every converted revision with it: one change set). */
async function store(deps: WorkbenchDeps, kind: string, all: readonly ItemRevisionFile[], legacy: boolean, next: ItemRevisionFile): Promise<ItemRevisionFile[]> {
  const after = [...all.filter((r) => r.rev !== next.rev), next].sort((a, b) => a.rev - b.rev);
  await writeItemRevisions(deps.docs!, kind, legacy ? after : [next]);
  return after;
}

/** Release, mark a target, or an approval step on one revision: the design versions' rules and refusals. */
async function releaseStep(deps: WorkbenchDeps, kind: string, id: string, revText: string, step: 'release' | 'target' | 'submit' | 'approve' | 'reject', body: unknown, ifMatch: string | undefined, user: StudioUser): Promise<ApiResponse> {
  if (user.role === 'viewer') return fail(403, 'Your role can view revisions but not release or mark them.');
  const at = await revisionAt(deps, kind, id, revText);
  if (!at.ok) return at.response;
  const { file, all, legacy } = at;
  const rules = await labelled(deps, all);
  const self = rules.summaries.find((s) => s.rev === file.rev)!;
  const named = file.record['label'];
  const noun = `${self.label ?? `Revision ${file.rev}`} of ${typeof named === 'string' && named !== '' ? named : id}`;
  const bumpRaw = objectBody(body).bump;
  if (bumpRaw !== undefined && bumpRaw !== null && !BUMPS.includes(bumpRaw as ReleaseBump)) return fail(400, 'bump is major, minor or patch.');
  const bump = rules.scheme === 'semver' && bumpRaw !== undefined && bumpRaw !== null ? (bumpRaw as ReleaseBump) : undefined;
  const now = deps.now?.() ?? new Date().toISOString();
  const comment = text(objectBody(body).comment);
  if (step === 'release' || step === 'approve' || ifMatch !== undefined) {
    const guard = checkIfMatch(ifMatch, itemRevisionTag(file), 'saved revision', `${kind}/${id} revision ${file.rev}`);
    if (guard !== undefined) return guard;
  }
  let next: ItemRevisionFile;
  let label: string | undefined;
  if (step === 'release' || step === 'target') {
    const change = deps.changeRelease;
    // the one release rule: change orders when required, approvals when on (an approved order stands for both)
    const gate = step === 'release' ? await directReleaseRefusal(deps, 'the record', 'revision') : undefined;
    if (gate !== undefined) return gate;
    const problem = revisionStepProblem(self, rules.summaries, step, rules.approvalsOn, noun);
    if (problem !== undefined) return fail(409, problem);
    if (step === 'target') next = markRevisionTarget(file, now, user.name, bump);
    else {
      const loose = await unpinnedChildren(deps, kind, file);
      if (loose.length > 0 && objectBody(body).acknowledge !== true) {
        return fail(409, `${noun} has ${loose.length === 1 ? 'a line' : `${loose.length} lines`} following a working copy: ${loose.slice(0, 3).join(', ')}${loose.length > 3 ? ' …' : ''}.`, 'Save a revision of each, then save this one again so its lines pin them.', { unpinned: loose });
      }
      label = nextReleaseLabel(all, file.rev, rules.scheme, rules.approvalsOn, bump);
      next = releaseRevision(file, now, user.name, label, comment, bump);
      if (change !== undefined) next = { ...next, release: { ...next.release!, changeOrder: change.number } };
    }
  } else {
    const refused = await approvalRefusal(deps, user, step, file.approval?.state === 'submitted' ? file.approval.by : undefined, comment, noun, 'the record');
    if (refused !== undefined) return refused;
    const problem = revisionApprovalProblem(file, step, noun) ?? (step === 'reject' ? undefined : revisionStepProblem(self, rules.summaries, 'release', rules.approvalsOn, noun));
    if (problem !== undefined) return fail(409, problem);
    label = step === 'approve' ? nextReleaseLabel(all, file.rev, rules.scheme, true, bump) : undefined;
    next = approvalStep(file, step, now, user.name, comment, label === undefined ? undefined : { label, ...(bump === undefined ? {} : { bump }) });
  }
  const after = await store(deps, kind, all, legacy, next);
  const answer = await view(deps, kind, id, after, user);
  const record = findLibraryRecord(await deps.loadDb(), kind, id);
  const subject = { kind, id, label: typeof record?.['label'] === 'string' ? record['label'] : id, rev: file.rev };
  const summary = { rev: file.rev, ...(label === undefined ? {} : { label }), ...(comment === '' ? {} : { comment }), by: user.name };
  const events: DomainEvent[] =
    step === 'release' ? [{ type: 'version.released', subject, summary: { ...summary, approved: false, ...(deps.changeRelease === undefined ? {} : { changeOrder: deps.changeRelease.number }) } }]
      : step === 'approve' ? [{ type: 'version.approved', subject, summary }, { type: 'version.released', subject, summary: { ...summary, approved: true } }]
        : step === 'submit' ? [{ type: 'version.submitted', subject, summary }]
          : step === 'reject' ? [{ type: 'version.rejected', subject, summary }] : [];
  return { ...answer, events };
}

/** The children of an authored item's revision that keep revisions but are not pinned to one (named for a person). */
async function unpinnedChildren(deps: WorkbenchDeps, kind: string, file: ItemRevisionFile): Promise<string[]> {
  if (kind !== 'items' || file.structure === undefined) return [];
  const db = await deps.loadDb();
  const out: string[] = [];
  for (const l of unpinnedLines(file.structure, (child) => revisionListOf(db, child) !== undefined)) {
    const list = revisionListOf(db, l.child);
    const label = list === 'designs' ? (await deps.designs.read(l.child.id))?.label : findLibraryRecord(db, list ?? '', l.child.id)?.['label'];
    out.push(typeof label === 'string' ? label : l.child.id);
  }
  return out;
}

/** Append revisions built elsewhere (a file share's revision table, a PLM): checked, numbered after the saved ones. */
async function importRevisions(deps: WorkbenchDeps, kind: string, id: string, body: unknown, user: StudioUser): Promise<ApiResponse> {
  if (user.role === 'viewer') return fail(403, 'Your role can view revisions but not add them.');
  const sent = objectBody(body).revisions;
  if (!Array.isArray(sent) || sent.length === 0) return fail(400, 'Send { revisions: [{ label?, note, savedAt, record, … }] }.', 'Nothing was saved.');
  const history = await readItemRevisions(deps.docs, kind, id);
  const type = revisionType(kind, findLibraryRecord(await deps.loadDb(), kind, id));
  let all = [...history.revisions];
  const added: ItemRevisionFile[] = [];
  const problems: string[] = [];
  for (const [i, raw] of sent.entries()) {
    const r = objectBody(raw);
    const at = `revision ${i + 1}`;
    const record = r['record'];
    if (typeof record !== 'object' || record === null || Array.isArray(record)) { problems.push(`${at}: record must be the record's snapshot`); continue; }
    const rec = record as Record<string, unknown>;
    if ((rec['id'] ?? rec['sku']) !== id) { problems.push(`${at}: the snapshot is of '${String(rec['id'] ?? rec['sku'])}', not '${id}'`); continue; }
    if (typeof r['savedAt'] !== 'string' || Number.isNaN(Date.parse(r['savedAt']))) { problems.push(`${at}: savedAt must be an ISO time`); continue; }
    const art = readArt(r['art']);
    if (art === 'bad') { problems.push(`${at}: art must be { view, svg } with SVG text of at most 512 KB`); continue; }
    const model = objectBody(r['model']);
    if (r['model'] !== undefined && !/^[0-9a-f]{64}$/.test(String(model['asset']))) { problems.push(`${at}: model.asset must be a sha256 content address`); continue; }
    const next = newItemRevision(all, type, id, rec, {
      note: typeof r['note'] === 'string' ? r['note'] : '',
      at: r['savedAt'],
      by: typeof r['savedBy'] === 'string' ? r['savedBy'] : user.name,
      ...(typeof r['label'] === 'string' ? { sourceLabel: r['label'] } : {}),
      ...(art === undefined ? {} : { art }),
      ...(r['model'] === undefined ? {} : { model: { asset: String(model['asset']), ...(typeof model['mime'] === 'string' ? { mime: model['mime'] } : {}) } }),
    });
    const pn = typeof r['partNumber'] === 'string' ? r['partNumber'] : undefined;
    const withPn = pn === undefined ? next : { ...next, partNumber: pn };
    added.push(withPn);
    all = [...all, withPn];
  }
  if (problems.length > 0) return fail(422, `Those revisions cannot be added: ${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}.`, 'Nothing was saved.', { problems });
  await writeItemRevisions(deps.docs!, kind, history.legacy ? all : added);
  return { ...(await view(deps, kind, id, all)), status: 201 };
}

export async function handleRevisionsRequest(method: string, parts: string[], body: unknown, deps: WorkbenchDeps, ifMatch: string | undefined, user: StudioUser | undefined): Promise<ApiResponse> {
  const [, , kind, id, rest, action] = parts;
  if (kind === undefined || id === undefined || parts.length > 6) return fail(404, `${parts.join('/')} is not part of the server API.`, `Try ${REVISION_ROUTES.join('; ')}.`);
  if (!isRevisionKind(kind)) return fail(400, `'${kind}' keeps no revisions.`, 'Connectors, components, wires, boards, mechanicals, kits, bodies, pinouts and custom items do.');
  if (deps.docs === undefined) return fail(501, 'This hub does not keep catalog documents by path.', 'Revisions are stored with the catalog.');
  const who = user ?? deps.localUser ?? LOCAL_FALLBACK;

  if (action !== undefined) {
    if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers POST.');
    if (action !== 'release' && action !== 'target' && action !== 'submit' && action !== 'approve' && action !== 'reject') return fail(404, `${parts.join('/')} is not part of the server API.`, `Try ${REVISION_ROUTES.join('; ')}.`);
    return releaseStep(deps, kind, id, rest!, action, body, ifMatch, who);
  }
  if (rest === 'next-number') {
    if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
    const next = await nextNumber(deps, kind, id);
    return next.pn === undefined ? fail(422, `No number to propose: ${next.reason ?? ''}.`) : { status: 200, body: { suggestion: { pn: next.pn, explanation: next.explanation } } };
  }
  if (rest === 'import') {
    if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers POST.');
    return importRevisions(deps, kind, id, body, who);
  }
  if (rest !== undefined) {
    if (method !== 'GET') return fail(405, `${method} is not something this address accepts.`, 'It answers GET.');
    const at = await revisionAt(deps, kind, id, rest);
    if (!at.ok) return at.response;
    const rules = await labelled(deps, at.all);
    const l = rules.labels.get(at.file.rev);
    const tag = itemRevisionTag(at.file);
    return { status: 200, body: { ...at.file, label: l?.label, labelKind: l?.kind, released: isReleased(at.file, rules.approvalsOn), state: revisionState(at.file, at.all, rules.approvalsOn), revisionTag: tag }, headers: { ETag: tag } };
  }

  if (method === 'GET') return view(deps, kind, id, undefined, who);

  if (method === 'PUT') return fail(410, 'Replacing a revision history is retired: saved revisions are never replaced.', `Add outside revisions with POST /api/revisions/${kind}/${id}/import (their labels are kept as source labels).`);

  if (method !== 'POST') return fail(405, `${method} is not something this address accepts.`, 'It answers GET and POST.');
  const request = objectBody(body);
  const note = typeof request['note'] === 'string' ? request['note'] : '';
  const art = readArt(request['art']);
  if (art === 'bad') return fail(400, 'art must be { view, svg } with SVG text of at most 512 KB.');
  const modelAsset = typeof request['model'] === 'object' && request['model'] !== null ? (request['model'] as { asset?: unknown; mime?: unknown }) : undefined;
  if (modelAsset !== undefined && !/^[0-9a-f]{64}$/.test(String(modelAsset.asset))) return fail(400, 'model.asset must be the model\'s content address (sha256).');
  const db = await deps.loadDb();
  let record = findLibraryRecord(db, kind, id);
  if (record === undefined) return fail(404, `There is no ${kind} record '${id}'.`);
  const history = await readItemRevisions(deps.docs, kind, id);
  const file = { revisions: history.revisions };

  // a new variant number first: the record is saved with it, through the definitions' own checks
  let renumbered: string | undefined;
  if (request['renumber'] === true) {
    const next = await nextNumber(deps, kind, id);
    if (next.pn === undefined) return fail(422, `No new number: ${next.reason ?? ''}.`, 'Nothing was saved.');
    const got = await handleDefinitionRequest('GET', ['api', 'definitions', kind, id], undefined, deps);
    if (got === undefined || got.status !== 200) return fail(409, `${kind}/${id} cannot be renumbered here.`, 'Nothing was saved.');
    const field = kind === 'kits' ? 'sku' : 'partNumber';
    const put = await handleDefinitionRequest('PUT', ['api', 'definitions', kind, id], { ...(got.body as object), [field]: next.pn }, deps, got.headers?.['ETag']);
    if (put === undefined || put.status >= 300) return put ?? fail(409, 'The record could not be renumbered.');
    renumbered = next.pn;
    record = { ...record, [field]: next.pn };
  }
  // an item with authored lines freezes them with each child pinned to the revision it uses now
  const structure = kind === 'items' && isAuthored(db, String(record['type'])) ? await pinnedLines(authoredLines(record), childRevisionReader(deps, db)) : undefined;
  const same = revisionOfRecord(file, record);
  if (renumbered === undefined && same !== undefined && request['force'] !== true && (structure === undefined || stableJson(structure) === stableJson(same.structure ?? authoredLines(same.record)))) {
    const sameLabel = (await labelled(deps, history.revisions)).summaries.find((s) => s.rev === same.rev)?.label ?? `revision ${same.rev}`;
    const name = typeof record['label'] === 'string' && record['label'] !== '' ? record['label'] : id;
    // the API saves the same state again with `force: true`; the app offers Save anyway (issue code `revision-unchanged`)
    return fail(409, `${name} has not changed since ${sameLabel}.`, 'Nothing was saved. Change the record first, or save the same state again anyway.', { issues: [{ code: 'revision-unchanged', severity: 'warning', message: `unchanged since ${sameLabel}` }] });
  }

  const next = newItemRevision(history.revisions, revisionType(kind, record), id, record, {
    note,
    at: deps.now?.() ?? new Date().toISOString(),
    by: who.name,
    ...(typeof request['label'] === 'string' ? { sourceLabel: request['label'] } : {}),
    ...(structure === undefined ? {} : { structure }),
    ...(art === undefined ? {} : { art }),
    ...(modelAsset === undefined ? {} : { model: { asset: String(modelAsset.asset), ...(typeof modelAsset.mime === 'string' ? { mime: modelAsset.mime } : {}) } }),
  });
  const after = await store(deps, kind, history.revisions, history.legacy, next);
  const answer = await view(deps, kind, id, after, who);
  // the record the library loads still has its old number until the change set commits: say what it is now
  if (renumbered !== undefined && answer.status === 200) (answer.body as { current: Record<string, unknown> }).current = { record, partNumber: renumbered, rev: next.rev };
  return { ...answer, status: 201 };
}
