/** A binder over the lay draws as its own ring under the foil, and is never taken for the jacket. */

import { describe, expect, it } from 'vitest';
import { loadDb } from '@wirehub/catalog';
import type { WireDefinition } from '@wirehub/model';

import { crossSectionLayout } from '../src/index.ts';

describe('cross-section wraps', () => {
  it('draws a filler, binder or tape between the cores and the overall shield', () => {
    const stock = structuredClone(loadDb().wires.find((w) => w.id === 'multicore-3coax-4core')!) as WireDefinition;
    const before = crossSectionLayout(stock)!;
    const foil = stock.structure.children.findIndex((c) => c.id === 'foil');
    stock.structure.children.splice(foil, 0, { kind: 'insulation', id: 'binder', role: 'binder', material: 'polyester tape', odMm: 7.1 });
    const cs = crossSectionLayout(stock)!;
    expect(cs.jacket).toMatchObject({ elementPath: 'jacket', odMm: 8 });
    expect(cs.wraps?.map((r) => [r.elementPath, r.role, r.odMm])).toEqual([['binder', 'binder', 7.1]]);
    expect(cs.wraps![0]!.r).toBeLessThanOrEqual(cs.overallShield!.r);
    expect(cs.key.some((k) => k.text.startsWith('binder'))).toBe(true);
    expect(before.wraps).toBeUndefined();
  });
});
