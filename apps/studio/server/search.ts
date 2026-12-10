/**
 * `GET /api/search?q=&type=&lifecycle=&limit=&cursor=`: every item that answers to a query, best
 * first — designs, library records of every type, custom items and assemblies, product families,
 * change orders and deviations, notes. A record answers by part number (a family PN `CBL-00012-3X`
 * finds its lengths), name, id, maker part numbers, customers' numbers, aliases, tags and attribute
 * values; the rank puts its own part number first: exactly, then as a prefix, then inside it, then
 * its name or id, then the other numbers and words (exactly before inside).
 *
 * On Postgres the records come from the database's own indexes (`pg/search.ts`: trigram on names
 * and ids, the `item_attr` rows for attribute values), so neither the caller nor this process reads
 * whole lists; the rank is computed here over what matched. It reads the committed catalog. On the
 * file backend it answers 501 and the app filters what it already holds (the palette, MCP).
 */

import { BUILT_IN_TYPES, attributeIndexEntries, isLifecycleState, itemSummary, itemTypeOf, itemTypes, makersOf, pinnedKey, type ItemSummary, type PinnedItemsFile, type PinnedList } from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import { KNOWLEDGE_INDEX_PATH } from './knowledge.ts';
import { pageAsk, pageOf } from './pagination.ts';
import { readPinnedItems } from './pinned-items.ts';
import { normalizePn, pnMatches } from '../src/pn-search.ts';

/** A record the backend found for a query (`kind` its storage kind, `body` its JSON). */
export interface SearchCandidate {
  kind: string;
  slug: string;
  body: string;
  /** the record's entity uuid: stable across a rename (the slug is not) */
  uuid?: string;
}

/** A record by storage kind and slug, and optionally one of its saved revisions. */
export interface EntityRef {
  kind: string;
  slug: string;
  rev?: number;
}

/** `kind/slug` (and `@rev` when asked) → the stable uuids the backend keeps for it. */
export const entityRefKey = (r: EntityRef): string => `${r.kind}/${r.slug}${r.rev === undefined ? '' : `@${r.rev}`}`;

/** What the backend searches with its indexes (Postgres: `pg/search.ts`). */
export interface SearchIndex {
  /** records of these storage kinds whose own fields contain any of the patterns (case ignored) */
  records(patterns: readonly string[], kinds: readonly string[]): Promise<SearchCandidate[]>;
  /** change orders and deviations whose number or title contains any of the patterns */
  changes(patterns: readonly string[]): Promise<{ number: string; title: string; kind: string; status: string }[]>;
  /** the entity uuid (and the saved revision's uuid, for a ref with `rev`) of each ref it has, keyed by `entityRefKey` */
  ids?(refs: readonly EntityRef[]): Promise<Map<string, { uuid: string; revUuid?: string }>>;
}

/** A list name (`pcbas`, `bodies`, `designs`) or a webhook subject kind (`design`) → its storage kind (`pcba`). */
export function storageKindOf(list: string): string | undefined {
  if (list === 'design' || list === 'designs') return 'design';
  if (list === 'items') return 'item';
  const found = Object.entries(RECORD_KINDS).find(([, k]) => k.list === list);
  return found?.[0];
}

/** Each summary with its entity `uuid` added, where the backend keeps one (additive; ids stay as they are). */
export async function withUuids<T extends { type: string; id: string }>(rows: readonly T[], deps: WorkbenchDeps, kindOf: (row: T) => string | undefined): Promise<(T & { uuid?: string })[]> {
  const index = deps.search;
  if (index?.ids === undefined || rows.length === 0) return [...rows];
  const refs = rows.flatMap((r) => {
    const kind = kindOf(r);
    return kind === undefined ? [] : [{ kind, slug: r.id }];
  });
  const found = await index.ids(refs).catch(() => new Map<string, { uuid: string }>());
  return rows.map((r) => {
    const kind = kindOf(r);
    const hit = kind === undefined ? undefined : found.get(entityRefKey({ kind, slug: r.id }));
    return hit === undefined ? r : { ...r, uuid: hit.uuid };
  });
}

export type SearchMatch = 'partNumber' | 'label' | 'id' | 'maker' | 'customer' | 'alias' | 'tag' | 'attribute' | 'title' | 'number' | 'text';

/** A board (or revised mechanical) record's place in its item, once the hub has regrouped them. */
export interface BoardItemRef {
  /** the item's id (`GET /api/pinned/:list/:id`) */
  id: string;
  partNumber: string;
  /** the revision's label (`Rev6`, `Rev6.1`) */
  revision: string;
  released: boolean;
  fabricated: boolean;
  /** the build this record is (its variant), when the revision has more than one */
  variant?: string;
}

export function boardRevisionOf(file: PinnedItemsFile | undefined, key: string): BoardItemRef | undefined {
  const found = pinnedKey(file, key);
  if (found === undefined) return undefined;
  const { item, revision, variant } = found;
  return { id: item.id, partNumber: item.partNumber, revision: revision.sourceLabel, released: revision.release !== undefined, fabricated: revision.fabricated !== undefined, ...(revision.variants.length > 1 ? { variant: variant.label } : {}) };
}

export interface SearchResult extends ItemSummary {
  /** the record's stable entity uuid (Postgres), unchanged by a rename */
  uuid?: string;
  /** a board or revised mechanical record: its item and revision */
  boardItem?: BoardItemRef;
  typeLabel: string;
  match: SearchMatch;
  /** where to fetch it (the stable prefix) */
  api: string;
  /** where a person opens it */
  ui?: string;
}

/** What one record offers the search. */
export interface Searchable {
  id: string;
  label: string;
  pn?: string;
  others: { field: SearchMatch; value: string }[];
}

/**
 * How well `s` answers `query`, best first (0 …), and which field did; undefined when it does
 * not. 0 its own part number, id or name exactly; 1 its part number starts with the query; 2 the
 * part number holds it (or is of its family); 3 its name or id holds it; 4 another number or word
 * is it exactly; 5 one holds it.
 */
export function searchRank(query: string, s: Searchable): { rank: number; match: SearchMatch } | undefined {
  const q = query.trim().toLowerCase();
  if (q === '') return undefined;
  const nq = normalizePn(q);
  const pn = s.pn === undefined ? '' : normalizePn(s.pn);
  if (pn !== '' && pn === nq) return { rank: 0, match: 'partNumber' };
  if (s.id.toLowerCase() === q) return { rank: 0, match: 'id' };
  if (s.label.toLowerCase() === q) return { rank: 0, match: 'label' };
  if (pn !== '' && pn.startsWith(nq)) return { rank: 1, match: 'partNumber' };
  if (pn !== '' && pnMatches(q, pn)) return { rank: 2, match: 'partNumber' };
  if (s.label.toLowerCase().includes(q)) return { rank: 3, match: 'label' };
  if (s.id.toLowerCase().includes(q)) return { rank: 3, match: 'id' };
  const exact = s.others.find((o) => o.value.toLowerCase() === q || normalizePn(o.value) === nq);
  if (exact !== undefined) return { rank: 4, match: exact.field };
  const inside = s.others.find((o) => o.value.toLowerCase().includes(q));
  return inside === undefined ? undefined : { rank: 5, match: inside.field };
}

/**
 * The patterns a backend matches with (each `%…%`, LIKE escapes applied): the query, and the stem
 * of a part-number family (`CBL-00012-3X` → `CBL-00012-3`, `CBL-00012-35` → `CBL-00012-3`), so
 * `pnMatches` sees every record it might accept.
 */
export function searchPatterns(query: string): string[] {
  const q = query.trim();
  const stems = new Set([q]);
  const family = /^(.+-[0-9]?)X+$/i.exec(q);
  if (family?.[1] !== undefined) stems.add(family[1]);
  if (/^.+-[0-9]?[0-9]$/.test(q)) stems.add(q.slice(0, -1));
  return [...stems].filter((s) => s !== '').map((s) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map(text).filter((t): t is string => t !== undefined) : []);

/** A stored record's search fields. */
export function searchableOf(record: Record<string, unknown>, pn: string | undefined): Searchable {
  const others: Searchable['others'] = [];
  for (const m of makersOf(record as Parameters<typeof makersOf>[0])) if (m.mpn.trim() !== '') others.push({ field: 'maker', value: m.mpn });
  for (const c of Array.isArray(record['customerNumbers']) ? (record['customerNumbers'] as { number?: unknown }[]) : []) {
    const n = text(c?.number);
    if (n !== undefined) others.push({ field: 'customer', value: n });
  }
  for (const a of texts(record['aliases'])) others.push({ field: 'alias', value: a });
  for (const t of texts(record['tags'])) others.push({ field: 'tag', value: t });
  for (const e of attributeIndexEntries(record['attributes'])) if (e.text !== undefined) others.push({ field: 'attribute', value: e.text });
  return { id: String(record['id'] ?? ''), label: text(record['label']) ?? String(record['id'] ?? ''), ...(pn === undefined ? {} : { pn }), others };
}

/** The storage kinds whose records are items, and their item type when the kind alone says it. */
const RECORD_KINDS: Readonly<Record<string, { list: string; type?: string }>> = Object.fromEntries([
  ['design', { list: 'designs' }],
  ['item', { list: 'items' }],
  ...BUILT_IN_TYPES.filter((t) => t.list !== 'designs' && t.list !== 'items').map((t) => [t.list === 'bodies' ? 'body' : t.list.replace(/s$/, ''), { list: t.list, type: t.id }]),
]);

const enc = encodeURIComponent;
const fail = (status: number, error: string, hint: string): ApiResponse => ({ status, body: { error, hint } });

export async function handleSearchRequest(request: ApiRequest, deps: WorkbenchDeps): Promise<ApiResponse> {
  const query = new URLSearchParams(request.path.split('?')[1] ?? '');
  const q = (query.get('q') ?? '').trim();
  if (q === '') return fail(400, 'Send the words to look for as ?q=.', 'A part number, a name, a maker or customer number, an alias, a tag or an attribute value.');
  if (q.length > 200) return fail(400, 'That query is longer than 200 characters.', 'Search for a part of it.');
  const index = deps.search;
  if (index === undefined) return fail(501, 'This hub searches in the page.', 'Server search runs on the Postgres backend; GET /api/items?q= filters every item here.');
  const wantTypes = (query.get('type') ?? '').split(',').map((t) => t.trim()).filter((t) => t !== '');
  const wantStates = (query.get('lifecycle') ?? '').split(',').map((t) => t.trim()).filter((t) => t !== '');
  const bad = wantStates.find((s) => !isLifecycleState(s));
  if (bad !== undefined) return fail(400, `'${bad}' is not a lifecycle state.`, 'One of draft, released, superseded, obsolete.');
  const ask = pageAsk(query, 50) ?? { limit: 50, start: 0 };
  if ('error' in ask) return ask.error;

  const db = await deps.loadDb();
  const types = itemTypes(db);
  const labelOf = (type: string): string => types.find((t) => t.id === type)?.label ?? type;
  const wanted = (type: string): boolean => wantTypes.length === 0 || wantTypes.includes(type);
  const patterns = searchPatterns(q);
  // boards and revised mechanical parts regrouped into items (pinned-items.ts): each record's item and revision
  const pinned = new Map<string, Promise<PinnedItemsFile | undefined>>();
  const pinnedOf = (list: string): Promise<PinnedItemsFile | undefined> => {
    if (!pinned.has(list)) pinned.set(list, readPinnedItems(deps.docs, list as PinnedList).catch(() => undefined));
    return pinned.get(list)!;
  };
  const found: (SearchResult & { rank: number })[] = [];
  const add = (summary: ItemSummary, s: Searchable, api: string, ui?: string): void => {
    if (!wanted(summary.type)) return;
    if (wantStates.length > 0 && !wantStates.includes(summary.lifecycle)) return;
    const ranked = searchRank(q, s);
    if (ranked === undefined) return;
    found.push({ ...summary, typeLabel: labelOf(summary.type), match: ranked.match, rank: ranked.rank, api, ...(ui === undefined ? {} : { ui }) });
  };

  // records: designs, library records of every kind, custom items and assemblies
  const kinds = Object.entries(RECORD_KINDS)
    .filter(([, k]) => wantTypes.length === 0 || k.type === undefined || wantTypes.includes(k.type))
    .map(([kind]) => kind);
  for (const c of await index.records(patterns, kinds)) {
    const home = RECORD_KINDS[c.kind];
    if (home === undefined) continue;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(c.body) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = home.type ?? (c.kind === 'design' ? itemTypeOf(record as Parameters<typeof itemTypeOf>[0]) : String(record['type'] ?? 'item'));
    const id = String(record['id'] ?? c.slug);
    const summary = itemSummary(type, { ...(record as unknown as Parameters<typeof itemSummary>[1]), id, label: text(record['label']) ?? id });
    const pn = c.kind === 'pcba' ? text(record['partNumber']) : summary.partNumber;
    const board = c.kind === 'pcba' || c.kind === 'mechanical' ? boardRevisionOf(await pinnedOf(home.list), id) : undefined;
    add({ ...summary, ...(c.uuid === undefined ? {} : { uuid: c.uuid }), ...(board === undefined ? {} : { boardItem: board }) }, searchableOf(record, pn), `/api/v1/items/${enc(type)}/${enc(id)}`, c.kind === 'design' ? `/cables/${enc(id)}` : `/library/${home.list}/${enc(id)}`);
  }
  // product families (a catalog document, held in memory with the library)
  if (wanted('product')) {
    for (const p of db.products ?? []) {
      const record = p as unknown as Record<string, unknown>;
      const summary = itemSummary('product', { ...(record as unknown as Parameters<typeof itemSummary>[1]), label: p.label });
      add(summary, searchableOf(record, summary.partNumber), `/api/v1/products/${enc(p.id)}`, `/products/${enc(p.id)}`);
    }
  }
  // change orders and deviations: number and title
  if (wanted('change')) {
    for (const c of await index.changes(patterns)) {
      const s: Searchable = { id: c.number, label: c.title, pn: c.number, others: [] };
      const ranked = searchRank(q, s);
      if (ranked === undefined) continue;
      found.push({ type: 'change', id: c.number, label: c.title, partNumber: c.number, lifecycle: c.status === 'released' ? 'released' : 'draft', changed: false, typeLabel: c.kind === 'deviation' ? 'Deviation' : 'Change order', match: ranked.match === 'partNumber' ? 'number' : 'title', rank: ranked.rank, api: `/api/v1/changes/${enc(c.number)}`, ui: `/changes/${enc(c.number)}` });
    }
  }
  // notes and decisions: title, text and tags (the knowledge index)
  if (wanted('note') && wantStates.length === 0) {
    const notes = ((await deps.docs?.read(KNOWLEDGE_INDEX_PATH)) as { notes?: { id: string; title: string; text?: string; tags?: string[] }[] } | undefined)?.notes ?? [];
    for (const n of notes) {
      const ranked = searchRank(q, { id: n.id, label: n.title, others: [...(n.tags ?? []).map((t) => ({ field: 'tag' as const, value: t })), { field: 'text', value: n.text ?? '' }] });
      if (ranked === undefined) continue;
      found.push({ type: 'note', id: n.id, label: n.title, lifecycle: 'draft', changed: false, typeLabel: 'Note', match: ranked.match === 'label' ? 'title' : ranked.match, rank: ranked.rank, api: `/api/v1/knowledge/notes/${enc(n.id)}` });
    }
  }
  found.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
  const { page, total, cursor } = pageOf(found, ask);
  return { status: 200, body: { query: q, results: page.map(({ rank: _rank, ...r }) => r), total, ...(cursor === undefined ? {} : { cursor }) } };
}

