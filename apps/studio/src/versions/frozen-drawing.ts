/**
 * A saved revision's drawing details in the browser: the sidecar frozen with the version
 * (`DesignVersionFile.drawing`), never today's. The Documents view of `/cables/:id?rev=N` reads
 * them through this adapter, so it prints what the server's revision render prints. Saving is
 * refused: the details of a saved revision change only by saving a new one.
 */

import type { DrawingAdapter, DrawingSidecar } from '@wirehub/editor-react';
import type { DrawingMeta } from '@wirehub/docs';
import type { FrozenDrawing } from '@wirehub/model';

async function assetDataUri(base: string, asset: string): Promise<string | undefined> {
  try {
    const response = await fetch(`${base}/assets/${encodeURIComponent(asset)}`, { credentials: 'same-origin' });
    if (!response.ok) return undefined;
    const blob = await response.blob();
    return await new Promise<string | undefined>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
      reader.onerror = () => resolve(undefined);
      reader.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

/** `live` still answers the organisation's test defaults; the meta and photo are the frozen ones. */
export function frozenDrawings(live: DrawingAdapter, frozen: FrozenDrawing, rev: number, base = '/api'): DrawingAdapter {
  let photo: Promise<string | undefined> | undefined;
  const refused = { ok: false as const, message: `Rev ${rev}'s drawing details were saved with it.`, hint: 'Edit them on the working copy and save a new version.' };
  return {
    async load(designId) {
      const now = await live.load(designId);
      photo ??= frozen.photoAsset !== undefined ? assetDataUri(base, frozen.photoAsset) : Promise.resolve(frozen.photo);
      const shown = await photo;
      const value: DrawingSidecar = {
        meta: frozen.meta as DrawingMeta,
        ...(shown === undefined ? {} : { photo: shown }),
        ...(now.ok && now.value.testDefaults !== undefined ? { testDefaults: now.value.testDefaults } : {}),
      };
      return { ok: true, value };
    },
    save: async () => refused,
    savePhoto: async () => refused,
  };
}
