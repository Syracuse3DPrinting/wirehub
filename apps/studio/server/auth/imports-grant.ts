/**
 * CAD publish grants (`docs/cad-publish.md`): a personal API token with scope
 * `imports:write` may call `POST /api/imports/cad` (and read), nothing else.
 * A `catalog:write` token covers it too. Pure, so the gate and the tests
 * share it without the token store.
 */

export const IMPORTS_WRITE_SCOPE = 'imports:write';

export const CAD_PUBLISH_PATH = '/api/imports/cad';

export function isCadPublishPath(path: string): boolean {
  return (path.split('?')[0] ?? '').replace(/\/+$/, '') === CAD_PUBLISH_PATH;
}

/** Whether a token's scopes grant `scope`: its own, or `catalog:write` for an import write. */
export function tokenHasScope(scopes: readonly string[], scope: string): boolean {
  return scopes.includes(scope) || (scope === IMPORTS_WRITE_SCOPE && scopes.includes('catalog:write'));
}
