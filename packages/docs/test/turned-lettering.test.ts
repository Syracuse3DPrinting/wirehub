/**
 * Release layout `bands-8` (2026-12-09): a part drawn pointing left is turned half round, never
 * mirrored; the lettering its view keeps apart (`marks`) is turned back about its own box so it
 * reads, and the title is held to its measured width (`textLength`) after being fitted for any face
 * of its stack. A revision released under `bands-7` keeps its bytes: the marks turn with the part,
 * the title carries no `textLength`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';

import { registerDrawingArt, renderDrawingSheet, type ProfileArt } from '../src/index.ts';

const db = loadDb();
const design = loadDesign('dc-y-splitter');

/** a 20 × 8 mm body, its cable leaving at x 0, lettering in the middle */
const PROFILE: ProfileArt = {
  label: 'test plug',
  units: 'mm',
  view: 'top',
  views: {
    top: {
      box: [0, -4, 20, 4],
      fills: [{ d: 'M0 -4L20 -4L20 4L0 4Z' }],
      edges: 'M0 -4L20 -4L20 4L0 4Z',
      marks: 'M6 -1L14 -1L14 1L6 1Z',
      exit: [0, 0],
      mating: [20, 0],
    },
  },
  src: 'synthetic example',
};

let off: (() => void) | undefined;
afterEach(() => {
  off?.();
  off = undefined;
});

describe('lettering on a turned end', () => {
  it('reads today, and turns with the part on a revision released under bands 7', () => {
    const ids = new Set([...design.instances.connectors.map((c) => c.def)]);
    off = registerDrawingArt({ profiles: Object.fromEntries([...ids].map((id) => [id, PROFILE])) });
    const today = renderDrawingSheet(design, db);
    // a turned end draws its lettering apart, turned back about the lettering's centre (10, 0)
    expect(today).toContain('<path d="M6 -1L14 -1L14 1L6 1Z" transform="rotate(180 10 0)"');
    expect(today).toMatch(/data-frame-field="title"/);
    expect(today).toMatch(/textLength="[\d.]+" lengthAdjust="spacingAndGlyphs"[^>]*data-frame-field="title"/);
    const released = renderDrawingSheet(design, db, { meta: { rules: 'bands-7' } });
    expect(released).not.toContain('rotate(180');
    expect(released).toContain('M0 -4L20 -4L20 4L0 4ZM6 -1L14 -1L14 1L6 1Z');
    expect(released).not.toContain('textLength');
  });
});
