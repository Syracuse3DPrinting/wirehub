/**
 * One spelling per API route. The router splits paths on `/` and ignores empty
 * segments, so `/api/export/`, `/api//export` and `/api/./export` all reach the
 * same handler; every check that compares a path (the login gate's role and
 * scope rules, a batch's per-request checks) must see the same spelling the
 * router acts on, or a non-canonical spelling slips past it.
 */

/** `path` (no query) with repeated slashes collapsed, `.` and `..` resolved and no trailing slash. */
export function canonicalApiPath(path: string): string {
  const out: string[] = [];
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment === '..') out.pop();
    else out.push(segment);
  }
  return `/${out.join('/')}`;
}

/**
 * `path` (no query) as the API router acts on it (`routeWorkbenchRequest`):
 * empty segments dropped and each segment percent-decoded once more, nothing
 * else (a decoded `..` is a literal segment to the router, so it is one here
 * too). Rules that compare paths compare this form, so they judge the route
 * that will actually answer, as the router spells it.
 */
export function routedApiPath(path: string): string {
  const parts = path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
  return `/${parts.join('/')}`;
}

/**
 * The stable prefix for integrators: `/api/v1/…` is `/api/…` (same handlers, `docs/integration.md`).
 * `path` may carry a query; anything that is not under `/api/v1` comes back unchanged.
 */
export const API_V1 = '/api/v1';
export function withoutApiVersion(path: string): string {
  if (path === API_V1 || path.startsWith(`${API_V1}?`)) return `/api${path.slice(API_V1.length)}`;
  return path.startsWith(`${API_V1}/`) ? `/api${path.slice(API_V1.length)}` : path;
}

/** Whether `path` (no query) is already in its canonical form. */
export function isCanonicalApiPath(path: string): boolean {
  return canonicalApiPath(path) === path;
}

/**
 * Hono's `getPath` for the app: an `/api` path is canonicalised before routing,
 * so `c.req.path` (what the gate and the API adapter read) is the router's own
 * spelling, with the version prefix dropped (`/api/v1/x` is `/api/x`). Other paths (the SPA, static
 * files) are left as Hono reads them.
 */
export function apiAwareGetPath(base: (request: Request) => string): (request: Request) => string {
  return (request) => {
    const path = base(request);
    // `/api/v1/…` routes as `/api/…`: the gate, the adapters and the router all see the one spelling
    const canonical = withoutApiVersion(canonicalApiPath(path));
    return canonical === '/api' || canonical.startsWith('/api/') ? canonical : path;
  };
}
