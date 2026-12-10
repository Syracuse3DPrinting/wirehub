/**
 * A revision released before the three-band sheet (its release has no `layout: 'bands'`, so the
 * host passes `rules: 'before-bands'`) keeps the drawing and the BOM it was released with: the
 * one-band sheet and one BOM line per role. Today's rules draw the bands and group the parts.
 */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';

import { deriveBomSheet, renderDrawingSheet } from '../src/index.ts';

const db = loadDb();
const design = loadDesign('de9-crossover');

describe('a revision released before the three-band sheet', () => {
  it('keeps its one-band drawing and its BOM lines', () => {
    const before = { rules: 'before-bands' as const };
    expect(renderDrawingSheet(design, db, { meta: before })).not.toContain('ra-bands');
    expect(renderDrawingSheet(design, db)).toContain('ra-spaced');
    // released under the first bands: those bands, without today's spacing
    const first = renderDrawingSheet(design, db, { meta: { rules: 'bands-1' } });
    expect(first).toContain('ra-bands');
    expect(first).not.toContain('ra-spaced');
    // released under the spaced bands: they keep the cable cutaway; today's sheet has none
    expect(renderDrawingSheet(design, db, { meta: { rules: 'bands-2' } })).toContain('ra-cutaway');
    expect(renderDrawingSheet(design, db)).not.toContain('ra-cutaway');
    // released under bands 3 (no cutaway either): still drawn as then
    expect(renderDrawingSheet(design, db, { meta: { rules: 'bands-3' } })).toContain('ra-spaced');
    // released under bands 4: a grounded shell kept as the grey ring it was then drawn as
    expect(renderDrawingSheet(design, db, { meta: { rules: 'bands-4' } })).toContain('ra-spaced');
    const connectors = (rules?: typeof before) => deriveBomSheet(design, db, rules === undefined ? {} : { drawing: rules }).lines.filter((l) => l.category === 'connector').map((l) => l.quantity);
    expect(connectors(before)).toEqual(['1', '1']);
    expect(connectors()).toEqual(['2']);
  });
});
