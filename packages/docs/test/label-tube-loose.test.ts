/**
 * The tube a harness label gets on a loose bundle: sized from the loom, on the trunk and on a leg
 * past a breakout alike.
 */

import { loadDb } from '@wirehub/catalog';
import { withHarnessLabels, type Db } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { deriveHarnessLabels } from '../src/index.ts';
import { LOOSE, looseHarness, withLooseWires } from '../../model/test/fixtures/loose-bundle.ts';

/** The fixture's library with an 8 mm braided sleeve, and a loom that states no diameter of its own. */
function eightMmLoom(): Db {
  const db = withLooseWires(loadDb());
  return {
    ...db,
    wires: db.wires.map((wire) => {
      if (wire.id === LOOSE.sleeve) return { ...wire, odMm: 8 };
      if (wire.id !== LOOSE.bundle) return wire;
      return { ...wire, structure: { ...wire.structure, children: wire.structure.children.map((child) => (child.kind === 'insulation' ? (({ odMm: _od, ...rest }) => rest)(child) : child)) } } as typeof wire;
    }),
  };
}

describe('a harness label on a loose bundle', () => {
  const stockOf = (segment: string): unknown =>
    deriveHarnessLabels(withHarnessLabels(looseHarness(), [{ id: 'main', at: { segment, end: 'a', offsetMm: 40 } }]), eightMmLoom())[0]!.harness!.stock;

  it('takes the tube that fits the loom', () => {
    expect(stockOf(LOOSE.trunk)).toEqual({ preset: 'hse-17.7', picked: 'od', odMm: 8 });
  });

  it('takes the same tube on a leg that carries only some of the wires', () => {
    expect(stockOf(LOOSE.main)).toEqual({ preset: 'hse-17.7', picked: 'od', odMm: 8 });
    expect(stockOf(LOOSE.branch)).toEqual({ preset: 'hse-17.7', picked: 'od', odMm: 8 });
  });
});
