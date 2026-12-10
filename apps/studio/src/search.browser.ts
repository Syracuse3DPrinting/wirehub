/**
 * The server's item search (`GET /api/search`, server/search.ts) for Quick open: on a Postgres hub
 * the palette asks the server instead of filtering the library it holds; a file hub answers 501,
 * and `undefined` tells the palette to keep filtering in the page.
 */

import { request } from './definitions.browser.ts';

export interface ServerSearchResult {
  type: string;
  id: string;
  label: string;
  partNumber?: string;
  lifecycle: string;
  typeLabel: string;
  match: string;
  api: string;
  ui?: string;
}

/** whether this hub answered 501 once: then the palette stops asking for the session */
let unavailable = false;

export const serverSearchKey = (query: string): readonly unknown[] => ['server-search', query];

/** The results, best first; `undefined` when the hub has no server search (or could not be reached). */
export async function searchServer(query: string, limit = 24): Promise<ServerSearchResult[] | undefined> {
  if (unavailable) return undefined;
  let status = 0;
  // the server answers 400 to a page size outside 1–1000 or a query over 200 characters: never send one
  const size = Math.min(1000, Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 24)));
  const answer = await request<{ results: ServerSearchResult[] }>(`/api/search?q=${encodeURIComponent(query.slice(0, 200))}&limit=${size}`, { method: 'GET' }, (r) => { status = r.status; });
  if (answer.ok) return answer.value.results;
  if (status === 501) unavailable = true;
  return undefined;
}

export const serverSearchUnavailable = (): boolean => unavailable;
