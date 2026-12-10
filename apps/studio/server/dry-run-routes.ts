/**
 * Which write routes honour `?dryRun=1` (`batch.ts`): the request runs up to
 * its commit and nothing is written. Pure, so the login gate (a dry run spends
 * no token write budget) and the API (a dry run sends no webhook) agree.
 *
 * An allow-list on purpose: a write that asks for `?dryRun=1` on a route not
 * listed here is refused (400, `api.ts` `handleWorkbenchRequest`), so a
 * missing entry can never turn a preview into a real write. A listed route
 * whose answer is not a dry-run answer (`isDryRunAnswer`) is logged as drift
 * and announced like any other write. `dry-run-routes.server.test.ts` requires
 * every write route of the `/api` index to be classified here (`dryRunClass`)
 * and sweeps them all with the flag.
 */

import { routedApiPath } from './canonical-path.ts';

const ID = '[^/]+';

/** Route families whose writes run in one unit of work that a dry run discards (`api.ts`, the generic path). */
const CATALOG_HEADS = new Set([
  'designs',
  'definitions',
  'drawings',
  'docs',
  'design-tags',
  'products',
  'revisions',
  'pinned',
  'items',
  'item-types',
  'proposals',
  'resolver',
  'rules',
  'processes',
  'webhooks',
  'vocab',
  'tags',
  'wire-library',
  'builds',
  'part-numbers',
  'fit',
  'adopt',
  'explore',
  'representations',
  'firmware',
  'knowledge',
  'history',
  'settings',
  // workshop inventory runs a dry run in a rolled-back transaction (inventory/api.ts)
  'inventory',
  // their own transacting handlers check the flag (models/api.ts through api.ts, depictions through hono-adapter.ts)
  'models',
  'depictions',
]);

/** Exact routes with their own dry-run handling. */
const OWN_DRY_RUNS: readonly [string, RegExp][] = [
  ['POST', /^\/api\/batch$/],
  ['POST', /^\/api\/imports\/cad$/],
  // the revision-history conversion reports and commits nothing on a dry run (item-revisions.ts)
  ['POST', /^\/api\/admin\/convert-revisions$/],
  // the board regroup reports and commits nothing on a dry run (pinned-items.ts)
  ['POST', /^\/api\/admin\/regroup-pinned(?:\/(?:undo|confirm))?$/],
  ['POST', new RegExp(`^/api/units/${ID}/tests$`)],
];

/**
 * Write routes that cannot preview, so `?dryRun=1` on them is refused (400): their own
 * transactions, a job, or an effect outside the catalog's unit of work. Matched before the
 * families above.
 */
const CANNOT_PREVIEW: readonly RegExp[] = [
  // offers write straight to their store
  /^\/api\/inventory\/offers(?:\/|$)/,
  // a compile enqueues a job and records its build in units of work of its own
  new RegExp(`^/api/firmware/${ID}/compile$`),
  // settings routes answered by their own handlers ahead of the unit of work
  /^\/api\/settings\/secrets\//,
  /^\/api\/settings\/modules\/[^/]+\/secrets\//,
  /^\/api\/settings\/adopt$/,
  /^\/api\/settings\/rotate-key$/,
  // a file stored ahead of the item form that will name it (items-api.ts): an asset, no catalog change
  /^\/api\/item-files$/,
  // jobs, tool runs, generated parts and print preparation, packs, modules, setup, the host itself,
  // per-person preferences, the backup queue and edit-lock leases (answered by the host before the API)
  // change orders and deviations: their own store; a release commits its own unit of work
  /^\/api\/changes(?:\/|$)/,
  /^\/api\/(?:jobs|tool-outputs|repro|enclosures|devices|print|modules|setup|packs|code-modules|system|me|backup|locks|imports)(?:\/|$)/,
];

/** `previews` when a write to `method path` (no query) honours `?dryRun=1`, `refuses` when it cannot, undefined when this file does not know it. */
export function dryRunClass(method: string, path: string): 'previews' | 'refuses' | undefined {
  const m = method.toUpperCase();
  const p = routedApiPath(path.split('?')[0] ?? '');
  if (OWN_DRY_RUNS.some(([om, re]) => om === m && re.test(p))) return 'previews';
  if (CANNOT_PREVIEW.some((re) => re.test(p))) return 'refuses';
  const parts = p.split('/').filter((seg) => seg !== '');
  if (parts[0] !== 'api' || parts[1] === undefined) return undefined;
  return CATALOG_HEADS.has(parts[1]) ? 'previews' : undefined;
}

/** Whether `method path` (query included) is a write that honours `?dryRun=1`, and asks for it. */
export function honoursDryRun(method: string, path: string): boolean {
  const [rawPath = '', query = ''] = path.split('?');
  if (new URLSearchParams(query).get('dryRun') !== '1') return false;
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) return false;
  return dryRunClass(method, rawPath) === 'previews';
}

/** Whether an answer is a dry run's (`batch.ts` `dryRunAnswer`, and the routes with their own: each answers `{ dryRun: true, … }`). */
export function isDryRunAnswer(body: unknown): boolean {
  return typeof body === 'object' && body !== null && (body as { dryRun?: unknown }).dryRun === true;
}
