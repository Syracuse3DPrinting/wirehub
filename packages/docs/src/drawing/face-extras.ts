/**
 * What the sheet adds to a face beyond its artwork:
 *
 *  - a **shell tab**: a design lands something on the connector's shell
 *    (an overmold board with no ground pads puts every braid there) but the
 *    face's art has no shell contact — a tab is drawn on the outline's bottom
 *    edge, named "shell", filled like any contact by what lands on it;
 *  - **clear pin numbers**: a number that runs into a contact, a line of the
 *    artwork or another number moves to the nearest clear place beside its
 *    contact (supplied art is drawn by hand, and a contact added later — a
 *    shell, a row end — can land on a number that was clear before);
 *  - the **lines over a face** ("Remove pins 6, 7, 10", "GND: 4, 5, 9 …").
 *
 * Coordinates are the face's own (points, origin top-left).
 */

import { plexWidth } from '../frame/measure.ts';
import { flattenPath, type FaceArt, type FacePin } from './faces.ts';

type Box = { x0: number; y0: number; x1: number; y1: number };
type Label = FaceArt['labels'][number];

/** the size a traced face's pin numbers are set in (`render.ts`) */
const LABEL_PT = 10;
/** the air a pin number keeps from a line of the artwork, pt */
const OUTLINE_AIR = 0.4;

const R = (value: number): number => Math.round(value * 100) / 100;

/** A pin number's box: centred on x, baseline at y (digits stand on it; a word may descend). */
export function labelBox(label: Label, pt = LABEL_PT): Box {
  const half = plexWidth(label.text, pt) / 2;
  const descends = /[gjpqy,]/.test(label.text);
  return { x0: label.x - half, x1: label.x + half, y0: label.y - pt * 0.72, y1: label.y + (descends ? pt * 0.22 : pt * 0.04) };
}

function pinBox(pin: FacePin, pad = 0): Box {
  return { x0: pin.x - pin.w / 2 - pad, x1: pin.x + pin.w / 2 + pad, y0: pin.y - pin.h / 2 - pad, y1: pin.y + pin.h / 2 + pad };
}

function boxesMeet(a: Box, b: Box): boolean {
  return a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
}

/** Whether the segment p→q passes through the box (Liang–Barsky clip). */
function segmentHits(p: { x: number; y: number }, q: { x: number; y: number }, box: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  for (const [pp, qq] of [
    [-dx, p.x - box.x0],
    [dx, box.x1 - p.x],
    [-dy, p.y - box.y0],
    [dy, box.y1 - p.y],
  ] as const) {
    if (pp === 0) {
      if (qq < 0) return false;
      continue;
    }
    const r = qq / pp;
    if (pp < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  return true;
}

/** `band`: a line of a shell band, kept clear by true distance (the band is `air` wide each side of it); others by the grown box. */
type Segment = { p: { x: number; y: number }; q: { x: number; y: number }; air: number; band?: boolean };

/** Half the width of a shell band drawn on the outline (`render.ts`), pt. */
export const SHELL_BAND_HALF = 1.5;

/** Every stroked line of the face's artwork, as segments, each with the air a number keeps from it (more from a shell band). */
function artSegments(face: FaceArt): Segment[] {
  const out: Segment[] = [];
  const band = outlineShell(face) !== undefined;
  face.art.forEach((path, index) => {
    const banded = band && index === 0;
    if (!banded && (path.stroke === null || path.stroke === undefined || path.stroke === 'none')) return;
    const air = banded ? SHELL_BAND_HALF + 0.1 : OUTLINE_AIR;
    for (const poly of flattenPath(path.d)) for (let i = 1; i < poly.length; i += 1) out.push({ p: poly[i - 1]!, q: poly[i]!, air, ...(banded ? { band: true } : {}) });
  });
  return out;
}

/** The distance from point (x, y) to the segment p→q. */
function pointToSegment(x: number, y: number, p: { x: number; y: number }, q: { x: number; y: number }): number {
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const len = dx * dx + dy * dy;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - p.x) * dx + (y - p.y) * dy) / len));
  return Math.hypot(x - (p.x + t * dx), y - (p.y + t * dy));
}

/** Whether a line of the art comes within its air of the box. */
function segmentNear(s: Segment, box: Box): boolean {
  if (s.band !== true) return segmentHits(s.p, s.q, grow(box, s.air));
  if (segmentHits(s.p, s.q, box)) return true;
  const corners: [number, number][] = [[box.x0, box.y0], [box.x1, box.y0], [box.x0, box.y1], [box.x1, box.y1]];
  const inX = (x: number): number => Math.max(box.x0, Math.min(box.x1, x));
  const inY = (y: number): number => Math.max(box.y0, Math.min(box.y1, y));
  const nearest = Math.min(
    ...corners.map(([x, y]) => pointToSegment(x, y, s.p, s.q)),
    ...[s.p, s.q].map((e) => Math.hypot(e.x - inX(e.x), e.y - inY(e.y))),
  );
  return nearest < s.air;
}

const grow = (box: Box, by: number): Box => ({ x0: box.x0 - by, x1: box.x1 + by, y0: box.y0 - by, y1: box.y1 + by });

/** What a pin number on this face runs into: the contacts drawn, the artwork's lines, the numbers already placed. */
export function labelClashes(face: FaceArt, label: Label, others: readonly Label[], pt = LABEL_PT): string[] {
  const box = labelBox(label, pt);
  const out: string[] = [];
  for (const pin of face.pins) if (pin.drawn !== false && boxesMeet(box, pinBox(pin, 0.6))) out.push(`contact ${pin.id}`);
  if (artSegments(face).some((s) => segmentNear(s, box))) out.push('outline');
  for (const other of others) if (other !== label && boxesMeet(box, labelBox(other, pt))) out.push(`number ${other.text}`);
  return out;
}

/**
 * The face with every pin number clear of the contacts, the artwork's lines and
 * the other numbers: a number that clashes moves to the nearest clear spot
 * beside, over or under its own contact (or stays, if none is clear). Numbers
 * that are clear are never moved.
 */
export function clearFaceLabels(face: FaceArt): FaceArt {
  const segments = artSegments(face);
  const placed: Label[] = [];
  let moved = false;
  const clashes = (label: Label, others: readonly Label[]): boolean => {
    const box = labelBox(label);
    if (face.pins.some((pin) => pin.drawn !== false && boxesMeet(box, pinBox(pin, 0.6)))) return true;
    if (segments.some((s) => segmentNear(s, box))) return true;
    return others.some((other) => boxesMeet(box, labelBox(other)));
  };
  face.labels.forEach((label, index) => {
    const rest = [...placed, ...face.labels.slice(index + 1)];
    if (!clashes(label, rest)) {
      placed.push(label);
      return;
    }
    const pin = face.pins.find((p) => p.id === label.text);
    if (pin === undefined) {
      placed.push(label);
      return;
    }
    const half = plexWidth(label.text, LABEL_PT) / 2;
    const candidates: Label[] = [];
    for (const gap of [2, 3.5, 5.5, 8, 11]) {
      candidates.push(
        { text: label.text, x: R(pin.x + pin.w / 2 + gap + half), y: R(pin.y + 3.6) },
        { text: label.text, x: R(pin.x - pin.w / 2 - gap - half), y: R(pin.y + 3.6) },
        { text: label.text, x: R(pin.x), y: R(pin.y - pin.h / 2 - gap) },
        { text: label.text, x: R(pin.x), y: R(pin.y + pin.h / 2 + gap + LABEL_PT * 0.72) },
      );
    }
    const distance = (c: Label): number => Math.hypot(c.x - label.x, c.y - label.y);
    const clear = candidates.filter((c) => !clashes(c, rest)).sort((a, b) => distance(a) - distance(b))[0];
    if (clear === undefined) placed.push(label);
    else {
      placed.push(clear);
      moved = true;
    }
  });
  return moved ? { ...face, labels: placed } : face;
}

/**
 * The face's shell contact when the art draws it as the outline, not as a
 * contact: hidden (`drawn: false`) and marked `shell` (or named `shell`).
 */
export function outlineShell(face: FaceArt): FacePin | undefined {
  return face.pins.find((pin) => pin.drawn === false && (pin.shell === true || pin.id === 'shell'));
}

/** The lowest y where the vertical line `x` meets the face's outline (its bottom edge there). */
export function faceBottomAt(face: FaceArt, x: number): number {
  let bottom = -Infinity;
  const outline = face.art[0];
  for (const path of outline === undefined ? [] : [outline]) {
    for (const poly of flattenPath(path.d)) {
      for (let i = 1; i < poly.length; i += 1) {
        const p = poly[i - 1]!;
        const q = poly[i]!;
        if ((p.x - x) * (q.x - x) > 0 || p.x === q.x) continue;
        const t = (x - p.x) / (q.x - p.x);
        bottom = Math.max(bottom, p.y + t * (q.y - p.y));
      }
    }
  }
  return Number.isFinite(bottom) ? bottom : face.height;
}

/** Size of the shell tab, pt (as the drawn faces' shell contact reads). */
const TAB_W = 14;
const TAB_H = 6;

/**
 * The face with a shell tab on its outline's bottom edge, centred, named
 * "shell": for a design that lands something on the shell of a connector whose
 * art has no shell contact. The face grows to hold the name.
 */
export function withShellTab(face: FaceArt): FaceArt {
  const x = R(face.width / 2);
  const edge = faceBottomAt(face, x);
  const tab: FacePin = { id: 'shell', x, y: R(edge), w: TAB_W, h: TAB_H, shape: 'rect' };
  const label: Label = { text: 'shell', x, y: R(edge + TAB_H / 2 + 10) };
  const height = Math.max(face.height, R(label.y + 4));
  return { ...face, height, pins: [...face.pins, tab], labels: [...face.labels, label] };
}

/** The lines printed over a face, nearest the face last: the pins to pull, the pins not connected, then the ground list. */
export function faceHeaderLines(removed: readonly string[], grounds: readonly string[] | undefined, removedText: (pins: readonly string[]) => string, ncLine?: string): string[] {
  const out: string[] = [];
  if (removed.length > 0) out.push(removedText(removed));
  if (ncLine !== undefined) out.push(ncLine);
  if (grounds !== undefined && grounds.length > 0) out.push(`GND: ${grounds.join(', ')}`);
  return out;
}
