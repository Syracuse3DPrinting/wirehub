/**
 * One face of a painted board stayed plain white: a STEP exported with its
 * soldermask (KiCad `--include-soldermask`) whose bottom mask is split into
 * islands reaches the default reader as unnamed, colourless bodies, which the
 * `soldermask` name filter never removed — they covered the bottom art.
 *
 * Fixture: `fixtures/models/kicad/split-mask.kicad_pcb` (synthetic, CC0), a
 * 20 × 10 mm board whose B.Mask has a full-width opening, exported with
 * `kicad-cli pcb export step --include-soldermask` (KiCad 10.0.6; the
 * FILE_NAME date fixed).
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { relinkWithArt } from '../server/models/board-art.ts';
import { applyBoardTexture, isSurfaceSheet } from '../server/models/board-texture.ts';
import { buildLinkedModel, buildProfileOf } from '../server/models/build.ts';
import { sha256Hex, sourceKey, type SourceFile } from '../server/models/cache.ts';
import { readGlbJson } from '../server/models/glb.ts';
import type { ModelLink } from '../server/models/links.ts';
import type { MeshPart } from '../server/models/mesh.ts';
import { readStep } from '../server/models/step.ts';

const step = new Uint8Array(readFileSync(new URL('./fixtures/models/kicad/split-mask.step', import.meta.url)));
const top = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#1f6b3a"/></svg>';
const bottom = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 10"><rect width="20" height="10" fill="#3f8a4f"/></svg>';

const zOf = (part: MeshPart): number[] => Array.from({ length: part.positions.length / 3 }, (_, i) => part.positions[i * 3 + 2]!);
const below = (part: MeshPart): boolean => Math.max(...zOf(part)) < 0;

it('leaves off the unnamed soldermask islands that hid the bottom art, and nothing else', async () => {
  const parts = await readStep(step);
  // the reader's view of the export: the bottom mask is two unnamed, colourless sheets under the board
  const islands = parts.filter((p) => /^part-\d+$/.test(p.name));
  expect(islands.length).toBeGreaterThanOrEqual(2);
  expect(islands.every((p) => p.color === undefined && below(p))).toBe(true);

  const painted = await applyBoardTexture(parts, { top, bottom });
  expect(painted.filter((p) => p.image !== undefined).map((p) => p.name).sort()).toEqual(['split-mask_PCB-bottom', 'split-mask_PCB-top']);
  // nothing colourless is left under the board to cover its painted underside
  expect(painted.filter((p) => p.image === undefined && p.color === undefined && below(p))).toEqual([]);
  expect(painted.some((p) => /soldermask/i.test(p.name) || /^part-\d+$/.test(p.name))).toBe(false);

  // the previous painting (kept so its keys rebuild byte for byte) left them in
  const before = await applyBoardTexture(parts, { top, bottom }, 'exporter-2');
  expect(before.filter((p) => /^part-\d+$/.test(p.name))).toHaveLength(islands.length);
}, 60_000);

it('only takes flat, colourless sheets lying on a face inside the board', () => {
  const board = { bounds: { minX: 0, maxX: 20, minY: 0, maxY: 10 }, minZ: 0, maxZ: 1.6 };
  const sheet = (z: number, x1 = 20, extra: Partial<MeshPart> = {}): MeshPart => ({ name: 'part-1', positions: new Float32Array([0, 0, z, x1, 0, z, x1, 10, z]), indices: new Uint32Array([0, 1, 2]), ...extra });
  expect(isSurfaceSheet(sheet(-0.05), board)).toBe(true);
  expect(isSurfaceSheet(sheet(1.65), board)).toBe(true);
  expect(isSurfaceSheet(sheet(-0.05, 20, { color: [0.7, 0.6, 0] }), board)).toBe(false); // copper keeps its colour
  expect(isSurfaceSheet(sheet(-2), board)).toBe(false); // well clear of the face
  expect(isSurfaceSheet(sheet(-0.05, 25), board)).toBe(false); // out beside the board
  const body: MeshPart = { name: 'body', positions: new Float32Array([0, 0, 1.6, 2, 0, 1.6, 2, 2, 2.6]), indices: new Uint32Array([0, 1, 2]) };
  expect(isSurfaceSheet(body, board)).toBe(false); // a component
});

it('keys the new painting apart, rebuilds old keys as they were, and moves them on at the next re-key', async () => {
  const files: SourceFile[] = [
    { path: 'boards/split-mask.step', sha256: sha256Hex(step) },
    { path: 'depictions/split-mask/board-bottom.svg', sha256: sha256Hex(bottom) },
    { path: 'depictions/split-mask/board-top.svg', sha256: sha256Hex(top) },
  ];
  const old = sourceKey(files, 150_000, undefined, 'exporter-2');
  const current = sourceKey(files, 150_000);
  expect(old).not.toBe(current);
  // without art the painting revision is not part of the key
  expect(sourceKey(files.slice(0, 1), 150_000, undefined, 'exporter-2')).toBe(sourceKey(files.slice(0, 1), 150_000));
  const link = (asset: string): ModelLink => ({ record: 'pcbas/split-mask', asset, files, sourceKind: 'kicad-board', src: 'synthetic example' });
  expect(buildProfileOf(link(old))).toEqual({ budget: 150_000, boardTextureProfile: 'exporter-2' });
  expect(buildProfileOf(link(current))).toEqual({ budget: 150_000, boardTextureProfile: 'exporter' });
  // same art: an old exporter key is re-keyed to the current painting, a current one is left alone
  expect(relinkWithArt(link(old), files.slice(1))?.asset).toBe(current);
  expect(relinkWithArt(link(current), files.slice(1))).toBeUndefined();

  const read = (path: string): Uint8Array | undefined => (path === files[0]!.path ? step : path.endsWith('board-top.svg') ? new TextEncoder().encode(top) : path.endsWith('board-bottom.svg') ? new TextEncoder().encode(bottom) : undefined);
  const nodes = async (asset: string): Promise<string[]> => ((readGlbJson((await buildLinkedModel(link(asset), read)).glb)!['nodes'] as { name: string }[]).map((n) => n.name));
  expect((await nodes(current)).filter((n) => /^part-\d+$/.test(n))).toEqual([]);
  expect((await nodes(old)).filter((n) => /^part-\d+$/.test(n)).length).toBeGreaterThanOrEqual(2);
}, 120_000);
