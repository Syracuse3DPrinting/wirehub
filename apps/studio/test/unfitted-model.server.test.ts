/**
 * Two builds of one board revision, one with every part fitted and one that
 * leaves some off (`PcbaDefinition.unfitted`), must not show the same model:
 * the board-file model leaves the unfitted footprints out, under a key of its
 * own; the native 3D outputs get the list as a tool parameter.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { boardAssemblyPlan } from '../server/models/assembly.ts';
import { sha256Hex, sourceKey, type SourceFile } from '../server/models/cache.ts';
import { parseKicadPcb } from '../server/models/kicad-pcb.ts';
import { memoryModelLinkStore, type ModelLink } from '../server/models/links.ts';
import { rekeyUnfitted, relinkWithUnfitted, unfittedOf, withUnfitted } from '../server/models/unfitted.ts';
import { opParams } from '../server/jobs/board-outputs.ts';

const text = readFileSync(new URL('./fixtures/models/kicad/board.kicad_pcb', import.meta.url), 'utf8');
const files: SourceFile[] = [{ path: 'data/model-sources/synthetic.kicad_pcb.txt', sha256: sha256Hex(text) }];

it('leaves the unfitted footprints out of the board-file model', () => {
  const board = parseKicadPcb(text);
  const bytes = (): Uint8Array => new Uint8Array([1]);
  const all = boardAssemblyPlan(board, bytes).plan;
  const without = boardAssemblyPlan(board, bytes, ['R1']).plan;
  const r1 = board.footprints.find((fp) => fp.reference === 'R1')!.models.filter((m) => !m.hidden).length;
  expect(r1).toBeGreaterThan(0);
  expect(without.instances.length).toBe(all.instances.length - r1);
  expect(boardAssemblyPlan(board, bytes, board.footprints.map((fp) => fp.reference)).plan.instances).toEqual([]);
  // the board itself is still there
  expect(without.board).toEqual(all.board);
});

it('keys each build apart and keeps every existing key', () => {
  const build = { kind: 'assembly' as const, library: 'abc123' };
  const fitted = sourceKey(files, 300_000, build);
  expect(sourceKey(files, 300_000, withUnfitted(build, []))).toBe(fitted);
  expect(withUnfitted(build, [])).toEqual(build);
  const basic = sourceKey(files, 300_000, withUnfitted(build, ['C7', 'U3']));
  expect(basic).not.toBe(fitted);
  expect(sourceKey(files, 300_000, withUnfitted(build, ['C7']))).not.toBe(basic);
  expect(unfittedOf({ unfitted: ['U3', 'R10', 'R2', 'U3'] })).toEqual(['R2', 'R10', 'U3']);
  // only a board-file model has footprints to leave off
  expect(withUnfitted({ kind: 'embedded', name: 'x.step' }, ['U3'])).toEqual({ kind: 'embedded', name: 'x.step' });
});

it('re-keys a board link when its record changes what is fitted, and only then', async () => {
  const build = { kind: 'assembly' as const, library: 'abc123' };
  const link: ModelLink = { record: 'pcbas/synthetic-basic', asset: sourceKey(files, 300_000, build), files, build, sourceKind: 'kicad-board', src: 'synthetic example' };
  const next = relinkWithUnfitted(link, ['U3'])!;
  expect(next.build).toEqual({ ...build, unfitted: ['U3'] });
  expect(next.asset).toBe(sourceKey(files, 300_000, next.build));
  expect(relinkWithUnfitted(next, ['U3'])).toBeUndefined();
  expect(relinkWithUnfitted(next, [])?.asset).toBe(link.asset);
  // a STEP model is left as the file has it
  expect(relinkWithUnfitted({ ...link, build: undefined, files: [{ path: 'boards/synthetic.step', sha256: 'a'.repeat(64) }] }, ['U3'])).toBeUndefined();

  const store = memoryModelLinkStore([link]);
  expect(await rekeyUnfitted(store, { id: 'synthetic-basic', unfitted: ['U3', 'C7'] })).toBe(true);
  expect((await store.get('pcbas/synthetic-basic'))!.build).toEqual({ ...build, unfitted: ['C7', 'U3'] });
  expect(await rekeyUnfitted(store, { id: 'synthetic-basic', unfitted: ['C7', 'U3'] })).toBe(false);
});

it('passes the unfitted list to the native ops that draw parts', () => {
  expect(opParams({ unfitted: ['U3'] }, 'board-3d')).toEqual({ unfitted: ['U3'] });
  expect(opParams({ unfitted: ['U3'] }, 'board-render')).toEqual({ unfitted: ['U3'] });
  expect(opParams({ unfitted: ['U3'] }, 'fab')).toEqual({});
  expect(opParams({}, 'board-3d')).toEqual({});
});
