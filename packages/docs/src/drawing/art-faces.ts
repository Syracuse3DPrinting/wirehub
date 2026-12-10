/**
 * Solder-side faces from connector drawings held as data.
 *
 * The canvas draws a connector's mating face from its family's drawing: a
 * catalog pack's connector art record (`art/connectors/*.json`, `registerConnectorArt`)
 * or one of the layout package's built-in drawings — the one home of that
 * geometry (`@wirehub/layout` `connectorArt`). A connector with no traced face
 * and no drawn one gets its sheet face from the same drawing, so a pack that
 * draws a family for the canvas draws it on the sheet too, with no code:
 *
 *  - the canvas turns the front view a quarter clockwise (long axis down);
 *    the sheet turns it back (long axis across) and then by the record's own
 *    `sheetTurn`, so the face sits the way the family's drawings show it;
 *  - the sheet shows the **solder side**: the mating face mirrored. A record
 *    drawn for the other gender (one record drawing a whole family) is the
 *    mate's mating face, which already *is* this connector's solder side;
 *  - contacts are drawn as the drawing's own contacts (blades as rectangles,
 *    round pins as circles, a shell contact as a tab on the outline), filled
 *    by the renderer with what lands on them; each row is numbered at its
 *    ends, a round face beside every pin.
 *
 * Coordinates out are PostScript points, origin top-left, as every face's.
 */

import { connectorArt, type ConnectorArt, type ArtShape } from '@wirehub/layout';
import type { ConnectorBody, ConnectorDefinition } from '@wirehub/model';

import type { FaceArt, FaceArtPath, FacePin } from './faces.ts';
import { faceEdgeX, flattenPath, materialFromLabel } from './faces.ts';

const R = (value: number): number => Math.round(value * 100) / 100;

type Point = { x: number; y: number };

/** the longest side a face is drawn at, and the shortest, pt */
const LONG_PT = 220;
const SHORT_PT = 110;

/** room around the outline for the row-end numbers, pt */
const PAD = 16;

function circlePath(cx: number, cy: number, r: number): string {
  const c = r * 0.5523;
  return (
    `M${R(cx)} ${R(cy - r)}` +
    `C${R(cx + c)} ${R(cy - r)} ${R(cx + r)} ${R(cy - c)} ${R(cx + r)} ${R(cy)}` +
    `C${R(cx + r)} ${R(cy + c)} ${R(cx + c)} ${R(cy + r)} ${R(cx)} ${R(cy + r)}` +
    `C${R(cx - c)} ${R(cy + r)} ${R(cx - r)} ${R(cy + c)} ${R(cx - r)} ${R(cy)}` +
    `C${R(cx - r)} ${R(cy - c)} ${R(cx - c)} ${R(cy - r)} ${R(cx)} ${R(cy - r)}Z`
  );
}

function rectPath(x: number, y: number, w: number, h: number, rx: number): string {
  if (rx <= 0) return `M${R(x)} ${R(y)}H${R(x + w)}V${R(y + h)}H${R(x)}Z`;
  const r = Math.min(rx, w / 2, h / 2);
  return `M${R(x + r)} ${R(y)}H${R(x + w - r)}Q${R(x + w)} ${R(y)} ${R(x + w)} ${R(y + r)}V${R(y + h - r)}Q${R(x + w)} ${R(y + h)} ${R(x + w - r)} ${R(y + h)}H${R(x + r)}Q${R(x)} ${R(y + h)} ${R(x)} ${R(y + h - r)}V${R(y + r)}Q${R(x)} ${R(y)} ${R(x + r)} ${R(y)}Z`;
}

/** Tones that are the body's outline; the rest are features inside it. */
const OUTLINE_TONES = new Set(['flange', 'shell']);
/** Tones a face view never needs (a profile's grip and boot). */
const SKIP_TONES = new Set(['boot', 'grip', 'knurl', 'band', 'copper']);

/**
 * The solder-side face a connector drawing gives, or `undefined` when the
 * connector has no face drawing (no family drawing, a profile, or a pin the
 * drawing has no place for).
 */
export function faceFromConnectorArt(def: ConnectorDefinition, body?: ConnectorBody): FaceArt | undefined {
  let art: ConnectorArt | undefined;
  try {
    art = connectorArt({ def, facing: 'right', ...(body === undefined ? {} : { body }) });
  } catch {
    return undefined;
  }
  if (art === undefined || art.view !== 'face' || art.pins.length === 0) return undefined;

  // canvas → front view (long axis across), then the record's turn, then the solder-side mirror
  const frontW = art.height;
  const frontH = art.width;
  const turn = ((((art.sheetTurn ?? 0) % 360) + 360) % 360) / 90;
  const turnedW = turn % 2 === 0 ? frontW : frontH;
  const turnedH = turn % 2 === 0 ? frontH : frontW;
  const own = def.gender === 'female' ? 'female' : 'male';
  const mirror = (art.depicts ?? own) === own;
  const k = Math.min(LONG_PT / Math.max(turnedW, turnedH), SHORT_PT / Math.min(turnedW, turnedH));
  const width = R(turnedW * k + PAD * 2);
  const height = R(turnedH * k + PAD * 2);
  const map = (p: Point): Point => {
    // front view: x along the canvas's height, y back across its width
    let x = p.y;
    let y = art!.width - p.x;
    let w = frontW;
    let h = frontH;
    for (let i = 0; i < turn; i += 1) {
      // a quarter clockwise
      [x, y] = [h - y, x];
      [w, h] = [h, w];
    }
    if (mirror) x = w - x;
    return { x: R(x * k + PAD), y: R(y * k + PAD) };
  };
  /** a size (along canvas x, along canvas y) as it lies on the sheet */
  const size = (along: number, across: number): { w: number; h: number } => {
    // the front view swaps the axes once; each quarter turn swaps them again
    const swapped = (1 + turn) % 2 === 1;
    return swapped ? { w: across * k, h: along * k } : { w: along * k, h: across * k };
  };

  const outline: FaceArtPath[] = [];
  const inner: FaceArtPath[] = [];
  const shapePath = (shape: ArtShape): string | undefined => {
    switch (shape.el) {
      case 'path': {
        const polys = flattenPath(shape.d);
        if (polys.length === 0) return undefined;
        return polys.map((poly) => poly.map(map).map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`).join('') + 'Z').join('');
      }
      case 'circle': {
        const c = map({ x: shape.cx, y: shape.cy });
        return circlePath(c.x, c.y, shape.r * k);
      }
      case 'rect': {
        const a = map({ x: shape.x, y: shape.y });
        const b = map({ x: shape.x + shape.width, y: shape.y + shape.height });
        return rectPath(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y), (shape.rx ?? 0) * k);
      }
    }
  };
  for (const shape of art.shapes) {
    if (SKIP_TONES.has(shape.tone)) continue;
    const d = shapePath(shape);
    if (d === undefined) continue;
    if (OUTLINE_TONES.has(shape.tone)) outline.push({ d, fill: '#ffffff', stroke: '#000000', width: outline.length === 0 ? 1 : 0.6 });
    else inner.push({ d, fill: shape.tone === 'hole' || shape.tone === 'dark' ? '#ffffff' : null, stroke: '#000000', width: 0.6 });
  }
  if (outline.length === 0 && inner.length > 0) outline.push({ ...inner.shift()!, fill: '#ffffff', width: 1 });

  const pins: FacePin[] = [];
  for (const pin of art.pins) {
    const at = map({ x: pin.x, y: pin.y });
    if (pin.form === 'blade' || pin.form === 'finger') {
      const s = size(pin.width ?? 4, pin.height ?? 2);
      pins.push({ id: pin.terminal, x: at.x, y: at.y, w: R(Math.max(3, s.w)), h: R(Math.max(3, s.h)), shape: 'rect' });
    } else if (pin.form === 'shell') {
      // a contact on the metal shell: a tab across the outline, reading as part of the shell
      const s = size(4, 7);
      pins.push({ id: pin.terminal, x: at.x, y: at.y, w: R(Math.max(5, s.w * 1.6)), h: R(Math.max(5, s.h * 1.6)), shape: 'rect' });
    } else {
      const d = Math.max(4.5, (pin.r ?? 1.5) * 2 * k);
      pins.push({ id: pin.terminal, x: at.x, y: at.y, w: R(d), h: R(d), shape: 'circle' });
    }
  }

  return {
    material: materialFromLabel(def),
    width,
    height,
    art: [...outline, ...inner],
    pins,
    labels: pinLabels(pins, width, height, outline[0], inner),
    src: `drawn from the ${art.short} connector drawing (${art.defId}), solder side${mirror ? '' : ` (the ${art.depicts} mating face)`}`,
    ...(art.approximate ? { approximate: 'Approx. outline' } : {}),
  };
}

/**
 * The pin numbers: a face whose contacts stand in rows (a SCART, a D-sub)
 * numbers each row at its two ends, just outside the outline, and any contact
 * off the rows (a shell contact) beside it; a round face (a DIN) numbers every
 * pin, outward from the centre.
 */
function pinLabels(pins: readonly FacePin[], width: number, height: number, outline: FaceArtPath | undefined, features: readonly FaceArtPath[] = []): FaceArt['labels'] {
  const rowsOf = new Map<number, FacePin[]>();
  for (const pin of pins) {
    const key = [...rowsOf.keys()].find((y) => Math.abs(y - pin.y) < 2.5) ?? pin.y;
    rowsOf.set(key, [...(rowsOf.get(key) ?? []), pin]);
  }
  const rows = [...rowsOf.values()].filter((row) => row.length >= 3);
  const inRows = rows.reduce((sum, row) => sum + row.length, 0);
  const labels: { text: string; x: number; y: number }[] = [];
  const cx = width / 2;
  const cy = height / 2;
  // the outline's own edge at a height: numbers sit just outside it, never on it
  const edge = (y: number, side: 'left' | 'right'): number => {
    const probe = { width, height, art: outline === undefined ? [] : [outline] } as unknown as FaceArt;
    return faceEdgeX(probe, y, side);
  };
  if (rows.length > 0 && rows.length <= 4 && inRows >= pins.length - 2) {
    for (const row of rows) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const first = sorted[0]!;
      const last = sorted[sorted.length - 1]!;
      const leftEdge = Math.min(edge(first.y, 'left'), first.x - first.w / 2);
      const rightEdge = Math.max(edge(last.y, 'right'), last.x + last.w / 2);
      labels.push({ text: first.id, x: R(leftEdge - 3 - textHalf(first.id)), y: R(first.y + 3.6) });
      labels.push({ text: last.id, x: R(rightEdge + 3 + textHalf(last.id)), y: R(last.y + 3.6) });
    }
    const top = Math.min(...rows.map((row) => row[0]!.y));
    const bottom = Math.max(...rows.map((row) => row[0]!.y));
    for (const pin of pins.filter((p) => !rows.some((row) => row.includes(p)))) {
      // a contact above or below the rows (on the shell's edge) is numbered over or under it, else beside it
      if (pin.y < top - 4) {
        labels.push({ text: pin.id, x: R(pin.x), y: R(pin.y - pin.h / 2 - 2.5) });
      } else if (pin.y > bottom + 4) {
        labels.push({ text: pin.id, x: R(pin.x), y: R(pin.y + pin.h / 2 + 9.5) });
      } else {
        // beside it, outward; where that runs into a row's number (a D-sub's shell tab on its screw
        // hole, level with the row ends), under the feature it sits on, else over it
        const out = pin.x < cx ? -1 : 1;
        const [top0, bottom0] = featureSpan(pin, features);
        const candidates = [
          { text: pin.id, x: R(pin.x + out * (pin.w / 2 + 3 + textHalf(pin.id))), y: R(pin.y + 3.6) },
          { text: pin.id, x: R(pin.x), y: R(bottom0 + 9.5) },
          { text: pin.id, x: R(pin.x), y: R(top0 - 2.5) },
        ];
        labels.push(candidates.find((c) => !labels.some((l) => labelsClash(l, c))) ?? candidates[0]!);
      }
    }
    return labels;
  }
  for (const pin of pins) {
    const dx = pin.x - cx;
    const dy = pin.y - cy;
    const length = Math.hypot(dx, dy);
    const reach = Math.max(pin.w, pin.h) / 2 + 6;
    const [ux, uy] = length < 1 ? [0, -1] : [dx / length, dy / length];
    labels.push({ text: pin.id, x: R(pin.x + ux * reach), y: R(pin.y + uy * reach + 3.6) });
  }
  return labels;
}

/** The top and bottom of a pin and of every feature drawn around it (the screw hole a shell tab sits on). */
function featureSpan(pin: FacePin, features: readonly FaceArtPath[]): [number, number] {
  let top = pin.y - pin.h / 2;
  let bottom = pin.y + pin.h / 2;
  for (const feature of features) {
    for (const poly of flattenPath(feature.d)) {
      const xs = poly.map((p) => p.x);
      const ys = poly.map((p) => p.y);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if (pin.x < x0 || pin.x > x1 || pin.y < y0 || pin.y > y1) continue;
      // a feature of the contact's own size (a hole, a boss), not a panel the whole row sits in
      if (x1 - x0 > Math.max(4 * pin.w, 30) || y1 - y0 > Math.max(4 * pin.h, 30)) continue;
      top = Math.min(top, y0);
      bottom = Math.max(bottom, y1);
    }
  }
  return [top, bottom];
}

/** Two pin numbers (set at 10 pt, centred) whose boxes touch. */
function labelsClash(a: { text: string; x: number; y: number }, b: { text: string; x: number; y: number }): boolean {
  return Math.abs(a.x - b.x) < textHalf(a.text) + textHalf(b.text) + 1 && a.y - 7.2 < b.y + 2 + 1 && b.y - 7.2 < a.y + 2 + 1;
}

/** Half a number's width at the sheet's 10 pt (digits are 0.556 em). */
function textHalf(text: string): number {
  return (text.length * 5.6) / 2;
}
