/**
 * Where this hub's own drawing art is kept (`data/drawing-art.json`), with its assembly-view profiles
 * stored apart from it.
 *
 * Profiles are the bulk of the art (a hidden-line projection is tens of kilobytes each), so the one
 * JSON value outgrew a sane request and settings size. Each profile is now its own catalog document,
 * content-addressed: `data/drawing-art/profiles/<sha256>.json` (the sha256 of its canonical JSON), and
 * `drawing-art.json` names them in `profileRefs: { <id>: <sha256> }` in place of inline `profiles`.
 * Faces, plugs, cutaways and label templates stay inline.
 *
 * Read path: `profiles` still found inline (a hub saved before this change, a released pack) are read
 * as before; a ref names the same id over an inline one. The catalog (`@wirehub/catalog`) resolves
 * the refs when it loads, so the sheets see one `drawingArt.profiles` as always. Write path: every
 * write (`PUT /api/settings/branding`, a profile route, a CAD publish) stores all of the hub's own
 * profiles as refs, so an older file moves over on its first write with nothing lost; a document no
 * ref names any more is removed in the same write.
 */

import { createHash } from 'node:crypto';

import { stableJson, type DrawingArtData } from '@wirehub/model';

import type { DocStore } from './storage/doc-store.ts';

/** This hub's own drawing art. */
export const DRAWING_ART_PATH = 'data/drawing-art.json';

/** A profile's document, by the sha256 of its canonical JSON. */
export const profileDocPath = (sha256: string): string => `data/drawing-art/profiles/${sha256}.json`;

const SHA = /^[0-9a-f]{64}$/;

/** The stored file: the art as entered, profiles named by ref (`profileRefs`) and possibly some still inline. */
export type StoredArt = DrawingArtData & { profileRefs?: Record<string, string> };

/** The sha256 a profile is stored under. */
export function profileSha(profile: unknown): string {
  return createHash('sha256').update(stableJson(profile), 'utf8').digest('hex');
}

/** The stored file as it is (`undefined`: none). */
export async function readStoredArt(docs: DocStore): Promise<StoredArt | undefined> {
  const raw = (await docs.read(DRAWING_ART_PATH)) as StoredArt | undefined;
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? raw : undefined;
}

/** The art as the API shows it: every profile inline (refs resolved, a ref over an inline one), no `profileRefs`. */
export async function artView(docs: DocStore, stored: StoredArt | undefined): Promise<DrawingArtData | undefined> {
  if (stored === undefined) return undefined;
  const { profileRefs, ...rest } = stored;
  if (profileRefs === undefined) return rest;
  const profiles: Record<string, unknown> = { ...(rest.profiles ?? {}) };
  for (const [id, sha] of Object.entries(profileRefs)) {
    if (typeof sha !== 'string' || !SHA.test(sha)) continue;
    const profile = await docs.read(profileDocPath(sha));
    if (profile !== undefined) profiles[id] = profile;
  }
  const { profiles: _inline, ...others } = rest;
  return Object.keys(profiles).length === 0 ? others : { ...others, profiles };
}

/** The art read and shown (`readStoredArt` then `artView`). */
export async function readOwnArt(docs: DocStore): Promise<{ stored?: StoredArt; view?: DrawingArtData }> {
  const stored = await readStoredArt(docs);
  const view = await artView(docs, stored);
  return { ...(stored === undefined ? {} : { stored }), ...(view === undefined ? {} : { view }) };
}

/**
 * Store `next` (the art as the API shows it; `undefined` removes it) over `before` (the stored file):
 * every profile as a document of its own, named by ref; the documents `before` named that `next` no
 * longer does removed. Writes nothing when nothing changed. Returns the stored file.
 */
export async function writeOwnArt(docs: DocStore, before: StoredArt | undefined, next: DrawingArtData | undefined): Promise<StoredArt | undefined> {
  const old = new Set(Object.values(before?.profileRefs ?? {}).filter((s) => typeof s === 'string' && SHA.test(s)));
  let stored: StoredArt | undefined;
  if (next !== undefined) {
    const { profiles, ...rest } = next as StoredArt;
    delete (rest as StoredArt).profileRefs;
    const refs: Record<string, string> = {};
    for (const id of Object.keys(profiles ?? {}).sort()) {
      const profile = (profiles as Record<string, unknown>)[id];
      const sha = profileSha(profile);
      refs[id] = sha;
      if (!old.has(sha) && (await docs.read(profileDocPath(sha))) === undefined) await docs.write(profileDocPath(sha), profile);
    }
    stored = { ...rest, ...(Object.keys(refs).length === 0 ? {} : { profileRefs: refs }) };
  }
  const keep = new Set(Object.values(stored?.profileRefs ?? {}));
  if (stored === undefined) {
    if (before !== undefined) await docs.remove(DRAWING_ART_PATH);
  } else if (stableJson(stored) !== stableJson(before ?? null)) await docs.write(DRAWING_ART_PATH, stored);
  for (const sha of old) if (!keep.has(sha)) await docs.remove(profileDocPath(sha));
  return stored;
}
