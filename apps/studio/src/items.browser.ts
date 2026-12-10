/**
 * Item types and items over HTTP (`server/items-api.ts`): Settings › Item types reads and writes
 * the types; the Library's Files tab stores an item's attached files.
 */

import type { ItemFile, ItemTypeDef } from '@wirehub/model';
import type { ItemFilesAdapter, Outcome } from '@wirehub/editor-react';

import { request } from './persistence.browser.ts';

/** A type as Settings shows it: the definition, whether the hub keeps its own row, its record count, its row's version. */
export type ItemTypeRow = ItemTypeDef & { own: boolean; records: number; etag: string };

export interface ItemTypesView {
  types: ItemTypeRow[];
  attributeKinds: string[];
  units: Record<string, string[]>;
  numberingKinds: string[];
}

export const itemTypesKey = ['item-types'] as const;

export const loadItemTypes = (): Promise<Outcome<ItemTypesView>> => request<ItemTypesView>('/api/item-types');

export function createItemType(type: ItemTypeDef): Promise<Outcome<ItemTypeRow>> {
  return request<ItemTypeRow>('/api/item-types', { method: 'POST', body: { type } });
}

export function saveItemType(type: ItemTypeDef, etag: string): Promise<Outcome<ItemTypeRow>> {
  return request<ItemTypeRow>(`/api/item-types/${encodeURIComponent(type.id)}`, { method: 'PUT', body: { type }, headers: { 'if-match': etag } });
}

export function deleteItemType(id: string, etag: string): Promise<Outcome<unknown>> {
  return request<unknown>(`/api/item-types/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { 'if-match': etag } });
}

function base64Of(bytes: ArrayBuffer): string {
  let text = '';
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(text);
}

export function workbenchItemFiles(): ItemFilesAdapter {
  return {
    async upload(file: File, role: string) {
      const data = base64Of(await file.arrayBuffer());
      return request<ItemFile>('/api/item-files', { method: 'POST', body: { name: file.name, data, role } });
    },
    href: (asset) => `/api/assets/${encodeURIComponent(asset)}`,
  };
}
