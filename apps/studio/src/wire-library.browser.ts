/**
 * The studio's `WireLibraryAdapter`: the workbench's `/api/wire-library`
 * endpoints over `fetch`. Nothing here throws — a
 * refusal or an unreachable server comes back as a sentence and a next step.
 */

import type { Issue, StripPractice, WireLibrary, WirePart, WireRecipe } from '@wirehub/model';
import type { MarkingFontChoice, Outcome, WireLibraryAdapter } from '@wirehub/editor-react';
import { toast } from 'sonner';

import { findingsOf, withFindings } from './save-findings.ts';

async function call<T>(
  input: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
  onResponse?: (response: Response) => void,
): Promise<Outcome<T>> {
  let response: Response;
  try {
    response = await fetch(input, {
      method,
      ...(body === undefined
        ? { headers }
        : { headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }),
    });
    onResponse?.(response);
  } catch (error) {
    return {
      ok: false,
      message: 'WireHub could not reach the server.',
      hint: `Nothing was changed. (${error instanceof Error ? error.message : String(error)})`,
    };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, message: `The server answered with something WireHub could not read (HTTP ${response.status}).` };
  }
  if (response.ok) return { ok: true, value: payload as T };
  const refusal = (payload ?? {}) as { error?: string; hint?: string; issues?: Issue[] };
  return {
    ok: false,
    message: refusal.error ?? `The server refused that (HTTP ${response.status}).`,
    ...(refusal.hint === undefined ? {} : { hint: refusal.hint }),
    ...(refusal.issues === undefined ? {} : { issues: refusal.issues }),
  };
}

/**
 * The library's version (`ETag` over parts + recipes) as last seen, sent back
 * as `If-Match` when a stock is edited — the server refuses an edit without it.
 */
export function workbenchWireLibrary(onSaved?: (recipe: WireRecipe) => void): WireLibraryAdapter {
  let version: string | undefined;
  const remember = (response: Response): void => {
    const etag = response.headers.get('etag');
    if (etag !== null) version = etag;
  };
  const guard = (): Record<string, string> => (version === undefined ? {} : { 'if-match': version });
  return {
    load: () => call<WireLibrary>('/api/wire-library', 'GET', undefined, {}, remember),
    addPart: (part: WirePart) => call<WirePart>('/api/wire-library/parts', 'POST', { part }, {}, remember),
    // the server's findings for the save (`X-WireHub-Findings`) toast once; the builder shows its own live
    saveStock: (recipe: WireRecipe, create: boolean) =>
      withFindings((onResponse) => call<{ recipe: WireRecipe }>(
        `/api/wire-library/stocks/${encodeURIComponent(recipe.id)}`,
        'PUT',
        // a stock made in the builder starts Draft (released is a later, deliberate step)
        create ? { recipe, create, lifecycle: 'draft' } : { recipe, create },
        create ? {} : guard(),
        onResponse,
      ), remember).then((outcome) => {
        const line = findingsOf(outcome);
        if (line !== undefined) toast.warning(`Saved ${recipe.label} with ${line}`);
        if (outcome.ok) onSaved?.(recipe);
        return outcome;
      }),
    practice: () => call<StripPractice[]>('/api/wire-library/strip-practice', 'GET'),
    // the hub's fonts (Settings › Branding), for the jacket marking's face
    fonts: () =>
      call<{ fonts: { id: string; family: string; subfamily?: string }[] }>('/api/settings/branding/fonts', 'GET').then((outcome): Outcome<MarkingFontChoice[]> =>
        outcome.ok ? { ok: true, value: outcome.value.fonts.map((f) => ({ id: f.id, label: f.subfamily === undefined || /^regular$/i.test(f.subfamily) ? f.family : `${f.family} ${f.subfamily}` })) } : outcome,
      ),
  };
}
