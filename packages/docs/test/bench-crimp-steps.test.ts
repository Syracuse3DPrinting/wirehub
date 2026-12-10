/**
 * The bench build sheet for a hand-built crimped harness (`fixtures/crimp-harness.ts`): loose
 * wires with no jacket, every landing a crimp contact, a lead spliced onto the bundle and a third
 * and fourth housing at the far ends of their own runs. The generic steps and the end pages say
 * what that build is; a soldered, jacketed, shelled cable keeps the words it had.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { renderBuildSheet } from '../src/index.ts';
import { crimpHarness } from './fixtures/crimp-harness.ts';

const { db, design } = crimpHarness();
const sheet = renderBuildSheet(design, db, { depictions: false });

/** one stage's page */
function page(html: string, stage: string): string {
  const start = html.indexOf(`data-stage="${stage}"`);
  const end = html.indexOf('<section', start);
  return html.slice(start, end === -1 ? undefined : end);
}

describe('stock with no jacket', () => {
  it('strips each conductor, not an outer jacket', () => {
    expect(sheet).toContain('Cut to length; strip each conductor at both ends to the strip lengths shown');
    expect(sheet).not.toContain('outer jacket');
  });

  it('labels the strip figure for wires, not a jacket', () => {
    expect(sheet).toContain('>wires</text>');
    expect(sheet).not.toContain('>jacket</text>');
  });

  it('keeps the jacket wording for a jacketed stock', () => {
    const jacketed = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(jacketed).toContain('Cut to length; strip the outer jacket at both ends to the strip lengths shown.');
    expect(jacketed).toContain('>jacket</text>');
    expect(jacketed).not.toContain('strip each conductor');
  });
});

describe('an all-crimp build', () => {
  it('prints no solder step', () => {
    expect(sheet).not.toContain('pre-tin');
    expect(sheet).not.toContain('Solder each landing');
    expect(sheet).not.toContain('<h3 class="cs-block__h">Solder</h3>');
    expect(sheet).not.toMatch(/before soldering/i);
    // the strands are still not to be nicked
    expect(sheet).toContain('do not nick strands');
  });

  it('keeps every solder step on a soldered build', () => {
    const soldered = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(soldered).toContain('Strip and pre-tin every conductor that is soldered; do not nick strands.');
    expect(soldered).toContain('<h3 class="cs-block__h">Solder</h3>');
    expect(soldered).toContain('Solder each landing with a fillet that wets both surfaces');
    expect(soldered).toContain('Slide on heat-shrink and any boot before soldering');
  });

  it('keeps the solder steps where one end is soldered, and drops the sleeve step at the crimp end only', () => {
    // a series resistor soldered in at the source end, a crimp housing at the destination
    const mixed = renderBuildSheet(loadDesign('dc-led-lead'), loadDb(), { depictions: false });
    expect(mixed).toContain('<h3 class="cs-block__h">Solder</h3>');
    const assembly = page(mixed, 'Assembly');
    expect(assembly.match(/Slide on heat-shrink/g)).toHaveLength(1);
  });

  it('strips a jacketed stock for its contacts when nothing on it is soldered', () => {
    const crimped = renderBuildSheet(loadDesign('dc-pigtail-lead'), loadDb(), { depictions: false });
    expect(crimped).toContain('Cut to length; strip the outer jacket at both ends to the strip lengths shown.');
    expect(crimped).toContain('Strip each conductor to the length its contact takes; do not nick strands.');
    expect(crimped).not.toContain('pre-tin');
  });
});

describe('closing a shell', () => {
  const withShell = (base: CableDesign): CableDesign => ({ ...base, instances: { ...base.instances, mechanical: [{ id: 'm1', def: 'de9-backshell', qty: 1, attachedTo: 'j1' }] } }) as CableDesign;

  it('prints no shell step for a housing with no shell', () => {
    expect(sheet).not.toContain('Close the shell');
    expect(sheet).not.toContain('strain relief, then');
  });

  it('clamps no jacket where the wires have none', () => {
    const html = renderBuildSheet(withShell(design), db, { depictions: false });
    expect(html).toContain('Close the shell and fit the hardware listed.');
    expect(html).not.toContain('clamp the jacket');
  });

  it('clamps the jacket of a jacketed cable, as before', () => {
    const jacketed = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(jacketed).toContain('Close the shell: clamp the jacket in the strain relief, then fit the hardware listed.');
  });
});
