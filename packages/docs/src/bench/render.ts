/**
 * The bench build sheet: one page per bench stage, in
 * the order the bench works — kit & cut, the source end, the destination
 * end, assembly, test — each page a picture first and words second.
 *
 * Page 1 carries the full title block (`header.ts`); every later page a
 * running header with the part number, revision and sheet number, so a page
 * that leaves the stack still says what it belongs to.
 */

import { spell } from '@wirehub/model';
import { deriveHarnessLabels, deriveRunLabels, harnessLabelsHtml, harnessStockCell, harnessStocked, labelCover, labelsHtml, tapeContent, type WireLabel } from '../exports/labels.ts';
import { labelPresetOf } from '../exports/label-presets.ts';
import type { TapeContent } from '../exports/tape-label.ts';
import { registeredTitleBlock } from '../drawing/assets.ts';
import { resolveTestParameters, type TestParameters } from '../exports/test-params.ts';
import { breakoutsOf, findConnector, findWire, isLooseStock, mainLineOf, placedDesign, stockScreens, resolveTerminal, terminalKey, validateDesign, type CableDesign, type Db, endName } from '@wirehub/model';
import { catalogDepictions, type DepictionSource } from '@wirehub/layout';

import { deriveDrawing, type DrawingFace } from '../drawing/model.ts';
import { bondLine, removedPinsLine, type Bridge } from './model.ts';
import { deriveBomSheet, designAtTrunkLength, type BomSheet, type BomSheetOptions } from '../bom-sheet.ts';
import { looseCoveringRows, looseCutRows, looseTwistNames } from '../loose.ts';
import { deriveTestSpec, type Port, type TestSpec } from '../test-spec.ts';
import { brandSheetCss } from '../drawing/brand-font.ts';
import { processProfileOf, twistedPairsShown } from '../drawing/assets.ts';
import { pairsNote, stockPairs } from '../twisted-pairs.ts';
import { SHEET_STYLESHEET } from '../styles.ts';
import { compareStrings, escapeHtml } from '../text.ts';
import { lengthFromMm } from '../units.ts';
import { conductorPaint } from '@wirehub/render-svg';
import { boardFigure, breakoutFigure, faceFigure, landingWords, layoutFigure, pictureFace, stripFigure, type BoardFigure, type FaceSource } from './figures.ts';
import { depictedRender } from '../drawing/depiction-art.ts';
import { footHtml, headerFrameCss, headerHtml, type SheetHeader } from './header.ts';
import { branchName, buildSoldered, deriveBench, endSolderless, segmentSoldered, stockJacketed, type Bench, type BenchEnd, type Landing, type SegmentEnd, type Termination } from './model.ts';
import { breakoutSection } from './breakouts.ts';
import { assemblySteps, endSteps, prepSteps, qaSteps, solderStep, shellSets, type Step } from './standard-work.ts';
import { BENCH_STYLESHEET } from './styles.ts';
import { crimpTableHtml, isCrimpHousing, toolsHtml } from './crimp.ts';
import { HAND_BUILT_STYLESHEET, buildQuantity, handBuiltPages } from './hand-built.ts';
import { sheetNames, type SheetNames } from './names.ts';
import { trunkSegment } from '../drawing/model.ts';
import { suppliedEnds, type SuppliedEnd } from '../supplied.ts';
import { cutWithRuns, runSegmentIds, runsOfTrunk } from '../runs.ts';

export interface BenchSheetOptions extends BomSheetOptions {
  title?: string;
  /** the organisation's test-parameter defaults (the design's own are the sidecar's `test`) */
  testDefaults?: TestParameters;
}

function depictionSourceOf(option: boolean | DepictionSource | undefined): DepictionSource | undefined {
  if (option === false || option === undefined) return undefined;
  if (option === true) {
    try {
      return catalogDepictions();
    } catch {
      return undefined;
    }
  }
  return option;
}

export function stepsHtml(steps: readonly Step[]): string {
  if (steps.length === 0) return '';
  const extras = (s: Step): string =>
    `${(s.images ?? []).map((src) => `<img class="cs-stepimg" src="${escapeHtml(src)}" alt="">`).join('')}${
      s.tools === undefined || s.tools.length === 0 ? '' : `<span class="cs-tools">Tools: ${escapeHtml(s.tools.join(', '))}</span>`
    }${(s.checks ?? []).map((c) => `<span class="cs-stepcheck"><span class="cs-check"></span> ${escapeHtml(c)}</span>`).join('')}`;
  return `<ol class="cs-steps">${steps.map((s) => `<li><span>${escapeHtml(s.text)}${extras(s)}<span class="cs-src">${escapeHtml(s.src)}</span></span></li>`).join('')}</ol>`;
}

export function stage(n: number, title: string, sub?: string): string {
  return `<div class="cs-stage"><span class="cs-stage__n">${n}</span><h2 class="cs-stage__h">${escapeHtml(title)}</h2>${sub === undefined ? '' : `<span class="cs-stage__sub">${escapeHtml(sub)}</span>`}</div>`;
}

export function block(title: string, inner: string): string {
  return inner === '' ? '' : `<div class="cs-block"><h3 class="cs-block__h">${escapeHtml(title)}</h3>${inner}</div>`;
}

/* ------------------------------------------------------------------ *
 * Page 1 — kit and cut
 * ------------------------------------------------------------------ */

/**
 * The sub-assemblies this cable is built from: each is built (or pulled
 * from stock) to its own build sheet — referenced here, never inlined — and
 * this sheet only lands its free ends. One row per sub-assembly, then what
 * lands on each of its ports.
 */
export function subassembliesHtml(design: CableDesign, db: Db): string {
  const subs = design.instances.subassemblies ?? [];
  if (subs.length === 0) return '';
  const rows = subs
    .map((sub) => {
      const opened = placedDesign(db, sub);
      const placed = opened?.ok === true ? opened.placed.design : undefined;
      const rev = sub.rev === undefined ? 'working copy — not frozen' : `Rev ${sub.rev}`;
      const sheet = `the build sheet of ${sub.def} (${rev})`;
      const landings = design.joints
        .flatMap((joint) =>
          [
            [joint.a, joint.b],
            [joint.b, joint.a],
          ].filter(([mine]) => mine!.instance === sub.id),
        )
        .map(([mine, other]) => {
          const port = resolveTerminal(design, db, mine!);
          const to = resolveTerminal(design, db, other!);
          const portText = port.ok ? (port.terminal.label ?? mine!.terminal) : mine!.terminal;
          const toText = `${terminalKey(other!)}${to.ok && to.terminal.label !== undefined ? ` (${to.terminal.label})` : ''}`;
          return `${mine!.terminal} · ${portText} → ${toText}`;
        })
        .sort(compareStrings);
      return `<tr><td><span class="cs-check"></span></td><td>${escapeHtml(sub.label ?? sub.id)}</td>${placed?.productRef === undefined ? '<td class="cs-sku" title="No part number">—</td>' : `<td class="cs-sku">${escapeHtml(placed.productRef)}</td>`}<td>${escapeHtml(placed?.label ?? sub.def)}<span class="cs-meta"> build to ${escapeHtml(sheet)}</span>${
        landings.length === 0 ? '' : `<ul class="cs-notes">${landings.map((l) => `<li><span>${escapeHtml(l)}</span></li>`).join('')}</ul>`
      }</td><td>${escapeHtml(sub.role ?? '')}</td></tr>`;
    })
    .join('');
  return `<table class="cs-cut cs-pull" data-subassemblies=""><thead><tr><th></th><th>Ref</th><th>Part</th><th>Built to · lands here</th><th>Where</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** A quantity for one unit and for the whole build: a count, or a length in mm (metres beside it from a metre up). */
function buildQuantities(perUnit: number, unit: 'each' | 'mm', qty: number): { unit: string; build: string } {
  const round = (n: number): number => Math.round(n * 1000) / 1000;
  if (unit === 'each') return { unit: String(round(perUnit)), build: String(round(perUnit * qty)) };
  const total = Math.round(perUnit) * qty;
  return { unit: `${Math.round(perUnit)} mm`, build: total < 1000 ? `${total} mm` : `${total} mm (${round(total / 1000)} m)` };
}

/** The quantity cells of a kit row: one for a single unit, two (one unit, the build) for more. */
function kitCells(cells: { unit: string; build: string }, qty: number): string {
  return `<td class="cs-num">${escapeHtml(cells.unit)}</td>${qty > 1 ? `<td class="cs-num" data-build-qty>${escapeHtml(cells.build)}</td>` : ''}`;
}

/** The quantity headings to match `kitCells`. */
function kitHeads(qty: number): string {
  return qty > 1 ? `<th class="cs-num">Per unit</th><th class="cs-num">For ${qty}</th>` : '<th class="cs-num">Qty</th>';
}

/**
 * The whole kit of a build (the hand-built profile): every line of the parts list, cut stock by
 * its length too, with the quantity for one unit and for `qty` of them. A part used at several
 * places is one row, its quantities added: a kit is pulled by part, and the connector blocks say
 * what goes where.
 */
export function kitList(bom: BomSheet, qty: number): string {
  interface KitRow {
    part: string;
    reason?: string;
    label: string;
    extra: string;
    /** a count, or a length in mm; `undefined` when a line gives neither */
    amount?: number;
    unit: 'each' | 'mm';
    /** what the line prints when it has no number to add */
    raw: string;
  }
  const rows = new Map<string, KitRow>();
  for (const l of bom.lines) {
    const part = l.sku === undefined || l.sku === '' ? '—' : l.sku;
    const extra = [l.board?.build, l.board?.jumpers, l.variationPn].filter((s): s is string => s !== undefined).join(' · ');
    const length = l.section === 'wire';
    const count = Number(l.quantity);
    const amount = length ? l.wire?.mm : Number.isFinite(count) ? count : undefined;
    const key = [part, l.label, extra, length ? 'mm' : 'each'].join('\u0000');
    const have = rows.get(key);
    if (have === undefined) {
      rows.set(key, { part, ...(l.reason === undefined ? {} : { reason: l.reason }), label: l.label, extra, ...(amount === undefined ? {} : { amount }), unit: length ? 'mm' : 'each', raw: length && l.loose === undefined ? `${l.quantity} ${l.unit}` : l.quantity });
    } else if (have.amount !== undefined && amount !== undefined) {
      have.amount += amount;
    } else {
      delete have.amount;
    }
  }
  if (rows.size === 0) return '';
  const body = [...rows.values()]
    .map((row) => {
      const cells = row.amount === undefined ? { unit: row.raw === '' ? '—' : row.raw, build: '—' } : buildQuantities(row.amount, row.unit, qty);
      return `<tr><td><span class="cs-check"></span></td>${kitCells(cells, qty)}<td class="cs-sku"${row.part === '—' ? ` title="${escapeHtml(row.reason ?? 'No part number')}"` : ''}>${escapeHtml(row.part)}</td><td>${escapeHtml(row.label)}${
        row.extra === '' ? '' : `<span class="cs-jumpers">${escapeHtml(row.extra)}</span>`
      }</td></tr>`;
    })
    .join('');
  return `<table class="cs-cut cs-pull" data-kit=""><thead><tr><th></th>${kitHeads(qty)}<th>Part</th><th>Description</th></tr></thead><tbody>${body}</tbody></table>`;
}

function pullList(bom: BomSheet): string {
  // stock is cut, not pulled; a loose bundle's wires and covering are pulled, each by its total length
  const rows = bom.lines.filter((l) => l.section !== 'wire' || l.loose !== undefined);
  if (rows.length === 0) return '';
  const body = rows
    .map((l) => {
      // no part number yet: a dash, the reason on hover — never a shouted placeholder
      const part = l.sku === undefined || l.sku === '' ? '—' : l.sku;
      const extra = [l.board?.build, l.board?.jumpers].filter((s): s is string => s !== undefined).join(' · ');
      const quantity = l.loose === undefined ? l.quantity : l.wire?.mm === undefined ? '—' : `${Math.round(l.wire.mm)} mm`;
      return `<tr><td><span class="cs-check"></span></td><td class="cs-num">${escapeHtml(quantity)}</td><td class="cs-sku"${part === '—' ? ` title="${escapeHtml(l.reason ?? 'No part number')}"` : ''}>${escapeHtml(part)}</td><td>${escapeHtml(l.label)}${
        extra === '' ? '' : `<span class="cs-jumpers">${escapeHtml(extra)}</span>`
      }</td><td>${escapeHtml(l.location)}</td></tr>`;
    })
    .join('');
  return `<table class="cs-cut cs-pull"><thead><tr><th></th><th class="cs-num">Qty</th><th>Part</th><th>Description</th><th>Where</th></tr></thead><tbody>${body}</tbody></table>`;
}

/** What the sheet's labels carry besides their own lines, as the label exports print them: the part number and revision off the title block, the hub's QR setting. */
export function labelContent(header: SheetHeader): TapeContent {
  return tapeContent({ ...(header.productPn === undefined ? {} : { pn: header.productPn }), ...(header.revision === undefined ? {} : { rev: header.revision }), design: header.designId });
}

/**
 * The kit's harness labels: one of each to print, by the name the bench knows it and what it
 * reads. Where a label has a stock of its own (a heat-shrink tube sized from the cable) the list
 * says which, and a label's clear cover follows it, cut to length.
 */
export function labelPullList(labels: readonly WireLabel[], content: TapeContent = {}, qty?: number): string {
  if (labels.length === 0) return '';
  const name = (l: WireLabel): string => l.harness?.friendly ?? l.designation;
  // one of each a unit; a build of several (`qty`, the hand-built profile) says how many to print
  const one = qty === undefined ? '<td class="cs-num">1</td>' : kitCells(buildQuantities(1, 'each', qty), qty);
  const heads = qty === undefined ? '<th class="cs-num">Qty</th>' : kitHeads(qty);
  if (!harnessStocked(labels)) {
    const body = labels
      .map((l) => `<tr><td><span class="cs-check"></span></td>${one}<td>${escapeHtml(name(l))}</td><td>${escapeHtml(l.lines.join(' · '))}</td></tr>`)
      .join('');
    return `<table class="cs-cut cs-pull" data-labels="harness-kit"><thead><tr><th></th>${heads}<th>Label</th><th>Reads</th></tr></thead><tbody>${body}</tbody></table>`;
  }
  const row = (label: string, reads: string, stock: string, cover = false): string =>
    `<tr${cover ? ' data-cover' : ''}><td><span class="cs-check"></span></td>${one}<td>${escapeHtml(label)}</td><td>${escapeHtml(reads)}</td><td>${escapeHtml(stock)}</td></tr>`;
  const fallback = labelPresetOf(registeredTitleBlock().labelPreset);
  const body = labels
    .map((l) => {
      const cover = labelCover(l, content, fallback);
      return `${row(name(l), l.lines.join(' · '), harnessStockCell(l))}${cover === undefined ? '' : row(`${name(l)} cover`, '', cover.text, true)}`;
    })
    .join('');
  return `<table class="cs-cut cs-pull" data-labels="harness-kit"><thead><tr><th></th>${heads}<th>Label</th><th>Reads</th><th>Stock</th></tr></thead><tbody>${body}</tbody></table>`;
}

export function cutList(design: CableDesign, db: Db, header: SheetHeader, supplied: readonly SuppliedEnd[], names?: SheetNames, coverings = true): string {
  const trunk = trunkSegment(design, db);
  // a run with no role is named by its id, or as the sheet names its runs
  const runName = (id: string): string => names?.run(id) ?? id;
  const rows: string[] = [];
  const covered = new Set(supplied.flatMap((s) => [...s.covers]));
  for (const s of supplied) {
    // the trunk arrives cut, one end terminated: nothing to cut
    rows.push(
      `<tr><td><span class="cs-check"></span></td><td>${escapeHtml(s.def.supplies?.trunk === true ? 'Trunk' : 'End')}</td><td class="cs-sku">${escapeHtml(s.def.partNumber ?? '—')}</td><td>${escapeHtml(
        `${s.def.label.replace(/\s*—.*$/, '')} — supplied by the contract manufacturer, ${s.side === 'a' ? 'source' : 'destination'} end terminated`,
      )}</td><td class="cs-num">—</td><td class="cs-num"></td><td class="cs-sku"></td></tr>`,
    );
  }
  // a run through a breakout uncut is cut with its trunk: the trunk's row is longer by the longest run
  const runIds = runSegmentIds(design, db);
  // a loose bundle is no piece of stock: its covering is cut to each run here, its wires in their own table
  // (`coverings` false: the sheet lists them with the wires, `wireCutList`)
  const coveringRows = coverings ? looseCoveringRows(atVariation(design, db, header), db, covered) : [];
  for (const segment of design.instances.segments) {
    if (covered.has(segment.id)) continue;
    if (isLooseStock(findWire(db, segment.def))) {
      const piece = segment.id === trunk?.id ? 'trunk' : (segment.role ?? runName(segment.id)).replace(/\s*\(.*$/, '');
      for (const row of coveringRows.filter((c) => c.segment === segment.id)) {
        rows.push(
          `<tr><td><span class="cs-check"></span></td><td>${escapeHtml(`${row.name}, ${piece}`)}</td><td class="cs-sku">${escapeHtml(row.stockPartNumber ?? '—')}</td><td>${escapeHtml(row.stock)}</td><td class="cs-num">${escapeHtml(
            row.length === undefined ? '—' : `${row.length.mm} mm`,
          )}</td><td class="cs-num">${escapeHtml(row.length === undefined ? '' : row.length.text.replace(/^[\d.]+ mm \(|\)$/g, ''))}</td><td class="cs-sku"></td></tr>`,
        );
      }
      continue;
    }
    if (runIds.has(segment.id)) continue;
    const wire = findWire(db, segment.def);
    const isTrunk = segment.id === trunk?.id;
    const runs = runsOfTrunk(design, db, segment.id);
    const runNote =
      runs.ids.length === 0
        ? ''
        : runs.longestMm === undefined
          ? ` — plus the runs out of the breakout (${runs.ids.map(runName).join(', ')}), length TBD`
          : ` — incl. ${Math.round(runs.longestMm)} mm run out of the breakout (${runs.ids.map(runName).join(', ')})`;
    const lengths =
      isTrunk && header.variation !== undefined
        ? [{ pn: header.variation.pn, mm: header.variation.mm }]
        : isTrunk && header.variations.length > 0
          ? header.variations.map((v) => ({ pn: v.pn, mm: v.mm }))
          : [{ pn: '', mm: segment.lengthMm }];
    for (const length of lengths) {
      const cut = cutWithRuns(length.mm, runs);
      const l = cut === undefined ? undefined : lengthFromMm(cut);
      rows.push(
        `<tr><td><span class="cs-check"></span></td><td>${escapeHtml(isTrunk ? 'Trunk' : (segment.role ?? runName(segment.id)).replace(/\s*\(.*$/, ''))}</td><td class="cs-sku">${escapeHtml(wire?.partNumber ?? '—')}</td><td>${escapeHtml(
          `${(wire?.label ?? segment.def).replace(/\s*\([^)]*\)\s*$/, '')}${runNote}`,
        )}</td><td class="cs-num">${escapeHtml(l === undefined ? '—' : `${l.mm} mm`)}</td><td class="cs-num">${escapeHtml(l === undefined ? '' : l.text.replace(/^[\d.]+ mm \(|\)$/g, ''))}</td><td class="cs-sku">${escapeHtml(length.pn)}</td></tr>`,
      );
    }
  }
  if (rows.length === 0) return '';
  return `<table class="cs-cut"><thead><tr><th></th><th>Piece</th><th>Stock</th><th>Description</th><th class="cs-num">Cut</th><th class="cs-num">ft · in</th><th>For</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** The design at the sheet's one variation length; the design itself when the sheet is for no single variation. */
export function atVariation(design: CableDesign, db: Db, header: SheetHeader): CableDesign {
  return header.variation === undefined ? design : designAtTrunkLength(design, trunkSegment(design, db)?.id, header.variation.mm);
}

/** The wires of the design's loose bundles: one row a wire, cut from end to end through every breakout it passes. */
export function wireCutList(design: CableDesign, db: Db, header: SheetHeader, supplied: readonly SuppliedEnd[], names?: SheetNames, coverings = false): string {
  const covered = new Set(supplied.flatMap((s) => [...s.covers]));
  const cuts = looseCutRows(atVariation(design, db, header), db, covered, names?.run);
  if (cuts.length === 0) return '';
  // the bundle's covering, a piece a run, under the wires it goes over (`coverings`: the hand-built sheet's one cut table)
  const covers = coverings ? looseCoveringRows(atVariation(design, db, header), db, covered) : [];
  // a pair twisted by hand: its two wires are next to each other, and each says which it is twisted with
  const paired = cuts.some((row) => row.pair !== undefined);
  const body = cuts
    .map(
      (row) =>
        `<tr${row.pair === undefined ? '' : ` data-pair="${escapeHtml(row.pair.group)}"`}><td><span class="cs-check"></span></td><td>${swatch(row.colour)}${escapeHtml(row.name)}</td>${paired ? `<td>${escapeHtml(row.pair?.text ?? '')}</td>` : ''}<td>${escapeHtml(row.gauge ?? '')}</td><td class="cs-sku">${escapeHtml(row.stockPartNumber ?? '—')}</td><td class="cs-num">${escapeHtml(
          row.length === undefined ? '—' : `${row.length.mm} mm`,
        )}</td><td class="cs-num">${escapeHtml(row.length === undefined ? '' : row.length.text.replace(/^[\d.]+ mm \(|\)$/g, ''))}</td><td>${escapeHtml(row.from)}</td><td>${escapeHtml(row.to)}</td></tr>`,
    )
    .concat(
      covers.map(
        (row) =>
          `<tr data-covering="${escapeHtml(row.segment)}"><td><span class="cs-check"></span></td><td>${escapeHtml(row.name)}</td>${paired ? '<td></td>' : ''}<td></td><td class="cs-sku">${escapeHtml(row.stockPartNumber ?? '—')}</td><td class="cs-num">${escapeHtml(
            row.length === undefined ? '—' : `${row.length.mm} mm`,
          )}</td><td class="cs-num">${escapeHtml(row.length === undefined ? '' : row.length.text.replace(/^[\d.]+ mm \(|\)$/g, ''))}</td><td colspan="2">${escapeHtml(`over ${names?.runWithRole(row.segment) ?? row.segment}`)}</td></tr>`,
      ),
    )
    .join('');
  return `<table class="cs-cut" data-wire-cuts=""><thead><tr><th></th><th>Wire</th>${paired ? '<th>Twisted pair</th>' : ''}<th>Gauge</th><th>Stock</th><th class="cs-num">Cut</th><th class="cs-num">ft · in</th><th>From</th><th>To</th></tr></thead><tbody>${body}</tbody></table>`;
}

/* ------------------------------------------------------------------ *
 * End pages
 * ------------------------------------------------------------------ */

export function swatch(colour: string | undefined): string {
  return colour === undefined ? '' : `<span class="cs-swatch" style="background:${conductorPaint(colour)}"></span>`;
}

export function landingList(landings: readonly Landing[], narrow = false): string {
  if (landings.length === 0) return '';
  return `<ul class="cs-landlist${narrow ? ' cs-landlist--one' : ''}">${landings
    .map((l) => {
      const { head, sub } = landingWords(l);
      const colour = l.element.kind === 'pigtail' ? undefined : l.element.colour;
      return `<li><span class="cs-n">${l.n}</span><span>${swatch(colour)}<strong>${escapeHtml(head)}</strong>${sub === '' ? '' : ` <span class="cs-meta">${escapeHtml(sub)}</span>`}${
        l.note === undefined ? '' : `<span class="cs-src" style="display:block;color:#98a2ac;font-size:6.2pt">${escapeHtml(l.note)}</span>`
      }</span></li>`;
    })
    .join('')}</ul>`;
}

/**
 * A connector's supplied wire-side picture (a depiction's `render-wire-side`, `specs/depictions.md`
 * section 10) as the face its landings are drawn on, when the art in force has one anchored for
 * every pin this termination lands on. A crimp housing keeps its row-wise leaders over it.
 */
export function pictureFor(source: DepictionSource | undefined, db: Db, term: Termination, cableSide: 'left' | 'right'): FaceSource | undefined {
  const def = term.kind === 'connector' ? findConnector(db, term.def) : undefined;
  const render = def === undefined ? undefined : depictedRender(source, def);
  return render === undefined ? undefined : pictureFace(term, render, 'Wire side', isCrimpHousing(db, term.def), cableSide);
}

/**
 * The drawing-sheet face (or side-view plug) for a connector instance, when there is one. The
 * caption is the face's own `subtitle` when its art sets one; else a crimp housing (`crimp`) is
 * seen from its wire side and anything else from its solder side.
 */
export function faceFor(drawing: ReturnType<typeof deriveDrawing>, instance: string, crimp = false): FaceSource | undefined {
  const faces: DrawingFace[] = [drawing.faces.a, drawing.faces.b].filter((f): f is DrawingFace => f !== undefined);
  const face = faces.find((f) => f.port.instance === instance && f.port.prefix === undefined);
  if (face !== undefined) {
    const caption = face.face.subtitle ?? (crimp ? 'Wire side' : 'Solder side');
    return { art: face.face, pins: face.pins, traced: face.traced, bridges: face.bridges, caption, ...(crimp ? { rows: true } : {}) };
  }
  // a side-view plug (an RCA on a whip) has no face to land on: its landings are listed
  return undefined;
}

/**
 * What a run's end is called on its strip figure, by what it lands on: `board end` on a board;
 * `plug end` on a connector or part, or `j3 end` when the run's other end is on a part too and
 * "plug end" would name both; `splice onto w1` when it is jointed onto another run and lands on
 * nothing.
 */
export function runEndName(se: Pick<SegmentEnd, 'segment' | 'end'>, end: BenchEnd, other: BenchEnd | undefined, design: CableDesign): string {
  const landingsAt = (side: BenchEnd | undefined, segEnd: 'a' | 'b'): Landing[] =>
    (side?.terminations ?? []).flatMap((t) => t.landings.filter((l) => l.segment === se.segment && l.segEnd === segEnd));
  const here = [...landingsAt(end, se.end), ...landingsAt(other, se.end)];
  if (here.some((l) => l.target.kind === 'pcba')) return 'board end';
  const parts = [...new Set(here.map((l) => l.target.instance))];
  if (parts.length > 0) {
    const far = se.end === 'a' ? 'b' : 'a';
    const twice = [...landingsAt(end, far), ...landingsAt(other, far)].some((l) => l.target.kind !== 'pcba');
    return twice ? `${parts.join(' + ')} end` : 'plug end';
  }
  const segments = new Set(design.instances.segments.map((s) => s.id));
  const runs: string[] = [];
  for (const joint of design.joints) {
    for (const [near, far] of [
      [joint.a, joint.b],
      [joint.b, joint.a],
    ] as const) {
      if (near.instance !== se.segment || near.end !== se.end || far.instance === se.segment || !segments.has(far.instance)) continue;
      if (!runs.includes(far.instance)) runs.push(far.instance);
    }
  }
  return runs.length === 0 ? 'plug end' : `splice onto ${runs.join(' + ')}`;
}

function omittedParts(term: Termination, db: Db, source: DepictionSource | undefined): string[] {
  if (source === undefined || term.kind !== 'pcba') return [];
  const own = db.pcbas.find((p) => p.id === term.def);
  if (own === undefined) return [];
  const mine = new Set((source.meta(term.def)?.components?.parts ?? []).map((p) => p.ref));
  if (mine.size === 0) return [];
  const others = new Set<string>();
  for (const sibling of db.pcbas) {
    if (sibling.id === own.id || sibling.partNumber !== own.partNumber || sibling.revision !== own.revision) continue;
    for (const part of source.meta(sibling.id)?.components?.parts ?? []) if (part.kind !== 'jumper') others.add(part.ref);
  }
  return [...others].filter((ref) => !mine.has(ref)).sort(compareStrings);
}

/** A board figure's chips: each jumper's state, the parts fitted by hand, and the parts other builds of the board carry. */
export function figureChips(figure: Pick<BoardFigure, 'jumpers' | 'fitted'> | undefined, term: Termination, db: Db, source: DepictionSource | undefined): string[] {
  const chips: string[] = [];
  for (const j of figure?.jumpers ?? []) chips.push(`<span class="cs-chip ${j.state === 'bridged' ? 'cs-is-closed' : 'cs-is-open'}">${escapeHtml(`${j.ref} ${j.state === 'bridged' ? 'closed' : j.state}`)}</span>`);
  for (const f of figure?.fitted ?? []) chips.push(`<span class="cs-chip">${escapeHtml(`${f.ref}${f.label === undefined ? '' : ` ${f.label}`}`)}</span>`);
  for (const ref of omittedParts(term, db, source)) chips.push(`<span class="cs-chip cs-is-omit" title="on other builds of this board, not this one">${escapeHtml(ref)}</span>`);
  return chips;
}

function endPage(
  n: number,
  end: BenchEnd,
  design: CableDesign,
  db: Db,
  source: DepictionSource | undefined,
  drawing: ReturnType<typeof deriveDrawing>,
  trunkId: string | undefined,
  other?: BenchEnd,
  group: { title?: string; lead?: string; breakouts?: (breakout: string) => boolean; branch?: boolean } = {},
): string {
  const side = end.side;
  // the source end's parts sit left of the cable, the destination's right of it
  const cableSide = side === 'a' ? 'right' : 'left';
  const title = group.title ?? (side === 'a' ? 'Source end' : 'Destination end');
  const main = end.terminations[0];
  const named = main === undefined ? undefined : `${main.label}${main.partNumber === undefined ? '' : ` · ${main.partNumber}`}`;
  // a branch's page says where it leaves the main line before it names its part
  const sub = group.lead === undefined ? named : [group.lead, ...(named === undefined ? [] : [named])].join(' · ');
  const parts: string[] = [stage(n, title, sub)];

  // strip, then the board's own notes
  // the trunk's strip on the left; a whip's or lead's ends on the right, under the board notes
  // loose wires and a bare pair have no jacket: the figure's cable is labelled for what it is
  const jacketless = (se: SegmentEnd): boolean => {
    const wire = findWire(db, se.def);
    return wire !== undefined && !stockJacketed(wire);
  };
  const stripOf = (se: SegmentEnd): string => {
    const name = se.segment === trunkId ? 'trunk' : `${(se.role ?? se.segment).replace(/\s*\(.*$/, '')}, ${runEndName(se, end, other, design)}`;
    return `<div class="cs-figwrap"><div class="cs-figwrap__cap">Strip — ${escapeHtml(name)} <span class="cs-meta">${escapeHtml(se.stock)}</span></div>${stripFigure(se, cableSide, jacketless(se) ? 'wires' : 'jacket')}</div>`;
  };
  const trunkStrips = end.segmentEnds.filter((se) => se.segment === trunkId).map(stripOf).join('');
  const otherStrips = end.segmentEnds.filter((se) => se.segment !== trunkId).map(stripOf).join('');
  const before = endSteps(end, db, other);
  // the strip sits at its natural width, anchored to the left; the right column carries what belongs beside it, and when
  // there is nothing to put there the strip takes the row at a larger, still capped, size (cs-ld1m)
  const beforeTitle = endSolderless(end, db) ? 'Before terminating' : 'Before soldering';
  const beside = `${block(beforeTitle, stepsHtml(before))}${bridgesHtml(end)}${componentsHtml(end)}${otherStrips}`;
  parts.push(`<div class="cs-cols cs-endtop<!--solo-->" data-endtop><div class="cs-endtop__strip">${trunkStrips}</div><div>${block(beforeTitle, stepsHtml(before))}${bridgesHtml(end)}${componentsHtml(end)}<!--side-->${otherStrips}</div></div>`);
  const colsAt = parts.length - 1;
  const pinned: Landing[] = [];

  const listed: Landing[] = [];
  // a trunk end that splits into single-signal plugs: the breakout drawing
  const breakout = group.branch === true ? undefined : drawing.breakouts[side];
  const jackPort = breakout?.jack?.designator === undefined ? undefined : drawing.ports.find((p) => p.designator === breakout.jack?.designator);
  const inBreakout = new Set([...(breakout?.plugs ?? []).map((p) => p.port.instance), ...(jackPort === undefined ? [] : [jackPort.instance])]);
  if (breakout !== undefined && inBreakout.size > 0) {
    const plugTerms = end.terminations.filter((t) => breakout.plugs.some((p) => p.port.instance === t.instance));
    const jackTerm = end.terminations.find((t) => t.instance === jackPort?.instance);
    const nameOf = (t: Termination): string => `${t.instance} ${design.instances.connectors.find((c) => c.id === t.instance)?.role?.replace(/\s*\(.*$/, '').replace(/:.*$/, '') ?? t.label}`;
    const plugs = plugTerms.map((t) => ({ term: t, molded: breakout.plugs.find((p) => p.port.instance === t.instance)?.port.molded === true, name: nameOf(t) }));
    parts.push(
      `<div class="cs-figwrap"><div class="cs-figwrap__cap">Breakout${plugs.some((p) => p.molded) ? spell(' <span class="cs-meta">molded by the contract manufacturer — pass-through lines run out to premade plugs</span>') : ''}</div>${breakoutFigure(
        plugs,
        jackTerm === undefined ? undefined : { term: jackTerm, molded: false, name: nameOf(jackTerm) },
        cableSide,
      )}</div>`,
    );
  }
  // what becomes of every conductor in the mold on this end
  const molds = breakoutSection(design, db, group.branch === true ? undefined : side, group.breakouts);
  if (molds !== '') parts.push(molds);
  for (const [index, term] of end.terminations.entries()) {
    if (inBreakout.has(term.instance)) continue;
    const figure =
      term.kind === 'pcba'
        ? boardFigure(term, source, cableSide)
        : (() => {
            // a pin or two straight onto a connector another part carries is listed, not drawn
            const face = index > 0 && term.landings.length < 3 ? undefined : (pictureFor(source, db, term, cableSide) ?? faceFor(drawing, term.instance, isCrimpHousing(db, term.def)));
            return face === undefined ? undefined : faceFigure(term, face, cableSide, index === 0 ? 70 : end.terminations.some((t) => t.mounted.some((m) => m.instance === term.instance)) ? 24 : 38);
          })();
    if (figure === undefined && term.kind !== 'pcba' && index > 0) {
      pinned.push(...term.landings);
      continue;
    }
    const chips = figureChips(figure, term, db, source);
    const mounted = term.mounted.length === 0 ? '' : ` <span class="cs-meta">· carries ${escapeHtml(term.mounted.map((m) => `${m.instance} ${m.label}`).join(', '))}</span>`;
    parts.push(
      `<div class="cs-figwrap" data-instance="${escapeHtml(term.instance)}"><div class="cs-figwrap__cap">${escapeHtml(term.instance)} — ${escapeHtml(term.label)}${mounted}</div>${
        chips.length === 0 ? '' : `<div class="cs-chips">${chips.join('')}</div>`
      }${figure?.svg ?? ''}</div>`,
    );
    listed.push(...term.landings.filter((l) => figure === undefined || !figure.drawn.has(l.n)));
  }
  // crimp: contact, seal and tool per cavity of each connector at this end
  for (const term of end.terminations) {
    if (term.kind === 'pcba') continue;
    const crimp = crimpTableHtml(design, db, term.instance);
    if (crimp !== '') parts.push(block(`Crimp — ${term.instance} ${term.label}`, crimp));
  }
  parts[colsAt] = (parts[colsAt] ?? '').replace('<!--solo-->', beside === '' && pinned.length === 0 ? ' cs-endtop--solo' : '').replace('<!--side-->', pinned.length === 0 ? '' : block('Plugs and pins', landingList(pinned, true)));
  if (listed.length > 0) parts.push(block(listed.length === end.terminations.reduce((c, t) => c + t.landings.length, 0) ? 'Landings' : 'Also at this end', landingList(listed)));
  return parts.join('');
}

export function bridgesHtml(end: BenchEnd): string {
  const bonds = end.bridges.filter((b) => b.bond !== undefined);
  const bridges = end.bridges.filter((b) => b.part === undefined && b.bond === undefined);
  const note = (b: Bridge): string => (b.note === undefined ? '' : ` <span class="cs-meta">${escapeHtml(b.note)}</span>`);
  const bondHtml =
    bonds.length === 0
      ? ''
      : block('Bonds', `<ul class="cs-notes">${bonds.map((b) => `<li data-bond="${escapeHtml(b.bond!.instance)}"><span>${escapeHtml(bondLine(b))}${note(b)}</span></li>`).join('')}</ul>`);
  const removed = end.removedPins ?? [];
  const removedHtml =
    removed.length === 0
      ? ''
      : block('Pins removed', `<ul class="cs-notes">${removed.map((r) => `<li data-removed-pins="${escapeHtml(r.instance)}"><span>${escapeHtml(removedPinsLine(r))}</span></li>`).join('')}</ul>`);
  const bridgeHtml = bridges.length === 0 ? '' : block('Bridges', `<ul class="cs-notes">${bridges.map((b) => `<li><span>${escapeHtml(`${b.from} ↔ ${b.to}`)}${note(b)}</span></li>`).join('')}</ul>`);
  return `${removedHtml}${bondHtml}${bridgeHtml}`;
}


export function componentsHtml(end: BenchEnd): string {
  const parts = end.bridges.filter((b) => b.part !== undefined);
  if (parts.length === 0) return '';
  return block('Fit by hand', `<ul class="cs-notes">${parts.map((b) => `<li><span><strong>${escapeHtml(b.part ?? '')}</strong> ${escapeHtml(`${b.from} → ${b.to}`)}</span></li>`).join('')}</ul>`);
}

/* ------------------------------------------------------------------ *
 * An end the contract manufacturer supplies terminated
 * ------------------------------------------------------------------ */

export function suppliedHtml(s: SuppliedEnd): string {
  return `<p class="cs-legend"><strong>Supplied terminated by the contract manufacturer</strong> — ${escapeHtml(s.def.partNumber ?? '')} ${escapeHtml(s.def.label)}. Nothing to build at this end: check it arrived complete and undamaged.</p>`;
}

/* ------------------------------------------------------------------ *
 * Assembly
 * ------------------------------------------------------------------ */

/**
 * Closing each end, in the order the main line is read (the source end, each branch, the
 * destination end): its shell sets as tables and its steps, or that it arrives terminated. `inner`
 * is empty for an end with nothing to close.
 */
export function assemblyEnds(bench: Bench, design: CableDesign, db: Db, supplied: readonly SuppliedEnd[]): { title: string; inner: string }[] {
  const trunk = trunkSegment(design, db);
  const wire = trunk === undefined ? undefined : findWire(db, trunk.def);
  // the ends, with each branch between them where the main line reaches it
  const branchIds = (bench.branches ?? []).map((branch) => branch.breakout);
  const groups: { end: BenchEnd; title: string; branch: boolean }[] = bench.ends.flatMap((end) => [
    { end, title: end.side === 'a' ? 'Source end' : 'Destination end', branch: false },
    ...(end.side === 'a' ? (bench.branches ?? []).map((branch) => ({ end: branch as BenchEnd, title: branchName(branch.breakout, branchIds), branch: true })) : []),
  ]);
  return groups.map(({ end, title, branch }) => {
    const bought = branch ? undefined : supplied.find((s) => s.side === end.side);
    if (bought !== undefined) return { title, inner: suppliedHtml(bought) };
    const instances = new Set(end.terminations.flatMap((t) => [t.instance, ...t.mounted.map((m) => m.instance)]));
    const sets = shellSets(design, db, instances);
    const setHtml = sets
      .map(
        (s) =>
          `<table class="cs-cut"><thead><tr><th></th><th class="cs-num">Qty</th><th>Part</th><th>${escapeHtml(s.attachedTo ?? '')}</th></tr></thead><tbody>${[
            ...(s.shell === undefined ? [] : [s.shell]),
            ...s.parts,
          ]
            .map((p) => `<tr><td><span class="cs-check"></span></td><td class="cs-num">${p.qty}</td><td class="cs-sku">${escapeHtml(p.partNumber ?? '—')}</td><td>${escapeHtml(p.label)}</td></tr>`)
            .join('')}</tbody></table>`,
      )
      .join('');
    const steps = assemblySteps(design, db, end, sets, wire);
    return { title, inner: `${setHtml}${stepsHtml(steps)}` };
  });
}

function assemblyPage(n: number, bench: Bench, design: CableDesign, db: Db, supplied: readonly SuppliedEnd[], header: SheetHeader): string {
  const cols = assemblyEnds(bench, design, db, supplied).map(({ title, inner }) => `<div>${block(title, inner)}</div>`);
  const labels = block('Wire labels', labelsHtml(deriveRunLabels(design, db)));
  // the harness's own labels: fitted last, each where the design places it
  const harness = block('Harness labels', harnessLabelsHtml(deriveHarnessLabels(design, db), labelContent(header)));
  return `${stage(n, 'Assembly', 'shells, hardware, strain relief')}<div class="cs-cols">${cols.join('')}</div>${labels}${harness}`;
}

/* ------------------------------------------------------------------ *
 * Test
 * ------------------------------------------------------------------ */

/** How a part is named in the test tables: absent, by its instance id. */
type PartName = ((instance: string) => string) | undefined;

function portName(p: Port, part?: PartName): string {
  const [prefix, pin] = p.terminal.includes('.') ? p.terminal.split('.') : [undefined, p.terminal];
  const where = prefix === undefined ? `${part?.(p.instance) ?? p.instance} ${pin}` : `${prefix.toUpperCase()} ${pin}`;
  return where;
}

function portsText(ports: readonly Port[], part?: PartName): string {
  if (ports.length === 0) return '—';
  if (ports.length === 1) {
    const p = ports[0] as Port;
    // a sheet that names its parts does not print a pin's number twice where the pin has no other label
    const label = p.label === undefined || (part !== undefined && p.label === p.terminal) ? '' : ` ${p.label}`;
    return `${portName(p, part)}${label}`;
  }
  const groups = new Map<string, string[]>();
  for (const p of ports) {
    const name = portName(p, part);
    const at = name.lastIndexOf(' ');
    const key = name.slice(0, at);
    groups.set(key, [...(groups.get(key) ?? []), name.slice(at + 1)]);
  }
  return [...groups.entries()]
    .map(([k, pins]) => `${k} ${pins.sort((x, y) => Number(x) - Number(y) || compareStrings(x, y)).join(', ')}`)
    .join('; ');
}

function shortExpect(expected: string, dc: boolean | undefined): string {
  if (dc === false) return 'OPEN — correct';
  const ohms = /≈\s*[\d.,]+\s*[kM]?Ω/.exec(expected);
  if (ohms !== null) return ohms[0];
  if (/OPEN/.test(expected) && !/beep/.test(expected)) return 'OPEN';
  return `Beep < ${/< ([\d.]+) Ω/.exec(expected)?.[1] ?? '5'} Ω`;
}

function signalWord(signal: string): string {
  return signal === 'control' ? 'control' : signal;
}

function continuityTable(spec: TestSpec, part?: PartName): string {
  const rows: string[] = [];
  for (const c of spec.netChecks) {
    const a = c.ports.filter((p) => p.side === 'a' || p.side === 'both');
    const b = c.ports.filter((p) => p.side === 'b');
    rows.push(`<tr><td><span class="cs-check"></span></td><td>${escapeHtml(signalWord(c.signal))}</td><td>${escapeHtml(portsText(a, part))}</td><td>${escapeHtml(portsText(b, part))}</td><td><strong>${escapeHtml(shortExpect(c.expected, true))}</strong></td></tr>`);
  }
  for (const c of spec.pathChecks) {
    rows.push(
      `<tr><td><span class="cs-check"></span></td><td>${escapeHtml(signalWord(c.from.signal))}</td><td>${escapeHtml(portsText([c.from], part))}</td><td>${escapeHtml(portsText([c.to], part))}</td><td><strong>${escapeHtml(
        shortExpect(c.expected, c.dcContinuous),
      )}</strong> <span class="cs-meta">via ${escapeHtml(c.through.join(' · '))}</span></td></tr>`,
    );
  }
  if (rows.length === 0) return '';
  return `<table class="cs-cut"><thead><tr><th></th><th>Signal</th><th>Source end</th><th>Destination end</th><th>Expect</th></tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

/** Isolation, one matrix per end: each net once (its first port), O = must read open. */
function isolationMatrix(spec: TestSpec, side: 'a' | 'b', part?: PartName): string {
  const checks = [...spec.isolationChecks, ...spec.commoned].filter((c) => c.side === side);
  if (checks.length === 0) return '';
  const reps = new Map<string, Port>();
  const keyOf = (p: Port): string => p.net ?? p.key;
  for (const c of checks) {
    for (const p of [c.a, c.b]) {
      const k = keyOf(p);
      const have = reps.get(k);
      if (have === undefined || compareStrings(p.key, have.key) < 0) reps.set(k, p);
    }
  }
  const nets = [...reps.entries()].sort((x, y) => compareStrings(portName(x[1], part), portName(y[1], part)));
  const cell = new Map<string, 'open' | 'common' | 'bad'>();
  for (const c of checks) {
    const x = keyOf(c.a);
    const y = keyOf(c.b);
    const v = c.commoned !== undefined ? 'common' : c.violated ? 'bad' : 'open';
    cell.set(`${x}|${y}`, v);
    cell.set(`${y}|${x}`, v);
  }
  const head = nets.map(([, p], i) => `<th title="${escapeHtml(portsText([p], part))}">${i + 1}</th>`).join('');
  const body = nets
    .map(([kx, px], i) => {
      const tds = nets
        .map(([ky], j) => {
          if (j === i) return '<td class="cs-is-diag"></td>';
          if (j > i) return '<td></td>';
          const v = cell.get(`${kx}|${ky}`);
          return v === undefined ? '<td></td>' : v === 'open' ? '<td class="cs-is-open">O</td>' : v === 'common' ? '<td class="cs-is-common">=</td>' : '<td class="cs-is-bad">X</td>';
        })
        .join('');
      return `<tr><th class="cs-rowh">${i + 1} ${escapeHtml(portsText([px], part))}</th>${tds}</tr>`;
    })
    .join('');
  return `<table class="cs-matrix"><thead><tr><th class="cs-rowh">${side === 'a' ? 'Source end' : 'Destination end'}</th>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/** How a profile words the test stage; all absent, the sheet a page per stage prints. */
export interface TestWording {
  /** the stage's sub-heading */
  sub?: string;
  /** the functional check after the meter checks: its heading, or `false` to leave the block out; absent, `Picture and sound` */
  functional?: string | false;
  /** how a part is named in the tables; absent, by its instance id */
  part?: (instance: string) => string;
}

export function testPage(n: number, spec: TestSpec, db?: Db, wording: TestWording = {}): string {
  const part = wording.part;
  const parts: string[] = [stage(n, 'Test', wording.sub ?? 'continuity, isolation, ground twists, picture and sound')];
  parts.push(block('Continuity — end to end', continuityTable(spec, part)));
  if (spec.commoned.length > 0) {
    parts.push(
      block(
        'Commoned by design — beeps, and that is correct',
        `<ul class="cs-notes">${spec.commoned
          .map((c) => `<li><span class="cs-check"></span> <span><strong>${escapeHtml(`${portsText([c.a], part)} = ${portsText([c.b], part)}`)}</strong> <span class="cs-meta">${escapeHtml(c.commoned ?? '')}</span></span></li>`)
          .join('')}</ul>`,
      ),
    );
  }
  const matrices = [isolationMatrix(spec, 'a', part), isolationMatrix(spec, 'b', part)].filter((m) => m !== '');
  if (matrices.length > 0) {
    parts.push(
      block(
        'Isolation — meter reads OPEN',
        `<p class="cs-legend">O must read open · = commoned by design (beeps) · X shorted: reject · blank: not a check</p><div class="cs-cols">${matrices.map((m) => `<div>${m}</div>`).join('')}</div>`,
      ),
    );
  }
  if (spec.violations.length > 0) {
    parts.push(`<p class="cs-callout">${escapeHtml(`${spec.violations.length} isolation check${spec.violations.length === 1 ? '' : 's'} fail on the design itself: ${spec.violations.map((v) => `${portsText([v.a], part)} ~ ${portsText([v.b], part)}`).join('; ')}`)}</p>`);
  }
  const opens = spec.openChecks;
  if (opens.length > 0) {
    const unused = opens.filter((o) => o.openKind === 'unused-pin');
    const other = opens.filter((o) => o.openKind !== 'unused-pin');
    const unusedText = (() => {
      const groups = new Map<string, string[]>();
      for (const o of unused) {
        // the key is `j1:4`: group by the part, printed as its designator
        const at = o.key.indexOf(':');
        const part = (at === -1 ? o.key : o.key.slice(0, at)).toUpperCase();
        groups.set(part, [...(groups.get(part) ?? []), at === -1 ? '' : o.key.slice(at + 1)]);
      }
      return [...groups.entries()].map(([k, pins]) => `${k} ${pins.join(', ')}`).join('; ');
    })();
    parts.push(
      block(
        'Deliberately open',
        `<ul class="cs-notes">${other.map((o) => `<li><span>${escapeHtml(o.text)} <span class="cs-meta">— ${escapeHtml(o.openKind === 'cut-end' ? 'cut back' : 'not terminated')}</span></span></li>`).join('')}${
          unused.length === 0 ? '' : `<li><span>Unused pins: ${escapeHtml(unusedText)}</span></li>`
        }</ul>`,
      ),
    );
  }
  if (spec.groundLandings.length > 0) {
    parts.push(
      block(
        'Ground twists — before the shell goes on',
        `<ul class="cs-notes">${spec.groundLandings
          .map((g) => `<li><span class="cs-check"></span> <span>${escapeHtml(`${endName(g.end)}: ${g.membersText} → ${g.landing === '' ? 'NOT LANDED' : `${g.landing}${g.pad === undefined ? '' : ` (${g.pad})`}`}`)} <span class="cs-meta">${escapeHtml(g.expected)}</span></span></li>`)
          .join('')}</ul>`,
      ),
    );
  }
  if (wording.functional !== false) parts.push(block(wording.functional ?? 'Picture and sound', stepsHtml(qaSteps(db))));
  return parts.join('');
}

/* ------------------------------------------------------------------ *
 * The sheet
 * ------------------------------------------------------------------ */

export function benchSheetBody(design: CableDesign, db: Db, options: BenchSheetOptions = {}): string {
  const source = depictionSourceOf(options.depictions);
  const bom = deriveBomSheet(design, db, { ...options, ...(source === undefined ? {} : { depictions: source }) });
  const header = options.title === undefined ? bom.header : { ...bom.header, title: options.title, kind: 'BENCH BUILD SHEET' };
  header.kind = 'BENCH BUILD SHEET';
  // the process the sheet is ordered for: a page per bench stage, or the hand-built order (`hand-built.ts`)
  const handBuilt = processProfileOf(options.drawing) === 'hand-built';
  const qty = buildQuantity(options.buildQty);
  if (handBuilt) header.buildQty = qty;
  const names = sheetNames(design, db);
  const bench = deriveBench(design, db);
  const spec = deriveTestSpec(design, db, { continuityOhmsMax: resolveTestParameters(options.drawing?.test, options.testDefaults).continuityOhmsMax });
  const drawing = deriveDrawing(design, db, options.drawing ?? {});
  const trunkId = trunkSegment(design, db)?.id;
  const supplied = suppliedEnds(design, db);
  const covered = new Set(supplied.flatMap((s) => [...s.covers]));

  // the main line: one cable from its first free end to its last, through the breakouts that continue the trunk
  const line = trunkId === undefined ? [] : mainLineOf(design, trunkId);
  const trunkDef = design.instances.segments.find((segment) => segment.id === trunkId)?.def;
  // a piece of the main line past a breakout is the trunk's own stock, cut and prepared with it
  const withTrunk = new Set(line.map((step) => step.segment).filter((id) => id !== trunkId && design.instances.segments.find((segment) => segment.id === id)?.def === trunkDef));
  const branches = bench.branches ?? [];
  const branchIds = branches.map((branch) => branch.breakout);

  const pages: { title: string; html: string }[] = [];
  const preppedBundles = new Set<string>();
  const prepTitle = (what: string): string => (handBuilt ? `Prep: ${what}` : `Prep — ${what}`);
  const pairsShown = twistedPairsShown(options.drawing);
  const prep = design.instances.segments
    .filter((segment) => (segment.id === trunkId || !covered.has(segment.id)) && !withTrunk.has(segment.id))
    .map((segment) => {
      const wire = findWire(db, segment.def);
      if (wire === undefined) return '';
      if (isLooseStock(wire)) {
        // a loose bundle's wires are cut whole, across its runs: one block for the bundle, not one a run
        if (preppedBundles.has(wire.id)) return '';
        preppedBundles.add(wire.id);
        const soldered = design.instances.segments.some((s) => s.def === wire.id && segmentSoldered(bench, design, db, s.id));
        const twisted = looseTwistNames(looseCutRows(atVariation(design, db, header), db, covered), wire.id);
        return block(prepTitle(`wires (${wire.label.replace(/\s*\([^)]*\)\s*$/, '')})`), stepsHtml(prepSteps(wire, false, db, { soldered, ...(twisted.length === 0 ? {} : { twisted }) })));
      }
      const title = prepTitle(`${segment.id === trunkId ? 'trunk' : (segment.role ?? (handBuilt ? names.run(segment.id) : segment.id)).replace(/\s*\(.*$/, '')} (${wire.label.replace(/\s*\([^)]*\)\s*$/, '')})`);
      // the stock's twisted pairs, named for the builder when the design or the hub asks for them
      const pairs = pairsShown ? pairsNote(stockPairs(wire, segment)) : '';
      return block(title, `${stepsHtml(prepSteps(wire, stockScreens(wire).mass, db, { soldered: segmentSoldered(bench, design, db, segment.id) }))}${pairs === '' ? '' : `<p class="cs-legend" data-pairs>${escapeHtml(pairs)}</p>`}`);
    })
    .join('');
  // the soldering step belongs on a sheet that solders something: an all-crimp build has none
  const solder = buildSoldered(bench, design, db) ? block('Solder', stepsHtml([solderStep(db)])) : '';
  const kit = handBuilt ? '' : [
    block('Sub-assemblies — build each to its own sheet first', subassembliesHtml(design, db)),
    block('Parts to pull', pullList(bom)),
    block('Harness labels', labelPullList(deriveHarnessLabels(design, db), labelContent(header))),
    block('Tools', toolsHtml(design, db)),
    block(supplied.length > 0 ? 'Cut and stock' : 'Cut', cutList(design, db, header, supplied)),
    block('Cut wires', wireCutList(design, db, header, supplied)),
    `<div class="cs-cols">${prep}${solder}</div>`,
  ].join('');
  const errors = validateDesign(design, db).filter((issue) => issue.severity === 'error');
  const validation =
    errors.length === 0
      ? ''
      : `<div class="cs-callout"><strong>Validation: ${errors.length} error${errors.length === 1 ? '' : 's'} — not fit to build from.</strong><ul class="cs-notes">${errors
          .map((e) => `<li><span class="cs-tag">${escapeHtml(e.code)}</span> <span>${escapeHtml(e.message)}</span></li>`)
          .join('')}</ul></div>`;
  // the part being made, before any of it: the drawing sheet's assembly illustration
  const layout = layoutFigure(drawing, design, db);
  const layoutHtml =
    layout === undefined
      ? ''
      : `<div class="cs-figwrap" data-layout><div class="cs-figwrap__cap">Layout <span class="cs-meta">parts to scale; cable length not to scale</span></div>${layout.svg}${
          layout.ports.length === 0 ? '' : `<p class="cs-legend">${escapeHtml(layout.ports.map((p) => `${p.designator} = ${handBuilt ? names.part(p.instance) : p.instance}`).join(' · '))}</p>`
        }</div>`;
  if (handBuilt) {
    const made = handBuiltPages({ design, db, source, bom, header, bench, spec, drawing, supplied, names, qty, lead: validation, layout: layoutHtml, prep, solder });
    return sheetHtml(header, made, true);
  }
  pages.push({ title: 'Kit & cut', html: `${validation}${layoutHtml}${stage(1, 'Kit & cut')}${kit}` });
  // each end page shows the main line's own end as the trunk; a breakout with a page of its own is listed there, not at an end
  const lineEnd = { a: line[0]?.segment ?? trunkId, b: line[line.length - 1]?.segment ?? trunkId };
  const atEnds = branchIds.length === 0 ? {} : { breakouts: (breakout: string): boolean => !branchIds.includes(breakout) };
  const endPages = (end: BenchEnd): void => {
    if (end.terminations.length === 0) return;
    const bought = supplied.find((s) => s.side === end.side);
    if (bought !== undefined) {
      const title = end.side === 'a' ? 'Source end' : 'Destination end';
      pages.push({ title, html: `${stage(pages.length + 1, title, 'supplied terminated by the contract manufacturer')}${suppliedHtml(bought)}` });
      return;
    }
    const other = bench.ends.find((e) => e.side !== end.side);
    pages.push({ title: end.side === 'a' ? 'Source end' : 'Destination end', html: endPage(pages.length + 1, end, design, db, source, drawing, lineEnd[end.side], other, atEnds) });
  };
  for (const end of bench.ends) {
    endPages(end);
    // the branches come where the main line reaches them: after its source end, before its destination
    if (end.side !== 'a') continue;
    for (const branch of branches) {
      const title = branchName(branch.breakout, branchIds);
      const breakout = breakoutsOf(design).find((b) => b.id === branch.breakout);
      const lead = `${branch.breakout}${breakout?.role === undefined ? '' : ` ${breakout.role}`}`;
      pages.push({
        title,
        html: endPage(pages.length + 1, branch, design, db, source, drawing, breakout?.trunk.segment, undefined, { title, lead, branch: true, breakouts: (id) => id === branch.breakout }),
      });
    }
  }
  pages.push({ title: 'Assembly', html: assemblyPage(pages.length + 1, bench, design, db, supplied, header) });
  pages.push({ title: 'Test', html: testPage(pages.length + 1, spec, db) });

  return sheetHtml(header, pages, false);
}

/** The sheet's root: its stylesheet, then a section a stage. The hand-built profile's stages follow on without a page break. */
function sheetHtml(header: SheetHeader, pages: readonly { title: string; html: string }[], handBuilt: boolean): string {
  const out: string[] = [
    handBuilt ? '<div class="cs-root cs-sheet cs-bench cs-hand-built wh-sheet-col" data-profile="hand-built">' : '<div class="cs-root cs-sheet cs-bench wh-sheet-col">',
    `<style>${SHEET_STYLESHEET}${BENCH_STYLESHEET}${handBuilt ? HAND_BUILT_STYLESHEET : ''}${headerFrameCss(header)}${brandSheetCss()}</style>`,
  ];
  // the first page opens with the title block; every printed page carries the frame's strip (`frame/`), so the later stages need no running header
  pages.forEach((page, i) => {
    out.push(`<section class="cs-page" data-stage="${escapeHtml(page.title)}">${i === 0 ? headerHtml(header) : ''}${page.html}</section>`);
  });
  out.push(footHtml(header), '</div>');
  return onceEachSource(out.join(''));
}

/** A step's source note printed once per sheet: the same note under every step is noise. */
function onceEachSource(html: string): string {
  const seen = new Set<string>();
  return html.replace(/<span class="cs-src">([^<]*)<\/span>/g, (whole, text: string) => {
    if (seen.has(text)) return '';
    seen.add(text);
    return whole;
  });
}
