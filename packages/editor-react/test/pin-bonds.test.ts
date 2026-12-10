/**
 * Pin bonds in the editor: one labelled bus per bond on the part, and the
 * reducer's bond edits (convert the part's bridges, take a pin out, delete).
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { deriveNets, withBondsAsJoints, type Db } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { PIN_LIST_BUS, busPaths, pinListBus, type Bridge } from '../src/bridge-bus.ts';
import { deriveFlow, deriveNodes } from '../src/derive.ts';
import { editorReducer, initialEditorState } from '../src/store.ts';

const db: Db = loadDb();
/** the example as it was drawn before bonds: each bond written out as same-connector joints */
const asJoints = (id: string) => withBondsAsJoints(loadDesign(id));
const netlist = (design: Parameters<typeof deriveNets>[0]): string[] =>
  deriveNets(design, db).map((n) => n.terminals.map((t) => t.key).sort().join(' ')).sort();

describe('a bond on the canvas', () => {
  it('is one bus with a tick at every pin and its label, even when the pins share a row', () => {
    const points = new Map([
      ['j1:4', { x: 10, y: 10 }],
      ['j1:5', { x: 20, y: 10 }],
      ['j1:9', { x: 40, y: 10 }],
    ]);
    const star = (b: string): Bridge => ({ a: 'j1:4', b, index: -1, selected: false, bond: { index: 0, label: 'GND' } });
    const [path, ...rest] = busPaths(points, [star('j1:5'), star('j1:9')], { gap: 4, toward: { x: 0, y: 100 } });
    expect(rest).toEqual([]);
    expect(path?.bond).toBe(0);
    expect(path?.joints).toEqual([]);
    expect(path?.label).toEqual({ text: 'GND', x: 43, y: 16.5, anchor: 'start' });
    expect(path?.d.match(/V/g)).toHaveLength(3);
  });

  it('reaches the connector node as its bridges', () => {
    let state = initialEditorState(asJoints('de9-crossover'), db);
    const bridges = state.design.joints.flatMap((j, i) => (j.a.instance === 'j1' && j.b.instance === 'j1' ? [i] : []));
    state = editorReducer(state, { type: 'joints-to-bond', indices: bridges });
    const node = deriveNodes(state.design, db).find((n) => n.id === 'j1');
    const onNode = (node?.data as { bridges?: Bridge[] } | undefined)?.bridges ?? [];
    expect(onNode.length).toBeGreaterThan(0);
    expect(onNode.every((b) => b.bond !== undefined && b.index === -1)).toBe(true);
    // the loopbacks 7–8 and 1–4–6: two nodes, two bonds
    expect(new Set(onNode.map((b) => b.bond?.index))).toEqual(new Set([0, 1]));
  });
});

describe('a bond on a pin list', () => {
  const rows = ['1', '2', '3', '4', '5', '6'].map((pin) => ({ key: `j1:${pin}`, side: 'right' as const }));
  const star = (pins: string[], index: number, label?: string): Bridge[] =>
    pins.slice(1).map((pin) => ({
      a: `j1:${pins[0]}`,
      b: `j1:${pin}`,
      index: -1,
      selected: false,
      bond: { index, ...(label === undefined ? {} : { label }) },
    }));

  it('is one trunk inside the dots, a tick and a junction per pin, its label above — in a gutter the rows make room for', () => {
    const { sides, gutter } = pinListBus(rows, star(['2', '4', '5'], 0, 'GND'));
    expect(sides).toHaveLength(1);
    const [side] = sides;
    const [path, ...rest] = side!.paths;
    expect(rest).toEqual([]);
    // the overlay's right edge is the part's edge, where the dots sit
    const trunk = side!.width - PIN_LIST_BUS.trunk;
    const y = (row: number): number => row * PIN_LIST_BUS.row + PIN_LIST_BUS.row / 2;
    expect(path!.d.startsWith(`M${trunk} ${y(1)}V${y(4)}`)).toBe(true);
    for (const row of [1, 3, 4]) expect(path!.d).toContain(`M${side!.width - PIN_LIST_BUS.dot} ${y(row)}H${trunk}`);
    expect(path!.junctions).toEqual([1, 3, 4].map((row) => ({ x: trunk, y: y(row) })));
    expect(path!.label).toMatchObject({ text: 'GND', x: trunk, anchor: 'middle' });
    expect(path!.label!.y).toBeLessThan(y(1));
    // the pin numbers sit clear of the trunk and its label
    expect(gutter.right).toBe(side!.width);
    expect(gutter.right).toBeGreaterThan(PIN_LIST_BUS.trunk);
    expect(gutter.left).toBe(0);
  });

  it('gives bonds whose rows overlap trunks of their own, and the gutter room for both', () => {
    const one = pinListBus(rows, star(['1', '4'], 0)).gutter.right;
    const { sides, gutter } = pinListBus(rows, [...star(['1', '4'], 0), ...star(['2', '6'], 1)]);
    const trunks = sides[0]!.paths.map((path) => Number(/^M([\d.]+)/.exec(path.d)![1]));
    expect(new Set(trunks).size).toBe(2);
    expect(gutter.right).toBe(one + PIN_LIST_BUS.lane);
    // apart on the column, one trunk is enough
    expect(pinListBus(rows, [...star(['1', '2'], 0), ...star(['4', '6'], 1)]).gutter.right).toBe(one);
  });
});

describe('a connector shown as its pin list', () => {
  it('lands every wire on its own row: the hidden face lends it no exit slots', () => {
    const design = loadDesign('de9-crossover');
    const list = deriveFlow(design, db, {});
    const j1 = list.nodes.find((n) => n.id === 'j1')!.data as { art?: unknown; fan?: unknown };
    expect(j1.art).toBeDefined();
    expect(j1.fan).toBeUndefined();
    const toJ1 = list.edges.filter((edge) => edge.source === 'j1' || edge.target === 'j1');
    expect(toJ1.length).toBeGreaterThan(0);
    for (const edge of toJ1) {
      const data = edge.data as { sourceSlot?: unknown; targetSlot?: unknown } | undefined;
      expect(data?.[edge.source === 'j1' ? 'sourceSlot' : 'targetSlot']).toBeUndefined();
    }
    // its face, when shown, still fans out
    const face = deriveFlow(design, db, { faces: ['j1'] }).nodes.find((n) => n.id === 'j1')!.data as { fan?: unknown };
    expect(face.fan).toBeDefined();
  });
});

describe('bond edits', () => {
  it('converts a part\'s bridges to a bond keeping the nets, then shrinks and deletes it, one undo step each', () => {
    const start = initialEditorState(asJoints('de9-crossover'), db);
    const bridges = start.design.joints.flatMap((j, i) => (j.a.instance === 'j1' && j.b.instance === 'j1' ? [i] : []));
    const bonded = editorReducer(start, { type: 'joints-to-bond', indices: bridges });
    expect(bonded.rejection).toBeUndefined();
    expect(netlist(bonded.design)).toEqual(netlist(start.design));
    const bond = bonded.design.instances.connectors.find((c) => c.id === 'j1')?.bonds?.[0];
    expect(bond?.pins.length).toBeGreaterThanOrEqual(2);

    const pin = bond!.pins[0]!;
    const shrunk = editorReducer(bonded, { type: 'remove-bond-pin', instance: 'j1', index: 0, pin });
    expect(shrunk.design.instances.connectors.find((c) => c.id === 'j1')?.bonds?.[0]?.pins ?? []).not.toContain(pin);

    const gone = editorReducer(bonded, { type: 'delete-bond', instance: 'j1', index: 0 });
    expect(gone.design.instances.connectors.find((c) => c.id === 'j1')?.bonds).toHaveLength(1);

    const refused = editorReducer(start, { type: 'add-bond', instance: 'j1', pins: ['1'] });
    expect(refused.rejection).toMatch(/two pins/);
  });
});
