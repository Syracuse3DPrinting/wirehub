// @vitest-environment jsdom
/**
 * A pin bond on the selected net: its bus lights as a whole, and its pins'
 * rows are not boxed one by one on top of it. A net member that is not in
 * the bond (the wire's far end) still highlights as before. The hover
 * highlight does the same through its generated stylesheet.
 */

import './reactflow-jsdom.ts';

import { addPinBond, type Db } from '@wirehub/model';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { bondsOnNet, type BusPath } from '../src/bridge-bus.ts';
import { CableEditor } from '../src/CableEditor.tsx';
import { netHoverCss, netHoverIndex } from '../src/net-hover.tsx';
import { loadDbFromDisk, loadDesignFromDisk } from './fixture.ts';

const db: Db = loadDbFromDisk();

afterEach(cleanup);

/** de9-crossover with j1's 5 (wired to j2:5) bonded to the spare pin 9 */
const design = addPinBond(loadDesignFromDisk('de9-crossover'), 'j1', ['5', '9'], { label: 'GND', note: 'Pin 9 is bonded to ground.' });

describe('bondsOnNet', () => {
  const path = (keys: string[], bond?: number): BusPath => ({ d: 'M0 0', keys, joints: [], selected: false, ...(bond === undefined ? {} : { bond }) });

  it('lights a bond with a pin on the net and quiets all its pins, leaving plain bridges and other bonds alone', () => {
    const on = new Set(['j1:5']);
    const { paths, quiet } = bondsOnNet([path(['j1:5', 'j1:9'], 0), path(['j1:7', 'j1:8'], 1), path(['j1:5', 'j1:2'])], (key) => on.has(key));
    expect(paths.map((p) => p.onNet)).toEqual([true, undefined, undefined]);
    expect([...quiet].sort()).toEqual(['j1:5', 'j1:9']);
  });
});

describe('selecting a bonded pin', () => {
  it('lights the bond bus instead of boxing the bonded rows; the far end of the wire still highlights', () => {
    const { container } = render(<CableEditor design={design} db={db} />);
    const row = (key: string): HTMLElement => container.querySelector<HTMLElement>(`.cs-row[data-terminal="${key}"]`)!;
    fireEvent.click(row('j1:9'));
    expect(row('j1:9').classList.contains('is-selected')).toBe(true);
    // the bonded rows: no per-row net box
    expect(row('j1:5').classList.contains('is-on-net')).toBe(false);
    expect(row('j1:9').classList.contains('is-on-net')).toBe(false);
    // the bus is the highlight
    const bus = container.querySelector('.react-flow__node[data-id="j1"] [data-bond-bus="j1:5 j1:9"]');
    expect(bus).not.toBeNull();
    expect(bus!.classList.contains('is-on-net')).toBe(true);
    // the other bonds on j1 are off the net and stay as they are
    expect(container.querySelectorAll('.react-flow__node[data-id="j1"] [data-bond-bus].is-on-net')).toHaveLength(1);
    // a net member that is not bonded: highlighted as before
    expect(row('j2:5').classList.contains('is-on-net')).toBe(true);
  });

  it('keeps the per-row highlight for a net with no bond on it', () => {
    const { container } = render(<CableEditor design={design} db={db} />);
    fireEvent.click(container.querySelector('.cs-row[data-terminal="j1:2"]')!);
    expect(container.querySelector('.cs-row[data-terminal="j2:3"]')!.classList.contains('is-on-net')).toBe(true);
    expect(container.querySelectorAll('[data-bond-bus].is-on-net')).toHaveLength(0);
  });
});

describe('hovering a bonded net', () => {
  it('lights the bus and unboxes only the bonded pins where their bus is drawn', () => {
    const index = netHoverIndex(design, db);
    const css = netHoverCss(index, index.netOf.get('j1:5')!);
    expect(css).toContain('[data-bond-bus~="j1:5"] .cs-bus-line');
    expect(css).toMatch(/\.react-flow__node:has\(\[data-bond-bus~="j1:9"\]\) \[data-terminal="j1:9"\][^{]*\{ outline: none; box-shadow: none; \}/);
    // j2:5 is not bonded: boxed as before, never unboxed
    expect(css).toContain('.cs-canvas [data-terminal="j2:5"]');
    expect(css).not.toContain('[data-bond-bus~="j2:5"]');
    // a net with no bond: no bus rules
    expect(netHoverCss(index, index.netOf.get('j1:2')!)).not.toContain('data-bond-bus');
  });
});
