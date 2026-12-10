/**
 * Safe retries (`docs/integration.md`): a POST sent with `Idempotency-Key: <key>` runs once. The
 * same caller sending the same key with the same request (method, path with query, body) within
 * 24 hours gets the first answer again, marked `Idempotent-Replayed: true`, and nothing runs twice;
 * the key with a different request answers 409; a retry while the first is still running answers
 * 409 too (try again shortly). Only an accepted answer (< 400) is kept: a refusal wrote nothing, so
 * its retry simply runs again. Keys belong to their caller (an API token, else the person), so one
 * caller can never read another's answer. Answers that are files, or larger than 1 MB, are not kept.
 *
 * Kept in Postgres (`studio.idempotency_key`, `pg/idempotency.ts`); the worker's daily `blob-gc`
 * job removes keys older than 24 hours. A backend without a store ignores the header.
 */

import { createHash } from 'node:crypto';

import type { ApiRequest, ApiResponse, WorkbenchDeps } from './api.ts';
import { LOCAL_FALLBACK, type StudioUser } from './me.ts';
import { prefsUserKey } from './user-prefs.ts';

export const IDEMPOTENCY_HOURS = 24;
/** a "running" claim older than this is a request that never finished (a crash): it may be taken over */
export const ABANDONED_MINUTES = 10;
const MAX_KEPT_BYTES = 1_000_000;

export interface KeptAnswer {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

export type Claim = { state: 'claimed' } | { state: 'running'; fingerprint: string } | { state: 'done'; fingerprint: string; answer: KeptAnswer };

export interface IdempotencyStore {
  /** take the key for this request, or say who has it */
  claim(caller: string, key: string, fingerprint: string): Promise<Claim>;
  /** keep the answer under the key; `undefined` lets the key go (the request was refused or failed) */
  finish(caller: string, key: string, answer: KeptAnswer | undefined): Promise<void>;
}

/** Keys are visible ASCII, 1 to 200 characters (a UUID is the usual choice). */
const KEY = /^[\x21-\x7e]{1,200}$/;

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (typeof value === 'object' && value !== null) return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`).join(',')}}`;
  return JSON.stringify(value ?? null);
}

/** What makes two requests "the same": method, path with query, and the body (key order ignored). */
export function requestFingerprint(request: Pick<ApiRequest, 'method' | 'path' | 'body'>): string {
  return createHash('sha256').update(`${request.method.toUpperCase()} ${request.path}\n${stable(request.body)}`).digest('hex');
}

export function callerOf(user: StudioUser): string {
  return user.apiTokenId !== undefined ? `token:${user.apiTokenId}` : prefsUserKey(user);
}

const refuse = (error: string, hint: string): ApiResponse => ({ status: 409, body: { error, hint } });

export async function withIdempotency(request: ApiRequest, deps: WorkbenchDeps, run: () => Promise<ApiResponse>): Promise<ApiResponse> {
  const store = deps.idempotency;
  const key = request.headers?.['idempotency-key'];
  if (store === undefined || key === undefined) return run();
  if (!KEY.test(key)) return { status: 400, body: { error: 'That Idempotency-Key is not one this hub keeps.', hint: 'Send 1 to 200 visible ASCII characters, such as a UUID. Nothing was written.' } };
  const caller = callerOf(request.user ?? deps.localUser ?? LOCAL_FALLBACK);
  const fingerprint = requestFingerprint(request);
  const claim = await store.claim(caller, key, fingerprint);
  if (claim.state !== 'claimed') {
    if (claim.fingerprint !== fingerprint) return refuse('That Idempotency-Key was used for a different request.', 'Use a new key for a new request. Nothing was written.');
    if (claim.state === 'running') return refuse('A request with that Idempotency-Key is still running.', 'Retry in a moment with the same key; it then answers what the first request answered.');
    return { status: claim.answer.status, body: claim.answer.body, headers: { ...(claim.answer.headers ?? {}), 'Idempotent-Replayed': 'true' } };
  }
  let response: ApiResponse;
  try {
    response = await run();
  } catch (error) {
    await store.finish(caller, key, undefined).catch(() => undefined);
    throw error;
  }
  const keep = response.status < 400 && response.bytes === undefined && JSON.stringify(response.body ?? null).length <= MAX_KEPT_BYTES;
  await store
    .finish(caller, key, keep ? { status: response.status, body: response.body ?? null, ...(response.headers === undefined ? {} : { headers: response.headers }) } : undefined)
    .catch((error) => console.error('idempotency: the answer was not kept', error));
  return response;
}
