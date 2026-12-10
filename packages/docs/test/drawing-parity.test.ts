/**
 * The drawing sheet against a hand-drawn vendor sheet (a synthetic SCART female → male extension,
 * `fixtures/scart-extension.ts`): faces drawn as the connector's own shape, mirrored for the
 * mate; one endpoint per row; one BOM line per part; the jacket's own marking; and no text on the
 * sheet drawn over another, on A4 or Letter.
 */

import { findConnector } from '@wirehub/model';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cutawayFor, deriveDrawing, faceFor, registerDrawingArt, renderDrawingSheet, type FaceArt } from '../src/index.ts';
import { overlaps, textBoxes } from './fixtures/text-boxes.ts';
import { registerScartArt, scartExtension, SCART_STOCK } from './fixtures/scart-extension.ts';

const { db, design } = scartExtension();
let off: () => void = () => {};
beforeAll(() => {
  off = registerScartArt();
});
afterAll(() => off());

describe('the SCART extension sheet', () => {
  it('draws both ends as the SCART shell with its rows numbered, the socket as the plug mirrored', () => {
    const drawing = deriveDrawing(design, db);
    const [p1, p2] = [drawing.faces.a!, drawing.faces.b!];
    expect([p1.source, p2.source]).toEqual(['drawn', 'drawn']);
    // the same drawing, seen from the solder side of each gender: mirror images of each other
    const at = (face: FaceArt, id: string): number => face.pins.find((p) => p.id === id)!.x;
    expect(at(p1.face, '2')).toBeLessThan(at(p1.face, '20'));
    expect(at(p2.face, '2')).toBeGreaterThan(at(p2.face, '20'));
    expect(Math.abs(at(p1.face, '15') - (p2.face.width - at(p2.face, '15')))).toBeLessThan(0.05);
    // contacts are the drawing's blades, coloured by their conductor; ground grey
    expect(p1.face.pins.find((p) => p.id === '15')!.shape).toBe('rect');
    expect(p1.pins['15']).toMatchObject({ kind: 'signal' });
    expect(p2.pins['13']).toEqual({ kind: 'ground' });
    expect(p1.face.labels.map((l) => l.text)).toEqual(expect.arrayContaining(['1', '2', '19', '20']));
  });

  it('mirrors a supplied plug face for the socket when only the plug was traced', () => {
    const male = findConnector(db, 'scart-male')!;
    const female = findConnector(db, 'scart-female')!;
    const trace: FaceArt = {
      material: 'Traced',
      width: 100,
      height: 40,
      art: [{ d: 'M0 0H90L100 10V40H0Z', stroke: '#000000', width: 1 }],
      pins: [{ id: '1', x: 10, y: 20, w: 4, h: 8, shape: 'rect' }],
      labels: [{ text: '1', x: 10, y: 35 }],
      src: 'test trace',
    };
    const remove = registerDrawingArt({ faces: { 'scart-male': trace } });
    try {
      expect(faceFor(male, [], db)).toMatchObject({ source: 'traced', face: { material: 'Traced' } });
      const mirrored = faceFor(female, [], db).face;
      expect(mirrored.material).toBe('Female SCART socket');
      expect(mirrored.pins[0]!.x).toBe(90);
      expect(mirrored.art[0]!.d).toBe('M100 0H10L0 10V40H100Z');
    } finally {
      remove();
    }
  });

  it('gives each row one endpoint per side, and never names ground a termination resistor reaches', () => {
    const drawing = deriveDrawing(design, db);
    const yellow = drawing.rows.find((r) => r.name === 'Yellow')!;
    expect(yellow).toMatchObject({ left: '20', right: '20 via “S” pad' });
    // S reaches ground only through R2 75 Ω: a load on the line, not somewhere yellow goes
    expect(drawing.remarks.map((r) => r.text).filter((t) => t.includes('also reaches'))).toEqual([]);
    // the ground pins the termination reaches stay grey, never yellow
    expect(drawing.faces.b!.pins['4']).toEqual({ kind: 'ground' });
  });

  it('lists the parts the BOM lists: a plug the board arrives with fitted is the board line', () => {
    const drawing = deriveDrawing(design, db);
    expect(drawing.bom.map((r) => [r.reference, r.material])).toEqual([
      ['P1', 'Female SCART socket'],
      ['CABLE', '6+2C 75 OHM MINI-COAX'],
      ['P2 PCBA', 'PCA-09001 Rev1'],
    ]);
  });

  it('prints the jacket marking the stock records, and never its part number', () => {
    const marked = cutawayFor(SCART_STOCK, 'drawn').body;
    expect(marked).toContain('EXAMPLE CABLE CO');
    expect(marked).toContain('Pressed Jacket Marking');
    expect(marked).toContain('305 mm Spacing');
    const { jacketMarking: _gone, ...plain } = SCART_STOCK;
    const bare = cutawayFor(plain, 'drawn').body;
    expect(bare).not.toContain('WIR-09001');
    expect(bare).not.toContain('Jacket Marking');
  });

  for (const paper of ['A4', 'letter'] as const) {
    it(`sets no text over another on ${paper}, remarks included`, () => {
      const meta = {
        lengths: [{ suffix: '-34', mm: 1220 }, { suffix: '-36', mm: 1830 }, { suffix: '-38', mm: 2440 }, { suffix: '-40', mm: 3050 }],
        remarks: ['The socket end has no board: conductors solder straight to its contacts.', 'Screens land on the GND pad at the plug end; the drain is cut flush at both ends.'],
      };
      const svg = renderDrawingSheet(design, db, { paper, meta, fragment: true });
      const boxes = textBoxes(svg);
      expect(boxes.some((b) => b.text === 'REMARKS:')).toBe(true);
      expect(boxes.length).toBeGreaterThan(60);
      const clashes: string[] = [];
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => overlaps(a, b) && clashes.push(`"${a.text}" × "${b.text}"`)));
      expect(clashes).toEqual([]);
      // the remarks stay above the composition's bottom edge (the title block's top)
      for (const b of boxes) expect(b.y1).toBeLessThanOrEqual(508.9);
    });
  }

  it('never runs the remarks into the title block: what cannot fit is left off, the CHECK block kept, and the sheet says so', () => {
    const remarks = Array.from({ length: 12 }, (_, i) => `Synthetic remark ${i + 1}: a sentence long enough to wrap in the remarks column of the sheet.`);
    // the one-band sheet (a revision released before the bands) leaves off what cannot fit
    const boxes = textBoxes(renderDrawingSheet(design, db, { meta: { remarks, rules: 'before-bands' }, fragment: true }));
    for (const b of boxes) expect(b.y1).toBeLessThanOrEqual(508.9);
    expect(boxes.some((b) => b.text === 'CHECK:')).toBe(true);
    expect(boxes.some((b) => /^Not shown, no room on the sheet: \d+ remark lines\.$/.test(b.text))).toBe(true);
    // today's sheet sets them in columns, every one, on one sheet
    const today = textBoxes(renderDrawingSheet(design, db, { meta: { remarks }, fragment: true }));
    for (const b of today) expect(b.y1).toBeLessThanOrEqual(508.9);
    expect(today.filter((b) => /^Synthetic remark/.test(b.text))).toHaveLength(12);
    expect(today.some((b) => b.text === 'CHECK:')).toBe(true);
  });
});
