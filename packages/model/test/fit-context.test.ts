/** Fit context on the starter catalog's Y cable: the breakout's mold, a cable end's shell, the canonical form. */

import { describe, expect, it } from 'vitest';
import { loadDb, loadDesign } from '@wirehub/catalog';

import { buildFitContext, fitContextCanonical, fitContextChanges, FitTargetMissing, moldProblems, normaliseMold, parseFitTarget, unitVector, recordMetaIssues, type CableDesign, type FitModelResolver } from '../src/index.ts';

const db = loadDb();
const y = (): CableDesign => structuredClone(loadDesign('dc-y-splitter'));
const noModels: FitModelResolver = () => null;
const facts = { revision: 3, savedAt: '2026-11-05T12:00:00.000Z', hub: null, modelOf: noModels };

describe('fit targets', () => {
  it('reads the three slot kinds and refuses anything else', () => {
    expect(parseFitTarget('breakout:bk1')).toEqual({ kind: 'breakout', id: 'bk1' });
    expect(parseFitTarget('end:w1@b')).toEqual({ kind: 'end', id: 'w1@b' });
    expect(parseFitTarget('shell:m1')).toEqual({ kind: 'shell', id: 'm1' });
    for (const bad of ['bk1', 'mold:bk1', 'end:w1', 'end:w1@c', 'breakout:', 'shell:a b', 42]) expect(parseFitTarget(bad), String(bad)).toBeUndefined();
  });
});

describe('the Y breakout', () => {
  it('lists the stem and both legs, every conductor fate and what it is soldered to', () => {
    const ctx = buildFitContext(y(), db, { kind: 'breakout', id: 'bk1' }, facts);
    expect(ctx.schema).toBe('wirehub.fit-context/1');
    expect(ctx.design).toEqual({ id: 'dc-y-splitter', label: y().label, revision: 3, savedAt: facts.savedAt });
    expect(ctx.target).toMatchObject({ kind: 'breakout', id: 'bk1', role: 'Y split', currentPart: { instance: 'm1', kind: 'mechanical', def: 'overmold-y' } });
    expect(ctx.target.currentPart).not.toHaveProperty('model');
    expect(ctx.ends.map((e) => `${e.segment}@${e.end}:${e.role}`)).toEqual(['w1@b:trunk', 'w2@a:leg', 'w3@a:leg']);
    expect(ctx.ends[0]).toMatchObject({ stock: 'shielded-2pair-24awg', segmentRole: 'stem', lengthMm: 1500, scope: null, exit: null });
    expect(ctx.stocks.map((s) => s.id)).toEqual(['dc-2core-24awg', 'shielded-2pair-24awg']);
    expect(ctx.stocks[0]!.minBendRadiusMm).toBeNull();
    expect(ctx.conductors.find((c) => c.end === 'w1@b' && c.path === 'pair-1.a')).toEqual({ end: 'w1@b', path: 'pair-1.a', fate: 'terminated', to: ['w2:red@a'] });
    expect(ctx.conductors.find((c) => c.path === 'drain')).toEqual({ end: 'w1@b', path: 'drain', fate: 'nc', reason: 'cut back with the foil in the mold' });
    expect(ctx.housed).toEqual([]);
    expect(ctx.connectors).toEqual([]);
    expect(ctx.notes).toEqual(y().notes);
  });

  it('names a pass-through leg by its end', () => {
    const d = y();
    const bk = d.instances.breakouts![0]!;
    bk.conductors = bk.conductors.map((c) => (c.segment === 'w1' && c.path === 'pair-1.a' ? { segment: 'w1', path: 'pair-1.a', fate: 'through', leg: 'w2' } : c));
    const ctx = buildFitContext(d, db, { kind: 'breakout', id: 'bk1' }, facts);
    expect(ctx.conductors.find((c) => c.path === 'pair-1.a')).toMatchObject({ fate: 'through', leg: 'w2@a' });
  });

  it('refuses a slot the design does not have', () => {
    expect(() => buildFitContext(y(), db, { kind: 'breakout', id: 'bk9' }, facts)).toThrow(FitTargetMissing);
    expect(() => buildFitContext(y(), db, { kind: 'end', id: 'w9@a' }, facts)).toThrow(FitTargetMissing);
    expect(() => buildFitContext(y(), db, { kind: 'shell', id: 'm9' }, facts)).toThrow(FitTargetMissing);
  });
});

describe('a cable end', () => {
  it('gives the connector it lands on and each conductor\'s landing', () => {
    const models: FitModelResolver = (kind, id) => (kind === 'connectors' && id === 'jst-xh-2-dc' ? { url: '/api/assets/abc', asset: 'abc', sha256: null, format: 'glb', sourceKind: 'vendor' } : null);
    const ctx = buildFitContext(y(), db, { kind: 'end', id: 'w2@b' }, { ...facts, modelOf: models });
    expect(ctx.connectors.map((c) => c.instance)).toEqual(['j2']);
    expect(ctx.connectors[0]).toMatchObject({ def: 'jst-xh-2-dc', role: 'channel 1 plug', mating: null, envelope: null, model: { asset: 'abc' } });
    expect(ctx.ends.map((e) => `${e.segment}@${e.end}`)).toEqual(['w2@b']);
    expect(ctx.conductors).toEqual([
      { end: 'w2@b', path: 'red', fate: 'terminated', to: ['j2:1'] },
      { end: 'w2@b', path: 'black', fate: 'terminated', to: ['j2:2'] },
    ]);
    expect(ctx.target.currentPart).toBeNull();
  });

  it('the shell at the supply end is the end target\'s current part, and a shell target reads its connector', () => {
    const d = y();
    d.instances.mechanical!.push({ id: 'm2', def: 'shell-generic-hood', qty: 1, attachedTo: 'j1' });
    const lib = { ...db, mechanicals: [...(db.mechanicals ?? []), { id: 'shell-generic-hood', label: 'Hood', kind: 'shell' as const, src: 'synthetic example' }] };
    const end = buildFitContext(d, lib, { kind: 'end', id: 'w1@a' }, facts);
    expect(end.target.currentPart).toMatchObject({ instance: 'm2', def: 'shell-generic-hood' });
    const shell = buildFitContext(d, lib, { kind: 'shell', id: 'm2' }, facts);
    expect(shell.connectors.map((c) => c.instance)).toEqual(['j1']);
    expect(shell.ends.map((e) => `${e.segment}@${e.end}`)).toEqual(['w1@a']);
    expect(fitContextChanges(end, shell)).toContain('target');
  });
});

describe('the canonical form', () => {
  it('is the same JSON whatever the key order, and leaves sha256 out', () => {
    const ctx = buildFitContext(y(), db, { kind: 'breakout', id: 'bk1' }, facts);
    const shuffled = Object.fromEntries(Object.entries(ctx).reverse()) as typeof ctx;
    expect(fitContextCanonical(shuffled)).toBe(fitContextCanonical(ctx));
    expect(fitContextCanonical({ ...ctx, sha256: 'f'.repeat(64) })).toBe(fitContextCanonical(ctx));
    expect(fitContextCanonical(ctx)).not.toContain('\n');
    expect(Object.keys(JSON.parse(fitContextCanonical(ctx)) as object)).toEqual(['conductors', 'connectors', 'ends', 'housed', 'processes', 'stocks', 'target']);
  });

  it('changes when the stock changes, not when only the revision, save time, hub or notes move', () => {
    const before = buildFitContext(y(), db, { kind: 'breakout', id: 'bk1' }, facts);
    const noted = y();
    noted.notes = [...(noted.notes ?? []), 'a new note'];
    const later = buildFitContext(noted, db, { kind: 'breakout', id: 'bk1' }, { ...facts, revision: 4, savedAt: '2026-11-06T09:00:00.000Z', hub: 'https://hub.example.com' });
    expect(later.design.revision).toBe(4);
    expect(later.notes).toContain('a new note');
    expect(fitContextCanonical(later)).toBe(fitContextCanonical(before));
    expect(fitContextChanges(before, later)).toEqual([]);
    const thicker = { ...db, wires: db.wires.map((w) => (w.id === 'dc-2core-24awg' ? { ...w, odMm: 9.5 } : w)) };
    expect(fitContextChanges(before, buildFitContext(y(), thicker, { kind: 'breakout', id: 'bk1' }, facts))).toEqual(['stocks']);
  });
});

describe('mold block and binding shapes', () => {
  it('checks a mold block', () => {
    expect(moldProblems({ body: 'outer', pairWith: 'inner-mold', material: 'TPE 70A', exits: [{ end: 'w1@b', positionMm: [0, 0, 12], direction: [0, 0, 1] }] })).toEqual([]);
    expect(moldProblems({ body: 'middle' })).toEqual(['mold.body is inner or outer']);
    expect(moldProblems({ body: 'inner', exits: [{ end: 'w1', positionMm: [0, 0], direction: [] }] })).toHaveLength(3);
    expect(moldProblems({ body: 'inner', shotMassG: 4 })).toEqual(['mold.shotMassG is not a field of a mold']);
    // the old angles are refused with what replaces them; a zero, non-finite or unscaled direction is refused
    expect(moldProblems({ body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], directionDeg: [180] }] })).toEqual(["mold.exits[0].directionDeg is replaced by direction: [x, y, z], a unit vector in the part's STEP frame"]);
    expect(moldProblems({ body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], direction: [0, 0, 0] }] })).toEqual(['mold.exits[0].direction has no length: it is the way the cable leaves, not zero']);
    expect(moldProblems({ body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], direction: [0, Infinity, 1] }] })).toHaveLength(1);
    expect(moldProblems({ body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], direction: [0, 3, 4] }] })).toEqual(['mold.exits[0].direction is a unit vector (length 1)']);
    // a publish scales it, and names the pair by its item key; the record keeps an id
    expect(normaliseMold({ body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], direction: [0, 3, -4] }] })).toEqual({ body: 'inner', exits: [{ end: 'w1@b', positionMm: [0, 0, 0], direction: [0, 0.6, -0.8] }] });
    expect(unitVector([0, 0, 0])).toBeUndefined();
    expect(moldProblems({ body: 'inner', pairWith: 'Outer_Key' })).toEqual(["mold.pairWith is the paired mold's record id"]);
    expect(moldProblems({ body: 'inner', pairWith: 'Outer_Key' }, { pairWith: 'key' })).toEqual([]);
  });

  it('checks a binding on cadSource', () => {
    const cadSource = { system: 'cad', project: 'p', item: 'k', revision: 'r1', publishedAt: '2026-11-05T00:00:00.000Z', files: [] };
    const ok = { ...cadSource, fitContext: { design: 'dc-y-splitter', target: 'breakout:bk1', sha256: 'a'.repeat(64), revision: 2 } };
    expect(recordMetaIssues({ cadSource: ok }, 'mechanicals/x')).toEqual([]);
    const accepted = { ...ok, fitContext: { ...ok.fitContext, accepted: { sha256: 'b'.repeat(64), by: 'A. Person', at: '2026-11-05T00:00:00.000Z' } } };
    expect(recordMetaIssues({ cadSource: accepted }, 'mechanicals/x')).toEqual([]);
    const bad = { ...cadSource, fitContext: { design: 'dc-y-splitter', target: 'mold:bk1', sha256: 'nope' } };
    expect(recordMetaIssues({ cadSource: bad }, 'mechanicals/x').map((i) => i.code)).toEqual(['record-cad-source']);
  });
});
