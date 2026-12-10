/**
 * A second, separate run beside the trunk (`fixtures/scart-audio-lead.ts`: a 3.5 mm audio lead
 * from the SCART socket's audio pins to its own TRS plug): the sheet lists the lead's conductors
 * with their own endpoints, draws its plug on the lead with its cut length, colours the pins it
 * lands on, and names it in the BOM — while a design with one run is unchanged.
 */

import { writeFileSync } from 'node:fs';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { deriveDrawing, registerDrawingArt, renderDrawingSheet } from '../src/index.ts';
import { scartAudioLead, SYNTHETIC_TRS_PLUG } from './fixtures/scart-audio-lead.ts';
import { registerScartArt, scartExtension } from './fixtures/scart-extension.ts';
import { crosses, lineSegments, overlaps, textBoxes } from './fixtures/text-boxes.ts';

const { db, design } = scartAudioLead();
let offs: (() => void)[] = [];
beforeAll(() => {
  offs = [registerScartArt(), registerDrawingArt({ plugs: { 'trs-3-5mm-male': SYNTHETIC_TRS_PLUG } })];
});
afterAll(() => offs.forEach((off) => off()));

describe('a separate lead on the drawing sheet', () => {
  it('lists the lead\'s conductors under the trunk\'s, each endpoint tagged with its plug', () => {
    const drawing = deriveDrawing(design, db);
    expect(drawing.rows).toHaveLength(8); // the trunk's own rows, as before
    expect(drawing.leads).toEqual([
      {
        segment: 'w2',
        material: '2C LEAD, 500 MM',
        lengthMm: 500,
        rows: [
          { name: 'Red', swatch: '#a30000', line: 'plain', left: '[P1] 1', right: '[P3] R' },
          { name: 'White', swatch: '#dbdbdb', line: 'plain', left: '[P1] 3', right: '[P3] T' },
        ],
      },
    ]);
    expect(drawing.remarks.map((r) => r.text)).toContain('Lead W2 (P1 to P3): two conductors under an overall spiral shield; insulation colors: Red, White.');
  });

  it('draws the plug on its lead with the lead\'s length, its contacts coloured, and names the lead in the BOM', () => {
    const drawing = deriveDrawing(design, db);
    const plug = drawing.plugs.find((p) => p.port.designator === 'P3')!;
    expect(plug.port).toMatchObject({ side: 'a', leadSegment: 'w2', leadMm: 500 });
    expect(plug.pins).toEqual({ tip: { kind: 'signal', color: '#dbdbdb', row: 9 }, ring: { kind: 'signal', color: '#a30000', row: 8 }, sleeve: { kind: 'ground' } });
    // the source face shows the audio pins the lead lands on
    expect(drawing.faces.a!.pins['1']).toMatchObject({ kind: 'signal', row: 8 });
    expect(drawing.faces.a!.pins['3']).toMatchObject({ kind: 'signal', row: 9 });
    expect(drawing.bom.map((r) => [r.reference, r.material, r.qty])).toEqual([
      ['P1', 'Female SCART socket', '1'],
      ['P3', 'Male 3.5 MM TRS', '1'],
      ['CABLE', '6+2C 75 OHM MINI-COAX', 'X'],
      ['LEAD W2', '2C LEAD, 500 MM', '1'],
      ['P2 PCBA', 'PCA-09001 Rev1', '1'],
    ]);
    expect(drawing.caveats.filter((c) => /not drawn/.test(c))).toEqual([]);
  });

  it('puts the plug on the side of the plug the lead leaves, even when no trunk ground reaches it', () => {
    // the lead's screen left floating at the socket: nothing on the trunk reaches P3 at all
    const floating = { ...design, joints: design.joints.filter((j) => !(j.b.instance === 'w2' && j.b.terminal === 'screen' && j.b.end === 'a')) };
    const drawing = deriveDrawing(floating, db);
    const plug = drawing.plugs.find((p) => p.port.designator === 'P3')!;
    expect(plug.port.side).toBe('a');
    expect(plug.pins['sleeve']).toEqual({ kind: 'ground' });
    expect(drawing.leads?.[0]?.rows.map((r) => [r.left, r.right])).toEqual([
      ['[P1] 1', '[P3] R'],
      ['[P1] 3', '[P3] T'],
    ]);
  });

  it('sets the lead block on the sheet with no text over another or on a line, on A4, Letter and the studio block', () => {
    const plain = (['A4', 'letter'] as const).map((paper) => ({ paper: paper as string, svg: renderDrawingSheet(design, db, { paper, fragment: true }) }));
    const studio = registerDrawingArt({ titleBlock: { studioBlock: true } });
    const sheets = [...plain, ...(['A4', 'letter'] as const).map((paper) => ({ paper: `${paper} studio`, svg: renderDrawingSheet(design, db, { paper, fragment: true }) }))];
    studio();
    expect(sheets[2]!.svg).not.toBe(sheets[0]!.svg);
    for (const { paper, svg } of sheets) {
      expect(svg).toContain('data-segment="w2"');
      expect(svg).toContain('W2 · 2C LEAD, 500 MM');
      expect(svg).toContain('data-ref="P3"');
      const boxes = textBoxes(svg);
      for (const t of ['[P1] 1', '[P3] R', '[P3] T', '500 MM']) expect(boxes.some((b) => b.text === t), t).toBe(true);
      const clashes: string[] = [];
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => overlaps(a, b) && clashes.push(`"${a.text}" × "${b.text}"`)));
      expect(clashes, paper).toEqual([]);
      // no label on a line: a conductor's name, an endpoint or the lead's heading crossed by a row's line
      const lines = lineSegments(svg);
      const struck: string[] = [];
      for (const b of boxes) for (const l of lines) if (crosses(b, l)) struck.push(`"${b.text}" on the line at y ${Math.round(l.y1 * 10) / 10}`);
      expect(struck, paper).toEqual([]);
      // the trunk's rows keep their full pitch
      // the wire table's own lines (the remarks' line-type samples are dashed too)
      const table = svg.slice(svg.indexOf('class="ra-wires'));
      const ys = [...table.matchAll(/<line [^>]*stroke-dasharray[^>]*>/g)].map((m) => Number(/y1="([^"]*)"/.exec(m[0])![1]));
      for (let i = 1; i < 8; i += 1) expect(ys[i]! - ys[i - 1]!, paper).toBeCloseTo(16.5, 1);
      // nothing below the title block's top (508.9); SVG coordinates are rounded to 0.01
      for (const b of boxes) expect(b.y1, paper).toBeLessThanOrEqual(508.91);
      if (paper === 'letter studio' && process.env.WIREHUB_SHEET_OUT !== undefined) writeFileSync(process.env.WIREHUB_SHEET_OUT, svg);
      if (paper === 'letter' && process.env.WIREHUB_SHEET_OUT !== undefined) writeFileSync(process.env.WIREHUB_SHEET_OUT.replace(/\.svg$/, '-ansi.svg'), svg);
    }
  });

  it('adds nothing to a design with one run', () => {
    const one = scartExtension();
    const drawing = deriveDrawing(one.design, one.db);
    expect('leads' in drawing).toBe(false);
    expect(renderDrawingSheet(one.design, one.db, { fragment: true })).not.toContain('ra-lead-rows');
  });
});
