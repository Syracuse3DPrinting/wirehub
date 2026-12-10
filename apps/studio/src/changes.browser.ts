/** The browser side of change orders and deviations (`specs/change-orders.md`): the `/api/changes` endpoints. */

export type ChangeKind = 'order' | 'deviation';
export type ChangeStatus = 'draft' | 'review' | 'approved' | 'released' | 'rejected' | 'cancelled';
export type Disposition = 'use-as-is' | 'rework' | 'scrap' | 'none';
export interface Person { name: string; email?: string }
export interface RevisionRef { rev: number; label: string; released: boolean; state?: string; changeOrder?: string }
export interface ChangeItemView {
  record: string;
  fromRev?: number;
  toRev?: number;
  disposition?: Disposition;
  note?: string;
  label?: string;
  partNumber?: string;
  missing?: boolean;
  fromLabel?: string;
  toLabel?: string;
  toState?: string;
  supersedes?: string[];
  revisions?: RevisionRef[];
}
export interface ChangeEvent { at: string; by: Person; action: string; comment?: string }
export interface Review { reviewer: Person; state: 'waiting' | 'approved' | 'rejected'; at?: string; comment?: string }
export interface DeviationScope { qty?: number; batches?: string[]; serials?: string[]; until?: string }
export interface ChangeSummary {
  id: string;
  kind: ChangeKind;
  number: string;
  title: string;
  reason: string;
  status: ChangeStatus;
  items: ChangeItemView[];
  reviewers: Person[];
  reviews: Review[];
  scope?: DeviationScope;
  expires?: string;
  expired?: boolean;
  createdBy: Person;
  createdAt: string;
  updatedAt: string;
  releasedAt?: string;
  version: number;
  comments?: number;
  /** on a record's own listing: the item that names the record */
  item?: ChangeItemView;
}
export interface ChangeView extends ChangeSummary {
  events: ChangeEvent[];
  submittedBy?: Person;
  can: Record<'edit' | 'submit' | 'approve' | 'reject' | 'withdraw' | 'reopen' | 'cancel' | 'comment' | 'release', boolean>;
  required: boolean;
  etag: string;
}
export interface ImpactItem {
  record: string;
  label: string;
  partNumber?: string;
  fromLabel?: string;
  toLabel?: string;
  whereUsed: { released: { design: string; label: string; rev: number; revLabel?: string; released?: boolean }[]; working: { design: string; label: string; rev?: number }[]; assemblies?: { record: string; label: string; partNumber?: string; rev?: number; revLabel?: string }[] };
  stock?: { onHand: number; reserved: number; unit: string; lots: number; perRevision: boolean };
  reservations: { id: string; design: string; label: string; buildQty: number; rev?: number }[];
  batches: { id: string; units: number; at: string; batchCode?: string; serials: number }[];
  stockAffected: boolean;
  adopt?: string;
}
export interface Inbox {
  waiting: ChangeSummary[];
  versions: { record: string; label: string; partNumber?: string; rev: number; revLabel: string; by: string; at: string; comment?: string }[];
  open: ChangeSummary[];
}

export interface Answer<T> { ok: boolean; status: number; value?: T; error?: string; hint?: string; body?: Record<string, unknown> }

async function call<T>(method: string, path: string, body?: unknown, etag?: string): Promise<Answer<T>> {
  try {
    const res = await fetch(path, {
      method,
      headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(etag === undefined ? {} : { 'if-match': etag }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) return { ok: true, status: res.status, value: json as T };
    return { ok: false, status: res.status, error: typeof json['error'] === 'string' ? json['error'] : `Refused (HTTP ${res.status}).`, ...(typeof json['hint'] === 'string' ? { hint: json['hint'] } : {}), body: json };
  } catch (error) {
    return { ok: false, status: 0, error: 'The server could not be reached.', hint: error instanceof Error ? error.message : String(error) };
  }
}

async function must<T>(answer: Promise<Answer<T>>): Promise<T> {
  const a = await answer;
  if (!a.ok || a.value === undefined) throw new Error(a.error ?? 'Refused.');
  return a.value;
}

export const changesKey = ['studio', 'changes'] as const;
export const changeKey = (number: string): readonly string[] => ['studio', 'changes', 'one', number];
export const recordChangesKey = (record: string): readonly string[] => ['studio', 'changes', 'record', record];
export const inboxKey = ['studio', 'changes', 'inbox'] as const;

export const fetchChanges = (query = ''): Promise<{ changes: ChangeSummary[]; required: boolean }> => must(call('GET', `/api/changes${query}`));
export const fetchRecordChanges = (record: string): Promise<{ changes: ChangeSummary[]; required: boolean }> => fetchChanges(`?record=${encodeURIComponent(record)}`);
export const fetchChange = (number: string): Promise<ChangeView> => must(call('GET', `/api/changes/${encodeURIComponent(number)}`));
export const fetchImpact = (number: string): Promise<{ items: ImpactItem[] }> => must(call('GET', `/api/changes/${encodeURIComponent(number)}/impact`));
/** The hub's members, for the reviewer picker; null when the hub has no sign-in (free text then). */
export const fetchDirectory = async (): Promise<(Person & { role: string })[] | null> => {
  const answer = await call<{ people: (Person & { role: string })[] }>('GET', '/api/people/directory');
  return answer.ok ? (answer.value?.people ?? null) : null;
};
export const directoryKey = ['studio', 'people', 'directory'] as const;
export const fetchInbox = (): Promise<Inbox> => must(call('GET', '/api/changes/inbox'));

export const createChange = (draft: { kind: ChangeKind; title?: string; reason?: string; items?: { record: string }[]; reviewers?: Person[]; scope?: DeviationScope; expires?: string }): Promise<Answer<ChangeView>> => call('POST', '/api/changes', draft);
export const saveChange = (number: string, patch: Record<string, unknown>, etag: string): Promise<Answer<ChangeView>> => call('PUT', `/api/changes/${encodeURIComponent(number)}`, patch, etag);
export const changeAction = (number: string, action: string, body: Record<string, unknown>, etag: string): Promise<Answer<ChangeView>> => call('POST', `/api/changes/${encodeURIComponent(number)}/${action}`, body, etag);
export const postJson = <T>(path: string, body: unknown): Promise<Answer<T>> => call('POST', path, body);
export const getJson = <T>(path: string): Promise<T> => must(call('GET', path));

export const STATUS_LABEL: Readonly<Record<ChangeStatus, string>> = { draft: 'Draft', review: 'In review', approved: 'Approved', released: 'Released', rejected: 'Rejected', cancelled: 'Cancelled' };
export const DISPOSITION_LABEL: Readonly<Record<Disposition, string>> = { 'use-as-is': 'Use as is', rework: 'Rework', scrap: 'Scrap', none: 'No stock affected' };

/** The status a person reads: an approved deviation is Active until it expires. */
export function statusLabel(c: Pick<ChangeSummary, 'kind' | 'status' | 'expired'>): string {
  if (c.kind === 'deviation' && c.status === 'approved') return c.expired === true ? 'Expired' : 'Active';
  return STATUS_LABEL[c.status];
}
export function statusTone(c: Pick<ChangeSummary, 'kind' | 'status' | 'expired'>): 'ok' | 'warn' | 'err' | 'neutral' | 'accent' {
  if (c.status === 'released' || (c.status === 'approved' && c.expired !== true)) return 'ok';
  if (c.status === 'review') return 'warn';
  if (c.status === 'rejected') return 'err';
  return 'neutral';
}

/** The app address of a record key (`design:<id>`, `definition:<kind>:<id>`). */
export function recordLink(record: string): { to: string; params: Record<string, string> } | undefined {
  const [type, a, b] = record.split(':');
  if (type === 'design' && a !== undefined) return { to: '/cables/$id', params: { id: a } };
  const URL_KIND: Record<string, string> = { connectors: 'connectors', components: 'components', wires: 'wires', pcbas: 'boards', mechanicals: 'hardware', kits: 'kits', bodies: 'connectors', interfaces: 'connectors', items: 'items' };
  if (type === 'definition' && a !== undefined && b !== undefined) return { to: '/library/$kind/$id', params: { kind: URL_KIND[a] ?? a, id: b } };
  return undefined;
}

/** The record key of an inventory item (`designs` → `design:<id>`, a library kind → `definition:<kind>:<id>`). */
export const inventoryRecord = (item: { kind: string; id: string }): string => (item.kind === 'designs' ? `design:${item.id}` : `definition:${item.kind}:${item.id}`);

/**
 * The active deviations that cover a batch: it is named by id or code, or one of its serials is,
 * or the deviation names no batch or serial and is about the batch's item (at its revision).
 */
export function deviationsCovering(deviations: readonly ChangeSummary[], batch: { id: string; batchCode?: string; serials: readonly string[]; item: { kind: string; id: string }; rev?: number; at: string }): ChangeSummary[] {
  const record = inventoryRecord(batch.item);
  return deviations.filter((d) => {
    if (d.kind !== 'deviation' || d.status !== 'approved' || d.expired === true) return false;
    const item = d.items[0];
    if (item === undefined || item.record !== record) return false;
    const s = d.scope ?? {};
    if (s.batches !== undefined && (s.batches.includes(batch.id) || (batch.batchCode !== undefined && s.batches.includes(batch.batchCode)))) return true;
    if (s.serials !== undefined && batch.serials.some((x) => s.serials!.includes(x))) return true;
    if (s.batches !== undefined || s.serials !== undefined) return false;
    if (s.until !== undefined && batch.at.slice(0, 10) > s.until) return false;
    return item.fromRev === undefined || batch.rev === undefined || item.fromRev === batch.rev;
  });
}
