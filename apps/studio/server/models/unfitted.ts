/**
 * A build's unfitted parts on its board's 3D model.
 *
 * Two builds of one board revision are two PCBA records with one board file;
 * `PcbaDefinition.unfitted` names the reference designators a build leaves
 * off. A model built from the `.kicad_pcb` (`build.kind === 'assembly'`)
 * carries the list in its recipe — so the cache key changes with it — and
 * places no model for those footprints (`assembly.ts`).
 *
 * A model converted from a STEP is left as the file has it: the default
 * reader names a placed part by its product (`R_0603_1608Metric`), not by the
 * instance's reference designator, so which body is `R12` is not known.
 */

import { compareRefs, type PcbaDefinition } from '@wirehub/model';

import { buildProfileOf } from './build.ts';
import { sourceKey, type ModelBuild } from './cache.ts';
import { MAX_MODEL_TRIANGLES } from './finish.ts';
import type { ModelLink, ModelLinkStore } from './links.ts';

/** A record's unfitted list as a recipe carries it: unique, natural order. */
export function unfittedOf(pcba: Pick<PcbaDefinition, 'unfitted'> | undefined): string[] {
  return [...new Set(pcba?.unfitted ?? [])].sort(compareRefs);
}

/** `build` saying `unfitted`; only a model built from the board file has footprints to leave off. */
export function withUnfitted(build: ModelBuild, unfitted: readonly string[]): ModelBuild {
  if (build.kind !== 'assembly') return build;
  const { unfitted: _old, ...rest } = build;
  return unfitted.length === 0 ? rest : { ...rest, unfitted: [...unfitted] };
}

/** `link` re-keyed for `unfitted`; `undefined` when it is not built from a board file or already says so. */
export function relinkWithUnfitted(link: ModelLink, unfitted: readonly string[]): ModelLink | undefined {
  if (link.files === undefined || link.build?.kind !== 'assembly') return undefined;
  const have = link.build.unfitted ?? [];
  if (have.length === unfitted.length && have.every((ref, i) => ref === unfitted[i])) return undefined;
  const profile = buildProfileOf(link);
  const build = withUnfitted(link.build, unfitted);
  return { ...link, build, asset: sourceKey(link.files, profile?.budget ?? MAX_MODEL_TRIANGLES, build, profile?.boardTextureProfile ?? 'exporter') };
}

/** A board record was saved: its `pcbas/<id>` model follows its unfitted list. Returns whether the link was re-keyed. */
export async function rekeyUnfitted(links: ModelLinkStore | undefined, pcba: Pick<PcbaDefinition, 'id' | 'unfitted'>): Promise<boolean> {
  if (links === undefined) return false;
  const link = await links.get(`pcbas/${pcba.id}`);
  const next = link === undefined ? undefined : relinkWithUnfitted(link, unfittedOf(pcba));
  if (next === undefined) return false;
  await links.put(next);
  return true;
}
