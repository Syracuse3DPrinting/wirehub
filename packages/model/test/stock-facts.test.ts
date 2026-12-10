/** A stock's fit facts: bend radius, lay pitch, filler / binder / tape layers and a lower-bound mass, checked and carried into the fit context. */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';

import { buildFitContext, formatMassPerLength, massIssues, roledLayers, stockFactProblems, validateDb, type WireDefinition } from '../src/index.ts';

const db = loadDb();
const twoCore = (): WireDefinition => structuredClone(db.wires.find((w) => w.id === 'dc-2core-24awg')!);

describe('stock facts', () => {
  it('accepts a rated bend radius, a lay pitch and a binder layer', () => {
    const w = twoCore();
    w.bendRadius = { staticMm: 25, dynamicMm: 60, basis: 'rated', src: 'synthetic example' };
    w.layPitch = { lengthMm: 80, hand: 'right', src: 'synthetic example' };
    w.structure.children.splice(w.structure.children.length - 1, 0, { kind: 'insulation', id: 'binder', role: 'binder', material: 'polyester tape', odMm: 3.4 });
    expect(stockFactProblems(w)).toEqual([]);
    expect(roledLayers(w.structure)).toEqual([{ path: 'binder', role: 'binder', odMm: 3.4 }]);
    expect(validateDb({ ...db, wires: db.wires.map((x) => (x.id === w.id ? w : x)) }).filter((i) => i.code === 'record-stock-facts')).toEqual([]);
  });

  it('refuses a malformed radius, pitch or layer role', () => {
    expect(stockFactProblems({ bendRadius: { staticMm: 30, dynamicMm: 20, basis: 'guess', src: '' } })).toEqual([
      'bendRadius.dynamicMm is at least staticMm (a cable flexed in use needs the larger radius)',
      'bendRadius.basis is rated or default',
      'bendRadius.src says where the radius comes from',
    ]);
    expect(stockFactProblems({ layPitch: { lengthMm: 0, hand: 'S', src: 'x', pitchMm: 3 } })).toHaveLength(3);
    const w = twoCore();
    w.structure.children.push({ kind: 'insulation', id: 'odd', role: 'padding' as never });
    expect(stockFactProblems(w)).toEqual(["'odd' has role \"padding\": an insulation layer's role is filler, binder, tape"]);
    const bad = validateDb({ ...db, wires: db.wires.map((x) => (x.id === w.id ? w : x)) }).filter((i) => i.code === 'record-stock-facts');
    expect(bad.map((i) => i.severity)).toEqual(['error']);
  });

  it('takes a mass basis, and shows a lower bound as ≥', () => {
    expect(massIssues({ massPerLength: { gPerM: 58.4, basis: 'lower-bound', src: 'x' } }, 'wires/x')).toEqual([]);
    expect(massIssues({ massPerLength: { gPerM: 58.4, basis: 'estimated' } }, 'wires/x').map((i) => i.message)).toEqual(["record 'wires/x': massPerLength.basis must be measured, calculated, lower-bound"]);
    expect(formatMassPerLength({ gPerM: 58.4, basis: 'lower-bound' })).toBe('≥ 58.4 g/m');
    expect(formatMassPerLength({ gPerM: 21, basis: 'measured' })).toBe('21 g/m');
  });

  it('goes into the fit context: minBendRadiusMm from the static radius, the lay pitch and the mass basis', () => {
    const w = twoCore();
    w.bendRadius = { staticMm: 25, dynamicMm: 60, basis: 'default', src: '6 × Ø, a default' };
    w.layPitch = { lengthMm: 80, hand: 'left', src: 'synthetic example' };
    w.massPerLength = { gPerM: 21, basis: 'lower-bound' };
    const lib = { ...db, wires: db.wires.map((x) => (x.id === w.id ? w : x)) };
    const ctx = buildFitContext(loadDesign('dc-y-splitter'), lib, { kind: 'breakout', id: 'bk1' }, { revision: 1, savedAt: '2026-11-05T00:00:00.000Z', hub: null, modelOf: () => null });
    const stock = ctx.stocks.find((s) => s.id === w.id)!;
    expect(stock).toMatchObject({ minBendRadiusMm: 25, bendRadius: w.bendRadius, layPitch: w.layPitch, massPerLength: { gPerM: 21, basis: 'lower-bound' } });
    const other = ctx.stocks.find((s) => s.id !== w.id)!;
    expect(other).toMatchObject({ minBendRadiusMm: null, bendRadius: null, layPitch: null });
  });
});
