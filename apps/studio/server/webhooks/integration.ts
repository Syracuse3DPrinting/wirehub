/**
 * What an outside business system needs on top of a handler's events (`docs/integration.md`), added
 * once the change set has committed and before the webhooks go out:
 *
 * - every event about an item names the item's `type` and `partNumber`, and a revision's
 *   `revLabel`, in its subject, so a receiver keys its records by `type/id` and shows the number
 *   without a second request;
 * - a released revision of an item with a structure (a design, a kit, a board, an assembly) also
 *   raises `structure.changed` when its lines differ from the previously released revision's (or it
 *   is the item's first release), with the counts and a compare link.
 *
 * Reads go through the router (`route`) against the committed catalog; a read that fails leaves the
 * event as the handler made it, and never fails the request.
 */

import { BUILT_IN_TYPES, itemTypeOf, type Db } from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from '../api.ts';
import { readPinnedItems } from '../pinned-items.ts';
import { boardRevisionOf, entityRefKey, storageKindOf } from '../search.ts';
import type { DomainEvent, EventSubject } from './events.ts';

type Route = (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>;

const LIBRARY_TYPES = new Map<string, string>(BUILT_IN_TYPES.filter((t) => t.list !== 'designs' && t.list !== 'items').map((t) => [t.list, t.id]));
/** library kinds whose revisions carry structure lines (`structure.ts` compare) */
const STRUCTURED_KINDS = new Set(['kits', 'pcbas', 'items']);
const enc = encodeURIComponent;
const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);

async function itemOf(subject: EventSubject, deps: WorkbenchDeps, db: () => Promise<Db>): Promise<{ type: string; partNumber?: string } | undefined> {
  if (subject.kind === 'design') {
    const design = await deps.designs.read(subject.id as never);
    if (design === undefined) return undefined;
    const pn = text(design.productRef);
    return { type: itemTypeOf(design), ...(pn === undefined ? {} : { partNumber: pn }) };
  }
  const builtIn = LIBRARY_TYPES.get(subject.kind);
  if (builtIn === undefined && subject.kind !== 'items') return undefined;
  const list = (await db()) as unknown as Record<string, { id: string; type?: string; partNumber?: string; sku?: string }[] | undefined>;
  const record = list[subject.kind]?.find((r) => r.id === subject.id);
  if (record === undefined) return builtIn === undefined ? undefined : { type: builtIn };
  const pn = text(record.partNumber) ?? text(record.sku);
  return { type: builtIn ?? record.type ?? 'item', ...(pn === undefined ? {} : { partNumber: pn }) };
}

/** The released revision before `rev`, from the item's revision list; null when there is none. */
async function previousRelease(subject: EventSubject & { rev: number }, deps: WorkbenchDeps, route: Route): Promise<number | null | undefined> {
  const path = subject.kind === 'design' ? `/api/designs/${enc(subject.id)}/versions` : `/api/revisions/${enc(subject.kind)}/${enc(subject.id)}`;
  const answer = await route({ method: 'GET', path }, deps);
  if (answer.status !== 200) return undefined;
  const revisions = ((answer.body as { revisions?: { rev?: unknown; released?: unknown; state?: unknown }[] } | null)?.revisions ?? []).filter(
    (r) => typeof r.rev === 'number' && r.rev < subject.rev && (r.released === true || r.state === 'released' || r.state === 'superseded'),
  );
  const revs = revisions.map((r) => r.rev as number);
  return revs.length === 0 ? null : Math.max(...revs);
}

async function structureEvent(event: DomainEvent, deps: WorkbenchDeps, route: Route): Promise<DomainEvent | undefined> {
  const { subject } = event;
  if (subject.rev === undefined || subject.type === undefined) return undefined;
  if (subject.kind !== 'design' && !STRUCTURED_KINDS.has(subject.kind)) return undefined;
  const rev = subject.rev;
  const previous = await previousRelease({ ...subject, rev }, deps, route);
  if (previous === undefined) return undefined;
  const at = `/api/structure/${enc(subject.type)}/${enc(subject.id)}`;
  if (previous === null) {
    // the first release: the whole structure is new to a receiver
    const lines = await route({ method: 'GET', path: `${at}?rev=${rev}&levels=1` }, deps);
    const rows = (lines.body as { rows?: unknown[] } | null)?.rows;
    if (lines.status !== 200 || !Array.isArray(rows) || rows.length === 0) return undefined;
    return { type: 'structure.changed', subject, summary: { rev, ...(subject.revLabel === undefined ? {} : { label: subject.revLabel }), previousRev: null, first: true, lines: rows.length } };
  }
  const compared = await route({ method: 'GET', path: `${at}/compare?a=${previous}&b=${rev}` }, deps);
  const changes = (compared.body as { changes?: { kind?: string }[] } | null)?.changes;
  if (compared.status !== 200 || !Array.isArray(changes) || changes.length === 0) return undefined;
  const count = (kind: string): number => changes.filter((c) => c.kind === kind).length;
  return { type: 'structure.changed', subject, summary: { rev, ...(subject.revLabel === undefined ? {} : { label: subject.revLabel }), previousRev: previous, added: count('added'), removed: count('removed'), changed: count('changed') } };
}

/**
 * An item event's stable ids (additive): the entity `uuid` (and `revUuid` for a saved revision)
 * where the storage keeps them, and a board record's item and revision once regrouped.
 */
async function withIds(event: DomainEvent, deps: WorkbenchDeps): Promise<DomainEvent> {
  const { subject } = event;
  if (subject.type === undefined) return event;
  const kind = storageKindOf(subject.kind);
  let next = subject;
  if (kind !== undefined && subject.uuid === undefined && deps.search?.ids !== undefined) {
    const ref = { kind, slug: subject.id, ...(subject.rev === undefined ? {} : { rev: subject.rev }) };
    const found = (await deps.search.ids([ref])).get(entityRefKey(ref));
    if (found !== undefined) next = { ...next, uuid: found.uuid, ...(found.revUuid === undefined ? {} : { revUuid: found.revUuid }) };
  }
  if ((subject.kind === 'pcbas' || subject.kind === 'mechanicals') && subject.boardItem === undefined) {
    const board = boardRevisionOf(await readPinnedItems(deps.docs, subject.kind), subject.id);
    if (board !== undefined) next = { ...next, boardItem: board };
  }
  return next === subject ? event : { ...event, subject: next };
}

/** The events with their items named, plus `structure.changed` for each structured release. */
export async function integrationEvents(events: readonly DomainEvent[], deps: WorkbenchDeps, route: Route): Promise<DomainEvent[]> {
  let loaded: Promise<Db> | undefined;
  const db = (): Promise<Db> => (loaded ??= Promise.resolve(deps.loadDb()));
  const out: DomainEvent[] = [];
  for (const event of events) {
    let next = event;
    try {
      if (event.subject.type === undefined && (event.subject.kind === 'design' || LIBRARY_TYPES.has(event.subject.kind) || event.subject.kind === 'items')) {
        const item = await itemOf(event.subject, deps, db);
        if (item !== undefined) next = { ...event, subject: { ...event.subject, ...item } };
      }
      const label = text(event.summary?.['label']);
      if (next.subject.rev !== undefined && label !== undefined && next.subject.revLabel === undefined) next = { ...next, subject: { ...next.subject, revLabel: label } };
      next = await withIds(next, deps);
      out.push(next);
      if (next.type === 'version.released') {
        const structure = await structureEvent(next, deps, route);
        if (structure !== undefined) out.push(structure);
      }
    } catch (error) {
      console.error(`webhooks: ${event.type} for ${event.subject.kind}/${event.subject.id} was sent without its item details`, error);
      out.push(next);
    }
  }
  return out;
}
