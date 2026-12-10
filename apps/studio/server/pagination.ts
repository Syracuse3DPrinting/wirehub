/**
 * Cursor pages for list endpoints (`docs/integration.md`, "Lists"): `?limit=&cursor=`. A list
 * answers everything when neither is given (what the app's own pages read); with either, it
 * answers `limit` rows from `cursor` on, its `total`, and a `cursor` for the next page while
 * there is one. The cursor is opaque to the caller (today: the position, base64url), so a list
 * that changes between two pages may shift by the rows added or removed.
 *
 * One helper for every list: `/api/items` and `/api/search` page their own rows with `pageOf`;
 * the plain lists of the route table (`api-routes.ts`, `list`) are paged after they answer
 * (`pageListResponse`, from `api.ts`).
 */

import type { ApiResponse } from './api.ts';

export const DEFAULT_PAGE = 200;
export const MAX_PAGE = 1000;

export interface PageAsk {
  limit: number;
  start: number;
}

const fail = (error: string): { error: ApiResponse } => ({ error: { status: 400, body: { error, hint: 'limit is 1 to 1000; cursor is the value a previous page answered.' } } });

/** The page a query asks for: undefined when it asks for none (no `limit`, no `cursor`). */
export function pageAsk(query: URLSearchParams, fallback = DEFAULT_PAGE): PageAsk | undefined | { error: ApiResponse } {
  const rawLimit = query.get('limit');
  const rawCursor = query.get('cursor');
  if ((rawLimit === null || rawLimit === '') && (rawCursor === null || rawCursor === '')) return undefined;
  const limit = rawLimit === null || rawLimit === '' ? fallback : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1) return fail(`'${rawLimit}' is not a page size.`);
  const start = rawCursor === null || rawCursor === '' ? 0 : Number(Buffer.from(rawCursor, 'base64url').toString('utf8'));
  if (!Number.isSafeInteger(start) || start < 0) return fail('That cursor is not one this list answered.');
  return { limit: Math.min(MAX_PAGE, limit), start };
}

export const cursorAt = (position: number): string => Buffer.from(String(position), 'utf8').toString('base64url');

/** One page of `rows`. */
export function pageOf<T>(rows: readonly T[], ask: PageAsk): { page: T[]; total: number; cursor?: string } {
  const page = rows.slice(ask.start, ask.start + ask.limit);
  const next = ask.start + ask.limit;
  return { page, total: rows.length, ...(next < rows.length ? { cursor: cursorAt(next) } : {}) };
}

/**
 * A list response cut to the page its query asks for: `body[field]` becomes the page, beside
 * `total` and the next `cursor`. Anything else (a refusal, a body without that array, no page
 * asked) comes back as it was.
 */
export function pageListResponse(response: ApiResponse, field: string, query: URLSearchParams): ApiResponse {
  if (response.status !== 200 || response.bytes !== undefined) return response;
  const ask = pageAsk(query);
  if (ask === undefined) return response;
  if ('error' in ask) return ask.error;
  const body = response.body as Record<string, unknown> | null;
  const rows = body?.[field];
  if (!Array.isArray(rows)) return response;
  const { page, total, cursor } = pageOf(rows, ask);
  return { ...response, body: { ...body, [field]: page, total, ...(cursor === undefined ? {} : { cursor }) } };
}
