/**
 * A board whose connector footprint arrives empty (`integratedConnectors[].fitted: 'separately'`):
 * the connector is bought and fitted when the cable is built, so the drawing sheet and the BOM
 * list it as a part of its own beside the board. The synthetic SCART extension, with its male end
 * on the board's own footprint and no separate connector instance.
 */

import { validateDb, type CableDesign, type Db, type IntegratedConnectorFitting } from '@wirehub/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { deriveBom, deriveDrawing } from '../src/index.ts';
import { registerScartArt, scartExtension } from './fixtures/scart-extension.ts';

/** The extension with no `p2` instance: the plug is the board's footprint, fitted as `fitted` says. */
function onFootprint(fitted?: IntegratedConnectorFitting): { db: Db; design: CableDesign } {
  const { db, design } = scartExtension();
  return {
    db: {
      ...db,
      pcbas: db.pcbas.map((p) =>
        p.id === 'synthetic-scart-board'
          ? { ...p, integratedConnectors: (p.integratedConnectors ?? []).map((e) => (fitted === undefined ? e : { ...e, fitted })) }
          : p,
      ),
    },
    design: {
      ...design,
      instances: { ...design.instances, connectors: design.instances.connectors.filter((c) => c.id !== 'p2') },
      joints: design.joints.filter((j) => j.a.instance !== 'p2' && j.b.instance !== 'p2'),
    },
  };
}

let off: () => void = () => {};
beforeAll(() => {
  off = registerScartArt();
});
afterAll(() => off());

describe('a board connector fitted separately', () => {
  it('is part of the populated board on the drawing BOM unless fitted separately', () => {
    const rows = (fitted?: IntegratedConnectorFitting): string[][] => {
      const { db, design } = onFootprint(fitted);
      return deriveDrawing(design, db).bom.map((r) => [r.reference, r.material]);
    };
    expect(rows()).toEqual([
      ['P1', 'Female SCART socket'],
      ['CABLE', '6+2C 75 OHM MINI-COAX'],
      ['P2 PCBA', 'PCA-09001 Rev1'],
    ]);
    expect(rows('separately')).toEqual([
      ['P1', 'Female SCART socket'],
      ['P2', 'Male SCART plug'],
      ['CABLE', '6+2C 75 OHM MINI-COAX'],
      ['P2 PCBA', 'PCA-09001 Rev1'],
    ]);
  });

  it('is a connector line to buy in the BOM, once per board occurrence', () => {
    const connectorLines = (fitted?: IntegratedConnectorFitting) => {
      const { db, design } = onFootprint(fitted);
      return deriveBom(design, db).lines.filter((l) => l.category === 'connector' && l.ref === 'scart-male');
    };
    expect(connectorLines()).toEqual([]);
    const [line, ...rest] = connectorLines('separately');
    expect(rest).toEqual([]);
    expect(line).toMatchObject({ qty: 1, provenance: ['u2'] });
    expect(line!.detail).toContain('when the cable is built');

    // a connector instance standing for that footprint is the part itself: still one, never two
    const { db, design } = scartExtension();
    const fittedDb: Db = {
      ...db,
      pcbas: db.pcbas.map((p) => (p.id === 'synthetic-scart-board' ? { ...p, integratedConnectors: p.integratedConnectors!.map((e) => ({ ...e, fitted: 'separately' as const })) } : p)),
    };
    const males = deriveBom(design, fittedDb).lines.filter((l) => l.category === 'connector' && l.ref === 'scart-male');
    expect(males.map((l) => [l.qty, l.provenance])).toEqual([[1, ['p2']]]);
  });

  it('refuses a fitting it does not know', () => {
    const { db } = onFootprint('fitted-later' as IntegratedConnectorFitting);
    expect(validateDb(db).filter((i) => i.code === 'unknown-connector-fitting')).toHaveLength(1);
    expect(validateDb(onFootprint('separately').db).filter((i) => i.code === 'unknown-connector-fitting')).toEqual([]);
  });
});
