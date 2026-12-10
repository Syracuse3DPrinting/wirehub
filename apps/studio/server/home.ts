/**
 * `GET /api/home`: the two parts of the Home worklist (`src/routes/HomeRoute.tsx`) a browser could
 * only get with a request per record: which designs' working copies have errors (the save's own
 * checks, `validateDesign` and every module rule) and which boards have setup steps left. The rest
 * of Home reads endpoints that already exist.
 *
 * A board counts once per part number and revision (its builds are one board). Only a board whose
 * setup has started (it has art or a build file) is listed: an example board nobody has touched is
 * not work to do.
 */

import { buildsFileFor, type BoardBuilds, type Db, type PcbaDefinition } from '@wirehub/model';
import { validateDesign } from '@wirehub/model';

import type { ApiResponse, WorkbenchDeps } from './api.ts';
import { withDesignLibrary } from './assemblies.ts';
import { memoised } from './storage/read-memo.ts';

export const HOME_ROUTES = ['GET    /api/home'] as const;


export interface HomeDesignRow {
  id: string;
  label: string;
  errors: number;
  warnings: number;
}

export interface HomeBoardRow {
  /** the first build's record id: where the board page opens */
  id: string;
  label: string;
  partNumber: string;
  revision?: string;
  /** the setup steps left, in journey order: `art`, `pads`, `connector`, `build file` */
  left: string[];
}

export interface HomeView {
  designs: HomeDesignRow[];
  boards: HomeBoardRow[];
}

/** A cable pad (not a `j1.5` connector pin) with no pad role, on the record or in the tag side table. */
function padsWithoutRole(db: Db, def: PcbaDefinition): number {
  return def.terminals.filter((t) => !t.id.includes('.') && (t.role ?? db.tags?.pcbas?.[def.id]?.[t.id]?.role) === undefined).length;
}

/** Connector prefixes (`j`, `scart`) the board's pins use that no footprint of the build file maps to a known interface. */
function unmappedConnectors(db: Db, def: PcbaDefinition, file: BoardBuilds | undefined): number {
  const ids = [...def.terminals.map((t) => t.id), ...def.internalLinks.flatMap((l) => [l.from, l.to])];
  const prefixes = [...new Set(ids.filter((id) => id.includes('.')).map((id) => id.slice(0, id.indexOf('.'))))];
  const known = new Set((db.interfaces ?? []).map((i) => i.id));
  return prefixes.filter((prefix) => {
    const fp = file?.footprints?.find((f) => f.prefix === prefix);
    return fp === undefined || !known.has(fp.interface);
  }).length;
}

async function boardRows(deps: WorkbenchDeps, db: Db): Promise<HomeBoardRow[]> {
  const files = deps.builds === undefined ? [] : (await deps.builds.list()).map((f) => f.file);
  const withArt = new Set<string>();
  if (deps.depictions !== undefined) {
    for (const id of await deps.depictions.listDefIds()) {
      const meta = await deps.depictions.readMeta(id);
      const views = (meta?.['views'] ?? {}) as Record<string, unknown>;
      if (views['board-top'] !== undefined) withArt.add(id);
    }
  }
  const byBoard = new Map<string, PcbaDefinition[]>();
  for (const def of db.pcbas) {
    const key = `${def.partNumber} ${def.revision ?? ''}`;
    byBoard.set(key, [...(byBoard.get(key) ?? []), def]);
  }
  const rows: HomeBoardRow[] = [];
  for (const defs of byBoard.values()) {
    const def = defs[0]!;
    const file = buildsFileFor(files, def.partNumber, def.revision);
    const art = defs.some((d) => withArt.has(d.id));
    if (!art && file === undefined) continue;
    const left: string[] = [];
    if (!art) left.push('art');
    if (defs.some((d) => padsWithoutRole(db, d) > 0)) left.push('pads');
    if (defs.some((d) => unmappedConnectors(db, d, file) > 0)) left.push('connector');
    if (file === undefined) left.push('build file');
    if (left.length > 0) rows.push({ id: def.id, label: def.label, partNumber: def.partNumber, ...(def.revision === undefined ? {} : { revision: def.revision }), left });
  }
  return rows.sort((a, b) => a.partNumber.localeCompare(b.partNumber));
}

async function designRows(deps: WorkbenchDeps, db: Db): Promise<HomeDesignRow[]> {
  const rows: HomeDesignRow[] = [];
  for (const summary of await deps.designs.list()) {
    const design = await deps.designs.read(summary.id);
    if (design === undefined) continue;
    try {
      const own = await withDesignLibrary(deps, design, db);
      const issues = [...validateDesign(design, own), ...(deps.modules?.validate(design, own) ?? [])];
      const errors = issues.filter((i) => i.severity === 'error').length;
      if (errors > 0) rows.push({ id: summary.id, label: summary.label, errors, warnings: issues.filter((i) => i.severity === 'warning').length });
    } catch {
      // a design the checks cannot even read is a design with an error
      rows.push({ id: summary.id, label: summary.label, errors: 1, warnings: 0 });
    }
  }
  return rows.sort((a, b) => b.errors - a.errors || a.label.localeCompare(b.label));
}

export async function handleHomeRequest(method: string, deps: WorkbenchDeps): Promise<ApiResponse> {
  if (method.toUpperCase() !== 'GET') return { status: 405, body: { error: `${method.toUpperCase()} is not something this address accepts.`, hint: 'It answers GET.' }, headers: { allow: 'GET' } };
  const view = await memoised(deps, 'home', async (): Promise<HomeView> => {
    const db = await deps.loadDb();
    return { designs: await designRows(deps, db), boards: await boardRows(deps, db) };
  });
  return { status: 200, body: view };
}
