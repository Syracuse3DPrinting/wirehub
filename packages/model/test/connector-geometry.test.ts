/** A connector's envelope and mating face: checked, and carried into a cable end's fit context. */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';

import { buildFitContext, connectorGeometryProblems, validateDb } from '../src/index.ts';

const db = loadDb();
const facts = { revision: 1, savedAt: '2026-11-05T00:00:00.000Z', hub: null, modelOf: () => null };

describe('connector geometry', () => {
  const envelope = { bodyMm: [12, 6, 9] as [number, number, number], backshellZoneMm: 14, src: 'synthetic example' };
  const mating = { face: '-z' as const, clearanceMm: 0.5, src: 'synthetic example' };

  it('accepts an envelope and a mating face, and refuses a malformed one', () => {
    expect(connectorGeometryProblems({ envelope, mating })).toEqual([]);
    expect(connectorGeometryProblems({ mating: { face: 'front', src: 'x' } })).toEqual(['mating.face is one of +x, -x, +y, -y, +z, -z (the model frame\'s face that mates)']);
    expect(connectorGeometryProblems({ envelope: { bodyMm: [12, 0], backshellZoneMm: -1, src: '' } })).toHaveLength(3);
    const lib = { ...db, connectors: db.connectors.map((c) => (c.id === 'jst-xh-2-dc' ? { ...c, mating: { face: 'up', src: 'x' } as never } : c)) };
    expect(validateDb(lib).filter((i) => i.code === 'record-connector-geometry').map((i) => i.where)).toEqual(['connectors/jst-xh-2-dc']);
  });

  it('fills the fit context\'s envelope and mating from the definition; null when absent; exit stays null', () => {
    const lib = { ...db, connectors: db.connectors.map((c) => (c.id === 'jst-xh-2-dc' ? { ...c, envelope, mating } : c)) };
    const ctx = buildFitContext(loadDesign('dc-y-splitter'), lib, { kind: 'end', id: 'w2@b' }, facts);
    expect(ctx.connectors[0]).toMatchObject({ def: 'jst-xh-2-dc', envelope, mating });
    expect(ctx.ends.every((e) => e.exit === null)).toBe(true);
    const bare = buildFitContext(loadDesign('dc-y-splitter'), db, { kind: 'end', id: 'w2@b' }, facts);
    expect(bare.connectors[0]).toMatchObject({ envelope: null, mating: null });
  });
});
