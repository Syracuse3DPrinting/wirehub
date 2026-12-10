/**
 * A pin bond on the documents: the build sheet says "bond together", once per
 * bond, and every derived view built on the nets reads the same as it did with
 * the joint chain the bond replaced. The example ships with bonds; `before`
 * is it with each bond written back out as same-connector joints.
 */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';
import { withBondsAsJoints } from '@wirehub/model';

import { deriveBomSheet, deriveDrawing, deriveTestSpec, renderBuildSheet } from '../src/index.ts';
import { deriveBench } from '../src/bench/model.ts';

const db = loadDb();
const after = loadDesign('de9-crossover');
const before = withBondsAsJoints(after);

describe('a design whose loopback jumpers became pin bonds', () => {
  it('has the bonds and no same-connector joints', () => {
    expect(after.instances.connectors.some((c) => (c.bonds ?? []).length > 0)).toBe(true);
    expect(after.joints.some((j) => j.a.instance === j.b.instance)).toBe(false);
  });

  it('lists one bond line per bond on the build sheet instead of a bridge per pair', () => {
    const bridges = deriveBench(before, db).ends.flatMap((e) => e.bridges);
    const bonds = deriveBench(after, db).ends.flatMap((e) => e.bridges);
    expect(bridges.length).toBeGreaterThan(bonds.length);
    expect(bonds.every((b) => b.bond !== undefined)).toBe(true);
    const html = renderBuildSheet(after, db);
    expect(html).toContain('Bond together on j1: 1, 4, 6 — method at the builder&#39;s discretion');
    expect(renderBuildSheet(before, db)).not.toContain('Bond together');
  });

  it('keeps the test spec, the drawing and the BOM exactly', () => {
    expect(deriveTestSpec(after, db)).toEqual(deriveTestSpec(before, db));
    // the faces now draw a bond (a short bar, or a GND list); with the rules of a revision released
    // before that, the drawing is the joint chain's exactly
    expect(deriveDrawing(after, db, { rules: 'before-assembly' })).toEqual(deriveDrawing(before, db, { rules: 'before-assembly' }));
    expect(deriveBomSheet(after, db)).toEqual(deriveBomSheet(before, db));
  });
});
