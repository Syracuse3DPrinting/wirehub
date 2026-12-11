/**
 * The bench build sheet's hand-built profile: the same design, derivations and figures as the
 * sheet a page per bench stage (`render.ts`), ordered the way a harness is built by hand in small
 * numbers and run together so a four-connector harness fits a page or two:
 *
 *   1. Kit: every part, wire, loom and label, for one unit and for the build quantity
 *   2. Cut: every wire and each piece of loom to length in one table, then any cable
 *   3. Slide on: what has to go over the wires from each end before its connector goes on
 *   4. Crimp and insert: one block a connector, its figure and its pins together
 *   5. Splices: the wire-to-wire joints, when the design has any
 *   6. Finish: loom, sleeves, labels and covers, then the shells
 *   7. Test: continuity and isolation; a functional check only when the design carries picture
 *      or sound, or a provider supplies steps of its own
 *
 * The profile only orders and words the sheet. What exists is the design's: nothing here adds a
 * part, a wire or a check, and a part the design does not have is not mentioned. Runs and parts
 * are named as the labels name them (`names.ts`), never by a raw segment id.
 */

import {
  breakoutViews,
  breakoutsOf,
  elementName,
  endName,
  findConnector,
  findMechanical,
  findWire,
  isLooseStock,
  terminalKey,
  type CableDesign,
  type CavityWire,
  type Db,
  type MechanicalDefinition,
  type TerminalRef,
} from '@wirehub/model';
import type { DepictionSource } from '@wirehub/layout';

import type { BomSheet } from '../bom-sheet.ts';
import type { deriveDrawing } from '../drawing/model.ts';
import { deriveHarnessLabels, deriveRunLabels, harnessStockCell, labelCover, labelOwnPreset, labelsHtml, type WireLabel } from '../exports/labels.ts';
import { labelPresetOf } from '../exports/label-presets.ts';
import { registeredTitleBlock } from '../drawing/assets.ts';
import { wrapKind } from '../formboard.ts';
import { looseCoveringRows } from '../loose.ts';
import type { SuppliedEnd } from '../supplied.ts';
import type { TestSpec } from '../test-spec.ts';
import { escapeHtml } from '../text.ts';
import { breakoutSection } from './breakouts.ts';
import { crimpTableHtml, isCrimpHousing, toolsHtml } from './crimp.ts';
import { boardFigure, faceFigure, stripFigure, withPartNames } from './figures.ts';
import type { SheetHeader } from './header.ts';
import { endSolderless, stockJacketed, type Bench, type BenchEnd, type SegmentEnd, type Termination } from './model.ts';
import { branchName } from './model.ts';
import type { SheetNames } from './names.ts';
import {
  assemblyEnds,
  atVariation,
  block,
  bridgesHtml,
  componentsHtml,
  cutList,
  faceFor,
  figureChips,
  labelContent,
  labelPullList,
  pictureFor,
  kitList,
  stage,
  stepsHtml,
  subassembliesHtml,
  suppliedHtml,
  swatch,
  testPage,
  wireCutList,
} from './render.ts';
import { GENERIC_SRC, endSteps, qaSupplied, spliceSteps, type Step } from './standard-work.ts';

/** The most units one sheet's kit is multiplied for. */
export const BUILD_QUANTITY_MAX = 999;

/** A build quantity as the sheet uses it: a whole number from 1 to 999; anything else is 1. */
export function buildQuantity(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 1;
  return Math.min(BUILD_QUANTITY_MAX, Math.max(1, Math.floor(value)));
}

/**
 * The profile's own rules, added to the sheet's stylesheet only when the profile is on: the stages
 * follow on without a page break, a table may break between its rows, and the connectors and the
 * checks run in two columns.
 */
export const HAND_BUILT_STYLESHEET = `@layer wirehub.docs{
.cs-hand-built{font-size:8pt}
.cs-hand-built .cs-page{break-before:auto;margin-top:0;padding-top:0;border-top:0}
.cs-hand-built .cs-block{break-inside:auto;margin-bottom:2mm}
.cs-hand-built .cs-block__h{break-after:avoid}
.cs-hand-built .cs-cut tr{break-inside:avoid}
.cs-hand-built .cs-kitrow{grid-template-columns:minmax(0,3fr) minmax(0,2fr)}
.cs-hand-built .cs-stage{margin-top:2mm;margin-bottom:1.6mm}
.cs-hand-built .cs-page:first-of-type .cs-stage{margin-top:0}
.cs-hand-built [data-layout] .cs-svg{display:block;width:auto;max-width:100%;max-height:46mm}
.cs-hand-built .cs-cut .cs-num,.cs-hand-built .cs-cut .cs-sku{white-space:nowrap}
.cs-hand-built .cs-slide th:first-child{width:44mm}
.cs-hand-built .cs-steps{break-inside:avoid}
.cs-hand-built .cs-conns{columns:2;column-gap:4mm}
.cs-hand-built .cs-conn{margin:0 0 3mm;break-inside:avoid}
.cs-hand-built .cs-checks{columns:2;column-gap:4mm;break-inside:avoid}
.cs-hand-built .cs-checks .cs-block{break-inside:avoid}
.cs-hand-built .cs-checks .cs-cols{grid-template-columns:minmax(0,1fr)}
.cs-hand-built .cs-conn .cs-bench-fig{width:100%;max-height:40mm}
.cs-hand-built .cs-slide td[rowspan]{font-weight:700;vertical-align:top}
}`;

/** The signal kinds (the vocabulary's own, `SignalEntry.kind`) a picture-and-sound check is for. */
const PICTURE_AND_SOUND_KINDS: ReadonlySet<string> = new Set(['video', 'audio']);

/**
 * Whether a design carries picture or sound: a port of its test spec is classed, through the
 * catalog's signal vocabulary, as a signal of kind `video` or `audio`. No signal is named here:
 * which signals are video or audio is the vocabulary's (a domain pack's) to say.
 */
export function carriesPictureOrSound(spec: TestSpec): boolean {
  const kinds = [
    ...spec.netChecks.flatMap((check) => [check.signal, ...check.ports.map((port) => port.signal)]),
    ...spec.pathChecks.flatMap((check) => [check.from.signal, check.to.signal]),
    ...spec.isolationChecks.flatMap((check) => [check.a.signal, check.b.signal]),
  ];
  return kinds.some((kind) => PICTURE_AND_SOUND_KINDS.has(kind));
}

/* ------------------------------------------------------------------ *
 * Slide on
 * ------------------------------------------------------------------ */

/** One thing slid over the wires from a run's end before that end is terminated. */
export interface SlideItem {
  kind: 'breakout-sleeve' | 'covering' | 'label' | 'cover' | 'part';
  /** what it is: `Loom`, `Label P1 end`, `Heat-shrink sleeve 6 mm, 40 mm long` */
  what: string;
  /** its stock or size: `Braided sleeve, PET, 8 mm, 400 mm` */
  detail: string;
  /** where it ends up: `over W1 trunk`, `40 mm from the source end of W1` */
  where: string;
  /** how far from this end it comes to rest, mm, where the design says */
  restMm?: number;
}

/** A run's free end (it lands on a part) and what goes on from it, first on first. */
export interface SlideEnd {
  segment: string;
  end: 'a' | 'b';
  /** the parts this end lands on */
  parts: string[];
  items: SlideItem[];
}

export interface SlideOn {
  ends: SlideEnd[];
  /** what no free end can take: a run between two breakouts or two splices */
  unplaced: SlideItem[];
}

/**
 * Every free run end of the bench (a run end that lands on a part), with nothing on it yet, in the
 * order the sheet reads the harness: the source end, each branch, the destination end.
 */
function freeEnds(bench: Bench, covered: ReadonlySet<string>): SlideEnd[] {
  const ends: SlideEnd[] = [];
  for (const group of bench.ends.flatMap((end): BenchEnd[] => [end, ...(end.side === 'a' ? (bench.branches ?? []) : [])])) {
    for (const term of group.terminations) {
      for (const landing of term.landings) {
        if (covered.has(landing.segment)) continue;
        let found = ends.find((e) => e.segment === landing.segment && e.end === landing.segEnd);
        if (found === undefined) {
          found = { segment: landing.segment, end: landing.segEnd, parts: [], items: [] };
          ends.push(found);
        }
        if (!found.parts.includes(term.instance)) found.parts.push(term.instance);
      }
    }
  }
  return ends;
}

/** What goes on first: the layer nearest the breakout, then the covering under everything, then what sits on it, the part at the connector last. */
const SLIDE_RANK: Record<SlideItem['kind'], number> = { 'breakout-sleeve': 0, covering: 1, label: 2, cover: 2, part: 3 };

/** A part that has to be slid on: a boot, or a sleeve by its name (the formboard's own reading of a mechanical part). */
function slidesOn(def: MechanicalDefinition | undefined): boolean {
  return def !== undefined && (def.kind === 'boot' || wrapKind(def.label) === 'sleeve');
}

/**
 * What has to be slid over the wires from each end before that end is terminated, in the order it
 * goes on. The model does not record an order, so it is worked out from where each thing comes to
 * rest, and what ends up nearest the connector goes on last:
 *
 *   1. the sleeve over a breakout the run reaches (it travels the whole run), put on from the
 *      breakout's trunk side, where every wire still runs together, else from its first leg with
 *      a free end;
 *   2. the run's own covering (a loose bundle's loom), which lies under everything else on the run,
 *      from the run's first free end;
 *   3. the harness labels on the run that are heat-shrink tube, farthest from this end first, each
 *      followed by its clear cover (a cover goes over its label);
 *   4. the boots and sleeves attached to the part at this end.
 *
 * A tape label is wrapped on afterwards and is not listed. Something on a run with no free end
 * (between two breakouts) is returned as `unplaced`.
 */
export function deriveSlideOn(design: CableDesign, db: Db, bench: Bench, labels: readonly WireLabel[], names: SheetNames, covered: ReadonlySet<string> = new Set()): SlideOn {
  const ends = freeEnds(bench, covered);
  const at = (segment: string, end: 'a' | 'b'): SlideEnd | undefined => ends.find((e) => e.segment === segment && e.end === end);
  const unplaced: SlideItem[] = [];
  const far = (end: 'a' | 'b'): 'a' | 'b' => (end === 'a' ? 'b' : 'a');
  const firstFree = (segment: string): SlideEnd | undefined => at(segment, 'a') ?? at(segment, 'b');
  const mechanical = design.instances.mechanical ?? [];
  const lengthOf = (segment: string): number | undefined => design.instances.segments.find((s) => s.id === segment)?.lengthMm;

  // 1. the sleeve over each breakout
  for (const breakout of breakoutsOf(design)) {
    const instance = breakout.mould === undefined ? undefined : mechanical.find((m) => m.id === breakout.mould);
    const def = instance === undefined ? undefined : findMechanical(db, instance.def);
    if (instance === undefined || def === undefined || !slidesOn(def)) continue;
    const from = [breakout.trunk, ...breakout.legs].map((leg) => at(leg.segment, far(leg.end))).find((end) => end !== undefined);
    const restMm = from === undefined ? undefined : lengthOf(from.segment);
    const item: SlideItem = {
      kind: 'breakout-sleeve',
      what: def.label,
      detail: instance.qty > 1 ? `${instance.qty} pieces` : '',
      where: `over the breakout${breakout.role === undefined ? '' : ` (${breakout.role})`}`,
      ...(restMm === undefined ? {} : { restMm }),
    };
    (from?.items ?? unplaced).push(item);
  }

  // 2. the covering of each run of a loose bundle
  for (const row of looseCoveringRows(design, db, covered)) {
    const from = firstFree(row.segment);
    const item: SlideItem = {
      kind: 'covering',
      what: row.name,
      detail: `${row.stock}${row.length === undefined ? '' : `, ${row.length.mm} mm`}`,
      where: `over ${names.runWithRole(row.segment)}`,
    };
    (from?.items ?? unplaced).push(item);
  }

  // 3. the harness labels that are tube, and every clear cover
  const fallback = labelPresetOf(registeredTitleBlock().labelPreset);
  for (const label of labels) {
    if (label.harness === undefined || !label.harness.placed) continue;
    const name = label.harness.friendly ?? label.designation;
    const tube = labelOwnPreset(label)?.tape?.tube !== undefined;
    const cover = labelCover(label, {}, fallback);
    if (!tube && cover === undefined) continue;
    const near = at(label.segment, label.end);
    const from = near ?? at(label.segment, far(label.end));
    const length = lengthOf(label.segment);
    const restMm = near !== undefined ? label.offsetMm : length === undefined ? undefined : length - label.offsetMm;
    const rest = restMm === undefined ? {} : { restMm };
    const list = from?.items ?? unplaced;
    if (tube) list.push({ kind: 'label', what: `Label ${name}`, detail: harnessStockCell(label), where: label.position, ...rest });
    if (cover !== undefined) list.push({ kind: 'cover', what: `${name} cover`, detail: cover.text, where: tube ? 'over the label' : 'over the label, once the label is on', ...rest });
  }

  // 4. the boots and sleeves at the part each end lands on (a part of a shell is at the shell's connector)
  const breakoutSleeves = new Set(breakoutsOf(design).flatMap((b) => (b.mould === undefined ? [] : [b.mould])));
  for (const instance of mechanical) {
    if (breakoutSleeves.has(instance.id) || instance.attachedTo === undefined) continue;
    const def = findMechanical(db, instance.def);
    if (!slidesOn(def)) continue;
    const holder = mechanical.find((m) => m.id === instance.attachedTo)?.attachedTo ?? instance.attachedTo;
    const from = ends.find((end) => end.parts.includes(holder));
    if (from === undefined) continue;
    from.items.push({ kind: 'part', what: def?.label ?? instance.def, detail: instance.qty > 1 ? `${instance.qty} pieces` : '', where: `at ${names.part(holder)}`, restMm: 0 });
  }

  // first on is what travels farthest: by layer, and within the labels by where each comes to rest
  for (const end of ends) {
    const order = end.items.map((item, index) => ({ item, index }));
    order.sort((x, y) => SLIDE_RANK[x.item.kind] - SLIDE_RANK[y.item.kind] || (x.item.kind === 'breakout-sleeve' ? 0 : (y.item.restMm ?? 0) - (x.item.restMm ?? 0)) || x.index - y.index);
    end.items = order.map((entry) => entry.item);
  }
  return { ends: ends.filter((end) => end.items.length > 0), unplaced };
}

function slideOnHtml(slide: SlideOn, names: SheetNames): string {
  if (slide.ends.length === 0 && slide.unplaced.length === 0) return '';
  const rows = slide.ends
    .map((end) =>
      end.items
        .map(
          (item, index) =>
            `<tr data-slide="${escapeHtml(item.kind)}">${
              index === 0 ? `<td rowspan="${end.items.length}">${escapeHtml(`${end.parts.map((part) => names.part(part)).join(' + ')} end`)}<span class="cs-meta"> ${escapeHtml(names.runWithRole(end.segment))}</span></td>` : ''
            }<td><span class="cs-check"></span></td><td class="cs-num">${index + 1}</td><td>${escapeHtml(item.what)}${item.detail === '' ? '' : ` <span class="cs-meta">${escapeHtml(item.detail)}</span>`}</td><td>${escapeHtml(item.where)}</td></tr>`,
        )
        .join(''),
    )
    .join('');
  const table =
    rows === ''
      ? ''
      : `<table class="cs-cut cs-slide" data-slide-on=""><thead><tr><th>From</th><th></th><th class="cs-num">Order</th><th>Slide on</th><th>Ends up</th></tr></thead><tbody>${rows}</tbody></table>`;
  const loose =
    slide.unplaced.length === 0
      ? ''
      : `<p class="cs-legend" data-slide-unplaced><strong>No free end to slide these on from</strong> ${escapeHtml(slide.unplaced.map((item) => `${item.what} (${item.where})`).join(' · '))}: fit each before the run it sits on is closed at both ends.</p>`;
  return `${table}${loose}`;
}

/* ------------------------------------------------------------------ *
 * Splices
 * ------------------------------------------------------------------ */

/** A wire-to-wire joint: the conductor ends soldered together at one point. */
export interface Splice {
  members: (TerminalRef & { end: 'a' | 'b' })[];
  notes: string[];
}

/**
 * The design's splices: every joint whose two sides are both conductors of a run, joined into one
 * splice where they share a conductor end (a tap of two leads onto one wire is one splice of
 * three). A conductor passing a breakout uncut is not a joint in the design and is not listed.
 */
export function deriveSplices(design: CableDesign): Splice[] {
  const segments = new Set(design.instances.segments.map((s) => s.id));
  const isWire = (ref: TerminalRef): ref is TerminalRef & { end: 'a' | 'b' } => segments.has(ref.instance) && (ref.end === 'a' || ref.end === 'b');
  const out: Splice[] = [];
  for (const joint of design.joints) {
    if (!isWire(joint.a) || !isWire(joint.b)) continue;
    const keys = [terminalKey(joint.a), terminalKey(joint.b)];
    const touching = out.filter((splice) => splice.members.some((member) => keys.includes(terminalKey(member))));
    const into = touching[0] ?? { members: [], notes: [] };
    if (touching.length === 0) out.push(into);
    // a joint that bridges two splices already found makes them one
    for (const other of touching.slice(1)) {
      for (const member of other.members) if (!into.members.some((m) => terminalKey(m) === terminalKey(member))) into.members.push(member);
      into.notes.push(...other.notes.filter((note) => !into.notes.includes(note)));
      out.splice(out.indexOf(other), 1);
    }
    for (const ref of [joint.a, joint.b]) if (!into.members.some((m) => terminalKey(m) === terminalKey(ref))) into.members.push(ref);
    if (joint.note !== undefined && !into.notes.includes(joint.note)) into.notes.push(joint.note);
  }
  return out;
}

const titleCase = (value: string): string => (value.length === 0 ? value : `${value[0]?.toUpperCase()}${value.slice(1)}`);

function splicesHtml(design: CableDesign, db: Db, splices: readonly Splice[], slide: SlideEnd[], names: SheetNames): string {
  if (splices.length === 0) return '';
  const colourOf = (ref: TerminalRef): string | undefined => {
    const segment = design.instances.segments.find((s) => s.id === ref.instance);
    const wire = segment === undefined ? undefined : findWire(db, segment.def);
    const walk = (children: readonly { id: string; kind: string }[], path: string[]): { color?: string } | undefined => {
      const child = children.find((c) => c.id === path[0]) as ({ id: string; kind: string; color?: string; children?: { id: string; kind: string }[] }) | undefined;
      if (child === undefined) return undefined;
      return path.length === 1 ? child : walk(child.children ?? [], path.slice(1));
    };
    return wire === undefined ? undefined : walk(wire.structure.children, ref.terminal.split('.'))?.color;
  };
  // a conductor by its colour, as the cut table names it; one with no colour by what its stock calls it
  const wireName = (ref: TerminalRef): string => {
    const colour = colourOf(ref);
    return `${names.run(ref.instance)} ${colour === undefined ? elementName(design, db, ref.instance, ref.terminal) : titleCase(colour)}`;
  };
  // where the joint is made: at the part a member's run end lands on, else at that end of the first run
  const whereOf = (splice: Splice): string => {
    for (const member of splice.members) {
      const free = slide.find((end) => end.segment === member.instance && end.end === member.end);
      if (free !== undefined) return `at the ${free.parts.map((part) => names.part(part)).join(' + ')} end of ${names.run(member.instance)}`;
    }
    const first = splice.members[0];
    return first === undefined ? '' : `at the ${endName(first.end)} of ${names.run(first.instance)}`;
  };
  const rows = splices
    .map((splice, index) => {
      const wires = splice.members.map((member) => `${swatch(colourOf(member))}${escapeHtml(wireName(member))}`).join(' + ');
      return `<tr><td><span class="cs-check"></span></td><td class="cs-num">S${index + 1}</td><td>${wires}</td><td>${escapeHtml(whereOf(splice))}</td><td>${escapeHtml(splice.notes.join('; '))}</td></tr>`;
    })
    .join('');
  return `<table class="cs-cut" data-splices=""><thead><tr><th></th><th class="cs-num">Splice</th><th>Join</th><th>Where</th><th>Note</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/* ------------------------------------------------------------------ *
 * Crimp and insert
 * ------------------------------------------------------------------ */

/** The run ends every landing on a part belongs to, with the splice and through texts naming runs as the sheet does. */
function named(se: SegmentEnd, design: CableDesign, names: SheetNames): SegmentEnd {
  const ids = design.instances.segments.map((s) => s.id).sort((x, y) => y.length - x.length);
  const rename = (text: string): string => ids.reduce((out, id) => out.replace(new RegExp(`(^|[^A-Za-z0-9-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9-])`, 'g'), (_whole, lead: string) => `${lead}${names.run(id)}`), text);
  return {
    ...se,
    rows: se.rows.map((row) => (row.treatment.kind === 'through' || row.treatment.kind === 'splice' ? { ...row, treatment: { ...row.treatment, to: rename(row.treatment.to) } } : row)),
  };
}

interface Building {
  design: CableDesign;
  db: Db;
  source: DepictionSource | undefined;
  drawing: ReturnType<typeof deriveDrawing>;
  names: SheetNames;
}

/** One wire of a cavity: its colour (as the cut table names it) and the run it is on. */
function wireCell(building: Building): (wire: CavityWire) => string {
  return (wire) => {
    const name = wire.colour !== undefined ? titleCase(wire.colour) : elementName(building.design, building.db, wire.segment, wire.path);
    return `${swatch(wire.colour)}${escapeHtml(`${name} · ${building.names.run(wire.segment)}`)}`;
  };
}

/**
 * The pins of a part that is not a crimp housing (a terminal block, a soldered plug, a board), in
 * the part's own pin order: the pin, what it is labelled, and what lands on it. The same columns
 * as the crimp table's first three, so every connector on the sheet reads the same way.
 */
function pinTable(building: Building, term: Termination): string {
  if (term.landings.length === 0) return '';
  const order = term.kind === 'connector' ? (findConnector(building.db, term.def)?.pins.map((pin) => pin.id) ?? []) : [];
  const at = (terminal: string): number => {
    const index = order.indexOf(terminal);
    return index === -1 ? order.length : index;
  };
  const landings = term.landings.map((landing, index) => ({ landing, index })).sort((x, y) => at(x.landing.target.terminal) - at(y.landing.target.terminal) || x.index - y.index);
  const body = landings
    .map(({ landing }) => {
      const element = landing.element;
      const colour = element.kind === 'pigtail' ? undefined : element.colour;
      const name = element.kind === 'core' && colour !== undefined ? titleCase(colour) : element.name;
      const target = landing.target;
      const pin = target.pad !== undefined && target.pad !== target.terminal ? `${target.terminal} (${target.pad})` : target.terminal;
      return `<tr><td><span class="cs-check"></span></td><td class="cs-num">${escapeHtml(pin)}</td><td>${escapeHtml(target.label === undefined || target.label === target.terminal ? '' : target.label)}</td><td>${swatch(colour)}${escapeHtml(
        `${name} · ${building.names.run(landing.segment)}`,
      )}${landing.note === undefined ? '' : ` <span class="cs-meta">${escapeHtml(landing.note)}</span>`}</td></tr>`;
    })
    .join('');
  return `<table class="cs-cut" data-pins=""><thead><tr><th></th><th class="cs-num">Pin</th><th>Signal</th><th>Wire</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** One connector, board or part: its name, its figure, and its pins as a crimp table or a landing list. */
function connectorBlock(building: Building, term: Termination, end: BenchEnd, stripped: Set<string>): string {
  const { design, db, source, drawing, names } = building;
  const cableSide = end.side === 'a' ? 'right' : 'left';
  const crimp = term.kind === 'pcba' ? '' : crimpTableHtml(design, db, term.instance, { wire: wireCell(building), compact: true });
  const figure =
    term.kind === 'pcba'
      ? boardFigure(term, source, cableSide)
      : (() => {
          const face = pictureFor(source, db, term, cableSide) ?? faceFor(drawing, term.instance, isCrimpHousing(db, term.def));
          return face === undefined ? undefined : faceFigure(term, face, cableSide, 44);
        })();
  // a crimp housing's table lists every cavity; any other part's pins are listed the same way
  const pins = crimp !== '' ? crimp : pinTable(building, term);
  const chips = figureChips(figure, term, db, source);
  // a jacketed cable's end is dressed from a strip figure; loose wires are stripped to the table's lengths
  const strips = end.segmentEnds
    .filter((se) => term.landings.some((landing) => landing.segment === se.segment && landing.segEnd === se.end))
    .filter((se) => {
      const wire = findWire(db, se.def);
      const key = `${se.segment}/${se.end}`;
      if (wire === undefined || isLooseStock(wire) || stripped.has(key)) return false;
      stripped.add(key);
      return true;
    })
    .map((se) => {
      const wire = findWire(db, se.def);
      return `<div class="cs-figwrap"><div class="cs-figwrap__cap">${escapeHtml(`Strip: ${names.runWithRole(se.segment)}`)} <span class="cs-meta">${escapeHtml(se.stock)}</span></div>${stripFigure(named(se, design, names), cableSide, wire !== undefined && !stockJacketed(wire) ? 'wires' : 'jacket')}</div>`;
    })
    .join('');
  const role = design.instances.connectors.find((c) => c.id === term.instance)?.role?.replace(/\s*\(.*$/, '').replace(/:.*$/, '').trim();
  const port = drawing.ports.find((p) => p.instance === term.instance && p.prefix === undefined)?.designator;
  // the part by its number, which the kit describes (one with no number by its name); the layout
  // figure letters its parts its own way (`P1`), so the heading says which this one is
  const facts = [term.partNumber ?? term.label, ...(port === undefined || port === names.part(term.instance) ? [] : [`${port} on the layout`])];
  const mounted = term.mounted.length === 0 ? '' : ` · carries ${term.mounted.map((m) => `${names.part(m.instance)} ${m.label}`).join(', ')}`;
  const heading = `<div class="cs-figwrap__cap">${escapeHtml(`${names.part(term.instance)}${role === undefined || role === '' ? '' : ` ${role}`}`)} <span class="cs-meta">${escapeHtml(`${facts.join(' · ')}${mounted}`)}</span></div>`;
  const picture = `${chips.length === 0 ? '' : `<div class="cs-chips">${chips.join('')}</div>`}${figure?.svg ?? ''}`;
  return `<div class="cs-conn" data-instance="${escapeHtml(term.instance)}">${heading}${picture}${pins}${strips}</div>`;
}

/* ------------------------------------------------------------------ *
 * The stages
 * ------------------------------------------------------------------ */

export interface HandBuiltInput extends Building {
  bom: BomSheet;
  header: SheetHeader;
  bench: Bench;
  spec: TestSpec;
  supplied: readonly SuppliedEnd[];
  /** the build quantity the kit is multiplied for (`buildQuantity`) */
  qty: number;
  /** what opens the sheet under the title block: the validation callout, when the design has errors */
  lead: string;
  /** the layout figure, with its legend */
  layout: string;
  /** the prep blocks of the sheet a page per stage (`prepSteps`, a provider's own included) */
  prep: string;
  /** the soldering block, empty on a build that solders nothing */
  solder: string;
}

/** The hand-built sheet's stages in order, each numbered as it comes; a stage with nothing in it is left out. */
export function handBuiltPages(input: HandBuiltInput): { title: string; html: string }[] {
  const { design, db, bom, header, bench, spec, supplied, names, qty } = input;
  const covered = new Set(supplied.flatMap((s) => [...s.covers]));
  const pages: { title: string; html: string }[] = [];
  const add = (title: string, sub: string | undefined, parts: readonly string[], lead = ''): void => {
    const body = parts.join('');
    if (body === '') return;
    pages.push({ title, html: `${lead}${stage(pages.length + 1, title, sub)}${body}` });
  };
  const sized = atVariation(design, db, header);
  const harnessLabels = deriveHarnessLabels(design, db);
  const content = labelContent(header);

  // 1. Kit: everything pulled for the build
  add(
    'Kit',
    qty > 1 ? `for ${qty} units` : 'for one unit',
    [
      block('Sub-assemblies: build each to its own sheet first', subassembliesHtml(design, db)),
      block('Parts, wire and loom', kitList(bom, qty)),
      (() => {
        // the labels and tools beside the picture of what is being made
        const rest = `${block('Harness labels', labelPullList(harnessLabels, content, qty))}${block('Tools', toolsHtml(design, db))}`;
        return rest === '' || input.layout === '' ? `${rest}${input.layout}` : `<div class="cs-cols cs-kitrow"><div>${rest}</div><div>${input.layout}</div></div>`;
      })(),
    ],
    input.lead,
  );

  // 2. Cut: every wire and each piece of covering in one table, then any cable cut as one piece
  const wires = wireCutList(design, db, header, supplied, names, true);
  // a design with no loose wire keeps the covering (there is none) and its cable in the pieces table
  const pieces = cutList(design, db, header, supplied, names, wires === '');
  add('Cut', qty > 1 ? `${qty} of each piece` : undefined, [
    block('Wires and loom', wires),
    block('Cable', pieces),
    // one prep block runs across the sheet; several sit side by side
    input.prep.split('<div class="cs-block">').length > 2 ? `<div class="cs-cols">${input.prep}</div>` : input.prep,
  ]);

  // 3. Slide on: before any end is terminated
  const slide = deriveSlideOn(sized, db, bench, harnessLabels, names, covered);
  add('Slide on', 'over the wires from each end before it is terminated, in this order: what sits farthest from the connector goes on first', [slideOnHtml(slide, names)]);

  // 4. Crimp and insert: each connector once, with its figure and its pins
  const branchIds = (bench.branches ?? []).map((branch) => branch.breakout);
  const groups: { end: BenchEnd; title: string; branch: boolean }[] = bench.ends.flatMap((end) => [
    { end, title: end.side === 'a' ? 'Source end' : 'Destination end', branch: false },
    ...(end.side === 'a' ? (bench.branches ?? []).map((branch) => ({ end: branch as BenchEnd, title: branchName(branch.breakout, branchIds), branch: true })) : []),
  ]);
  const stripped = new Set<string>();
  const terminate = withPartNames(names.part, () =>
    groups.flatMap(({ end, title, branch }) => {
      const bought = branch ? undefined : supplied.find((s) => s.side === end.side);
      if (bought !== undefined) return [{ wide: block(title, suppliedHtml(bought)) }];
      if (end.terminations.length === 0) return [];
      const other = branch ? undefined : bench.ends.find((e) => e.side !== end.side);
      const before = stepsHtml(endSteps(end, db, other));
      return [
        { wide: block(`${endSolderless(end, db) ? 'Before terminating' : 'Before soldering'}: ${title.toLowerCase()}`, before) },
        ...end.terminations.map((term) => ({ part: connectorBlock(input, term, end, stripped) })),
        { wide: `${bridgesHtml(end)}${componentsHtml(end)}` },
      ];
    }),
  );
  // the connectors in two columns, read down the first and then the second; an end's own notes (a provider's steps, bonds, parts fitted by hand) across the sheet, where they fall
  const laid: string[] = [];
  let row: string[] = [];
  const flush = (): void => {
    if (row.length > 0) laid.push(`<div class="cs-conns">${row.join('')}</div>`);
    row = [];
  };
  for (const entry of terminate) {
    if ('part' in entry) {
      row.push(entry.part);
    } else if (entry.wide !== '') {
      flush();
      laid.push(entry.wide);
    }
  }
  flush();
  add('Crimp and insert', 'each connector with its pins', [input.solder, ...laid]);

  // 5. Splices, and the breakouts that do more than pass every wire through
  const splices = deriveSplices(design);
  const allFree = freeEnds(bench, covered);
  const working = new Set(
    breakoutViews(design, db)
      .filter((view) => !(isLooseStock(findWire(db, view.trunk.def)) && view.rows.every((row) => row.fate === 'through')))
      .map((view) => view.id),
  );
  const segmentIds = new Set(design.instances.segments.map((s) => s.id));
  add(working.size > 0 && splices.length === 0 ? 'Breakouts' : working.size > 0 ? 'Splices and breakouts' : 'Splices', splices.length === 0 ? undefined : 'wire to wire', [
    splicesHtml(design, db, splices, allFree, names),
    splices.length === 0 ? '' : stepsHtml(spliceSteps(db)),
    working.size === 0 ? '' : breakoutSection(design, db, undefined, (id) => working.has(id), (id) => (segmentIds.has(id) ? names.run(id) : names.part(id))),
  ]);

  // 6. Finish: covering, sleeves, labels and covers, then the shells
  add('Finish', 'loom, sleeves, labels, shells', [
    stepsHtml(finishSteps(slide, harnessLabels)),
    (() => {
      const closing = assemblyEnds(bench, design, db, supplied).filter((entry) => entry.inner !== '');
      return closing.length === 0 ? '' : `<div class="cs-cols">${closing.map((entry) => `<div>${block(entry.title, entry.inner)}</div>`).join('')}</div>`;
    })(),
    block('Wire labels', labelsHtml(deriveRunLabels(design, db))),
  ]);

  // 7. Test: the meter checks; a functional check only where there is one to make
  const av = carriesPictureOrSound(spec);
  const functional = av ? 'Picture and sound' : qaSupplied(db) ? 'Functional check' : false;
  const sub = ['continuity', 'isolation', ...(spec.groundLandings.length > 0 ? ['ground twists'] : []), ...(functional === false ? [] : [functional.toLowerCase()])].join(', ');
  // the checks in two columns under the stage's heading
  const heading = stage(pages.length + 1, 'Test', sub);
  const checks = testPage(pages.length + 1, spec, db, { sub, functional, part: names.part }).slice(heading.length);
  pages.push({ title: 'Test', html: `${heading}<div class="cs-checks">${checks}</div>` });
  return pages;
}

/** Closing the harness once every end is terminated, from what was slid on: nothing is named that the design does not have. */
function finishSteps(slide: SlideOn, labels: readonly WireLabel[]): Step[] {
  const items = [...slide.ends.flatMap((end) => end.items.map((item) => ({ item, end }))), ...slide.unplaced.map((item) => ({ item, end: undefined }))];
  const steps: Step[] = [];
  const coverings = items.filter(({ item }) => item.kind === 'covering');
  const covering = coverings[0]?.item.what.toLowerCase();
  if (covering !== undefined) {
    steps.push({ text: `Dress the ${covering} over each run from end to end: ${coverings.map(({ item }) => item.where.replace(/^over /, '')).join(', ')}.`, src: GENERIC_SRC });
  }
  for (const { item } of items.filter(({ item }) => item.kind === 'breakout-sleeve')) {
    steps.push({ text: `Centre the ${lowerFirst(item.what)} ${item.where}${covering === undefined ? '' : `, lapping the ${covering} ends`}, and shrink it.`, src: GENERIC_SRC });
  }
  for (const { item } of items.filter(({ item }) => item.kind === 'part')) {
    steps.push({ text: `Seat the ${lowerFirst(item.what)} ${item.where}${wrapKind(item.what) === 'sleeve' ? ' and shrink it' : ''}.`, src: GENERIC_SRC });
  }
  // each harness label where the design places it: a tube is shrunk where it was slid to, a tape wrapped on now
  for (const label of labels) {
    if (label.harness === undefined) continue;
    const name = label.harness.friendly ?? label.designation;
    if (!label.harness.placed) {
      steps.push({ text: `Label ${name}: the design gives it no place on the cable; fit it where the drawing shows.`, src: GENERIC_SRC });
      continue;
    }
    const tube = items.some(({ item }) => item.kind === 'label' && item.what === `Label ${name}`);
    const cover = items.some(({ item }) => item.kind === 'cover' && item.what === `${name} cover`);
    steps.push({
      text: `Label ${name}: ${tube ? 'set it' : 'wrap it on'} ${label.position}${tube ? ' and shrink it' : ''}${cover ? '; then slide its clear cover over it and shrink that' : ''}.`,
      src: GENERIC_SRC,
    });
  }
  return steps;
}

const lowerFirst = (value: string): string => (value.length === 0 ? value : `${value[0]?.toLowerCase()}${value.slice(1)}`);
