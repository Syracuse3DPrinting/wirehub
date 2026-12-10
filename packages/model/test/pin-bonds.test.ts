/**
 * Pin bonds: a connector's common pins as one node. The migration from
 * same-instance joint chains keeps the netlist exactly; validation catches
 * the malformed ones; the edits keep one bond per node.
 */

import { describe, expect, it } from 'vitest';
import { loadDb } from '@wirehub/catalog';

import {
  addPinBond,
  bondsFromJoints,
  comparePinIds,
  deriveNets,
  jointsToBond,
  PIN_BOND_SCHEMA_VERSION,
  removePinFromBond,
  upgradeDesignSchema,
  validateDesign,
  type CableDesign,
  type ConnectorDefinition,
  type Db,
  type Joint,
} from '../src/index.ts';

const GROUNDS = ['4', '5', '9', '13', '14', '17', '18', '21'];

/** A synthetic 21-pin plug: grounds tagged `gnd`, the rest plain signals. */
const plug: ConnectorDefinition = {
  id: 'test-plug-21',
  label: 'Synthetic 21-pin plug',
  family: 'test',
  pins: Array.from({ length: 21 }, (_, i) => {
    const id = String(i + 1);
    return GROUNDS.includes(id) ? { id, label: 'GND', signal: 'gnd' } : { id, label: `Signal ${id}` };
  }),
  src: 'synthetic example',
};

/** The same plug with a +5 V supply on pin 1 and a +12 V supply on pin 2. */
const powered: ConnectorDefinition = {
  ...plug,
  id: 'test-plug-21-powered',
  pins: plug.pins.map((p) => (p.id === '1' ? { id: '1', label: '+5V', signal: 'pwr-5v' } : p.id === '2' ? { id: '2', label: '+12V', signal: 'pwr-12v' } : p)),
};

const base = loadDb();
const db: Db = { ...base, connectors: [...base.connectors, plug, powered] };

const j = (a: string, b: string, note?: string, instance = 'j1'): Joint => ({
  a: { instance, terminal: a },
  b: { instance, terminal: b },
  ...(note === undefined ? {} : { note }),
});

/** A SCART-like lead: one core to each end's 20, one core's return through the bonded grounds. */
function chainDesign(): CableDesign {
  return {
    schemaVersion: 4,
    id: 'synthetic-bonded-lead',
    label: 'Synthetic bonded lead',
    src: 'synthetic example',
    instances: {
      connectors: [
        { id: 'j1', def: 'test-plug-21' },
        { id: 'j2', def: 'test-plug-21' },
      ],
      segments: [{ id: 'w1', def: 'dc-2core-24awg' }],
      components: [],
      pcbas: [],
    },
    joints: [
      { a: { instance: 'w1', terminal: 'red', end: 'a' }, b: { instance: 'j1', terminal: '20' } },
      { a: { instance: 'w1', terminal: 'red', end: 'b' }, b: { instance: 'j2', terminal: '20' } },
      { a: { instance: 'w1', terminal: 'black', end: 'a' }, b: { instance: 'j1', terminal: '13' } },
      { a: { instance: 'w1', terminal: 'black', end: 'b' }, b: { instance: 'j2', terminal: '4' } },
      // the ground chain on j1, in the order someone happened to draw it
      j('13', '4', 'grounds commoned in the hood'),
      j('13', '9', 'grounds commoned in the hood'),
      j('14', '13'),
      j('5', '4', 'short  bridge'),
      j('17', '13'),
      j('18', '17'),
      j('21', '18', 'grounds commoned in the hood'),
      // a non-ground strap on j1, and two grounds on j2
      j('8', '16'),
      j('4', '5', undefined, 'j2'),
    ],
  };
}

const netlist = (design: CableDesign): string[] =>
  deriveNets(design, db)
    .map((net) => net.terminals.map((t) => t.key).sort().join(' '))
    .sort();

describe('bondsFromJoints', () => {
  const before = chainDesign();
  const { design: after, bonds, changed } = bondsFromJoints(before, db);

  it('keeps the netlist exactly', () => {
    expect(changed).toBe(true);
    expect(netlist(after)).toEqual(netlist(before));
  });

  it('makes one bond per connected group, pins in natural order, GND only for grounds', () => {
    expect(after.instances.connectors[0]!.bonds).toEqual([
      { pins: GROUNDS, label: 'GND', note: 'grounds commoned in the hood · short bridge' },
      { pins: ['8', '16'] },
    ]);
    expect(after.instances.connectors[1]!.bonds).toEqual([{ pins: ['4', '5'], label: 'GND' }]);
    expect(bonds).toHaveLength(3);
  });

  it('removes the same-instance joints, keeps the wiring, and is v6 and clean', () => {
    expect(after.joints).toEqual(before.joints.slice(0, 4));
    expect(after.schemaVersion).toBe(PIN_BOND_SCHEMA_VERSION);
    expect(upgradeDesignSchema(after).changed).toBe(false);
    expect(validateDesign(after, db).filter((i) => i.code.startsWith('bond'))).toEqual([]);
  });

  it('is idempotent', () => {
    const again = bondsFromJoints(after, db);
    expect(again.changed).toBe(false);
    expect(again.design).toBe(after);
  });
});

describe('pin bond validation', () => {
  const withBonds = (bonds: unknown, joints: Joint[] = []): CableDesign => {
    const d = chainDesign();
    return { ...d, schemaVersion: 6, joints: [...d.joints.slice(0, 4), ...joints], instances: { ...d.instances, connectors: [{ id: 'j1', def: 'test-plug-21', bonds: bonds as never }, d.instances.connectors[1]!] } };
  };
  const codes = (d: CableDesign): string[] => validateDesign(d, db).filter((i) => i.code.includes('bond')).map((i) => i.code).sort();

  it('flags one pin, an unknown pin, a repeated pin, a pin in two bonds and a joint inside a bond', () => {
    expect(codes(withBonds([{ pins: ['4'] }]))).toEqual(['bond-too-few-pins']);
    expect(codes(withBonds([{ pins: ['4', '99'] }]))).toEqual(['bond-pin-unknown']);
    expect(codes(withBonds([{ pins: ['4', '5', '4'] }]))).toEqual(['bond-pin-duplicate']);
    expect(codes(withBonds([{ pins: ['4', '5'] }, { pins: ['5', '9'] }]))).toEqual(['bond-pin-shared']);
    const dup = validateDesign(withBonds([{ pins: ['4', '5'] }], [j('4', '5')]), db).find((i) => i.code === 'bond-duplicates-joint');
    expect(dup?.severity).toBe('warning');
    expect(codes(withBonds({ pins: ['4'] }))).toEqual(['invalid-bonds']);
  });

  it('flags a bond that shorts a supply to ground or joins two supplies, never grounds bonded together', () => {
    const on = (pins: string[]): string[] => {
      const d = withBonds([{ pins }]);
      return codes({ ...d, instances: { ...d.instances, connectors: [{ ...d.instances.connectors[0]!, def: 'test-plug-21-powered' }, d.instances.connectors[1]!] } });
    };
    expect(on(GROUNDS)).toEqual([]);
    expect(on(['1', '4', '5'])).toEqual(['bond-rail-short']);
    expect(on(['1', '2'])).toEqual(['bond-rail-mismatch']);
  });

  it('catches a short made through two bonds, however many bonds the design has', () => {
    const d = chainDesign();
    const fillers = Array.from({ length: 21 }, (_, i) => ({ id: `f${i + 1}`, def: 'test-plug-21', bonds: [{ pins: ['6', '7'] }, { pins: ['10', '11'] }] }));
    const short: CableDesign = {
      ...d,
      schemaVersion: 6,
      joints: d.joints.slice(0, 4),
      instances: {
        ...d.instances,
        // j1's +5 V pin bonded to its pin 20, which the red core carries to j2's 20, bonded to j2's ground
        connectors: [{ id: 'j1', def: 'test-plug-21-powered', bonds: [{ pins: ['1', '20'] }] }, { id: 'j2', def: 'test-plug-21', bonds: [{ pins: ['20', '4'] }] }, ...fillers],
      },
    };
    expect(codes(short)).toContain('bond-rail-short');
  });
});

describe('pin bond edits', () => {
  it('adding pins that touch a bond merges into one bond and drops the joints inside it', () => {
    let d = bondsFromJoints(chainDesign(), db).design;
    d = addPinBond({ ...d, joints: [...d.joints, j('16', '9')] }, 'j1', ['16', '9']);
    expect(d.instances.connectors[0]!.bonds).toHaveLength(1);
    expect(d.instances.connectors[0]!.bonds![0]!.pins).toEqual(['4', '5', '8', '9', '13', '14', '16', '17', '18', '21']);
    expect(d.joints.some((x) => x.a.instance === 'j1' && x.b.instance === 'j1')).toBe(false);
  });

  it('keeps a joint made through a carrier hole between two pins it bonds', () => {
    const through: Joint = { ...j('8', '16'), through: { instance: 'j2', terminal: '1' } };
    const d = addPinBond({ ...chainDesign(), joints: [...chainDesign().joints, through] }, 'j1', ['8', '16']);
    expect(d.joints).toContainEqual(through);
  });

  it('a bond left with one pin goes, and the document drops back below v6', () => {
    const d0 = addPinBond(chainDesign(), 'j1', ['8', '16']);
    expect(d0.schemaVersion).toBe(6);
    const d = removePinFromBond({ ...d0, joints: d0.joints.filter((x) => x.a.instance !== x.b.instance) }, 'j1', 0, '8');
    expect(d.instances.connectors[0]!.bonds).toBeUndefined();
    expect(d.schemaVersion).toBe(4);
  });

  it('converts a selected chain of joints only', () => {
    const d = jointsToBond(chainDesign(), db, [4, 5, 6]);
    expect(d.instances.connectors[0]!.bonds).toEqual([{ pins: ['4', '9', '13', '14'], label: 'GND', note: 'grounds commoned in the hood' }]);
    expect(d.joints).toHaveLength(chainDesign().joints.length - 3);
  });

  it('orders pins naturally', () => {
    expect(['10', '2', 'A10', 'A2', 'shell', '1'].sort(comparePinIds)).toEqual(['1', '2', '10', 'A2', 'A10', 'shell']);
  });
});
