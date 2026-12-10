/**
 * The studio's `DefinitionsAdapter`: the workbench's definition endpoints, over
 * `fetch`.
 *
 * The sibling of `persistence.browser.ts`, and for the same reason: the editor
 * is handed an adapter and never learns where the parts library is kept, so the
 * same Library view sits inside a host app later with a different adapter and no
 * change at all.
 *
 * Nothing here throws. A validator refusal, a definition something else is
 * still using, a dev server that is not running — each comes back as a sentence
 * and a next step, because that is what the screen has to show.
 */

import { toast } from 'sonner';
import { findingsOf, withFindings } from './save-findings.ts';
import type {
  DefinitionKind,
  DefinitionList,
  DefinitionRecord,
  DefinitionUsage,
  DefinitionsAdapter,
  Outcome,
} from '@wirehub/editor-react';
import type { Db, Issue } from '@wirehub/model';

interface ApiError {
  error?: string;
  hint?: string;
  issues?: Issue[];
}

function unreachable<T>(_error: unknown): Outcome<T> {
  return {
    ok: false,
    message: 'WireHub could not reach the server.',
    hint: 'Try again when your connection to the hub is restored.',
  };
}

export async function request<T>(
  input: string,
  init: { method: string; body?: unknown; headers?: Record<string, string> } = { method: 'GET' },
  onResponse?: (response: Response) => void,
): Promise<Outcome<T>> {
  let response: Response;
  try {
    response = await fetch(input, {
      method: init.method,
      ...(init.body === undefined
        ? { ...(init.headers === undefined ? {} : { headers: init.headers }) }
        : {
            headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
            body: JSON.stringify(init.body),
          }),
    });
  } catch (error) {
    return unreachable(error);
  }
  onResponse?.(response);

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    return response.ok
      ? unreachable(error)
      : {
          ok: false,
          message: 'The server answered with something WireHub could not read.',
          hint: `Try again, or contact your hub administrator. (HTTP ${response.status})`,
        };
  }

  if (response.ok) return { ok: true, value: payload as T };

  const body = (payload ?? {}) as ApiError;
  return {
    ok: false,
    message: body.error ?? `The server refused that (HTTP ${response.status}).`,
    ...(body.hint === undefined ? {} : { hint: body.hint }),
    ...(body.issues === undefined ? {} : { issues: body.issues }),
  };
}

/** An id is a path segment here, so it is encoded — the API refuses it anyway. */
function definitionUrl(base: string, kind: DefinitionKind, id?: string, action?: string): string {
  const path = `${base}/definitions/${kind}`;
  if (id === undefined) return path;
  const withId = `${path}/${encodeURIComponent(id)}`;
  return action === undefined ? withId : `${withId}/${action}`;
}

/**
 * The stale-write guard, client side — the sibling of
 * `persistence.browser.ts`'s. A definition's version is per `kind/id`, so the
 * map is keyed on the same string `definitionUrl` builds.
 */
/** a record save that kept findings: one quiet toast naming them (the save itself went through) */
function announceFindings(label: string) {
  return <T,>(outcome: T): T => {
    const line = findingsOf(outcome as never);
    if (line !== undefined) toast.warning(`Saved ${label} with ${line}`);
    return outcome;
  };
}

/** JSON with object keys sorted: the same record read through two routes compares equal whatever their key order */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    typeof v === 'object' && v !== null && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v,
  );
}

/** an If-Match no stored record carries: the base moved on since the draft was made */
const STALE_BASE = '"stale-base"';

export function workbenchDefinitions(base = '/api'): DefinitionsAdapter {
  /** the latest version seen per record — what a save that names no base quotes (the old behaviour) */
  const versions = new Map<string, string>();
  /**
   * The versions seen per record, by content (a `list` row, a write's answer;
   * the server's version is a hash of exactly these bytes). A save names the
   * record its draft was made from, so it quotes *that* version even after a
   * background `list` (a live event, window focus) brought someone else's newer
   * one — that save is then refused as a stale write instead of silently
   * reverting their work. A few versions per record are kept: enough for a
   * draft that outlived a refetch or two.
   */
  const byContent = new Map<string, Map<string, string>>();
  const versionKey = (kind: DefinitionKind, id: string): string => `${kind}/${id}`;
  const note = (kind: DefinitionKind, record: DefinitionRecord, etag: string): void => {
    const key = versionKey(kind, record.id);
    versions.set(key, etag);
    const seen = byContent.get(key) ?? new Map<string, string>();
    const json = JSON.stringify(record);
    seen.delete(json);
    seen.set(json, etag);
    while (seen.size > 4) seen.delete(seen.keys().next().value as string);
    byContent.set(key, seen);
  };
  /** a write that went through: its answer is what the editor's next draft is made from */
  const noting = (kind: DefinitionKind, seen: { etag: string | null }) => (response: Response): void => {
    seen.etag = response.ok ? response.headers.get('etag') : null;
  };
  const tagAnswer = (kind: DefinitionKind, seen: { etag: string | null }) => <T,>(outcome: T): T => {
    const result = outcome as Outcome<DefinitionRecord>;
    if (result.ok && seen.etag !== null) note(kind, result.value, seen.etag);
    return outcome;
  };
  /**
   * The version to quote for a save made from `from`. A base this page never
   * saw by content (a kit or connector body taken from `/api/db`, its kind never
   * listed here) is read now: when the record as stored is still what the draft
   * was made from, that read's version is the base; when it is not, someone
   * changed it since, and the save quotes a version no record has, so it is
   * refused as a stale write instead of overwriting their change.
   */
  const ifMatchOf = async (kind: DefinitionKind, id: string, from?: DefinitionRecord): Promise<Record<string, string> | undefined> => {
    const key = versionKey(kind, id);
    let etag = from === undefined ? undefined : byContent.get(key)?.get(JSON.stringify(from));
    if (etag === undefined && from !== undefined) {
      const seen = { etag: null as string | null };
      const current = await request<DefinitionRecord>(definitionUrl(base, kind, id), { method: 'GET' }, noting(kind, seen));
      if (current.ok && seen.etag !== null) {
        note(kind, current.value, seen.etag);
        etag = canonical(current.value) === canonical(from) ? seen.etag : STALE_BASE;
      }
    }
    etag ??= versions.get(key);
    return etag === undefined ? undefined : { 'if-match': etag };
  };

  return {
    list: async (kind) => {
      const outcome = await request<DefinitionList & { etags?: Record<string, string> }>(definitionUrl(base, kind));
      if (!outcome.ok) return outcome;
      // the versions the editor is about to show: what a save made from these rows quotes back
      const { etags, ...list } = outcome.value;
      for (const record of list.records) {
        const etag = etags?.[record.id];
        if (etag !== undefined) note(kind, record, etag);
      }
      return { ok: true, value: list };
    },

    // the Library shows its own "Saved"; the server's findings for the save (modules included) toast here
    save: async (kind, record, from) => {
      const seen = { etag: null as string | null };
      const ifMatch = await ifMatchOf(kind, record.id, from);
      return withFindings((onResponse) => request<DefinitionRecord>(
        definitionUrl(base, kind, record.id),
        { method: 'PUT', body: record, ...(ifMatch === undefined ? {} : { headers: ifMatch }) },
        onResponse,
      ), noting(kind, seen)).then(tagAnswer(kind, seen)).then(announceFindings(record.label ?? record.id));
    },

    create: (kind, record) => {
      const seen = { etag: null as string | null };
      return withFindings((onResponse) => request<DefinitionRecord>(
        definitionUrl(base, kind),
        { method: 'POST', body: record },
        onResponse,
      ), noting(kind, seen)).then(tagAnswer(kind, seen)).then(announceFindings(record.label ?? record.id));
    },

    remove: (kind, id, confirm) =>
      request<{ deleted: string }>(definitionUrl(base, kind, id), {
        method: 'DELETE',
        body: { confirm },
      }).then((result) => {
        if (result.ok) {
          versions.delete(versionKey(kind, id));
          byContent.delete(versionKey(kind, id));
        }
        return result.ok ? { ok: true, value: { id: result.value.deleted } } : result;
      }),

    fork: (kind, id, newId, label) => {
      const seen = { etag: null as string | null };
      return request<DefinitionRecord>(definitionUrl(base, kind, id, 'fork'), { method: 'POST', body: { id: newId, ...(label === undefined ? {} : { label }) } }, noting(kind, seen)).then(tagAnswer(kind, seen));
    },

    usage: (kind, id) => request<DefinitionUsage>(definitionUrl(base, kind, id, 'usage')),
  };
}

/**
 * The library as the workbench has it *now*.
 *
 * The page was built with a copy of the catalog compiled into it; the moment a
 * definition is saved that copy is one edit behind, and everything downstream —
 * the palette, the canvas, the validator, the build sheet — would be reading
 * yesterday's parts list. So after every definition change the shell re-reads
 * this and hands the fresh library down.
 */
export async function fetchDb(base = '/api'): Promise<Db | undefined> {
  const outcome = await request<Db>(`${base}/db`);
  return outcome.ok ? outcome.value : undefined;
}
