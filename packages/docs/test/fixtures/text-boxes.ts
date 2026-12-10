/**
 * Every text a drawing sheet sets, as a box in sheet points — for the tests that check no text is
 * drawn over another.
 */

import { plexWidth } from '../../src/index.ts';

export interface Box {
  text: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Every text drawn in the composition (outside the cutaway, which is scaled art), as a box in
 * sheet points: the translate() groups it sits in applied, its width measured in the face it is set in.
 */
export function textBoxes(svg: string): Box[] {
  const start = svg.indexOf('<g class="ra-drawing');
  const body = svg.slice(start);
  const stack: { dx: number; dy: number; skip: boolean }[] = [];
  const boxes: Box[] = [];
  for (const m of body.matchAll(/<g\b([^>]*)>|<\/g>|<text ([^>]*)>([^<]*)<\/text>/g)) {
    if (m[0] === '</g>') {
      stack.pop();
      continue;
    }
    const parent = stack[stack.length - 1] ?? { dx: 0, dy: 0, skip: false };
    if (m[0].startsWith('<g')) {
      const attrs = m[1] ?? '';
      const t = /transform="translate\(([-\d.]+)[ ,]+([-\d.]+)\)([^"]*)"/.exec(attrs);
      const scaled = /scale\(/.test(attrs) || /class="(ra-cutaway|wh-frame)/.test(attrs);
      stack.push({ dx: parent.dx + Number(t?.[1] ?? 0), dy: parent.dy + Number(t?.[2] ?? 0), skip: parent.skip || scaled });
      continue;
    }
    if (parent.skip) continue;
    const attr = (name: string): string | undefined => new RegExp(`${name}="([^"]*)"`).exec(m[2] as string)?.[1];
    const value = (m[3] as string).replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
    if (value.trim() === '') continue;
    const size = Number(attr('font-size'));
    const mono = (attr('font-family') ?? '').includes('Mono');
    const width = plexWidth(value, size, mono ? 'mono' : attr('font-weight') !== undefined ? 'semi' : 'sans', 0, 1);
    const x = Number(attr('x')) + parent.dx;
    const y = Number(attr('y')) + parent.dy;
    const anchor = attr('text-anchor') ?? 'start';
    const x0 = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
    boxes.push({ text: value, x0, x1: x0 + width, y0: y - size * 0.72, y1: y + size * 0.2 });
  }
  return boxes;
}

export const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 - 0.3 && b.x0 < a.x1 - 0.3 && a.y0 < b.y1 - 0.3 && b.y0 < a.y1 - 0.3;

/** A straight line drawn in the composition (a wire-table row, the cable's outline), in sheet points. */
export interface Segment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Every `<line>` drawn in the composition (outside scaled art), the translate() groups it sits in applied. */
export function lineSegments(svg: string): Segment[] {
  const body = svg.slice(svg.indexOf('<g class="ra-drawing'));
  const stack: { dx: number; dy: number; skip: boolean }[] = [];
  const out: Segment[] = [];
  for (const m of body.matchAll(/<g\b([^>]*)>|<\/g>|<line ([^>]*)\/>/g)) {
    if (m[0] === '</g>') {
      stack.pop();
      continue;
    }
    const parent = stack[stack.length - 1] ?? { dx: 0, dy: 0, skip: false };
    if (m[0].startsWith('<g')) {
      const attrs = m[1] ?? '';
      const t = /transform="translate\(([-\d.]+)[ ,]+([-\d.]+)\)([^"]*)"/.exec(attrs);
      const scaled = /scale\(/.test(attrs) || /class="(ra-cutaway|wh-frame)/.test(attrs);
      stack.push({ dx: parent.dx + Number(t?.[1] ?? 0), dy: parent.dy + Number(t?.[2] ?? 0), skip: parent.skip || scaled });
      continue;
    }
    if (parent.skip) continue;
    const at = (name: string): number => Number(new RegExp(`\\b${name}="([^"]*)"`).exec(m[2] as string)?.[1] ?? 0);
    out.push({ x1: at('x1') + parent.dx, y1: at('y1') + parent.dy, x2: at('x2') + parent.dx, y2: at('y2') + parent.dy });
  }
  return out;
}

/**
 * A text box a horizontal line runs through or grazes: the box's cap height is the 0.72 em the
 * overlap check uses, and accents, ascenders and the line's own stroke reach about this much above
 * it, so a line closer than that over the text reads as the text sitting on it.
 */
const CLEAR_ABOVE = 1.5;

export const crosses = (b: Box, s: Segment): boolean =>
  Math.abs(s.y1 - s.y2) < 0.01 && s.y1 > b.y0 - CLEAR_ABOVE && s.y1 < b.y1 - 0.3 && Math.min(s.x1, s.x2) < b.x1 - 0.3 && Math.max(s.x1, s.x2) > b.x0 + 0.3;
