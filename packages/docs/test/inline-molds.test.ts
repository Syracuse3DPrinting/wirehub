/**
 * Molds placed along a leg (release layout `bands-7`, 2026-12-09): a mechanical with a mold body
 * attached to a segment rather than a connector (a wire retention mold on a breakout's leg) gets a
 * BOM line of its own, `RETAINER` (`INLINE MOLD` under bands 7), and is drawn on its leg in the assembly view, from its profile
 * where there is one, else as a small dashed block. A revision released under `bands-6` keeps the
 * line it borrowed from its plug (`P2 MOLD`) and draws nothing on the leg.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, Db, MechanicalInstance } from '@wirehub/model';

import { deriveDrawing, registerDrawingArt, renderDrawingSheet, type ProfileArt } from '../src/index.ts';

const base = loadDb();
const db: Db = {
  ...base,
  mechanicals: [
    ...(base.mechanicals ?? []),
    { id: 'retainer-test', label: 'Wire retention mold, 2 wires', kind: 'other', mould: { body: 'outer' }, src: 'synthetic example' },
  ],
};

/** dc-y-splitter with a retention mold at the centre of each of its two legs */
function withRetainers(segments: readonly string[]): CableDesign {
  const design = loadDesign('dc-y-splitter');
  const added: MechanicalInstance[] = segments.map((segment, i) => ({ id: `ret-${i + 1}`, def: 'retainer-test', qty: 1, attachedTo: segment }));
  return { ...design, instances: { ...design.instances, mechanical: [...(design.instances.mechanical ?? []), ...added] } };
}

/** a 7.4 × 8.9 mm block with a window, its wires along x */
const PROFILE: ProfileArt = {
  label: 'test retainer',
  units: 'mm',
  view: 'top',
  views: {
    top: {
      box: [0, -4.45, 7.4, 4.45],
      fills: [{ d: 'M0 -4.45L7.4 -4.45L7.4 4.45L0 4.45Z', role: 'overmold' }],
      edges: 'M0 -4.45L7.4 -4.45L7.4 4.45L0 4.45ZM2.75 -2L4.65 -2L4.65 2L2.75 2Z',
      exit: [0, 0],
    },
  },
  src: 'synthetic example',
};

let off: (() => void) | undefined;
afterEach(() => {
  off?.();
  off = undefined;
});

const inlineGroups = (svg: string): string[] => [...svg.matchAll(/<g class="ra-assembly-part ra-inline"[^>]*>/g)].map((m) => m[0]);

describe('molds placed along a leg', () => {
  it('get a BOM line of their own, identical ones sharing it', () => {
    const drawing = deriveDrawing(withRetainers(['w2', 'w3']), db);
    const row = drawing.bom.find((r) => r.reference === 'RETAINER');
    expect(row).toMatchObject({ material: 'Wire retention mold, 2 wires', qty: '2' });
    expect(drawing.bom.some((r) => /^P\d MOLD$/.test(r.reference) && r.material === row!.material)).toBe(false);
    expect(drawing.inlineParts).toEqual([
      { instance: 'ret-1', def: 'retainer-test', segment: 'w2', at: 0.5, n: row!.n },
      { instance: 'ret-2', def: 'retainer-test', segment: 'w3', at: 0.5, n: row!.n },
    ]);
  });

  it('spread evenly along one segment', () => {
    const drawing = deriveDrawing(withRetainers(['w2', 'w2']), db);
    expect(drawing.inlineParts?.map((p) => p.at)).toEqual([0.333, 0.667]);
  });

  it('are drawn on their leg from their profile, with a balloon keyed to their line', () => {
    off = registerDrawingArt({ profiles: { 'retainer-test': PROFILE } });
    const design = withRetainers(['w2', 'w3']);
    const n = deriveDrawing(design, db).bom.find((r) => r.reference === 'RETAINER')!.n;
    const svg = renderDrawingSheet(design, db);
    const parts = inlineGroups(svg);
    expect(parts).toHaveLength(2);
    expect(parts.every((g) => !g.includes('data-generic'))).toBe(true);
    // the balloon carries the line number
    const view = svg.slice(svg.indexOf('class="ra-assembly"'));
    expect(view).toMatch(new RegExp(`<text[^>]*>${n}</text>`));
  });

  it('fall back to a small dashed block with no profile', () => {
    const svg = renderDrawingSheet(withRetainers(['w2']), db);
    const parts = inlineGroups(svg);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toContain('data-generic="1"');
    expect(svg).toContain('Generic outline');
  });

  it('keep the INLINE MOLD line of a revision released under bands 7', () => {
    const drawing = deriveDrawing(withRetainers(['w2']), db, { rules: 'bands-7' });
    expect(drawing.bom.some((r) => r.reference === 'INLINE MOLD')).toBe(true);
    expect(drawing.bom.some((r) => r.reference === 'RETAINER')).toBe(false);
  });

  it('keep the line and the drawing of a revision released under bands 6', () => {
    off = registerDrawingArt({ profiles: { 'retainer-test': PROFILE } });
    const design = withRetainers(['w2']);
    const drawing = deriveDrawing(design, db, { rules: 'bands-6' });
    expect(drawing.bom.some((r) => r.reference === 'RETAINER' || r.reference === 'INLINE MOLD')).toBe(false);
    expect(drawing.inlineParts).toBeUndefined();
    expect(drawing.bands).toBe(6);
    expect(inlineGroups(renderDrawingSheet(design, db, { meta: { rules: 'bands-6' } }))).toEqual([]);
  });

  it('change nothing on a design that has none', () => {
    const design = loadDesign('dc-y-splitter');
    const today = renderDrawingSheet(design, db);
    expect(today).not.toContain('ra-inline');
    // the same sheet as under bands 6, but for the rules' own marks
    expect(deriveDrawing(design, db).bom).toEqual(deriveDrawing(design, db, { rules: 'bands-6' }).bom);
  });
});
