/**
 * The hub's own typeface on the sheets (`drawing/brand-font.ts`): registered through `DrawingArt.font`,
 * it is carried inline by the HTML sheets and the drawing, measured by its own widths, and first in the
 * stacks; unregistered, nothing about a sheet changes.
 */

import { listDesignIds, loadDb, loadDesign } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { cutawayFor, drawingArtProblems, markingFamily, registerDrawingArt, renderBuildSheet, renderDrawingSheet, textWidth, type BrandFace, type DrawingArt } from '../src/index.ts';
import { scartExtension, SCART_STOCK } from './fixtures/scart-extension.ts';

const db = loadDb();
const design = loadDesign(listDesignIds()[0]!);

const face = (family: string, width: number): BrandFace => ({ family, mime: 'font/ttf', base64: Buffer.from(`not really ${family}`).toString('base64'), widths: { A: width, B: width }, embeddable: false, rasterizable: false });
const art = (font: DrawingArt['font']): DrawingArt => ({ font });

describe('the brand typeface', () => {
  it('leaves a sheet exactly as it was when none is registered', () => {
    const before = renderDrawingSheet(design, db);
    const off = registerDrawingArt({ titleBlock: { organisation: 'Acme' } });
    off();
    expect(renderDrawingSheet(design, db)).toBe(before);
    expect(before).not.toContain('CS Brand');
    expect(renderBuildSheet(design, db)).not.toContain('CS Brand');
  });

  it('is carried inline, first in the stacks, by the drawing and the HTML sheets', () => {
    const off = registerDrawingArt(art({ regular: face('Acme Sans', 700), bold: face('Acme Sans Bold', 800) }));
    try {
      const drawing = renderDrawingSheet(design, db);
      expect(drawing).toContain("@font-face{font-family:'CS Brand';font-style:normal;font-weight:400;src:url(data:font/ttf;base64,");
      expect(drawing).toContain("font-weight:700;src:url(data:font/ttf;base64,");
      // first in the drawing's stack (an attribute, quoted either way)
      expect(drawing).toMatch(/font-family="(?:'|&#39;)CS Brand(?:'|&#39;),/);
      const sheet = renderBuildSheet(design, db);
      expect(sheet).toContain("--cs-font:'CS Brand',");
      expect(sheet).toContain("font-family:'CS Brand'");
    } finally {
      off();
    }
  });

  it('measures text in its own widths, falling back to the bundled sans for a glyph it lacks', () => {
    const plain = textWidth('AC', 10);
    const bundledC = textWidth('C', 10);
    const off = registerDrawingArt(art({ regular: face('Acme Sans', 1000) }));
    try {
      expect(textWidth('A', 10)).toBe(10);
      // 'C' is not in the brand font's widths: the bundled width stands in
      expect(textWidth('AC', 10)).toBeCloseTo(10 + bundledC, 5);
      expect(textWidth('A', 10, true)).toBe(10);
    } finally {
      off();
    }
    expect(textWidth('AC', 10)).toBe(plain);
  });

  it('the first registration to set a font wins, so a module still beats the settings', () => {
    const first = registerDrawingArt(art({ regular: face('Module Sans', 500) }));
    const second = registerDrawingArt(art({ regular: face('Setting Sans', 900) }));
    try {
      expect(textWidth('A', 10)).toBe(5);
    } finally {
      second();
      first();
    }
  });

  it('is checked before it is registered', () => {
    expect(drawingArtProblems({ font: { regular: face('Ok', 500) } })).toEqual([]);
    expect(drawingArtProblems({ font: { regular: { family: 'x' } } }).join(' ')).toMatch(/regular font needs/);
    expect(drawingArtProblems({ font: { regular: { ...face('x', 1), mime: 'font/woff' } } }).join(' ')).toMatch(/regular font needs/);
  });
});

describe('a jacket marking\'s own typeface', () => {
  const id = 'a'.repeat(64);
  const marked = { ...SCART_STOCK, jacketMarking: { ...SCART_STOCK.jacketMarking!, font: id } };
  const scart = scartExtension();
  const sized = (body: string): number => Number(/font-size="([\d.]+)"[^>]*>EXAMPLE CABLE CO</.exec(body)?.[1]);

  it('prints the marking in the face the stock names, measured by its widths, and carries it on the drawing', () => {
    const before = cutawayFor(marked, 'drawn').body;
    // every glyph half as wide as the bundled sans' widest: the marking may grow to the 20 pt cap
    const narrow: BrandFace = { ...face('Example Marking', 0), widths: Object.fromEntries([...'EXAMPLE CABLE CO'].map((ch) => [ch, 200])) };
    const off = registerDrawingArt({ markingFonts: { [id]: narrow } });
    try {
      const body = cutawayFor(marked, 'drawn').body;
      expect(body).toContain(`font-family="'${markingFamily(id)}','CS Sans'`);
      expect(sized(body)).toBeGreaterThan(sized(before));
      // only the marking: the callouts stay in the sheet's face
      expect(body.match(new RegExp(markingFamily(id), 'g'))).toHaveLength(1);
      // a drawing that puts the cable cutaway back carries the marking's face
      const sheet = renderDrawingSheet(scart.design, { ...scart.db, wires: scart.db.wires.map((w) => (w.id === marked.id ? marked : w)) }, { fragment: true, meta: { cutawayOnSheet: true } });
      expect(sheet).toContain(`@font-face{font-family:'${markingFamily(id)}';font-style:normal;font-weight:400;src:url(data:font/ttf;base64,`);
    } finally {
      off();
    }
  });

  it('falls back to the sheet\'s face when the hub did not register the font', () => {
    const body = cutawayFor(marked, 'drawn').body;
    expect(body).not.toContain('CS Marking');
    expect(body).toBe(cutawayFor(SCART_STOCK, 'drawn').body);
    const other = registerDrawingArt({ markingFonts: { ['b'.repeat(64)]: face('Other', 500) } });
    try {
      expect(cutawayFor(marked, 'drawn').body).not.toContain('CS Marking');
    } finally {
      other();
    }
    expect(drawingArtProblems({ markingFonts: { [id]: { family: 'x' } } }).join(' ')).toMatch(/marking font 'a+' needs/);
  });
});
