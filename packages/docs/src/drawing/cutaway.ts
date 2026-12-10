/**
 * The cable cutaway at the top of the drawing sheet.
 *
 * A stock with supplied art (`registerDrawingArt`, `assets.ts`, or a depiction's `illustration`) uses it; every
 * other stock gets one *drawn from its element tree*: the jacket with its printed marking, each overall
 * screen or wrap stepped out of it, the bundle's cut face showing the cores in their stated lay order and
 * colours, and one core leaving that face from its own place, stepped down layer by layer (sheath →
 * shield → insulation → conductor) — every layer ending in an angled cut and called out with a red leader.
 *
 * It is a picture, not a dimensioned drawing: layer heights step evenly so
 * every layer can be seen and labelled, and the cut face places cores by lay
 * order, not to scale. The cross-section in the schematic is the scaled view.
 *
 * Grounding (specs/shield-bonding.md): an overall foil is trimmed back at
 * every end and never indicated *as a ground*. The cutaway is the cable's
 * construction, so the foil is drawn and named there as the layer it is
 * ("Outer Aluminium Foil Shield") — never a ground, landing or wire-table row
 * anywhere else. A stock whose screens are one bonded
 * copper mass (every spiral core shield, the foil and the drain) has its
 * copper shielding called out once, as that mass, and each cut core shows its
 * copper screen.
 */

import { spell } from '@wirehub/model';
import { resolveElementPath, type ConductorElement, type Element, type GroupElement, type InsulationElement, type ShieldElement, type WireDefinition } from '@wirehub/model';

import { registeredCutaway, registeredDepictions } from './assets.ts';
import { depictedCutaway } from './depiction-art.ts';
import { brandStack, brandWidth, markingFace, markingStack } from './brand-font.ts';
import { sans } from './fonts.generated.ts';

export interface Cutaway {
  /** SVG content in its own 0,0 → width,height frame (no outer `<svg>`) */
  body: string;
  width: number;
  height: number;
  /** `art` — supplied artwork; `drawn` — generated from the element tree */
  source: 'art' | 'drawn';
  /** the picture itself inside the frame, without the callout rows (a drawn cutaway): what a bare download crops to */
  picture?: { x: number; y: number; width: number; height: number };
}

const WIDTH = 525;
const HEIGHT = 131;
const CY = 64;
const LEADER = '#e30613';
const FONT_BASE = "'CS Sans', Helvetica, Arial, sans-serif";
const fontStack = (): string => brandStack(FONT_BASE);

/** The legend on the jacket, when the stock records one; a cutaway never invents one (no part number). */
function markingText(wire: WireDefinition): string | undefined {
  const text = wire.jacketMarking?.text.trim();
  return text === undefined || text === '' ? undefined : text;
}

/**
 * The face the marking prints in: the stock's own (`jacketMarking.font`) when the hub registered it,
 * else the sheet's. `width` is a character's advance (1/1000 em) in the face that prints it.
 */
function markingType(wire: WireDefinition): { stack: string; width: (ch: string) => number } {
  const id = wire.jacketMarking?.font;
  const face = markingFace(id);
  const sheet = (ch: string): number => brandWidth(ch, false) ?? sans.widths[ch] ?? 600;
  // a glyph the marking face lacks falls through to the sheet's stack, so it is measured there
  return { stack: markingStack(id, fontStack()), width: face === undefined ? sheet : (ch) => face.widths[ch] ?? sheet(ch) };
}

/** The marking's callout: "Pressed Jacket Marking" / "305 mm Spacing". */
function markingCallout(wire: WireDefinition): string[] {
  const marking = wire.jacketMarking;
  const how = marking?.method === 'pressed' ? 'Pressed' : 'Printed';
  return [`${how} Jacket Marking`, ...(marking?.spacingMm === undefined ? [] : [`${marking.spacingMm} mm Spacing`])];
}

const SWATCH: Readonly<Record<string, string>> = {
  red: '#a30000',
  green: '#46a000',
  blue: '#0f33b7',
  yellow: '#e2b700',
  white: '#f4f4f4',
  black: '#1e1e1e',
  brown: '#5e4324',
  purple: '#6d2a8a',
  orange: '#e27000',
  natural: '#f2f2f2',
  grey: '#8f8f8f',
  gray: '#8f8f8f',
  violet: '#6d2a8a',
  pink: '#e58fb0',
  tan: '#c8a77a',
  turquoise: '#1fa5a5',
};

function n(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function esc(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function titleCase(value: string): string {
  return value.replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function metalColor(material: string | undefined): { fill: string; line: string } {
  const m = (material ?? '').toLowerCase();
  if (m.includes('tin') || m.includes('alumin') || m.includes('silver')) return { fill: '#d9d9d9', line: '#7a7a7a' };
  return { fill: '#d9905a', line: '#8a4a1f' };
}

function metalWord(material: string | undefined): string {
  const m = (material ?? '').toLowerCase();
  if (m.includes('tinned')) return 'Tinned Copper';
  if (m.includes('alumin')) return 'Aluminium';
  if (m.includes('copper')) return 'Copper';
  return titleCase(material ?? 'Metal');
}

function plasticWord(material: string | undefined): string {
  const m = (material ?? '').toLowerCase();
  if (m.includes('pe') && !m.includes('pvc')) return m.includes('fm') || m.includes('foam') ? 'Foamed Polyethylene' : 'Polyethylene';
  if (m.includes('pvc')) return 'PVC';
  return titleCase(material ?? 'Insulation');
}

interface Callout {
  x: number;
  /** the feature's edge the leader touches */
  y: number;
  lines: string[];
  above: boolean;
  /** how far along the feature the leader may move to keep clear of a neighbour's label (default: only `x`) */
  x0?: number;
  x1?: number;
  /** the feature's other edge, for a leader to the other row when this row has no room */
  yAlt?: number;
}

const CALLOUT_SIZE = 8;

/** The 8 pt width of a label line in the face the cutaway is set in. */
function labelWidth(text: string): number {
  let units = 0;
  for (const ch of text) units += brandWidth(ch, false) ?? sans.widths[ch] ?? 556;
  return (units / 1000) * CALLOUT_SIZE * 1.04;
}

function callout(c: Callout, leaderX: number, textX: number, width: number): string {
  const labelY = c.above ? 12 : HEIGHT - 12 - (c.lines.length - 1) * 9.6;
  const tickY = labelY - 3;
  return [
    `<path d="M${n(leaderX)} ${n(c.y)}V${n(tickY)}H${n(textX >= leaderX ? textX - 2 : textX + width + 2)}" fill="none" stroke="${LEADER}" stroke-width="0.75"/>`,
    ...c.lines.map((line, i) => `<text x="${n(textX)}" y="${n(labelY + i * 9.6)}" font-size="${CALLOUT_SIZE}" font-family="${esc(fontStack())}">${esc(line)}</text>`),
  ].join('');
}

/**
 * Lay the labels out left to right per row. Each label sits right of its leader and clear of the
 * label before it; where it would cover the leader of the next one, that leader moves along its
 * own feature (`x0`..`x1`) past it — so no leader runs through a label and no two cross. A label
 * that would leave the frame flips to its leader's left.
 */
function callouts(list: Callout[]): string {
  const out: string[] = [];
  const edge = { above: -Infinity, below: -Infinity };
  const place = (c: Callout, row: 'above' | 'below'): { leaderX: number; textX: number; width: number; clear: boolean } => {
    const width = Math.max(...c.lines.map(labelWidth));
    const lo = c.x0 ?? c.x;
    const hi = c.x1 ?? c.x;
    const leaderX = Math.min(hi, Math.max(c.x, lo, edge[row] + 5));
    const rightOf = Math.max(leaderX + 6, edge[row] + 8);
    if (rightOf + width <= WIDTH - 2) return { leaderX, textX: rightOf, width, clear: leaderX > edge[row] };
    const leftOf = leaderX - 6 - width;
    return { leaderX, textX: leftOf, width, clear: leftOf >= edge[row] + 8 && leftOf >= 0 };
  };
  for (const c of [...list].sort((x, y) => x.x - y.x)) {
    let row: 'above' | 'below' = c.above ? 'above' : 'below';
    let at = place(c, row);
    let target = c;
    // no room in its own row: the other row, with the leader to the feature's other edge
    if (!at.clear && c.yAlt !== undefined) {
      const other: 'above' | 'below' = row === 'above' ? 'below' : 'above';
      const flipped = { ...c, y: c.yAlt, above: !c.above };
      const there = place(flipped, other);
      if (there.clear) {
        row = other;
        at = there;
        target = flipped;
      }
    }
    edge[row] = Math.max(edge[row], at.textX + at.width, at.leaderX);
    out.push(callout(target, at.leaderX, at.textX, at.width));
  }
  return out.join('');
}

/** Mix a hex colour towards white — the lit cut face of a layer. */
function tint(hex: string, amount: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (m === null) return hex;
  return `#${[m[1], m[2], m[3]]
    .map((c) => Math.round(parseInt(c!, 16) + (255 - parseInt(c!, 16)) * amount).toString(16).padStart(2, '0'))
    .join('')}`;
}

/** Every screen inside a core group — `core-red.shield` — the paths a bonded set names. */
function coreShieldPaths(root: GroupElement): string[] {
  const out: string[] = [];
  for (const child of root.children) {
    if (child.kind !== 'group') continue;
    for (const inner of child.children) if (inner.kind === 'shield') out.push(`${child.id}.${inner.id}`);
  }
  return out;
}

/** The stock's core screens are all one bonded set: one copper mass for the whole length. */
function oneCopperMass(wire: WireDefinition): boolean {
  const shields = coreShieldPaths(wire.structure);
  return shields.length > 1 && (wire.bonded ?? []).some((set) => shields.every((path) => set.members.includes(path)));
}

function outerOd(element: Element | undefined): number | undefined {
  if (element === undefined) return undefined;
  if (element.kind === 'group') {
    let od: number | undefined;
    for (const child of element.children) {
      const inner = outerOd(child);
      if (inner !== undefined) od = Math.max(od ?? 0, inner);
    }
    return od;
  }
  if (element.kind === 'conductor') return element.insulatedOdMm ?? element.odMm;
  return element.odMm;
}

/** The colour a core shows: its own outer insulation's, else its conductor's. */
function colourOf(element: Element): string | undefined {
  if (element.kind === 'conductor' || element.kind === 'insulation') return element.color;
  if (element.kind !== 'group') return undefined;
  const coloured = element.children.filter((c): c is ConductorElement | InsulationElement => (c.kind === 'insulation' || c.kind === 'conductor') && c.color !== undefined);
  return coloured.sort((x, y) => (outerOd(y) ?? 0) - (outerOd(x) ?? 0))[0]?.color;
}

/** How edge-on every cut face is seen: an ellipse `rx = K · ry`, the same for every layer, so the steps read in one perspective. */
const K = 0.5;

/** A colour word as a fill, and the stripe of a two-tone insulation (`white-blue`: white with a blue tracer). */
function swatch(color: string | undefined): { fill: string; stripe?: string } {
  if (color === undefined) return { fill: SWATCH.natural! };
  const direct = SWATCH[color];
  if (direct !== undefined) return { fill: direct };
  const [base, tracer] = color.split(/[-/]/);
  const fill = SWATCH[base ?? ''] ?? '#888888';
  const stripe = tracer === undefined ? undefined : SWATCH[tracer];
  return stripe === undefined ? { fill } : { fill, stripe };
}

/** One step of a pulled-out core, innermost first. */
interface Layer {
  kind: 'conductor' | 'insulation' | 'shield';
  /** radius, mm */
  r: number;
  fill: string;
  stripe?: string;
  line: string;
  construction?: ShieldElement['construction'];
  label: string[];
}

function shieldWord(construction: ShieldElement['construction']): string {
  return construction === 'spiral' ? 'Spiral' : construction === 'braid' ? 'Braided' : titleCase(construction);
}

/** The plastic an insulated conductor's own record names (`tinned copper, PVC insulated`), else none. */
function coreInsulationWord(material: string | undefined): string {
  const m = (material ?? '').toLowerCase();
  if (m.includes('pvc')) return 'PVC';
  if (/\bpe\b|polyeth/.test(m)) return 'Polyethylene';
  if (m.includes('ptfe')) return 'PTFE';
  return '';
}

/** A core's layers, innermost first: its own children by diameter, an insulated conductor as conductor + insulation. */
function coreLayers(element: Element, mass: boolean): Layer[] {
  const out: Layer[] = [];
  const conductor = (c: ConductorElement): void => {
    const metal = metalColor(c.material);
    const bare = c.odMm ?? (c.insulatedOdMm === undefined ? 0.5 : c.insulatedOdMm * 0.5);
    out.push({ kind: 'conductor', r: bare / 2, fill: metal.fill, line: metal.line, label: [`${metalWord(c.material?.split(',')[0])} Conductor`] });
    if (c.insulatedOdMm !== undefined && c.bare !== true) {
      const word = coreInsulationWord(c.material);
      out.push({ kind: 'insulation', r: c.insulatedOdMm / 2, ...swatch(c.color), line: '#000', label: [word === '' ? 'Insulation' : `${word} Insulation`, '(See Remark 2)'] });
    }
  };
  if (element.kind === 'conductor') {
    conductor(element);
    return out;
  }
  if (element.kind !== 'group') return out;
  const children = element.children
    .filter((child) => child.kind !== 'group')
    .map((child, index) => ({ child, index, od: outerOd(child) ?? 0 }))
    .sort((a, b) => a.od - b.od || a.index - b.index);
  for (const { child } of children) {
    if (child.kind === 'conductor') conductor(child);
    else if (child.kind === 'insulation') {
      const word = plasticWord(child.material);
      const label = /dielectric/i.test(child.label ?? child.id) ? [word, 'Dielectric'] : [`${word} Insulation`, '(See Remark 2)'];
      out.push({ kind: 'insulation', r: (child.odMm ?? 1) / 2, ...swatch(child.color), line: '#000', label });
    } else if (child.kind === 'shield') {
      const metal = metalColor(child.material);
      const kind = shieldWord(child.construction);
      // one bonded mass: all of the shielding indicated together
      const label = mass ? [`${kind} ${metalWord(child.material)} Shields`, '(All Bonded: One Copper Mass)'] : [`${kind} ${metalWord(child.material)} Shield`];
      out.push({ kind: 'shield', r: (child.odMm ?? 1) / 2, fill: metal.fill, line: metal.line, construction: child.construction, label });
    }
  }
  // a layer never smaller than the one it covers (an inferred diameter can undershoot)
  for (let i = 1; i < out.length; i += 1) out[i]!.r = Math.max(out[i]!.r, out[i - 1]!.r + 0.03);
  return out;
}

/** A twisted pair (or any group of bare conductors side by side): drawn as its conductors next to each other. */
function sideBySide(element: Element): ConductorElement[] | undefined {
  if (element.kind !== 'group') return undefined;
  const conductors = element.children.filter((c): c is ConductorElement => c.kind === 'conductor');
  return conductors.length > 1 && conductors.length === element.children.length ? conductors : undefined;
}

/** What one lay position holds: the cores drawn there, mm offsets in the face's own plane. */
interface Slot {
  path: string;
  cores: { element: Element; dx: number; r: number }[];
  /** the slot's diameter across, mm */
  size: number;
}

function slotOf(root: GroupElement, path: string): Slot | undefined {
  const element = resolveElementPath(root, path);
  if (element === undefined) return undefined;
  const pair = sideBySide(element);
  if (pair !== undefined) {
    const d = Math.max(...pair.map((c) => c.insulatedOdMm ?? c.odMm ?? 1));
    return { path, size: d * pair.length, cores: pair.map((c, i) => ({ element: c, dx: (i - (pair.length - 1) / 2) * d, r: d / 2 })) };
  }
  const od = outerOd(element) ?? 1;
  return { path, size: od, cores: [{ element, dx: 0, r: od / 2 }] };
}

/** The ellipse of a cut face at (x, y), radius `r` (pt). */
function cut(x: number, y: number, r: number, fill: string, stroke = '#000', width = 0.6): string {
  return `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(Math.max(0.35, r * K))}" ry="${n(r)}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"/>`;
}

/** A length of round layer from its cut face at `x` to where it leaves the layer over it at `root`: the far half of that ellipse shows. */
function barrel(x: number, root: number, y: number, r: number): string {
  return `M${n(x)} ${n(y - r)}H${n(root)}A${n(Math.max(0.35, r * K))} ${n(r)} 0 0 1 ${n(root)} ${n(y + r)}H${n(x)}Z`;
}

/** The lay of a screen on a barrel: one diagonal set for a spiral, a crossed set for a braid. */
function screenLines(id: string, path: string, x: number, root: number, y: number, r: number, construction: ShieldElement['construction'], line: string): string {
  const h = 2 * r;
  const strands: string[] = [];
  const step = Math.max(1.2, Math.min(2, h / 4));
  for (let sx = x - h; sx < root + r * K; sx += step) strands.push(`M${n(sx)} ${n(y + r)}L${n(sx + h * 0.7)} ${n(y - r)}`);
  if (construction === 'braid') for (let sx = x - h; sx < root + r * K; sx += step * 1.6) strands.push(`M${n(sx)} ${n(y - r)}L${n(sx + h * 0.7)} ${n(y + r)}`);
  return `<clipPath id="${esc(id)}"><path d="${path}"/></clipPath><path d="${strands.join('')}" stroke="${line}" stroke-width="0.4" clip-path="url(#${esc(id)})"/>`;
}

/** Options for a drawn cutaway. */
export interface CutawayOptions {
  /** `false`: the bare picture, without the labelled leaders (default `true`) */
  callouts?: boolean;
}

/**
 * Draw a cutaway for any stock from its element tree, as a stepped cutaway:
 * the jacket's angled cut face with its wall, each overall screen or wrap
 * stepped out of it (a foil as a thin metallic sleeve), the bundle's cut face
 * showing every core at its lay position — read as the lay order states it,
 * looking into the `viewedFrom` end — and one core leaving that face *from its
 * own position* and stepped down layer by layer to the conductor. Every cut is
 * the same ellipse (`K`), so the steps read in one perspective.
 *
 * Diameters are the stock's own (`odMm`), scaled so the jacket is 70 pt tall;
 * a bundle that would not fit its face is drawn smaller, all of it alike. Lengths
 * along the cable are schematic.
 */
export function drawCutaway(wire: WireDefinition, options: CutawayOptions = {}): Cutaway {
  if (wire.layOrder?.arrangement === 'figure-8') return drawFigure8Cutaway(wire, options);
  const root = wire.structure;
  const out: string[] = [];
  const labels: Callout[] = [];
  const mass = oneCopperMass(wire);

  const jacket = root.children.find((c): c is InsulationElement => c.kind === 'insulation' && c.role === undefined);
  const jacketOd = jacket?.odMm ?? wire.odMm ?? 8;
  const jr = 35;
  const s = (2 * jr) / jacketOd;

  // --- the overall screens and wraps under the jacket, innermost first ------
  const wraps = root.children.filter(
    (c): c is ShieldElement | InsulationElement => c.kind === 'shield' || (c.kind === 'insulation' && c !== jacket && c.role !== 'filler'),
  );
  const sleeves = wraps
    .map((element, index) => ({ element, index, r: element.odMm === undefined ? undefined : (element.odMm / 2) * s }))
    .sort((a, b) => (a.r ?? Infinity) - (b.r ?? Infinity) || a.index - b.index)
    .map((sleeve, i, all) => ({ element: sleeve.element, r: Math.min(jr - 2.5 - (all.length - 1 - i) * 2.5, sleeve.r ?? jr * (0.88 - 0.06 * (all.length - 1 - i))) }));
  const thickness = (e: ShieldElement | InsulationElement): number => (e.kind === 'insulation' ? 2.2 : e.construction === 'foil' || e.construction === 'tape' ? 0.9 : 1.6);
  const faceR = sleeves.length > 0 ? sleeves[0]!.r - thickness(sleeves[0]!.element) : jr - Math.min(jr * 0.25, Math.max(2.5, 0.8 * s));

  // --- the lay: what sits where on the bundle's cut face (mm, face plane) ---
  const members = root.children.filter((c) => c.kind === 'group' || (c.kind === 'conductor' && c.bare !== true)).map((c) => c.id);
  const lay = wire.layOrder;
  const centrePaths = [...(lay?.center === undefined ? [] : [lay.center]), ...(lay?.inner ?? [])];
  const ringPaths = lay?.ring ?? (members.length === 1 ? [] : members.filter((p) => !centrePaths.includes(p)));
  if (lay === undefined && members.length === 1) centrePaths.push(members[0]!);
  const ring = ringPaths.map((p) => slotOf(root, p)).filter((x): x is Slot => x !== undefined);
  const centre = centrePaths.map((p) => slotOf(root, p)).filter((x): x is Slot => x !== undefined);
  const direction = lay?.direction === 'cw' ? 1 : -1;
  const ringD = Math.max(0, ...ring.map((slot) => slot.size));
  const centreWidth = centre.reduce((sum, slot) => sum + slot.size, 0);
  const centreHalf = Math.max(centreWidth / 2, ...centre.map((slot) => slot.size / 2), 0);
  const pitch = ring.length === 0 ? 0 : ring.length === 1 ? Math.max(centreHalf + ringD / 2, ringD / 2) : Math.max(ringD / 2 / Math.sin(Math.PI / ring.length), centreHalf + ringD / 2 + (centre.length > 0 ? 0.1 : 0));
  const extent = (ring.length > 0 ? pitch + ringD / 2 : centreHalf) * s;
  // a bundle the face cannot hold (an unstated or overfull lay) is drawn smaller, all of it alike
  const f = extent > faceR * 0.96 ? (faceR * 0.96) / extent : 1;
  const k = s * f;

  interface Placed { element: Element; fx: number; fy: number; r: number; ring: boolean; t: number }
  const placed: Placed[] = [];
  ring.forEach((slot, index) => {
    const t = -Math.PI / 2 + (direction * 2 * Math.PI * index) / ring.length;
    for (const core of slot.cores) placed.push({ element: core.element, fx: Math.cos(t) * pitch * k + core.dx * k, fy: Math.sin(t) * pitch * k, r: core.r * k, ring: true, t });
  });
  let across = -centreWidth / 2;
  for (const slot of centre) {
    // the centre pair sits left to right, as the lay states it
    const cx = centre.length > 1 ? across + slot.size / 2 : 0;
    across += slot.size;
    for (const core of slot.cores) placed.push({ element: core.element, fx: (cx + core.dx) * k, fy: 0, r: core.r * k, ring: false, t: 0 });
  }

  // the core pulled out: a ring core on the near (left) half of the face — red where that is one, else the one nearest 10:30 —
  // so it leaves the face where it lies and runs clear of the rest
  const upperLeft = (p: Placed): number => Math.abs(Math.atan2(Math.sin(p.t + (3 * Math.PI) / 4), Math.cos(p.t + (3 * Math.PI) / 4)));
  const ringCores = placed.filter((p) => p.ring);
  const nearSide = ringCores.filter((p) => p.fx <= p.r * 0.5);
  const reddish = nearSide.find((p) => swatch(colourOf(p.element)).fill === SWATCH.red);
  const pulled = reddish ?? [...ringCores].sort((a, b) => upperLeft(a) - upperLeft(b))[0] ?? placed[0];

  // --- geometry along the cable ---------------------------------------------
  const jacketX = 340;
  const right = WIDTH - 2;
  const run = sleeves.length === 0 ? 0 : Math.min(150, 90 + 30 * sleeves.length);
  const faceX = jacketX - run;

  // --- the jacket and its angled cut face (the wall shows round what comes out of it) ---
  // the jacket in its own colour (black unless the record says otherwise), a soft highlight along it
  const jacketFill = jacket?.color === undefined || jacket.color === 'black' ? '#171717' : swatch(jacket.color).fill;
  const dark = jacketFill === '#171717';
  out.push(
    `<path d="M${n(jacketX)} ${n(CY - jr)}H${n(right - jr)}A${n(jr)} ${n(jr)} 0 0 1 ${n(right - jr)} ${n(CY + jr)}H${n(jacketX)}Z" fill="${jacketFill}" stroke="#000" stroke-width="0.6"/>`,
    `<path d="M${n(jacketX + jr * K)} ${n(CY - jr * 0.62)}H${n(right - jr * 1.1)}" stroke="${dark ? '#3a3a3a' : tint(jacketFill, 0.35)}" stroke-width="1.6" stroke-linecap="round"/>`,
    cut(jacketX, CY, jr, dark ? '#454545' : tint(jacketFill, 0.3)),
  );
  if (jacket !== undefined) {
    const matte = /matte/i.test(`${jacket.material ?? ''} ${jacket.label ?? ''}`) ? 'Matte' : 'Flat';
    const colour = titleCase(jacket.color ?? 'black');
    labels.push({ x: jacketX + jr * K + 18, y: CY + jr, lines: [`Jacket ${matte} ${colour} ${plasticWord(jacket.material)}`], above: false, x0: jacketX + jr * K + 8, x1: jacketX + jr * K + 14 });
  }

  // --- the overall screens and wraps, outermost first, each stepped out of the one over it ---
  const step = sleeves.length === 0 ? 0 : run / sleeves.length;
  for (let i = sleeves.length - 1; i >= 0; i -= 1) {
    const { element, r } = sleeves[i]!;
    const x = faceX + i * step;
    const rootX = i === sleeves.length - 1 ? jacketX : faceX + (i + 1) * step;
    const shape = barrel(x, rootX, CY, r);
    let fill = '#bdbdbd';
    let line = '#7a7a7a';
    let label: string[] = [];
    if (element.kind === 'shield') {
      const metal = metalColor(element.material);
      fill = element.construction === 'foil' || element.construction === 'tape' ? '#d3d6d9' : metal.fill;
      line = metal.line;
      // the foil is the cable's construction, drawn and named as such; it is never a ground (specs/shield-bonding.md)
      label = [`Outer ${metalWord(element.material)} ${shieldWord(element.construction)} Shield`];
    } else {
      fill = swatch(element.color ?? 'natural').fill;
      label = [`${plasticWord(element.material)} ${titleCase(element.role ?? 'Wrap')}`];
    }
    out.push(`<path d="${shape}" fill="${fill}" stroke="#000" stroke-width="0.6"/>`);
    if (element.kind === 'shield' && (element.construction === 'foil' || element.construction === 'tape')) {
      // a foil's sheen: a light and a dark streak along it
      out.push(
        `<path d="M${n(x + r * K)} ${n(CY - r * 0.45)}H${n(rootX)}" stroke="#ffffff" stroke-width="${n(Math.max(0.8, r * 0.07))}" stroke-opacity="0.9"/>`,
        `<path d="M${n(x + r * K)} ${n(CY + r * 0.55)}H${n(rootX)}" stroke="#b4b8bc" stroke-width="${n(Math.max(0.6, r * 0.05))}"/>`,
      );
    } else if (element.kind === 'shield') {
      out.push(screenLines(`ra-cut-sleeve-${wire.id}-${i}`, shape, x, rootX, CY, r, element.construction, line));
    }
    out.push(cut(x, CY, r, tint(fill, 0.3)));
    labels.push({ x: x + r * K + 22, y: CY - r, yAlt: CY + r, lines: label, above: true, x0: x + r * K + 4, x1: rootX - 4 });
  }

  // --- the bundle's cut face ------------------------------------------------
  out.push(cut(faceX, CY, faceR, '#ffffff', '#000', 0.6));
  const at = (p: Placed): [number, number] => [faceX + p.fx * K, CY + p.fy];
  for (const p of placed) {
    if (p === pulled) continue; // it leaves the face here: drawn below
    const [cx, cy] = at(p);
    const layers = coreLayers(p.element, mass);
    const scale = layers.length === 0 ? 1 : p.r / layers[layers.length - 1]!.r;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      const layer = layers[i]!;
      const r = Math.max(i === 0 ? 0.9 : 0, layer.r * scale);
      out.push(cut(cx, cy, r, layer.kind === 'shield' ? layer.fill : layer.fill, i === layers.length - 1 ? '#000' : layer.line, i === layers.length - 1 ? 0.5 : 0.3));
      if (layer.stripe !== undefined) out.push(`<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(r * K * 0.75)}" ry="${n(r * 0.75)}" fill="none" stroke="${layer.stripe}" stroke-width="${n(Math.max(0.6, r * 0.3))}"/>`);
    }
  }
  const drain = root.children.find((c): c is ConductorElement => c.kind === 'conductor' && c.bare === true);
  if (drain !== undefined) {
    // in a gap of the lay, between the centre and the ring
    const t = -Math.PI / 2 + (direction * Math.PI) / Math.max(2, ring.length);
    const dr = Math.max(0.8, ((drain.odMm ?? 0.5) / 2) * k);
    const reach = ring.length === 0 ? centreHalf * k + dr : Math.max(centreHalf * k + dr, (pitch - ringD / 2) * k - dr * 0.2);
    const metal = metalColor(drain.material);
    out.push(cut(faceX + Math.cos(t) * reach * K, CY + Math.sin(t) * reach, dr, metal.fill, '#000', 0.4));
  }

  // --- the pulled-out core: from its own place on the face, outermost layer first ---
  if (pulled !== undefined) {
    const [rootX, coreY] = at(pulled);
    const layers = coreLayers(pulled.element, mass);
    const scale = layers.length === 0 ? 1 : pulled.r / layers[layers.length - 1]!.r;
    const count = layers.length;
    // a short stack keeps short steps: it starts nearer the face rather than stretching to the edge
    const seg = count > 0 ? Math.min(100, (rootX - 8) / (count + 0.25)) : 0;
    const tipX = rootX - seg * (count + 0.25);
    for (let i = count - 1; i >= 0; i -= 1) {
      const layer = layers[i]!;
      const r = Math.max(i === 0 ? 1.3 : 0, layer.r * scale);
      const x = tipX + i * seg;
      const end = i === count - 1 ? rootX : tipX + (i + 1) * seg;
      const shape = barrel(x, end, coreY, r);
      out.push(`<path d="${shape}" fill="${layer.fill}" stroke="#000" stroke-width="0.6"/>`);
      if (layer.stripe !== undefined) out.push(`<path d="M${n(x)} ${n(coreY - r * 0.35)}H${n(end)}" stroke="${layer.stripe}" stroke-width="${n(Math.max(0.6, r * 0.3))}"/>`);
      if (layer.kind === 'shield') out.push(screenLines(`ra-cut-hatch-${wire.id}-${i}`, shape, x, end, coreY, r, layer.construction ?? 'spiral', layer.line));
      if (layer.kind === 'conductor') {
        const lines: string[] = [];
        for (let q = 1; q < 4; q += 1) lines.push(`M${n(x)} ${n(coreY - r + (2 * r * q) / 4)}H${n(end)}`);
        out.push(`<path d="${lines.join('')}" stroke="${layer.line}" stroke-width="0.3"/>`);
      }
      out.push(cut(x, coreY, r, tint(layer.fill, layer.kind === 'conductor' ? 0.2 : 0.35)));
      const lower = (count - 1 - i) % 2 === 1;
      const visibleFrom = x + r * K + 2;
      const visibleTo = Math.max(visibleFrom, end - 2);
      labels.push({ x: x + seg * 0.4, y: lower ? coreY + r : coreY - r, yAlt: lower ? coreY - r : coreY + r, lines: layer.label, above: !lower, x0: visibleFrom, x1: visibleTo });
    }
  }

  // --- the jacket marking (only when the stock records one) ----------------
  const markLeft = jacketX + jr * K + 14;
  const markRight = right - jr * 0.45;
  const mark = markingText(wire);
  if (mark !== undefined) {
    // sized from the face's own advance widths to sit inside the jacket
    const type = markingType(wire);
    const unit = [...mark].reduce((sum, ch) => sum + type.width(ch), 0) / 1000;
    const markSize = Math.min(20, (markRight - markLeft) / unit);
    const markX = (markLeft + markRight) / 2;
    out.push(
      `<text x="${n(markX)}" y="${n(CY + markSize * 0.36)}" font-size="${n(markSize)}" fill="${dark ? '#ffffff' : '#1e1e1e'}" text-anchor="middle" font-family="${esc(type.stack)}">${esc(mark)}</text>`,
    );
    labels.push({ x: markRight - 12, y: CY + markSize * 0.5, yAlt: CY - markSize * 0.5, lines: markingCallout(wire), above: false, x0: markX, x1: markRight });
  }

  const body = [...out, options.callouts === false ? '' : callouts(labels)].join('');
  return { body, width: WIDTH, height: HEIGHT, source: 'drawn', picture: { x: 0, y: CY - jr - 2, width: WIDTH, height: 2 * jr + 4 } };
}


/**
 * A figure-8 lead seen from the side: no round jacket,
 * no overall sleeve — two black-jacketed legs molded side by side with a web
 * between them. The first leg peels away from the web and is stepped down
 * layer by layer (black jacket → copper shield → coloured insulation →
 * conductor); the other leg's cut face shows its own layers. Scaled so the
 * pair's **width** (the larger dimension, `odMm`) is 70 pt, as the round
 * stocks' Ø is.
 */
function drawFigure8Cutaway(wire: WireDefinition, options: CutawayOptions = {}): Cutaway {
  const root = wire.structure;
  const out: string[] = [];
  const labels: Callout[] = [];
  const legs = (wire.layOrder?.ring ?? [])
    .map((path) => resolveElementPath(root, path))
    .filter((leg): leg is GroupElement => leg?.kind === 'group');
  const legOd = wire.profile?.legOdMm ?? Math.max(1, ...legs.map((leg) => outerOd(leg) ?? 1));
  const pitchMm = wire.profile?.pitchMm ?? legOd;
  const webMm = wire.profile?.webMm ?? legOd * 0.6;
  const s = 70 / (wire.profile?.widthMm ?? wire.odMm ?? pitchMm + legOd);
  const legH = legOd * s;
  const topY = CY - (pitchMm * s) / 2;
  const bottomY = CY + (pitchMm * s) / 2;
  const jacketX = 250;
  const right = WIDTH - 2;
  const squash = 0.6;
  const black = '#171717';
  const webH = webMm * s;

  // the web, then both legs' jackets running off to the right
  out.push(`<rect x="${n(jacketX)}" y="${n(CY - webH / 2)}" width="${n(right - legH / 2 - jacketX)}" height="${n(webH)}" fill="${black}"/>`);
  for (const y of [topY, bottomY]) {
    out.push(
      `<path d="M${n(jacketX)} ${n(y - legH / 2)}H${n(right - legH / 2)}A${n(legH / 2)} ${n(legH / 2)} 0 0 1 ${n(right - legH / 2)} ${n(y + legH / 2)}H${n(jacketX)}Z" fill="${black}" stroke="#000" stroke-width="0.6"/>`,
    );
  }

  // the second leg's cut face: its own layers, outermost first
  const other = legs[1];
  if (other !== undefined) {
    const layers = other.children.filter((l) => l.kind !== 'group').map((l) => ({ layer: l, od: outerOd(l) ?? 0.5 }));
    for (const { layer, od } of [...layers].sort((a, b) => b.od - a.od)) {
      const r = (od / 2) * s;
      const fill =
        layer.kind === 'insulation'
          ? layer.color === 'black'
            ? '#3a3a3a'
            : (SWATCH[layer.color ?? ''] ?? SWATCH.natural!)
          : metalColor(layer.kind === 'shield' || layer.kind === 'conductor' ? layer.material : undefined).fill;
      out.push(`<ellipse cx="${n(jacketX)}" cy="${n(bottomY)}" rx="${n(Math.max(0.6, r * squash))}" ry="${n(Math.max(0.9, r))}" fill="${fill}" stroke="#000" stroke-width="0.5"/>`);
    }
  }

  // the first leg, peeled off the web and stepped down
  const leg = legs[0];
  const layers = [...(leg?.children ?? [])].filter((l) => l.kind !== 'group');
  const count = layers.length;
  const tipX = 6;
  const seg = count > 0 ? (jacketX - tipX) / (count + 0.2) : 0;
  for (let i = count - 1; i >= 0; i -= 1) {
    const layer = layers[i]!;
    const x = tipX + i * seg;
    const end = i === count - 1 ? jacketX : tipX + (i + 1) * seg + 1;
    const h = Math.max(i === 0 ? 2.6 : 0, (outerOd(layer) ?? 0.5) * s);
    const top = topY - h / 2;
    let fill = '#cccccc';
    let label: string[] = [];
    const lower = (count - 1 - i) % 2 === 1;
    if (layer.kind === 'conductor') {
      fill = metalColor(layer.material).fill;
      label = [`${metalWord(layer.material)} Conductor`];
    } else if (layer.kind === 'insulation') {
      const jacketLayer = layer.color === 'black' && i === count - 1;
      fill = jacketLayer ? black : (SWATCH[layer.color ?? ''] ?? SWATCH.natural!);
      label = jacketLayer
        ? [`Leg Jacket Black ${plasticWord(layer.material)}`, spell('(Two Legs Molded Together)')]
        : [`${plasticWord(layer.material)} Insulation`, `(${titleCase(layer.color ?? 'natural')} / Other Leg ${titleCase(other?.children.find((c) => c.kind === 'insulation')?.color ?? '')})`];
    } else if (layer.kind === 'shield') {
      fill = metalColor(layer.material).fill;
      const kind = layer.construction === 'spiral' ? 'Spiral' : layer.construction === 'braid' ? 'Braided' : titleCase(layer.construction);
      label = [`${kind} ${metalWord(layer.material)} Shield`, '(Each Leg Its Own)'];
    }
    out.push(`<path d="M${n(x)} ${n(top)}H${n(end)}V${n(top + h)}H${n(x)}Z" fill="${fill}" stroke="#000" stroke-width="0.6"/>`);
    if (layer.kind === 'shield') {
      const strands: string[] = [];
      for (let sx = x; sx + h * 0.7 < end; sx += 1.5) strands.push(`M${n(sx)} ${n(top + h)}L${n(sx + h * 0.7)} ${n(top)}`);
      out.push(`<path d="${strands.join('')}" stroke="${metalColor(layer.material).line}" stroke-width="0.4"/>`);
    }
    out.push(`<ellipse cx="${n(x)}" cy="${n(topY)}" rx="${n(Math.max(0.8, h * 0.16))}" ry="${n(h / 2)}" fill="${tint(fill, 0.35)}" stroke="#000" stroke-width="0.6"/>`);
    labels.push({ x: x + seg * 0.35, y: lower ? top + h : top, lines: label, above: !lower });
  }
  labels.push({ x: jacketX + 30, y: CY + webH / 2, lines: ['Web Joining the Two Legs (Figure-8)'], above: false });

  // the marking, on the lower leg, when the stock records one
  const mark = markingText(wire);
  if (mark !== undefined) {
    const markLeft = jacketX + 24;
    const markRight = right - legH;
    const type = markingType(wire);
    const unit = [...mark].reduce((sum, ch) => sum + type.width(ch), 0) / 1000;
    const markSize = Math.min(legH * 0.62, (markRight - markLeft) / unit);
    out.push(
      `<text x="${n((markLeft + markRight) / 2)}" y="${n(bottomY + markSize * 0.36)}" font-size="${n(markSize)}" fill="#ffffff" text-anchor="middle" font-family="${esc(type.stack)}">${esc(mark)}</text>`,
    );
  }

  const picture = { x: 0, y: topY - legH / 2 - 2, width: WIDTH, height: bottomY - topY + legH + 4 };
  return { body: [...out, options.callouts === false ? '' : callouts(labels)].join(''), width: WIDTH, height: HEIGHT, source: 'drawn', picture };
}

/** Supplied art: a registered cutaway, else a depiction's illustration of the stock. */
function suppliedCutaway(wire: WireDefinition): { svg: string; width: number; height: number } | undefined {
  return registeredCutaway(wire.id) ?? depictedCutaway(registeredDepictions(), wire);
}

/** Whether supplied art exists for this stock. */
export function hasCutawayArt(wire: WireDefinition): boolean {
  return suppliedCutaway(wire) !== undefined;
}

/**
 * Supplied art where there is some (unless `style` asks for the generated
 * one), a cutaway drawn from the element tree for everything else.
 */
export function cutawayFor(wire: WireDefinition, style: 'art' | 'drawn' = 'art', options: CutawayOptions = {}): Cutaway {
  const art = suppliedCutaway(wire);
  if (style === 'art' && art !== undefined) {
    const body = art.svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    return { body, width: art.width, height: art.height, source: 'art' };
  }
  return drawCutaway(wire, options);
}
