/**
 * The item envelope (`specs/item-backbone.md` §2, §4.1): what every record has whatever its type,
 * read through one set of accessors so the fields each record type already has under another name
 * (`status`, `vendorDocs`, `manufacturer` + `mpn`) read the same as the new ones.
 *
 * Nothing here rewrites stored records: an old `status` reads as its lifecycle state for good,
 * and a write through `withLifecycle` stores `lifecycle` and drops `status`.
 *
 * Pure: records in, values out.
 */

import type { DesignStatus, Issue } from './model.ts';
import type { RecordMeta, VendorDoc } from './provenance.ts';

/**
 * Where an item stands, set by a person, never by a save. **Draft**: in development, not for
 * production. **Released**: current. **Superseded**: still buildable while stock lasts (replaced,
 * `supersededBy`). **Obsolete**: not to be used, kept for reference.
 */
export type LifecycleState = 'draft' | 'released' | 'superseded' | 'obsolete';

/** In the order an item moves through them. */
export const LIFECYCLE_STATES: readonly LifecycleState[] = ['draft', 'released', 'superseded', 'obsolete'];

/** How every view names a state. */
export const LIFECYCLE_LABELS: Readonly<Record<LifecycleState, string>> = {
  draft: 'Draft',
  released: 'Released',
  superseded: 'Superseded',
  obsolete: 'Obsolete',
};

/** One line per state, for a tooltip. */
export const LIFECYCLE_HINTS: Readonly<Record<LifecycleState, string>> = {
  draft: 'In development — not for production yet',
  released: 'Current — for production',
  superseded: 'Replaced — still built while stock lasts',
  obsolete: 'Not to be used — kept for reference',
};

/**
 * The one mapping between the old production `status` and the lifecycle (both ways; it is a
 * bijection, so an old record and its rewritten twin read the same everywhere).
 */
const FROM_STATUS: Readonly<Record<DesignStatus, LifecycleState>> = {
  development: 'draft',
  active: 'released',
  legacy: 'superseded',
  retired: 'obsolete',
};
const TO_STATUS: Readonly<Record<LifecycleState, DesignStatus>> = {
  draft: 'development',
  released: 'active',
  superseded: 'legacy',
  obsolete: 'retired',
};

const isStatus = (value: unknown): value is DesignStatus => typeof value === 'string' && Object.prototype.hasOwnProperty.call(FROM_STATUS, value);

export const isLifecycleState = (value: unknown): value is LifecycleState => typeof value === 'string' && (LIFECYCLE_STATES as readonly string[]).includes(value);

/** An old `status` as a lifecycle state; absent or unknown = `released` (as absent status = `active`). */
export function lifecycleFromStatus(status: unknown): LifecycleState {
  return isStatus(status) ? FROM_STATUS[status] : 'released';
}

/** A lifecycle state in the old `status` vocabulary, for code not yet moved (`designStatus`). */
export function statusFromLifecycle(state: LifecycleState): DesignStatus {
  return TO_STATUS[state];
}

/** A record with either shape: the new `lifecycle`, the old `status`, or neither. */
export interface LifecycleCarrier {
  lifecycle?: LifecycleState | undefined;
  status?: string | undefined;
}

/** A record's lifecycle: its `lifecycle`, else its old `status` mapped, else `released`. */
export function lifecycleOf(record: LifecycleCarrier): LifecycleState {
  return isLifecycleState(record.lifecycle) ? record.lifecycle : lifecycleFromStatus(record.status);
}

/**
 * The state the record sets itself, in the old vocabulary; undefined when it sets none (so a
 * product variant inherits its family's, and the family its design's).
 */
export function ownStatus(record: LifecycleCarrier): DesignStatus | undefined {
  if (isLifecycleState(record.lifecycle)) return TO_STATUS[record.lifecycle];
  return isStatus(record.status) ? record.status : undefined;
}

/** The state the record sets itself; undefined when it sets none. */
export function ownLifecycle(record: LifecycleCarrier): LifecycleState | undefined {
  const own = ownStatus(record);
  return own === undefined ? undefined : FROM_STATUS[own];
}

/**
 * The record with its lifecycle set the way every editor writes it: `lifecycle` stored, the old
 * `status` dropped, `supersededBy` kept only while Superseded. `undefined` clears the state (the
 * record reads Released).
 */
export function withLifecycle<T extends object>(record: T, state: LifecycleState | undefined, supersededBy?: ItemRef): T {
  const { status: _status, lifecycle: _lifecycle, supersededBy: _by, ...rest } = record as T & { status?: unknown; lifecycle?: unknown; supersededBy?: unknown };
  const kept = state === 'superseded' ? (supersededBy ?? (record as { supersededBy?: ItemRef }).supersededBy) : undefined;
  return { ...rest, ...(state === undefined ? {} : { lifecycle: state }), ...(kept === undefined ? {} : { supersededBy: kept }) } as T;
}

/**
 * The states a person may move an item to from `from` (§4.1): any later state; back from
 * Superseded or Obsolete to Released only as the owner. The current state is not listed.
 */
export function lifecycleMoves(from: LifecycleState, options: { owner?: boolean } = {}): LifecycleState[] {
  const at = LIFECYCLE_STATES.indexOf(from);
  const later = LIFECYCLE_STATES.filter((_, i) => i > at);
  return options.owner === true && (from === 'superseded' || from === 'obsolete') ? ['released', ...later.filter((s) => s !== 'released')] : later;
}

/** Whether a save may move an item from `from` to `to`: staying put, or one of `lifecycleMoves`. */
export function lifecycleMoveAllowed(from: LifecycleState, to: LifecycleState, options: { owner?: boolean } = {}): boolean {
  return from === to || lifecycleMoves(from, options).includes(to);
}

/* ------------------------------------------------------------------ *
 * The envelope
 * ------------------------------------------------------------------ */

/** A reference to an item, at a revision and variant when it is pinned. Shown by part number and label, never by id. */
export interface ItemRef {
  type: string;
  id: string;
  rev?: number;
  variant?: string;
}

export type AttributeValue = string | number | boolean | { value: number; unit: string } | ItemRef | null;

/** A file of an item: a datasheet, a drawing, a firmware image, by content address. */
export interface ItemFile {
  /** sha256 hex in the asset store (as `VendorDoc.asset`) */
  asset: string;
  label: string;
  /** `datasheet` | `drawing` | `vendor-doc` | `firmware` | … (kebab) */
  role: string;
  /** default true: frozen with the revision; false = a photo */
  revisionControlled?: boolean;
  src?: string;
}

/** A manufacturer part approved for an item (an approved-makers list). */
export interface ApprovedMaker {
  manufacturer: string;
  mpn: string;
  status: 'preferred' | 'approved' | 'alternate' | 'not-recommended' | 'obsolete';
  note?: string;
  src?: string;
}

export const MAKER_STATUSES: readonly ApprovedMaker['status'][] = ['preferred', 'approved', 'alternate', 'not-recommended', 'obsolete'];

/** A customer's own number for an item. */
export interface CustomerNumber {
  customer: string;
  number: string;
  revision?: string;
  note?: string;
}

/** What every item has: `RecordMeta` (which carries the new optional fields) plus the identity fields. */
export interface ItemEnvelope extends RecordMeta {
  id: string;
  label: string;
  src: string;
  /** item type id (`item-types.ts`); absent = the built-in type of its list */
  type?: string;
  partNumber?: string;
  tags?: string[];
}

/** An item's files: its `files`, then its old `vendorDocs` (role `vendor-doc`) not already listed. */
export function itemFiles(record: { files?: readonly ItemFile[] | undefined; vendorDocs?: readonly VendorDoc[] | undefined }): ItemFile[] {
  const files = [...(record.files ?? [])];
  const seen = new Set(files.map((f) => f.asset));
  for (const doc of record.vendorDocs ?? []) {
    if (seen.has(doc.asset)) continue;
    seen.add(doc.asset);
    files.push({ asset: doc.asset, label: doc.label, role: 'vendor-doc', src: doc.src });
  }
  return files;
}

const fold = (s: string): string => s.trim().toLowerCase();

/**
 * An item's approved makers: its `makers`, then its old `manufacturer` (+ `mpn`) as the preferred
 * one when not already listed (first when the list has no preferred maker).
 */
export function makersOf(record: { makers?: readonly ApprovedMaker[] | undefined; manufacturer?: string | undefined; mpn?: string | undefined }): ApprovedMaker[] {
  const makers = [...(record.makers ?? [])];
  const manufacturer = record.manufacturer?.trim() ?? '';
  if (manufacturer === '') return makers;
  const mpn = record.mpn?.trim() ?? '';
  if (makers.some((m) => fold(m.manufacturer) === fold(manufacturer) && fold(m.mpn) === fold(mpn))) return makers;
  const old: ApprovedMaker = { manufacturer, mpn, status: makers.some((m) => m.status === 'preferred') ? 'approved' : 'preferred' };
  return old.status === 'preferred' ? [old, ...makers] : [...makers, old];
}

/**
 * The record with its approved makers set to `makers` (blank rows dropped). An old `manufacturer` + `mpn`
 * that the new list still names stays as it is; one the list no longer names becomes the preferred maker
 * (else the first), or goes when the list is empty, so `makersOf` never brings an edited-away maker back.
 */
export function withMakers<T extends { makers?: ApprovedMaker[] | undefined; manufacturer?: string | undefined; mpn?: string | undefined }>(record: T, makers: readonly ApprovedMaker[]): T {
  const list = makers.filter((m) => m.manufacturer.trim() !== '' || m.mpn.trim() !== '').map((m) => ({ ...m, manufacturer: m.manufacturer.trim(), mpn: m.mpn.trim() }));
  const { makers: _old, ...rest } = record;
  const out: Record<string, unknown> = { ...rest };
  if (list.length > 0) out['makers'] = list;
  const legacy = record.manufacturer?.trim() ?? '';
  if (legacy !== '' && !list.some((m) => fold(m.manufacturer) === fold(legacy) && fold(m.mpn) === fold(record.mpn ?? ''))) {
    const lead = list.find((m) => m.status === 'preferred') ?? list[0];
    if (lead === undefined) { delete out['manufacturer']; delete out['mpn']; }
    else { out['manufacturer'] = lead.manufacturer; if (record.mpn !== undefined || lead.mpn !== '') out['mpn'] = lead.mpn; }
  }
  return out as T;
}

/** The record with its customers' numbers set (blank rows dropped; none removes the field). */
export function withCustomerNumbers<T extends { customerNumbers?: CustomerNumber[] | undefined }>(record: T, numbers: readonly CustomerNumber[]): T {
  const { customerNumbers: _old, ...rest } = record;
  const list = numbers.filter((n) => n.customer.trim() !== '' && n.number.trim() !== '').map((n) => ({ ...n, customer: n.customer.trim(), number: n.number.trim() }));
  return (list.length === 0 ? rest : { ...rest, customerNumbers: list }) as T;
}

/** What the one list pattern, the lifecycle chip and search read for any item. */
export interface ItemSummary {
  type: string;
  id: string;
  label: string;
  partNumber?: string;
  lifecycle: LifecycleState;
  /** the label of its released revision; absent when nothing is released */
  released?: string;
  /** the working copy differs from its newest saved revision */
  changed: boolean;
}

/** What the host knows about an item's revisions (until one engine holds them all). */
export interface ItemRevisionFacts {
  released?: string;
  changed?: boolean;
}

export function itemSummary(type: string, record: { id: string; label: string; partNumber?: string | undefined; sku?: string | undefined; productRef?: string | undefined } & LifecycleCarrier, revs: ItemRevisionFacts = {}): ItemSummary {
  const partNumber = record.partNumber ?? record.sku ?? record.productRef;
  return {
    type,
    id: record.id,
    label: record.label,
    ...(partNumber === undefined || partNumber.trim() === '' ? {} : { partNumber }),
    lifecycle: lifecycleOf(record),
    ...(revs.released === undefined ? {} : { released: revs.released }),
    changed: revs.changed === true,
  };
}

/* ------------------------------------------------------------------ *
 * Shape checks (`recordMetaIssues` runs them on every record)
 * ------------------------------------------------------------------ */

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const SHA = /^[0-9a-f]{64}$/;
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isItemRef(value: unknown): value is ItemRef {
  return isObject(value) && isText(value['type']) && isText(value['id']) && (value['rev'] === undefined || (Number.isSafeInteger(value['rev']) && (value['rev'] as number) >= 1)) && (value['variant'] === undefined || isText(value['variant']));
}

function isAttributeValue(value: unknown): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (isObject(value) && typeof value['value'] === 'number' && Number.isFinite(value['value']) && isText(value['unit']) && Object.keys(value).length === 2) return true;
  return isItemRef(value);
}

/** The problems with a record's envelope fields (each an error when present and malformed; absent is fine). */
export function envelopeIssues(record: object, where: string): Issue[] {
  const r = record as Record<string, unknown>;
  const issues: Issue[] = [];
  const bad = (code: string, message: string): void => {
    issues.push({ code, severity: 'error', message: `record '${where}': ${message}`, where });
  };
  if (r['lifecycle'] !== undefined && !isLifecycleState(r['lifecycle'])) bad('record-lifecycle', `lifecycle must be one of ${LIFECYCLE_STATES.join(', ')}`);
  if (r['supersededBy'] !== undefined && !isItemRef(r['supersededBy'])) bad('record-superseded-by', 'supersededBy must be { type, id, rev?, variant? }');
  const attributes = r['attributes'];
  if (attributes !== undefined) {
    if (!isObject(attributes)) bad('record-attributes', 'attributes must be an object keyed by attribute key');
    else for (const [key, value] of Object.entries(attributes)) {
      if (!KEBAB.test(key)) bad('record-attributes', `attribute key '${key}' must be kebab-case`);
      else if (!isAttributeValue(value)) bad('record-attributes', `attribute '${key}' must be text, a number, true/false, { value, unit }, an item reference or null`);
    }
  }
  const files = r['files'];
  if (files !== undefined) {
    if (!Array.isArray(files) || files.length > 50) bad('record-files', 'files must be a list of at most 50 { asset, label, role }');
    else files.forEach((f, i) => {
      if (!isObject(f) || typeof f['asset'] !== 'string' || !SHA.test(f['asset']) || !isText(f['label']) || typeof f['role'] !== 'string' || !KEBAB.test(f['role']) || (f['revisionControlled'] !== undefined && typeof f['revisionControlled'] !== 'boolean') || (f['src'] !== undefined && !isText(f['src']))) {
        bad('record-files', `files[${i}] must be { asset (sha256, 64 hex digits), label, role (kebab-case), revisionControlled?, src? }`);
      }
    });
  }
  const makers = r['makers'];
  if (makers !== undefined) {
    if (!Array.isArray(makers) || makers.length > 50) bad('record-makers', 'makers must be a list of at most 50 { manufacturer, mpn, status }');
    else makers.forEach((m, i) => {
      if (!isObject(m) || !isText(m['manufacturer']) || typeof m['mpn'] !== 'string' || !(MAKER_STATUSES as readonly unknown[]).includes(m['status'])) {
        bad('record-makers', `makers[${i}] must be { manufacturer, mpn, status (${MAKER_STATUSES.join(', ')}) }`);
      }
    });
  }
  const numbers = r['customerNumbers'];
  if (numbers !== undefined) {
    if (!Array.isArray(numbers) || numbers.length > 100) bad('record-customer-numbers', 'customerNumbers must be a list of at most 100 { customer, number }');
    else numbers.forEach((n, i) => {
      if (!isObject(n) || !isText(n['customer']) || !isText(n['number']) || (n['revision'] !== undefined && !isText(n['revision']))) bad('record-customer-numbers', `customerNumbers[${i}] must be { customer, number, revision?, note? }`);
    });
  }
  return issues;
}
