/**
 * Two sheet rules of 2026-12-09: a breakout's legs are drawn in the design's leg order (release
 * layout `bands-6`; a revision released under `bands-5` keeps its order), and pins marked not
 * connected (`ncPins`) are crossed out under "X = Not connected", with no pull step.
 */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { setNcPins, validateDesign, type CableDesign } from '@wirehub/model';

import { deriveBench, renderDrawingSheet } from '../src/index.ts';

const db = loadDb();

/** the assembly view's leg plugs, top to bottom */
function legOrder(svg: string): string[] {
  const view = svg.slice(svg.indexOf('class="ra-assembly"'), svg.indexOf('class="ra-pin-band"'));
  return [...view.matchAll(/<text[^>]* y="(-?[\d.]+)"[^>]*>(P[23])<\/text>/g)].map((m) => ({ y: Number(m[1]), p: m[2]! })).sort((a, b) => a.y - b.y).map((m) => m.p);
}

describe('sheet rules of 2026-12-09', () => {
  it("draws a breakout's legs in the design's order; a bands-5 release keeps its own", () => {
    const design = loadDesign('dc-y-splitter');
    const swapped: CableDesign = { ...design, instances: { ...design.instances, breakouts: design.instances.breakouts!.map((b) => ({ ...b, legs: [...b.legs].reverse() })) } };
    expect(legOrder(renderDrawingSheet(design, db))).toEqual(['P2', 'P3']);
    expect(legOrder(renderDrawingSheet(swapped, db))).toEqual(['P3', 'P2']);
    expect(legOrder(renderDrawingSheet(swapped, db, { meta: { rules: 'bands-5' } }))).toEqual(['P2', 'P3']);
  });

  it('crosses out not-connected pins without a "Remove pins" line or a build step', () => {
    const design = setNcPins(loadDesign('de9-crossover'), 'j1', ['9']);
    expect(validateDesign(design, db).filter((i) => /nc-pin/.test(i.code))).toEqual([]);
    const svg = renderDrawingSheet(design, db);
    expect(svg).toContain('X = Not connected: 9');
    expect(svg).not.toContain('Remove pin');
    expect(svg).toMatch(/class="ra-removed" data-pin="9"/);
    expect(deriveBench(design, db).ends.every((end) => end.removedPins === undefined)).toBe(true);
    // a pin something is joined to cannot be marked
    expect(validateDesign(setNcPins(design, 'j1', ['2']), db).map((i) => i.code)).toContain('nc-pin-joined');
  });
});
