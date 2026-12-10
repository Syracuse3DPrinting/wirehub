/**
 * A run that passes through a breakout uncut is cut with its trunk: the BOM, the cut list and the
 * build sheet's cut table all give the trunk its own length plus the longest run, and never list
 * the run as a piece of its own. Synthetic: the pro-audio Y lead with its left leg turned into a
 * pass-through of the stem.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createCatalog, dataPath, fsCatalogSource, layeredCatalogSource } from '@wirehub/catalog';
import { passThroughRuns, type CableDesign } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { baseExport, deriveBom, renderBuildSheet } from '../src/index.ts';

const PACK = fileURLToPath(new URL('../../../modules/pro-audio/pack/', import.meta.url));
const db = createCatalog(layeredCatalogSource([fsCatalogSource(dataPath(''), 'starter'), fsCatalogSource(PACK, 'pro-audio')])).loadDb();

function passThrough(): CableDesign {
  const y = JSON.parse(readFileSync(`${PACK}designs/trs-to-2rca-y.json`, 'utf8')) as CableDesign;
  const mold = y.instances.breakouts![0]!;
  mold.conductors = [
    ...mold.conductors.filter((c) => c.segment === 'w3' || (c.segment === 'w1' && c.path === 'right')),
    { segment: 'w1', path: 'left', fate: 'through', leg: 'w2' },
    { segment: 'w1', path: 'shield', fate: 'through', leg: 'w2' },
  ];
  y.instances.segments.find((s) => s.id === 'w2')!.scope = ['left', 'shield'];
  y.joints = y.joints.filter((j) => !(j.a.instance === 'w1' && j.a.end === 'b' && j.b.instance === 'w2'));
  return y;
}

describe('a pass-through run', () => {
  it('is cut with its trunk in the BOM, the cut list and the build sheet alike', () => {
    const design = passThrough();
    expect(passThroughRuns(design, db).map((r) => r.segment)).toEqual(['w2']);
    const trunk = deriveBom(design, db).lines.find((l) => l.category === 'wire' && l.provenance.includes('w1'))!;
    expect(trunk.totalMm ?? trunk.length?.mm).toBe(1800);
    const rows = (baseExport('cut-list.csv')!.render(design, db).body as string).trim().split(/\r?\n/).slice(1);
    expect(rows.map((r) => r.split(',').slice(-6))).toEqual([
      ['right leg', '300', '11.8', '1', '', 'w3'],
      ['trunk', '1800', '70.9', '1', '', 'w1 w2'],
    ]);
    const cut = /<table class="cs-cut">.*?<\/table>/s.exec(renderBuildSheet(design, db, { depictions: false }))?.[0] ?? '';
    expect(cut).toContain('incl. 300 mm run out of the breakout (w2)');
    expect(cut).toContain('1800 mm');
    expect(cut).not.toContain('left leg');
  });
});
