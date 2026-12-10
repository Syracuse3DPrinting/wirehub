/**
 * Removed pins: contacts pulled out of a connector. A removed pin carries
 * nothing (validation says so when something is joined to it), and a design
 * that has any is written at schema v7.
 */

import { describe, expect, it } from 'vitest';
import { loadDb } from '@wirehub/catalog';

import { REMOVED_PIN_SCHEMA_VERSION, removedPinsOf, setRemovedPins, toggleRemovedPin, upgradeDesignSchema, validateDesign, type CableDesign, type ConnectorDefinition, type Db } from '../src/index.ts';

const plug: ConnectorDefinition = {
  id: 'test-plug-6',
  label: 'Synthetic 6-pin plug',
  family: 'test',
  pins: Array.from({ length: 6 }, (_, i) => ({ id: String(i + 1), label: `Signal ${i + 1}` })),
  src: 'synthetic example',
};
const db: Db = { ...loadDb(), connectors: [...loadDb().connectors, plug] };

function lead(): CableDesign {
  return {
    schemaVersion: 4,
    id: 'synthetic-pulled-pins',
    label: 'Synthetic lead with pulled pins',
    src: 'synthetic example',
    instances: { connectors: [{ id: 'j1', def: 'test-plug-6' }, { id: 'j2', def: 'test-plug-6' }], segments: [{ id: 'w1', def: 'dc-2core-24awg' }], components: [], pcbas: [] },
    joints: [
      { a: { instance: 'w1', terminal: 'red', end: 'a' }, b: { instance: 'j1', terminal: '1' } },
      { a: { instance: 'w1', terminal: 'red', end: 'b' }, b: { instance: 'j2', terminal: '1' } },
    ],
  };
}

const codes = (design: CableDesign): string[] => validateDesign(design, db).filter((i) => /removed-pin/.test(i.code)).map((i) => i.code);

describe('removed pins', () => {
  it('records pins pulled from a plug, sorted, at schema v7, and puts them back', () => {
    const pulled = setRemovedPins(lead(), 'j1', ['6', '3']);
    expect(pulled.instances.connectors[0]?.removedPins).toEqual(['3', '6']);
    expect(pulled.schemaVersion).toBe(REMOVED_PIN_SCHEMA_VERSION);
    expect(codes(pulled)).toEqual([]);
    expect(removedPinsOf(pulled)).toEqual([{ instance: 'j1', connectorDef: 'test-plug-6', pins: ['3', '6'] }]);
    const back = toggleRemovedPin(toggleRemovedPin(pulled, 'j1', '3'), 'j1', '6');
    expect(back.instances.connectors[0]).not.toHaveProperty('removedPins');
    expect(upgradeDesignSchema({ ...back, schemaVersion: 7 }).design.schemaVersion).toBe(4);
  });

  it('refuses a removed pin something is joined to, and a pin the plug does not have', () => {
    expect(codes(setRemovedPins(lead(), 'j1', ['1']))).toEqual(['removed-pin-joined']);
    expect(codes({ ...lead(), instances: { ...lead().instances, connectors: [{ id: 'j1', def: 'test-plug-6', removedPins: ['9', '2', '2'] }, { id: 'j2', def: 'test-plug-6' }] } })).toEqual([
      'removed-pin-duplicate',
      'removed-pin-unknown',
    ]);
  });
});
