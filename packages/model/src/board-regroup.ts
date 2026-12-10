/**
 * Boards (and mechanical parts with a revision) as one item with revisions (`specs/item-backbone.md`
 * §4.4, work package P10; `docs/board-items.md`).
 *
 * A hub keeps one record per board revision and build (`PCA-00001 Rev2 CPL Basic`, `… Rev2 Full`,
 * `… Rev3`). Regrouping reads those records into **items**: one per part number, with its revisions
 * in revision order and, per revision, one **variant** per build. Every old record slug stays a
 * **placement key** naming one variant of one revision, and the record itself stays where it is,
 * byte for byte: designs, saved versions, depictions, model links, pads and stock keep resolving
 * through it. What regrouping adds is the item layer: which revision is released, which one was
 * sent for fabrication, which builds belong together, and the rule that a revision in use is no
 * longer edited in place (a correction is a new revision, `Rev6.1`).
 *
 * Which revisions are released is never inferred silently: it comes from a **release mapping**
 * (part number → released revision labels) a person supplies, and only without one from a
 * **proposal** read off the records' status, marked as such until a person confirms it.
 *
 * Pure: records in, items and a report out. No clock: callers pass the time.
 */

import { lifecycleOf, type LifecycleState } from './items.ts';
import type { PinnedList } from './item-types.ts';
import { compareRevisions } from './revision-adopt.ts';
import { stableJson } from './versions.ts';

export const PINNED_ITEMS_FORMAT = 'wirehub/pinned-items@1';
export const RELEASE_MAPPING_FORMAT = 'wirehub/release-mapping@1';

/** Where a list's items live (one catalog document per list). */
export const pinnedItemsPath = (list: PinnedList): string => `data/pinned-items/${list}.json`;

/** One build of one revision: the old record it was, by slug. */
export interface PinnedVariant {
  /** unique within its revision (`basic-470r`, `default`) */
  id: string;
  /** the build, as people name it (`CPL Basic, R203 removed`) */
  label: string;
  /** the record slug designs place: the old record, kept */
  key: string;
  /** an assembly-level number of this populated variant, when the shop keeps one (optional, no workflow) */
  partNumber?: string;
}

/** How a revision came to be released. */
export type ReleaseBasis = 'mapping' | 'proposal' | 'person';

export interface PinnedRelease {
  at: string;
  by: string;
  label: string;
  /** `mapping`: named by the release mapping; `proposal`: read off the records' status, not yet confirmed; `person`: released on the hub */
  basis: ReleaseBasis;
  /** where the mapping said so (a README, a file) */
  src?: string;
  comment?: string;
  /** the change order that released it, when the hub releases through change orders */
  changeOrder?: string;
  /** with release approvals on: who approved it (the release's `by`) */
  approved?: boolean;
}

/** A release waiting for approval, or turned down (hub approvals on); a new submit replaces it. */
export interface PinnedApproval {
  state: 'submitted' | 'rejected';
  at: string;
  by: string;
  comment: string;
}

/** A person's mark: the revision went out for fabrication (it locks the revision). */
export interface PinnedMark {
  at: string;
  by: string;
  note?: string;
}

export interface PinnedHistoryEntry {
  action: 'regroup' | 'release' | 'fabricated' | 'correction' | 'confirm-release' | 'submit' | 'approve' | 'reject';
  at: string;
  by: string;
  note?: string;
}

export interface PinnedRevision {
  /** 1, 2, 3 … in revision order; the storage order, never shown */
  rev: number;
  /** the revision as the records name it (`Rev6`, `Rev6.1`, `2`) — its label */
  sourceLabel: string;
  variants: PinnedVariant[];
  release?: PinnedRelease;
  approval?: PinnedApproval;
  fabricated?: PinnedMark;
  /** all its records were `legacy` (still built while stock lasts) or `retired` (not built) */
  standing?: 'legacy' | 'obsolete';
  /** a correction of this revision's label (`Rev6.1` of `Rev6`) */
  correctionOf?: string;
  history: PinnedHistoryEntry[];
}

export interface PinnedItem {
  /** the part number slugified (`pca-00001`) */
  id: string;
  partNumber: string;
  label: string;
  lifecycle: LifecycleState;
  revisions: PinnedRevision[];
}

export interface PinnedItemsFile {
  format: typeof PINNED_ITEMS_FORMAT;
  list: PinnedList;
  regroupedAt: string;
  regroupedBy: string;
  /** what the release state came from */
  basis: { kind: 'mapping'; source: string } | { kind: 'proposal' };
  /** set by an owner: the regroup is kept for good (undo is refused after) */
  confirmed?: PinnedMark;
  items: PinnedItem[];
}

/** The input that names released revisions: one entry per part number. */
export interface ReleaseMapping {
  format: typeof RELEASE_MAPPING_FORMAT;
  /** what the mapping was read from, for the record */
  source: string;
  items: { partNumber: string; released: string[]; src?: string }[];
}

/** A record as regrouping reads it (a board or a mechanical part). */
export interface RevisedRecord {
  id: string;
  label?: string;
  partNumber?: string;
  revision?: string;
  build?: string;
  status?: string;
  lifecycle?: LifecycleState;
}

export type RegroupProblemCode =
  | 'mapping-unknown-part-number'
  | 'mapping-unknown-revision'
  | 'not-in-mapping'
  | 'released-is-retired'
  | 'proposal';

export interface RegroupProblem {
  code: RegroupProblemCode;
  partNumber: string;
  revision?: string;
  message: string;
}

/** One row of the dry run: what one part number becomes. */
export interface RegroupRow {
  item: string;
  partNumber: string;
  lifecycle: LifecycleState;
  revisions: {
    label: string;
    variants: number;
    keys: string[];
    released: boolean;
    basis?: ReleaseBasis;
    standing?: 'legacy' | 'obsolete';
    /** the records' status words, counted */
    statuses: Record<string, number>;
  }[];
}

export interface RegroupResult {
  file: PinnedItemsFile;
  rows: RegroupRow[];
  problems: RegroupProblem[];
  /** records left as they are (no part number or no revision) */
  ungrouped: string[];
  counts: { records: number; items: number; revisions: number; keys: number; released: number; unreleased: number };
}

const norm = (s: string): string => s.trim().toLowerCase();
/** `Rev 6`, `rev6`, `REV6` read as one label */
export const revisionLabelKey = (s: string): string => norm(s).replace(/\s+/g, '');

export function slugifyPart(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const statusWord = (r: RevisedRecord): string => {
  const state = lifecycleOf(r);
  return state === 'draft' ? 'development' : state === 'released' ? 'active' : state === 'superseded' ? 'legacy' : 'retired';
};

/** A variant id from its record: the slug minus `<pn>-<revision>-`, `default` for the bare slug, else the slug. */
export function variantIdOf(record: RevisedRecord, partNumber: string, revision: string): string {
  const prefix = `${slugifyPart(partNumber)}-${slugifyPart(revision)}`;
  if (record.id === prefix) return 'default';
  if (record.id.startsWith(`${prefix}-`)) return record.id.slice(prefix.length + 1);
  return record.id;
}

/** Is `value` a release mapping? The problems, or empty. */
export function releaseMappingProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return ['The mapping is not an object.'];
  const m = value as Partial<ReleaseMapping>;
  const out: string[] = [];
  if (m.format !== RELEASE_MAPPING_FORMAT) out.push(`The mapping's format must be '${RELEASE_MAPPING_FORMAT}'.`);
  if (typeof m.source !== 'string' || m.source.trim() === '') out.push('The mapping needs a source (where it was read from).');
  if (!Array.isArray(m.items)) out.push('The mapping needs items: [{ partNumber, released: [labels] }].');
  else {
    const seen = new Set<string>();
    m.items.forEach((item, i) => {
      if (typeof item?.partNumber !== 'string' || item.partNumber.trim() === '') out.push(`items[${i}]: a part number is required.`);
      else if (seen.has(norm(item.partNumber))) out.push(`items[${i}]: ${item.partNumber} is named twice.`);
      else seen.add(norm(item.partNumber));
      if (!Array.isArray(item?.released) || item.released.some((l) => typeof l !== 'string' || l.trim() === '')) out.push(`items[${i}]: released is a list of revision labels (empty: none released).`);
    });
  }
  return out;
}

export interface RegroupInput {
  list: PinnedList;
  records: readonly RevisedRecord[];
  /** the released revisions; absent = a proposal from the records' status */
  mapping?: ReleaseMapping;
  /** the items as applied before (a re-run keeps people's marks, corrections and variant numbers) */
  previous?: PinnedItemsFile;
  at: string;
  by: string;
}

/**
 * Group a list's records into items (§4.4 steps 1–8, release per the mapping). Deterministic; a
 * re-run over the same records and mapping returns the same items (and keeps what people marked
 * on the previous run: releases made on the hub, fabrication marks, corrections, variant numbers).
 */
export function regroupRecords(input: RegroupInput): RegroupResult {
  const { list, records, mapping, previous, at, by } = input;
  const problems: RegroupProblem[] = [];
  const ungrouped: string[] = [];
  const groups = new Map<string, { partNumber: string; records: RevisedRecord[] }>();
  for (const r of records) {
    const pn = typeof r.partNumber === 'string' ? r.partNumber.trim() : '';
    const rev = typeof r.revision === 'string' ? r.revision.trim() : '';
    if (pn === '' || rev === '') {
      ungrouped.push(r.id);
      continue;
    }
    const g = groups.get(norm(pn)) ?? { partNumber: pn, records: [] };
    g.records.push(r);
    groups.set(norm(pn), g);
  }
  const mapped = new Map((mapping?.items ?? []).map((m) => [norm(m.partNumber), m] as const));
  for (const m of mapping?.items ?? []) {
    if (!groups.has(norm(m.partNumber))) problems.push({ code: 'mapping-unknown-part-number', partNumber: m.partNumber, message: `${m.partNumber} is in the mapping but no record has that part number.` });
  }
  const before = new Map((previous?.items ?? []).map((i) => [norm(i.partNumber), i] as const));
  const recordIds = new Set(records.map((r) => r.id));
  const usedItemIds = new Set<string>();
  const items: PinnedItem[] = [];
  const rows: RegroupRow[] = [];

  for (const g of [...groups.values()].sort((a, b) => compareRevisions(a.partNumber, b.partNumber) || (a.partNumber < b.partNumber ? -1 : 1))) {
    const prev = before.get(norm(g.partNumber));
    let id = prev?.id ?? slugifyPart(g.partNumber);
    // an id that is another record's slug outside the group, or another item's, gets `-item`
    if ((recordIds.has(id) && !g.records.some((r) => r.id === id)) || usedItemIds.has(id)) id = `${id}-item`;
    usedItemIds.add(id);
    const byRevision = new Map<string, { label: string; records: RevisedRecord[] }>();
    for (const r of g.records) {
      const label = (r.revision as string).trim();
      const entry = byRevision.get(revisionLabelKey(label)) ?? { label, records: [] };
      entry.records.push(r);
      byRevision.set(revisionLabelKey(label), entry);
    }
    const ordered = [...byRevision.values()].sort((a, b) => compareRevisions(a.label, b.label) || (a.label < b.label ? -1 : 1));
    const m = mapped.get(norm(g.partNumber));
    if (mapping !== undefined && m === undefined) problems.push({ code: 'not-in-mapping', partNumber: g.partNumber, message: `${g.partNumber} is not in the mapping: every revision stays unreleased.` });
    const releasedKeys = new Set((m?.released ?? []).map(revisionLabelKey));
    for (const label of m?.released ?? []) {
      if (!byRevision.has(revisionLabelKey(label))) problems.push({ code: 'mapping-unknown-revision', partNumber: g.partNumber, revision: label, message: `${g.partNumber}: the mapping releases ${label}, which the hub has no record of.` });
    }
    const prevRevs = new Map((prev?.revisions ?? []).map((r) => [revisionLabelKey(r.sourceLabel), r] as const));
    let nextRev = Math.max(0, ...(prev?.revisions ?? []).map((r) => r.rev));
    const revisions: PinnedRevision[] = ordered.map((entry, i) => {
      const statuses = entry.records.map(statusWord);
      const p = prevRevs.get(revisionLabelKey(entry.label));
      const prevVariants = new Map((p?.variants ?? []).map((v) => [v.key, v] as const));
      const variants: PinnedVariant[] = entry.records.map((r) => {
        const pv = prevVariants.get(r.id);
        const label = typeof r.build === 'string' && r.build.trim() !== '' ? r.build.trim() : (r.label ?? r.id);
        return { id: pv?.id ?? variantIdOf(r, g.partNumber, entry.label), label, key: r.id, ...(pv?.partNumber === undefined ? {} : { partNumber: pv.partNumber }) };
      });
      const standing = statuses.every((s) => s === 'retired') ? 'obsolete' as const : statuses.every((s) => s === 'legacy' || s === 'retired') ? 'legacy' as const : undefined;
      let release: PinnedRelease | undefined;
      if (p?.release?.basis === 'person') release = p.release;
      else if (mapping !== undefined) {
        if (releasedKeys.has(revisionLabelKey(entry.label))) release = { at, by, label: entry.label, basis: 'mapping', src: m?.src ?? mapping.source };
      } else if (statuses.some((s) => s !== 'development')) {
        release = p?.release?.basis === 'proposal' ? p.release : { at, by, label: entry.label, basis: 'proposal' };
      }
      if (release !== undefined && standing === 'obsolete' && release.basis === 'mapping') {
        problems.push({ code: 'released-is-retired', partNumber: g.partNumber, revision: entry.label, message: `${g.partNumber} ${entry.label} is released by the mapping, but every record of it is retired.` });
      }
      const history: PinnedHistoryEntry[] = p?.history ?? [{ action: 'regroup', at, by, note: `${variants.length} variant${variants.length === 1 ? '' : 's'}` }];
      return {
        // a re-run keeps the numbers it gave; a revision new since then is numbered after them
        rev: prev === undefined ? i + 1 : (p?.rev ?? (nextRev += 1)),
        sourceLabel: entry.label,
        variants,
        ...(release === undefined ? {} : { release }),
        ...(p?.approval === undefined || release !== undefined ? {} : { approval: p.approval }),
        ...(p?.fabricated === undefined ? {} : { fabricated: p.fabricated }),
        ...(standing === undefined ? {} : { standing }),
        ...(p?.correctionOf === undefined ? {} : { correctionOf: p.correctionOf }),
        history,
      };
    });
    if (mapping === undefined && revisions.some((r) => r.release?.basis === 'proposal')) {
      problems.push({ code: 'proposal', partNumber: g.partNumber, message: `${g.partNumber}: released ${revisions.filter((r) => r.release?.basis === 'proposal').map((r) => r.sourceLabel).join(', ')} proposed from status; confirm.` });
    }
    const all = g.records.map(statusWord);
    const lifecycle: LifecycleState = all.every((s) => s === 'development') ? 'draft'
      : all.every((s) => s === 'retired') ? 'obsolete'
      : all.every((s) => s === 'legacy' || s === 'retired') ? 'superseded'
      : 'released';
    const newest = ordered.at(-1)!.records[0]!;
    const item: PinnedItem = { id, partNumber: g.partNumber, label: prev?.label ?? newest.label ?? g.partNumber, lifecycle: prev?.lifecycle ?? lifecycle, revisions };
    items.push(item);
    rows.push({
      item: id,
      partNumber: g.partNumber,
      lifecycle: item.lifecycle,
      revisions: revisions.map((r, i) => {
        const statuses: Record<string, number> = {};
        for (const rec of ordered[i]!.records) statuses[statusWord(rec)] = (statuses[statusWord(rec)] ?? 0) + 1;
        return {
          label: r.sourceLabel,
          variants: r.variants.length,
          keys: r.variants.map((v) => v.key),
          released: r.release !== undefined,
          ...(r.release === undefined ? {} : { basis: r.release.basis }),
          ...(r.standing === undefined ? {} : { standing: r.standing }),
          statuses,
        };
      }),
    });
  }
  const file: PinnedItemsFile = {
    format: PINNED_ITEMS_FORMAT,
    list,
    regroupedAt: previous?.regroupedAt ?? at,
    regroupedBy: previous?.regroupedBy ?? by,
    basis: mapping === undefined ? { kind: 'proposal' } : { kind: 'mapping', source: mapping.source },
    ...(previous?.confirmed === undefined ? {} : { confirmed: previous.confirmed }),
    items,
  };
  const revs = items.flatMap((i) => i.revisions);
  return {
    file,
    rows,
    problems,
    ungrouped: ungrouped.sort(),
    counts: {
      records: records.length,
      items: items.length,
      revisions: revs.length,
      keys: revs.reduce((n, r) => n + r.variants.length, 0),
      released: revs.filter((r) => r.release !== undefined).length,
      unreleased: revs.filter((r) => r.release === undefined).length,
    },
  };
}

/** Whether two items files say the same (the regroup time and who ran it aside): a re-run that changes nothing. */
export function samePinnedItems(a: PinnedItemsFile | undefined, b: PinnedItemsFile): boolean {
  if (a === undefined) return false;
  const strip = (f: PinnedItemsFile): string => stableJson({ ...f, regroupedAt: '', regroupedBy: '', items: f.items.map((i) => ({ ...i, revisions: i.revisions.map((r) => ({ ...r, ...(r.release === undefined ? {} : { release: { ...r.release, at: '', by: '' } }) })) })) });
  return strip(a) === strip(b);
}

/* ------------------------------------------------------------------ *
 * Reading the items
 * ------------------------------------------------------------------ */

/** The item and revision a placement key names, or undefined. */
export function pinnedKey(file: PinnedItemsFile | undefined, key: string): { item: PinnedItem; revision: PinnedRevision; variant: PinnedVariant } | undefined {
  for (const item of file?.items ?? []) {
    for (const revision of item.revisions) {
      const variant = revision.variants.find((v) => v.key === key);
      if (variant !== undefined) return { item, revision, variant };
    }
  }
  return undefined;
}

/**
 * A record added after the regroup was confirmed joins its item without another regroup: a part
 * number the file has gains it as a build of the revision it names, or as a new working (never
 * released) revision after the others; a new part number starts a new Draft item. `undefined`:
 * nothing to do (no part number or revision, or the record is a key already). `recordIds`: every
 * record slug of the list, so a new item id never shadows another record.
 */
export function joinPinnedRecord(file: PinnedItemsFile, record: RevisedRecord, recordIds: ReadonlySet<string>, at: string, by: string): PinnedItemsFile | undefined {
  const pn = typeof record.partNumber === 'string' ? record.partNumber.trim() : '';
  const label = typeof record.revision === 'string' ? record.revision.trim() : '';
  if (pn === '' || label === '' || pinnedKey(file, record.id) !== undefined) return undefined;
  const history: PinnedHistoryEntry[] = [{ action: 'regroup', at, by, note: `${record.id} joined when it was added` }];
  const build = typeof record.build === 'string' && record.build.trim() !== '' ? record.build.trim() : (record.label ?? record.id);
  const variantIn = (taken: readonly PinnedVariant[]): PinnedVariant => {
    const base = variantIdOf(record, pn, label);
    let id = base;
    for (let n = 2; taken.some((v) => v.id === id); n += 1) id = `${base}-${n}`;
    return { id, label: build, key: record.id };
  };
  const item = file.items.find((i) => norm(i.partNumber) === norm(pn));
  if (item === undefined) {
    let id = slugifyPart(pn);
    if ((recordIds.has(id) && id !== record.id) || file.items.some((i) => i.id === id)) id = `${id}-item`;
    const fresh: PinnedItem = { id, partNumber: pn, label: record.label ?? pn, lifecycle: 'draft', revisions: [{ rev: 1, sourceLabel: label, variants: [variantIn([])], history }] };
    return { ...file, items: [...file.items, fresh] };
  }
  const same = item.revisions.find((r) => revisionLabelKey(r.sourceLabel) === revisionLabelKey(label));
  const revisions: PinnedRevision[] = same !== undefined
    ? item.revisions.map((r) => (r === same ? { ...r, variants: [...r.variants, variantIn(r.variants)], history: [...r.history, ...history] } : r))
    : [...item.revisions, { rev: Math.max(0, ...item.revisions.map((r) => r.rev)) + 1, sourceLabel: label, variants: [variantIn([])], history }];
  return { ...file, items: file.items.map((i) => (i === item ? { ...i, revisions } : i)) };
}

/** What uses one revision, gathered by the caller (saved design versions, stock). */
export interface PinnedRevisionUse {
  /** released design versions that froze one of its keys, as `<design> <label>` */
  releasedDesignVersions: string[];
  /** stock lots, recorded batches or stock history of its keys, as `<key>: N lots` */
  stock: string[];
}

/** Why a revision is no longer edited in place (empty: it was never used and may be fixed in place or bumped). */
export function revisionLockReasons(revision: PinnedRevision, use: PinnedRevisionUse): string[] {
  const out: string[] = [];
  if (revision.release !== undefined) out.push(revision.release.basis === 'proposal' ? 'released (proposed from status)' : 'released');
  if (revision.fabricated !== undefined) out.push('sent for fabrication');
  if (use.releasedDesignVersions.length > 0) out.push(`placed by released design version${use.releasedDesignVersions.length === 1 ? '' : 's'} ${use.releasedDesignVersions.join(', ')}`);
  if (use.stock.length > 0) out.push(`stock: ${use.stock.join('; ')}`);
  return out;
}

/** The label of the next correction of `label` among `existing` labels: `Rev6` → `Rev6.1`, then `Rev6.2`; a correction of `Rev6.1` is `Rev6.2`. */
export function correctionLabel(label: string, existing: readonly string[]): string {
  const base = label.replace(/\.\d+$/, '');
  const taken = new Set(existing.map(revisionLabelKey));
  for (let n = 1; ; n += 1) {
    const candidate = `${base}.${n}`;
    if (!taken.has(revisionLabelKey(candidate))) return candidate;
  }
}

/** The key of a new variant record of `item` at `label`: `<item>-<label>-<variant>` (`default` → `<item>-<label>`), unique among `taken`. */
export function newVariantKey(item: PinnedItem, label: string, variant: string, taken: ReadonlySet<string>): string {
  const base = `${slugifyPart(item.partNumber)}-${slugifyPart(label)}${variant === 'default' ? '' : `-${variant}`}`;
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** Is `value` an items file of `list`? The problems, or empty. */
export function pinnedItemsProblems(value: unknown, list: PinnedList): string[] {
  if (typeof value !== 'object' || value === null) return ['not an object'];
  const f = value as Partial<PinnedItemsFile>;
  const out: string[] = [];
  if (f.format !== PINNED_ITEMS_FORMAT) out.push(`format must be '${PINNED_ITEMS_FORMAT}'`);
  if (f.list !== list) out.push(`list must be '${list}'`);
  if (!Array.isArray(f.items)) return [...out, 'items must be a list'];
  const keys = new Set<string>();
  for (const item of f.items) {
    for (const r of item.revisions ?? []) {
      for (const v of r.variants ?? []) {
        if (keys.has(v.key)) out.push(`key '${v.key}' is named twice`);
        keys.add(v.key);
      }
    }
  }
  return out;
}
