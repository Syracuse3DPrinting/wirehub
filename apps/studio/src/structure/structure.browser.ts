/** The structure routes (`server/structure.ts`) over the workbench API; nothing here throws. */

import type { Outcome } from '@wirehub/editor-react';
import type { ExplodedRow, ItemRef, StructureChange } from '@wirehub/model';

import { request } from '../persistence.browser.ts';

export interface ItemName {
  label: string;
  partNumber?: string;
  detail?: string;
}

export interface StructureView {
  root: ItemRef & { name: ItemName };
  rows: (ExplodedRow & { name: ItemName })[];
}

export interface StructureCompare {
  a: number | 'working';
  b: number | 'working';
  changes: (StructureChange & { name: ItemName; revisionLabels?: { from: string; to: string } })[];
}

const path = (type: string, id: string): string => `/api/structure/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;

export function structureUrl(type: string, id: string, options: { rev?: number; levels?: 'all' | 1; csv?: boolean } = {}): string {
  const q = new URLSearchParams();
  if (options.rev !== undefined) q.set('rev', String(options.rev));
  if (options.levels !== undefined) q.set('levels', String(options.levels));
  if (options.csv === true) q.set('format', 'csv');
  const s = q.toString();
  return `${path(type, id)}${s === '' ? '' : `?${s}`}`;
}

export function compareUrl(type: string, id: string, a: number | 'working', b: number | 'working', csv = false): string {
  return `${path(type, id)}/compare?a=${a}&b=${b}${csv ? '&format=csv' : ''}`;
}

export const fetchStructure = (type: string, id: string, options: { rev?: number; levels?: 'all' | 1 } = {}): Promise<Outcome<StructureView>> =>
  request<StructureView>(structureUrl(type, id, options));

export const fetchCompare = (type: string, id: string, a: number | 'working', b: number | 'working'): Promise<Outcome<StructureCompare>> =>
  request<StructureCompare>(compareUrl(type, id, a, b));

/** An assembly (or other authored item) that names the item in its lines. */
export interface AssemblyUse {
  parent: { type: string; id: string; label: string; partNumber?: string };
  qty: number;
  uom: string;
  alternate?: true;
  rev?: number;
  revisions: { rev: number; label?: string; childRev?: number }[];
}

/** An authored item's cost and mass for one (`rollUpStructure`). */
export interface StructureRollUp {
  currency?: string;
  cost?: number;
  unpriced: string[];
  foreign: string[];
  g?: number;
  massBound: 'exact' | 'floor' | 'unknown';
  unweighed: string[];
}

export const fetchWhereUsed = (type: string, id: string): Promise<Outcome<{ assemblies: AssemblyUse[] }>> => request<{ assemblies: AssemblyUse[] }>(`${path(type, id)}/where-used`);

export const fetchRollUp = (type: string, id: string, rev?: number): Promise<Outcome<StructureRollUp>> => request<StructureRollUp>(`${path(type, id)}/rollup${rev === undefined ? '' : `?rev=${rev}`}`);

/** The BOM document of an authored item (HTML; `md` for markdown). */
export function bomUrl(type: string, id: string, rev?: number, md = false): string {
  const q = new URLSearchParams();
  if (rev !== undefined) q.set('rev', String(rev));
  if (md) q.set('format', 'md');
  const s = q.toString();
  return `${path(type, id)}/bom${s === '' ? '' : `?${s}`}`;
}
