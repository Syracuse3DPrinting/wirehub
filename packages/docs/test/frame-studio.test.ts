/**
 * The studio block (`TITLE_BLOCKS.studio`): a classic three-row title block across the bottom,
 * switched on in Settings › Documents. On every paper its text stays in its cells, and on the
 * drawing sheet (A4 and Letter) no text of the block is set over another; the block replaces
 * the notes row and the revision table, and the corner stamp still marks an unreleased sheet.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { FRAME_METRICS, PAPER_IDS, effectiveStandard, frameGeometry, plexWidth, registerDrawingArt, renderDrawingSheet, type FrameCell, type PlexKind, type SheetFrameSpec } from '../src/index.ts';
import { PT_MM } from '../src/frame/layout.ts';
import { registerScartArt, scartExtension } from './fixtures/scart-extension.ts';

const LONG = 'Terminal block to molded Y to two JST XH, a two-channel DC splitter with a long, long title that must wrap or shrink';
const RIGHTS = 'All rights resulting from this design are reserved by Example Cable Company, Incorporated';
const EXTRAS = { material: 'See BOM', units: ['ALL DIMENSIONS ARE', 'IN MM UNLESS', 'OTHERWISE SPECIFIED'], tolerances: [['x.xx', '± 0.1'], ['x.xxx', '± 0.03'], ['x.xxx', '± 0.005'], ['FRACTIONAL', '± 1/16'], ['ANGLE', '± 1°']] as [string, string][] };

const spec = (over: Partial<SheetFrameSpec>): SheetFrameSpec => ({
  paper: 'letter', orientation: 'landscape', standard: 'studio', variant: 'full', kind: 'Drawing',
  org: 'Example Cable Company', rights: RIGHTS, website: 'example.com', title: LONG, pn: 'CBL-00042-XXL', rev: 'B',
  state: 'UNRELEASED', drawn: 'A. Designer', date: '2026.10.08', sheet: '1 of 1',
  revisions: [{ rev: 'A', description: 'First release' }], extras: EXTRAS, ...over,
});

describe('the studio block', () => {
  for (const paper of PAPER_IDS) {
    for (const orientation of ['landscape', 'portrait'] as const) {
      it(`${paper} ${orientation}: every line stands inside its cell, under its caption; no revision table, no notes row`, () => {
        const geo = frameGeometry(spec({ paper, orientation }));
        expect(geo.revision).toBeUndefined();
        expect(geo.titleCells.some((c) => c.field === 'notes' || c.field === 'org')).toBe(false);
        expect(geo.title.w).toBeCloseTo(geo.border.w, 6);
        expect(geo.stamp).toBe('UNRELEASED');
        const ruled = geo.titleCells.filter((c) => c.bare !== true);
        for (const [i, a] of ruled.entries()) for (const b of ruled.slice(i + 1)) expect(a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6).toBe(false);
        for (const cell of geo.titleCells) {
          const room = cell.bare === true ? cell.w + 1e-6 : cell.w - 2 * FRAME_METRICS.cellX + 1e-6;
          for (const line of cell.value.lines) expect(plexWidth(line, cell.value.size, cell.value.kind) * PT_MM, `${cell.field}: ${line}`).toBeLessThanOrEqual(room);
          expect(cell.value.lines.length * cell.value.size * PT_MM * 1.18, cell.field).toBeLessThanOrEqual(cell.h - (cell.valueTop ?? 0) - 0.6 + 1e-6);
          const caption = cell.caption === '' ? 0 : plexWidth(cell.caption, cell.captionPt, 'sans', 0.06) * PT_MM;
          const note = cell.note === undefined ? 0 : plexWidth(cell.note.text, cell.note.size, cell.note.kind) * PT_MM + 1.5;
          expect(caption + note).toBeLessThanOrEqual(cell.w - 2 * FRAME_METRICS.cellX + 1e-6);
          if (cell.logo !== undefined) expect(cell.logo.w).toBeLessThanOrEqual(cell.w);
        }
        const title = geo.titleCells.find((c) => c.field === 'title') as FrameCell;
        // a long title wraps (or shrinks) rather than being cut
        expect(title.value.lines.length).toBeLessThanOrEqual(2);
        expect(title.value.lines.join(' ')).toBe(LONG);
      });
    }
  }
});

describe('the studio block on the drawing sheet', () => {
  const { db, design } = scartExtension();
  let off: () => void = () => {};
  beforeAll(() => {
    const art = registerScartArt();
    const block = registerDrawingArt({ titleBlock: { studioBlock: true, titleBlock: 'iso', rights: RIGHTS, website: 'example.com' } });
    off = () => (block(), art());
  });
  afterAll(() => off());

  for (const paper of ['A4', 'letter'] as const) {
    it(`replaces the standard block when switched on, and sets no text of it over another on ${paper}`, () => {
      expect(effectiveStandard(paper)).toBe('studio');
      const svg = renderDrawingSheet(design, db, { paper, state: 'UNRELEASED', revisions: [{ rev: 'A', description: 'First release' }], fragment: true });
      expect(svg).not.toContain('wh-revisions');
      expect(svg).toContain('data-state-stamp="UNRELEASED"');
      const block = /<g class="wh-titleblock">(.*?)<\/g><\/g>/s.exec(svg)?.[1] ?? '';
      const boxes = [...block.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((m) => {
        const attr = (name: string): string | undefined => new RegExp(` ${name}="([^"]*)"`).exec(` ${m[1]}`)?.[1];
        const text = (m[2] as string).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
        const size = Number(attr('font-size'));
        const mono = (attr('font-family') ?? '').includes('Mono');
        const kind: PlexKind = mono ? (attr('font-weight') === '500' ? 'monoMedium' : 'mono') : attr('font-weight') === '600' ? 'semi' : 'sans';
        const w = plexWidth(text, size, kind, Number(attr('letter-spacing') ?? 0) / size);
        const x = Number(attr('x'));
        const anchor = attr('text-anchor') ?? 'start';
        const x0 = anchor === 'middle' ? x - w / 2 : anchor === 'end' ? x - w : x;
        const y = Number(attr('y'));
        return { text, x0, x1: x0 + w, y0: y - size * 0.72, y1: y + size * 0.2 };
      });
      const texts = boxes.map((b) => b.text);
      for (const caption of ['TITLE', 'PART NUMBER', 'REVISION', 'MATERIAL', 'UNITS', 'TOLERANCES', 'DESIGNER', 'DATE', 'SIZE', 'SCALE', 'WEIGHT', 'FINISH', 'SHEET']) expect(texts).toContain(caption);
      expect(texts).not.toContain('ISSUED BY');
      expect(texts).toContain('EXAMPLE.COM');
      expect(texts).toContain(paper === 'letter' ? 'A' : 'A4');
      const clashes: string[] = [];
      boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => a.x0 < b.x1 - 0.05 && b.x0 < a.x1 - 0.05 && a.y0 < b.y1 - 0.05 && b.y0 < a.y1 - 0.05 && clashes.push(`"${a.text}" × "${b.text}"`)));
      expect(clashes).toEqual([]);
    });
  }
});
