/**
 * A trunk that continues through a breakout (`continues` on a breakout leg): the drawing sheet and
 * the formboard draw the main line straight through, the breakout on it and the branch to one side.
 * The same design without the mark draws as it always has.
 */

import { describe, expect, it } from 'vitest';
import { loadDb } from '@wirehub/catalog';

import { mainLineDesign, mainLineUnmarked } from '../../model/test/fixtures/main-line.ts';
import { assemblyMarkup } from '../src/drawing/assembly.ts';
import { BRANCH_STEP_DEG, deriveDrawing, deriveFormboard, drawingSheetsSvg, trunkSegment } from '../src/index.ts';

const db = loadDb();

/** where each part of the illustration is drawn: its cable exit, by the name on it */
function partsOf(markup: string): Map<string, { x: number; y: number }[]> {
  const parts = new Map<string, { x: number; y: number }[]>();
  for (const [, ref, x, y] of markup.matchAll(/class="ra-assembly-part" data-ref="([^"]+)"[^>]*? transform="translate\(([-\d.]+) ([-\d.]+)\)/g)) {
    parts.set(ref!, [...(parts.get(ref!) ?? []), { x: Number(x), y: Number(y) }]);
  }
  return parts;
}

describe('the drawing sheet', () => {
  const design = mainLineDesign();
  const drawing = deriveDrawing(design, db);

  it('the trunk is still the breakout’s trunk, with every conductor of the cable', () => {
    expect(trunkSegment(design, db)?.id).toBe('w2');
    expect(drawing.rows.map((row) => [row.left, row.right])).toEqual([
      ['1', '[P2] 1'],
      ['2', '[P2] 2'],
      ['3', '[P3] 1'],
      ['4', '[P3] 2'],
    ]);
  });

  it('the far end of the line is the sheet’s end b: its plug is the face, not a breakout leg', () => {
    expect(drawing.faces.a?.port.instance).toBe('j1');
    expect(drawing.faces.b?.port.instance).toBe('j2');
    expect(drawing.breakouts.b).toBeUndefined();
    const main = drawing.ports.find((port) => port.instance === 'j2')!;
    expect(main.leadSegment).toBeUndefined();
    expect(main.leadMm).toBeUndefined();
    const branch = drawing.ports.find((port) => port.instance === 'j3')!;
    expect(branch.leadSegment).toBe('w3');
    expect(branch.leadMm).toBe(145);
  });

  it('the length is the whole line’s, and the breakout is placed along it', () => {
    expect(drawing.lengths).toEqual([{ suffix: '', mm: 875 }]);
    expect(drawing.mainLine).toEqual({
      segments: [
        { segment: 'w2', lengthMm: 575 },
        { segment: 'w1', lengthMm: 300 },
      ],
      breakouts: [{ id: 'bk1', after: 0, trunkSide: 'a', mold: 'm3', branches: ['w3'] }],
    });
    // the branch is still bought as a lead, the mold as a mold
    expect(drawing.bom.map((row) => row.reference)).toEqual(['P1', 'P2, P3', 'CABLE', 'LEAD', 'MOLD']);
  });

  it('the illustration: both end plugs and the mold on the cable, the branch under it', () => {
    const markup = assemblyMarkup(drawing, design, db, { width: 700, height: 420 })!;
    const parts = partsOf(markup);
    const at = (ref: string): { x: number; y: number } => parts.get(ref)![0]!;
    const [p1, p2, p3, mold] = [at('P1'), at('P2'), at('P3'), at('MOLD')];
    expect(p2.y).toBe(p1.y);
    expect(mold.y).toBe(p1.y);
    expect(p1.x).toBeLessThan(mold.x);
    expect(mold.x).toBeLessThan(p2.x);
    // 575 of 875 mm along: past the middle, short of the far end
    expect(mold.x - p1.x).toBeGreaterThan(p2.x - mold.x);
    // the branch hangs under the cable, on the breakout's leg side
    expect(p3.y).toBeGreaterThan(p1.y);
    expect(p3.x).toBeGreaterThan(mold.x);
    expect(p3.x).toBeLessThan(p2.x);
    for (const length of ['575 MM', '300 MM', '875 MM', '145 MM']) expect(markup).toContain(`>${length}<`);
  });

  it('the first sheet carries it, on every paper', () => {
    for (const paper of ['letter', 'A4', 'A3'] as const) {
      const [sheet] = drawingSheetsSvg(design, db, { paper });
      expect(sheet).toContain('ra-assembly-part');
      for (const length of ['575 MM', '300 MM', '875 MM', '145 MM']) expect(sheet).toContain(`>${length}<`);
    }
  });

  it('mirrored (the breakout on the trunk’s end a), the line still runs end to end', () => {
    const mirrored = mainLineDesign();
    const flip = (end: 'a' | 'b'): 'a' | 'b' => (end === 'a' ? 'b' : 'a');
    for (const joint of mirrored.joints) for (const ref of [joint.a, joint.b]) if (ref.end !== undefined) ref.end = flip(ref.end);
    for (const breakout of mirrored.instances.breakouts!) {
      breakout.trunk.end = flip(breakout.trunk.end);
      for (const leg of breakout.legs) leg.end = flip(leg.end);
    }
    const flipped = deriveDrawing(mirrored, db);
    expect(flipped.faces.a?.port.instance).toBe('j2');
    expect(flipped.faces.b?.port.instance).toBe('j1');
    expect(flipped.mainLine?.segments.map((seg) => seg.segment)).toEqual(['w1', 'w2']);
    expect(flipped.mainLine?.breakouts[0]?.trunkSide).toBe('b');
    const parts = partsOf(assemblyMarkup(flipped, mirrored, db, { width: 700, height: 420 })!);
    const mold = parts.get('MOLD')![0]!;
    const branch = parts.get('P3')![0]!;
    // 300 of 875 mm along, the branch leaving towards end a
    expect(branch.x).toBeLessThan(mold.x);
    expect(branch.y).toBeGreaterThan(mold.y);
  });

  it('without the mark the sheet is the one it always was: a breakout end, two legs', () => {
    const plain = mainLineUnmarked();
    const before = deriveDrawing(plain, db);
    expect(before.mainLine).toBeUndefined();
    expect(before.breakouts.b).toBeDefined();
    expect(before.faces.b).toBeUndefined();
    expect(before.lengths).toEqual([{ suffix: '', mm: 575 }]);
    const [sheet] = drawingSheetsSvg(plain, db);
    expect(sheet).toContain('>575 MM<');
    expect(sheet).not.toContain('>875 MM<');
    expect(sheet).not.toContain('>300 MM<');
  });
});

describe('the formboard', () => {
  it('the continuing leg runs on at the trunk’s angle, the branch leaves at the step', () => {
    const board = deriveFormboard(mainLineDesign(), db);
    const run = (id: string) => board.runs.find((r) => r.segment === id)!;
    expect(run('w2').angleDeg).toBe(0);
    expect(run('w2').parent).toBeUndefined();
    expect(run('w1').angleDeg).toBe(0);
    expect(run('w1').branchDeg).toBe(0);
    expect(run('w1').parent).toBe('w2');
    expect(run('w3').branchDeg).toBe(BRANCH_STEP_DEG);
    expect(run('w3').parent).toBe('w2');
    // one straight line, 875 mm from the first peg to the far plug's
    expect(run('w1').from).toEqual(run('w2').to);
    expect(run('w1').to.y).toBe(run('w2').from.y);
    expect(run('w1').to.x - run('w2').from.x).toBeCloseTo(875, 6);
    expect(Math.hypot(run('w3').to.x - run('w3').from.x, run('w3').to.y - run('w3').from.y)).toBeCloseTo(145, 1);
    expect(board.notes).toEqual([]);
  });

  it('more branches leave on the same side, a step apart', () => {
    const design = mainLineDesign();
    design.instances.segments.push({ id: 'w4', def: 'dc-2core-24awg', lengthMm: 90 });
    design.instances.breakouts![0]!.legs.push({ segment: 'w4', end: 'a' });
    const board = deriveFormboard(design, db);
    const run = (id: string) => board.runs.find((r) => r.segment === id)!;
    expect(run('w1').branchDeg).toBe(0);
    expect(run('w3').branchDeg).toBe(BRANCH_STEP_DEG);
    expect(run('w4').branchDeg).toBe(2 * BRANCH_STEP_DEG);
  });

  it('without the mark the legs fan either side of the trunk, as before', () => {
    const board = deriveFormboard(mainLineUnmarked(), db);
    const run = (id: string) => board.runs.find((r) => r.segment === id)!;
    expect(run('w1').branchDeg).toBe(-BRANCH_STEP_DEG / 2);
    expect(run('w3').branchDeg).toBe(BRANCH_STEP_DEG / 2);
  });
});
