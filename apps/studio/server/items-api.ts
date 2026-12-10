/**
 * Item types and items over every list (`specs/item-backbone.md` §7.1, work package P3):
 *
 *   GET    /api/item-types                      every type (built-ins, overlaid, then the hub's own) and its record count
 *   POST   /api/item-types                      { type } — a custom type (owner)
 *   PUT    /api/item-types/:id                  { type } — change one (If-Match); a built-in keeps only label, plural, attributes, lifecycle (owner)
 *   DELETE /api/item-types/:id                  a custom type no record uses; a built-in's row resets it (owner, If-Match)
 *   GET    /api/items?type=&lifecycle=&q=&attr.<key>=<v>|<min>..<max>&sort=&cursor=&limit=   summaries of every item of every type, filtered, sorted, paged
 *   POST   /api/items/:type                     create; GET / PUT / DELETE /api/items/:type/:id
 *   PUT    /api/items/:type/:id/lifecycle       { state, supersededBy? } (If-Match)
 *   POST   /api/items/:type/:id/files           { name, data (base64), label?, role? } — attach a file (If-Match)
 *   DELETE /api/items/:type/:id/files/:asset    detach it (If-Match; the stored file stays)
 *
 * A custom type's records live in the catalog's `items.json` (definition kind `items`); a built-in
 * type's are answered by its own routes (`/api/definitions/:kind/:id`, `/api/designs/:id`), which
 * these forward to and which remain. The types are `data/item-types.json`, a catalog document
 * written through the unit of work like every other, so both backends keep it with the catalog.
 * Revisions and structure of items are later steps (P5, P6): their routes are not answered here.
 */

import {
  LIFECYCLE_LABELS,
  isItemRef,
  isLifecycleState,
  itemSummary,
  itemTypeOf,
  itemTypeProblems,
  itemTypes,
  numberingKinds,
  withLifecycle,
  ATTRIBUTE_KINDS,
  BUILT_IN_TYPES,
  DIMENSIONS,
  UNITS,
  attributeIndexEntries,
  attributeSortValue,
  entryMatches,
  parseAttributeFilter,
  type AttributeFilter,
  type AttributeIndexEntry,
  type Db,
  type ItemFile,
  type ItemSummary,
  type ItemTypeDef,
  type PinnedItemsFile,
} from '@wirehub/model';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import type { AssetMime } from './assets.ts';
import { isDefinitionKind } from './definition-store.ts';
import { readAllDesigns } from './designs.ts';
import { hasStaged, memoised } from './storage/read-memo.ts';
import { DEFAULT_PAGE, pageAsk, pageOf } from './pagination.ts';
import { readPinnedItems } from './pinned-items.ts';
import { boardRevisionOf, withUuids } from './search.ts';
import { checkIfMatch, contentETag } from './etag.ts';
import { stripPhotoMetadata } from './image-metadata.ts';
import { sniffAttachment } from './knowledge.ts';
import type { StudioUser } from './me.ts';
import { ATTACHMENT_MIMES, MAX_ATTACHMENT_BYTES } from '../src/knowledge.ts';

export const ITEM_TYPES_PATH = 'data/item-types.json';

export const ITEM_ROUTES = [
  'GET    /api/item-types',
  'POST   /api/item-types',
  'PUT    /api/item-types/:id',
  'DELETE /api/item-types/:id',
  'GET    /api/items',
  'POST   /api/items/:type',
  'GET    /api/items/:type/:id',
  'PUT    /api/items/:type/:id',
  'DELETE /api/items/:type/:id',
  'PUT    /api/items/:type/:id/lifecycle',
  'POST   /api/items/:type/:id/files',
  'DELETE /api/items/:type/:id/files/:asset',
  'POST   /api/item-files',
] as const;

export const isItemsPath = (parts: string[]): boolean => parts[0] === 'api' && (parts[1] === 'item-types' || parts[1] === 'items' || parts[1] === 'item-files');

type Route = (request: ApiRequest, deps: WorkbenchDeps) => Promise<ApiResponse>;

const fail = (status: number, error: string, hint?: string, extra?: object): ApiResponse => ({ status, body: { error, ...(hint === undefined ? {} : { hint }), ...(extra ?? {}) } });
const notAllowed = (method: string, allowed: string[]): ApiResponse => ({ status: 405, body: { error: `${method} is not something this address accepts.`, hint: `It answers ${allowed.join(' and ')}.` }, headers: { Allow: allowed.join(', ') } });
const isOwner = (user: StudioUser | undefined): boolean => user === undefined || user.role === undefined || user.role === 'owner';
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const BUILT_IN = new Map<string, ItemTypeDef>(BUILT_IN_TYPES.map((t) => [t.id, t]));
const KEBAB = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/* ------------------------------------------------------------------ *
 * Item types
 * ------------------------------------------------------------------ */

async function localTypes(deps: WorkbenchDeps): Promise<ItemTypeDef[]> {
  const stored = await deps.docs?.read(ITEM_TYPES_PATH);
  return Array.isArray(stored) ? (stored as ItemTypeDef[]) : [];
}

/** How many records each type has, over every list. */
function recordCounts(db: Db, designs: readonly Parameters<typeof itemTypeOf>[0][]): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (type: string): void => void counts.set(type, (counts.get(type) ?? 0) + 1);
  for (const t of BUILT_IN_TYPES) {
    if (t.list === 'designs' || t.list === 'items') continue;
    const list = (db as unknown as Record<string, unknown[] | undefined>)[t.list];
    if (list !== undefined && BUILT_IN_TYPES.find((b) => b.list === t.list) === t) for (let i = 0; i < list.length; i += 1) add(t.id);
  }
  for (const d of designs) add(itemTypeOf(d));
  for (const item of db.items ?? []) add(item.type);
  return counts;
}

/** A row as stored: what an owner may say about a type, in a stable key order. */
function storedRow(body: Record<string, unknown>): ItemTypeDef {
  const id = body['id'] as string;
  const builtIn = BUILT_IN.has(id);
  const pick = (keys: readonly string[]): Record<string, unknown> => Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
  if (builtIn) return { id, ...pick(['label', 'plural', 'attributes', 'lifecycle']) } as unknown as ItemTypeDef;
  return { id, ...pick(['label', 'plural']), list: 'items', editor: 'generic', ...pick(['numbering', 'attributes', 'lifecycle', 'structure', 'files', 'src']) } as unknown as ItemTypeDef;
}

async function typesView(deps: WorkbenchDeps, local: readonly ItemTypeDef[], db?: Db): Promise<Record<string, unknown>> {
  const library = db ?? (await deps.loadDb());
  const counts = recordCounts(library, await readAllDesigns(deps.designs));
  const own = new Map(local.map((t) => [t.id, t]));
  return {
    types: itemTypes({ itemTypes: [...(library.itemTypes ?? []).filter((t) => !own.has(t.id)), ...local] }).map((t) => ({
      ...t,
      own: own.has(t.id),
      records: counts.get(t.id) ?? 0,
      etag: contentETag(own.get(t.id) ?? null),
    })),
    attributeKinds: ATTRIBUTE_KINDS,
    units: Object.fromEntries(DIMENSIONS.map((d) => [d, UNITS[d].map((u) => u.unit)])),
    numberingKinds: numberingKinds(library),
  };
}

async function handleItemTypes(method: string, id: string | undefined, rest: string[], body: unknown, deps: WorkbenchDeps, ifMatch: string | undefined, user: StudioUser | undefined): Promise<ApiResponse> {
  if (deps.docs === undefined) return fail(501, 'This hub does not keep catalog documents by path.', 'Item types are stored with the catalog.');
  if (rest.length > 0) return fail(404, 'There is nothing at that address.', ITEM_ROUTES.join('; '));
  const local = await localTypes(deps);
  if (method === 'GET') {
    // the view counts records over every list and design: kept per catalog version (`read-memo.ts`)
    const view = await memoised(deps, 'item-types', () => typesView(deps, local));
    if (id !== undefined) {
      const found = (view['types'] as { id: string }[]).find((t) => t.id === id);
      return found === undefined ? fail(404, `There is no item type '${id}'.`) : { status: 200, body: found, headers: { ETag: contentETag(local.find((t) => t.id === id) ?? null) } };
    }
    return { status: 200, body: view, headers: { ETag: contentETag(local) } };
  }
  if (!isOwner(user)) return fail(403, 'Item types are set by the hub owner.', 'Ask an owner of this hub.');
  const db = await deps.loadDb();
  const save = async (next: ItemTypeDef[], status: number, answer: ItemTypeDef | undefined): Promise<ApiResponse> => {
    if (next.length === 0) await deps.docs!.remove(ITEM_TYPES_PATH);
    else await deps.docs!.write(ITEM_TYPES_PATH, next);
    const view = await typesView(deps, next, { ...db, itemTypes: [...(db.itemTypes ?? []).filter((t) => !local.some((l) => l.id === t.id)), ...next] });
    const shown = answer === undefined ? undefined : (view['types'] as { id: string }[]).find((t) => t.id === answer.id);
    return { status, body: shown ?? view, headers: { ETag: contentETag(answer ?? next) } };
  };
  const readType = (expectId?: string): { ok: true; row: ItemTypeDef } | { ok: false; response: ApiResponse } => {
    const value = isObject(body) && isObject(body['type']) ? body['type'] : body;
    if (!isObject(value)) return { ok: false, response: fail(400, 'Send { "type": { id, label, attributes } }.') };
    const candidate = expectId === undefined ? value : { ...value, id: expectId };
    if (expectId !== undefined && value['id'] !== undefined && value['id'] !== expectId) return { ok: false, response: fail(400, `The body names type '${String(value['id'])}', not '${expectId}'.`, 'A type keeps its id; make a new type for a new id.') };
    const problems = itemTypeProblems(candidate);
    if (problems.length > 0) return { ok: false, response: fail(422, `That item type cannot be used: ${problems[0]}${problems.length > 1 ? ` (and ${problems.length - 1} more)` : ''}.`, 'Nothing was saved.', { problems }) };
    return { ok: true, row: storedRow(candidate) };
  };

  if (id === undefined) {
    if (method !== 'POST') return notAllowed(method, ['GET', 'POST']);
    const read = readType();
    if (!read.ok) return read.response;
    if (itemTypes(db).some((t) => t.id === read.row.id) || local.some((t) => t.id === read.row.id)) return fail(409, `There is already an item type '${read.row.id}'.`, 'Pick another id, or change that type.');
    return save([...local, read.row], 201, read.row);
  }
  if (!KEBAB.test(id)) return fail(400, `'${id}' is not an item type id.`);
  const known = itemTypes(db).find((t) => t.id === id) ?? local.find((t) => t.id === id);
  if (known === undefined) return fail(404, `There is no item type '${id}'.`, 'POST /api/item-types makes a new one.');
  const mine = local.find((t) => t.id === id);
  const guard = checkIfMatch(ifMatch, contentETag(mine ?? null), 'item type', id);
  if (guard !== undefined) return guard;
  if (method === 'PUT') {
    const read = readType(id);
    if (!read.ok) return read.response;
    return save(mine === undefined ? [...local, read.row] : local.map((t) => (t.id === id ? read.row : t)), 200, read.row);
  }
  if (method === 'DELETE') {
    if (mine === undefined) return fail(409, `'${known.label}' is not this hub's own type.`, BUILT_IN.has(id) ? 'A built-in type cannot be removed.' : 'It comes from an installed pack.');
    const used = recordCounts(db, []).get(id) ?? 0;
    if (!BUILT_IN.has(id) && used > 0) return fail(409, `${used} item${used === 1 ? ' is' : 's are'} of type ${known.label}.`, 'Delete or retype them first; nothing was removed.');
    return save(local.filter((t) => t.id !== id), 200, undefined);
  }
  return notAllowed(method, ['GET', 'PUT', 'DELETE']);
}

/* ------------------------------------------------------------------ *
 * Items
 * ------------------------------------------------------------------ */

/** Where a type's records are answered: a definition kind, the designs, or nowhere here. */
function homeOf(db: Db, type: string): { kind: string; def: ItemTypeDef } | { designs: true; def: ItemTypeDef } | undefined {
  const def = itemTypes(db).find((t) => t.id === type);
  if (def === undefined) return undefined;
  if (def.list === 'designs') return { designs: true, def };
  return isDefinitionKind(def.list) ? { kind: def.list, def } : undefined;
}

async function listItems(path: string, deps: WorkbenchDeps): Promise<ApiResponse> {
  const query = new URLSearchParams(path.split('?')[1] ?? '');
  // a pure function of the catalog version and the parameters it reads, so kept under exactly those
  const attrs = [...query.keys()].filter((k) => k.startsWith('attr.')).sort();
  const declared = [...['type', 'lifecycle', 'q', 'limit', 'cursor', 'sort'].map((k) => query.get(k) ?? ''), ...attrs.map((k) => `${k}=${query.getAll(k).join('\u0000')}`)];
  return memoised(deps, `items:${JSON.stringify(declared)}`, () => computeItems(query, deps));
}

/** The entity kind a summary's record is kept as (Postgres), for the attribute index. */
function entityKindOfList(list: string): string {
  if (list === 'designs') return 'design';
  if (list === 'items') return 'item';
  if (list === 'bodies') return 'body';
  return list.replace(/s$/, '');
}

async function computeItems(query: URLSearchParams, deps: WorkbenchDeps): Promise<ApiResponse> {
  const db = await deps.loadDb();
  const types = itemTypes(db);
  const wantTypes = (query.get('type') ?? '').split(',').map((t) => t.trim()).filter((t) => t !== '');
  const wantStates = (query.get('lifecycle') ?? '').split(',').map((t) => t.trim()).filter((t) => t !== '');
  const bad = wantStates.find((s) => !isLifecycleState(s));
  if (bad !== undefined) return fail(400, `'${bad}' is not a lifecycle state.`, 'One of draft, released, superseded, obsolete.');
  const words = (query.get('q') ?? '').toLowerCase().split(/\s+/).filter((w) => w !== '');
  // always paged (200 by default), through the shared helper (`pagination.ts`)
  const ask = pageAsk(query) ?? { limit: DEFAULT_PAGE, start: 0 };
  if ('error' in ask) return ask.error;
  // attribute filters: attr.<key>=<v>[,<v>] or <min>..<max>, read in the attribute's shown unit (`attribute-index.ts`)
  const scoped = wantTypes.length === 0 ? types : types.filter((t) => wantTypes.includes(t.id));
  const filters: AttributeFilter[] = [];
  for (const name of [...new Set([...query.keys()].filter((k) => k.startsWith('attr.')))].sort()) {
    const key = name.slice('attr.'.length);
    const def = scoped.flatMap((t) => t.attributes).find((a) => a.key === key);
    for (const raw of query.getAll(name)) {
      const parsed = parseAttributeFilter(key, raw, def);
      if ('error' in parsed) return fail(400, `${parsed.error}.`, 'attr.<key>=<value>[,<value>] or attr.<key>=<min>..<max> (a unit may follow a number: 10mm..2cm).');
      filters.push(parsed);
    }
  }
  const sortParam = query.get('sort') ?? '';
  const sortKey = sortParam.replace(/^-/, '');
  if (sortKey !== '' && !['label', 'partNumber', 'type', 'lifecycle'].includes(sortKey) && !sortKey.startsWith('attr.')) {
    return fail(400, `'${sortParam}' is not a sort.`, 'sort=label, partNumber, type, lifecycle or attr.<key>; a leading - sorts descending.');
  }
  type Row = ItemSummary & { typeLabel: string; entry: string; attrs: AttributeIndexEntry[] };
  const out: Row[] = [];
  const label = (id: string): string => types.find((t) => t.id === id)?.label ?? id;
  const push = (list: string, type: string, record: Parameters<typeof itemSummary>[1] & { attributes?: unknown }): void => {
    if (wantTypes.length > 0 && !wantTypes.includes(type)) return;
    const summary = itemSummary(type, record);
    if (wantStates.length > 0 && !wantStates.includes(summary.lifecycle)) return;
    if (words.length > 0) {
      const hay = `${summary.id} ${summary.label} ${summary.partNumber ?? ''}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return;
    }
    out.push({ ...summary, typeLabel: label(type), entry: `${entityKindOfList(list)}\u0000${summary.id}`, attrs: attributeIndexEntries(record.attributes) });
  };
  const seenLists = new Set<string>();
  for (const t of BUILT_IN_TYPES) {
    if (seenLists.has(t.list) || t.list === 'designs' || t.list === 'items') continue;
    seenLists.add(t.list);
    for (const r of ((db as unknown as Record<string, Parameters<typeof itemSummary>[1][] | undefined>)[t.list] ?? [])) push(t.list, t.id, r);
  }
  if (wantTypes.length === 0 || wantTypes.some((t) => t === 'cable' || t === 'subassembly' || !BUILT_IN.has(t))) {
    for (const d of await readAllDesigns(deps.designs)) push('designs', itemTypeOf(d), { ...d, label: d.label ?? d.id });
  }
  for (const item of db.items ?? []) push('items', item.type, item);
  // the filter: the backend's index while it is current (nothing staged), else the records themselves
  let rows = out;
  if (filters.length > 0) {
    const indexed = deps.itemAttrs !== undefined && !hasStaged(deps) ? await deps.itemAttrs.match(filters) : undefined;
    rows = indexed === undefined ? out.filter((r) => filters.every((f) => entryMatches(r.attrs, f))) : out.filter((r) => indexed.has(r.entry));
  }
  if (sortKey !== '') {
    const dir = sortParam.startsWith('-') ? -1 : 1;
    const valueOf = (r: Row): string | number | undefined =>
      sortKey.startsWith('attr.') ? attributeSortValue(r.attrs, sortKey.slice('attr.'.length)) : sortKey === 'type' ? r.typeLabel.toLowerCase() : (r[sortKey as 'label' | 'partNumber' | 'lifecycle'] ?? undefined)?.toString().toLowerCase();
    const keyed = rows.map((r, i) => ({ r, i, v: valueOf(r) }));
    keyed.sort((a, b) => {
      // a record without the value sorts last, either way; ties keep the list order
      if (a.v === undefined || b.v === undefined) return a.v === b.v ? a.i - b.i : a.v === undefined ? 1 : -1;
      const c = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v) < String(b.v) ? -1 : String(a.v) > String(b.v) ? 1 : 0;
      return c === 0 ? a.i - b.i : c * dir;
    });
    rows = keyed.map((k) => k.r);
  }
  const { page: rowsOfPage, total, cursor } = pageOf(rows, ask);
  // additive: the stable entity uuid (Postgres) and a board record's item and revision
  const boards = new Map<string, PinnedItemsFile | undefined>();
  for (const list of ['pcbas', 'mechanicals'] as const) if (rowsOfPage.some((r) => r.entry.startsWith(`${entityKindOfList(list)}\u0000`))) boards.set(entityKindOfList(list), await readPinnedItems(deps.docs, list));
  const withIds = await withUuids(rowsOfPage, deps, (r) => r.entry.split('\u0000')[0]);
  const page = withIds.map(({ entry, attrs: _a, ...summary }) => {
    const board = boards.size === 0 ? undefined : boardRevisionOf(boards.get(entry.split('\u0000')[0] ?? ''), summary.id);
    return board === undefined ? summary : { ...summary, boardItem: board };
  });
  return { status: 200, body: { items: page, total, ...(cursor === undefined ? {} : { cursor }) }, headers: { ETag: contentETag(page) } };
}

/** The definition route a type's record is answered by, as a request through the router. */
function forward(request: ApiRequest, path: string, method: string, body?: unknown): ApiRequest {
  return { ...request, method, path, ...(body === undefined ? { body: undefined } : { body }) };
}

/** Store an uploaded file (`{ name, data (base64), label?, role? }`) as an asset: the file entry to attach, or the refusal. */
async function storeUpload(body: unknown, deps: WorkbenchDeps, defaultRole: string, of: string | undefined): Promise<{ file: ItemFile } | { response: ApiResponse }> {
  const refuse = (status: number, error: string, hint?: string): { response: ApiResponse } => ({ response: fail(status, error, hint) });
  if (deps.assets === undefined) return refuse(501, 'This hub does not keep uploaded files.');
  const input = isObject(body) ? body : {};
  const name = typeof input['name'] === 'string' ? input['name'].trim().replace(/[\\/]/g, '_').slice(0, 200) : '';
  if (name === '' || typeof input['data'] !== 'string') return refuse(400, 'Send { name, data } with the file as base64.');
  const role = typeof input['role'] === 'string' && input['role'] !== '' ? input['role'] : defaultRole;
  if (!KEBAB.test(role)) return refuse(400, `'${role}' is not a file role.`, 'A role is kebab-case: drawing, datasheet, firmware.');
  const sent = Buffer.from(input['data'].replace(/^data:[^,]*,/, ''), 'base64');
  if (sent.length === 0) return refuse(400, 'The file is empty.');
  if (sent.length > MAX_ATTACHMENT_BYTES) return refuse(413, `The file is larger than ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB.`);
  const mime = sniffAttachment(sent);
  if (!(ATTACHMENT_MIMES as readonly string[]).includes(mime)) return refuse(415, 'That kind of file cannot be attached.');
  const stripped = stripPhotoMetadata(sent, mime, MAX_ATTACHMENT_BYTES);
  if (stripped !== undefined && !stripped.ok) return refuse(422, stripped.reason, 'Photos are stored without their location and camera data; this one could not be read to remove it.');
  const bytes = stripped === undefined ? sent : stripped.bytes;
  const label = typeof input['label'] === 'string' && input['label'].trim() !== '' ? input['label'].trim().slice(0, 200) : name.replace(/\.[A-Za-z0-9]+$/, '');
  const stored = await deps.assets.put(bytes, mime as AssetMime, name, `${label} (${role})${of === undefined ? '' : ` of ${of}`}, uploaded.`);
  return { file: { asset: stored.id, label, role } };
}

async function handleItems(request: ApiRequest, parts: string[], deps: WorkbenchDeps, route: Route): Promise<ApiResponse> {
  const method = request.method.toUpperCase();
  const [, , type, id, action, asset, ...more] = parts;
  if (type === undefined) return method === 'GET' ? listItems(request.path, deps) : notAllowed(method, ['GET']);
  if (more.length > 0) return fail(404, 'There is nothing at that address.', ITEM_ROUTES.join('; '));
  const db = await deps.loadDb();
  const home = homeOf(db, type);
  if (home === undefined) {
    if (!itemTypes(db).some((t) => t.id === type)) return fail(404, `There is no item type '${type}'.`, 'GET /api/item-types lists them.');
    return fail(409, `${type} records are edited on their own pages.`, 'Products and devices keep their own routes.');
  }
  const base = 'designs' in home ? '/api/designs' : `/api/definitions/${home.kind}`;
  const generic = !('designs' in home) && home.kind === 'items';
  if (id === undefined) {
    if (method !== 'POST') return notAllowed(method, ['POST']);
    if ('designs' in home) return route(forward(request, '/api/designs', 'POST', request.body), deps);
    const record = isObject(request.body) ? (generic ? { ...request.body, type } : request.body) : request.body;
    return route(forward(request, base, 'POST', record), deps);
  }
  const at = `${base}/${encodeURIComponent(id)}`;
  if (action === undefined) {
    if (method === 'GET') return route(forward(request, at, method), deps);
    // a delete is confirmed by the record's own id in the body (`{ confirm }`)
    if (method === 'DELETE') return route(forward(request, at, method, request.body), deps);
    if (method === 'PUT') {
      if (generic && isObject(request.body) && request.body['type'] !== undefined && request.body['type'] !== type) return fail(400, `That record is of type '${String(request.body['type'])}', not '${type}'.`);
      return route(forward(request, at, 'PUT', generic && isObject(request.body) ? { ...request.body, type } : request.body), deps);
    }
    return notAllowed(method, ['GET', 'PUT', 'DELETE']);
  }
  if ('designs' in home) return fail(409, 'A design changes its lifecycle and files in the design editor.', `Use ${at}.`);
  const current = await route(forward(request, at, 'GET'), deps);
  if (current.status !== 200 || !isObject(current.body)) return current;
  if (generic && current.body['type'] !== type) return fail(404, `There is no ${home.def.label} '${id}'.`);
  const put = (next: Record<string, unknown>): Promise<ApiResponse> => route(forward(request, at, 'PUT', next), deps);

  if (action === 'lifecycle' && asset === undefined) {
    if (method !== 'PUT') return notAllowed(method, ['PUT']);
    const input = isObject(request.body) ? request.body : {};
    const state = input['state'];
    if (!isLifecycleState(state)) return fail(400, 'Send { "state": "draft" | "released" | "superseded" | "obsolete" }.');
    if (home.def.lifecycle !== undefined && !home.def.lifecycle.includes(state)) return fail(422, `${home.def.label} records are never ${LIFECYCLE_LABELS[state]}.`, `The type allows ${home.def.lifecycle.map((s) => LIFECYCLE_LABELS[s]).join(', ')}.`);
    const by = input['supersededBy'];
    if (by !== undefined && !isItemRef(by)) return fail(400, 'supersededBy names an item as { type, id }.');
    return put(withLifecycle(current.body, state, by as never));
  }
  if (action === 'files') {
    const files = (Array.isArray(current.body['files']) ? current.body['files'] : []) as ItemFile[];
    if (asset !== undefined) {
      if (method !== 'DELETE') return notAllowed(method, ['DELETE']);
      if (!files.some((f) => f.asset === asset)) return fail(404, 'That file is not attached to this record.');
      const left = files.filter((f) => f.asset !== asset);
      const { files: _drop, ...rest } = current.body;
      return put(left.length === 0 ? rest : { ...rest, files: left });
    }
    if (method !== 'POST') return notAllowed(method, ['POST']);
    const up = await storeUpload(request.body, deps, home.def.files?.role ?? 'datasheet', String(current.body['label'] ?? id));
    if ('response' in up) return up.response;
    const stored = { id: up.file.asset };
    const { label, role } = up.file;
    if (files.some((f) => f.asset === stored.id)) return fail(409, 'That file is already attached.', 'The same bytes are stored once.');
    const response = await put({ ...current.body, files: [...files, { asset: stored.id, label, role }] });
    return response.status < 400 ? { ...response, status: 201 } : response;
  }
  return fail(404, 'There is nothing at that address.', 'Revisions and structure of items come with a later step.');
}

export async function handleItemsRequest(request: ApiRequest, parts: string[], deps: WorkbenchDeps, route: Route): Promise<ApiResponse> {
  const method = request.method.toUpperCase();
  const ifMatch = request.headers?.['if-match'];
  if (parts[1] === 'item-files') {
    // a file stored for an item a form is about to save (the editor then saves the record with it)
    if (parts.length !== 2) return fail(404, 'There is nothing at that address.');
    if (method !== 'POST') return notAllowed(method, ['POST']);
    const up = await storeUpload(request.body, deps, 'datasheet', undefined);
    return 'response' in up ? up.response : { status: 201, body: up.file };
  }
  if (parts[1] === 'item-types') return handleItemTypes(method, parts[2], parts.slice(3), request.body, deps, ifMatch, request.user ?? deps.localUser);
  return handleItems(request, parts, deps, route);
}
