/**
 * The bench build sheet's hand-built process profile: the same design and derivations as the sheet
 * a page per stage, ordered as a harness is built by hand in small numbers. The fixture is a
 * synthetic four-connector harness on loose wires: a main line through one breakout, a branch with
 * a hand-twisted pair, a lead spliced on at the first connector, loom on every run, and one harness
 * label with a clear cover near the first connector.
 */

import { describe, expect, it } from 'vitest';

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { CableDesign, Db } from '@wirehub/model';

import { BUILD_QUANTITY_MAX, buildQuantity, carriesPictureOrSound, deriveSlideOn, deriveSplices } from '../src/bench/hand-built.ts';
import { deriveBench } from '../src/bench/model.ts';
import { sheetNames } from '../src/bench/names.ts';
import { deriveHarnessLabels, deriveTestSpec, processProfileOf, registerBenchSteps, registerDrawingArt, renderBuildSheet } from '../src/index.ts';
import { LOOSE, LOOSE_PAIR, loosePairHarness, withLoosePair } from '../../model/test/fixtures/loose-bundle.ts';

function fixture(): { design: CableDesign; db: Db } {
  const db = withLoosePair(loadDb());
  // an 8 mm loom, and the bundle's size read from it
  const sleeve = db.wires.find((w) => w.id === LOOSE.sleeve) as unknown as { label: string; odMm: number; structure: { children: { odMm?: number }[] } };
  sleeve.label = 'Braided sleeve, PET, 8 mm';
  sleeve.odMm = 8;
  sleeve.structure.children[0]!.odMm = 8;
  const bundle = db.wires.find((w) => w.id === LOOSE_PAIR.bundle) as unknown as { odMm: number; structure: { children: { id: string; odMm?: number }[] } };
  bundle.odMm = 8;
  delete bundle.structure.children.find((c) => c.id === 'loom')!.odMm;
  const design = loosePairHarness();
  design.id = 'hand-built-example';
  design.label = 'Controller harness, hand-built';
  design.instances.breakouts![0]!.legs[0]!.continues = true;
  design.instances.connectors.push({ id: 'j4', def: 'jst-xh-2-dc', role: 'lead plug', cavities: [{ pin: '1', contact: 'xh-contact-socket' }, { pin: '2', contact: 'xh-contact-socket' }] });
  design.instances.segments.push({ id: 'w4', def: LOOSE_PAIR.bundle, lengthMm: 190, role: 'supply lead', scope: ['red', 'black'] });
  design.joints.push(
    { a: { instance: 'w4', terminal: 'red', end: 'a' }, b: { instance: 'w1', terminal: 'red', end: 'a' }, note: 'spliced under the label sleeve' },
    { a: { instance: 'w4', terminal: 'black', end: 'a' }, b: { instance: 'w1', terminal: 'black', end: 'a' } },
    { a: { instance: 'w4', terminal: 'red', end: 'b' }, b: { instance: 'j4', terminal: '1' } },
    { a: { instance: 'w4', terminal: 'black', end: 'b' }, b: { instance: 'j4', terminal: '2' } },
  );
  // the harness carries its own label; the generated wire labels are off
  design.wireLabels = 'off';
  design.labels = [{ id: 'id-p1', at: { segment: 'w1', end: 'a', offsetMm: 40 }, friendly: 'P1 end', cover: true }];
  return { design, db };
}

const HAND_BUILT = { drawing: { processProfile: 'hand-built' as const } };

/** The sheet as rows of text: one line a table row, a paragraph or a block, cells joined by ` | `. */
const text = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<svg[\s\S]*?<\/svg>/g, '')
    .replace(/<\/(tr|p|div|li|table|h\d)>/g, '\n')
    .replace(/<[^>]+>/g, '\t')
    .split('\n')
    .map((line) =>
      line
        .split('\t')
        .map((cell) => cell.trim())
        .filter((cell) => cell !== '')
        .join(' | '),
    )
    .filter((line) => line !== '')
    .join('\n');
const stagesOf = (html: string): string[] => [...html.matchAll(/data-stage="([^"]+)"/g)].map((m) => m[1]!);
const between = (all: string, from: string, to: string): string => all.slice(all.indexOf(from), all.indexOf(to, all.indexOf(from)));
const STAGES = ['Kit', 'Cut', 'Slide on', 'Crimp and insert', 'Splices', 'Finish', 'Test'];
/** One stage of the sheet's text: from its numbered heading to the next stage's. */
const section = (sheet: string, title: string): string => {
  const lines = sheet.split('\n');
  const heading = (line: string): string | undefined => STAGES.find((name) => new RegExp(`^\\d+ \\| ${name}$`).test(line));
  const start = lines.findIndex((line) => heading(line) === title);
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && heading(line) !== undefined);
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
};

describe('the process profile setting', () => {
  const { design, db } = fixture();

  it('is standard unless the design or the hub says hand-built, and the design wins', () => {
    expect(processProfileOf(undefined)).toBe('standard');
    expect(processProfileOf({ processProfile: 'hand-built' })).toBe('hand-built');
    const off = registerDrawingArt({ titleBlock: { processProfile: 'hand-built' } });
    try {
      expect(processProfileOf(undefined)).toBe('hand-built');
      expect(processProfileOf({})).toBe('hand-built');
      expect(processProfileOf({ processProfile: 'standard' })).toBe('standard');
      expect(renderBuildSheet(design, db)).toContain('data-profile="hand-built"');
      expect(renderBuildSheet(design, db, { drawing: { processProfile: 'standard' } })).not.toContain('data-profile="hand-built"');
    } finally {
      off();
    }
    expect(processProfileOf(undefined)).toBe('standard');
  });

  it('leaves the default sheet as it was: no profile, and the standard profile, print the same sheet', () => {
    const plain = renderBuildSheet(design, db, { depictions: true });
    expect(renderBuildSheet(design, db, { depictions: true, drawing: { processProfile: 'standard' } })).toBe(plain);
    expect(plain).not.toContain('cs-hand-built');
    expect(plain).not.toContain('data-profile');
    expect(stagesOf(plain)).not.toContain('Kit');
    // a build quantity does not reach the default sheet
    expect(renderBuildSheet(design, db, { depictions: true, buildQty: 5 })).toBe(plain);
    // the starter designs too
    for (const id of ['dc-y-splitter', 'de9-crossover']) {
      const starter = loadDesign(id);
      expect(renderBuildSheet(starter, loadDb(), { drawing: { processProfile: 'standard' } })).toBe(renderBuildSheet(starter, loadDb()));
    }
  });
});

describe('the build quantity', () => {
  it('is a whole number from 1 to 999, and 1 when it is anything else', () => {
    expect(BUILD_QUANTITY_MAX).toBe(999);
    expect(buildQuantity(undefined)).toBe(1);
    expect(buildQuantity(0)).toBe(1);
    expect(buildQuantity(-4)).toBe(1);
    expect(buildQuantity(Number.NaN)).toBe(1);
    expect(buildQuantity(5)).toBe(5);
    expect(buildQuantity(5.9)).toBe(5);
    expect(buildQuantity(999)).toBe(999);
    expect(buildQuantity(5000)).toBe(999);
  });

  it('prints in the header and multiplies the kit', () => {
    const { design, db } = fixture();
    const sheet = text(renderBuildSheet(design, db, { ...HAND_BUILT, buildQty: 5 }));
    expect(sheet).toContain('Build quantity | 5');
    expect(section(sheet, 'Kit')).toMatch(/^1 \| Kit\nfor 5 units$/m);
    expect(section(sheet, 'Cut')).toMatch(/^2 \| Cut\n5 of each piece$/m);
    const one = text(renderBuildSheet(design, db, HAND_BUILT));
    expect(one).toContain('Build quantity | 1');
    expect(section(one, 'Kit')).toMatch(/^1 \| Kit\nfor one unit$/m);
    expect(text(renderBuildSheet(design, db, { ...HAND_BUILT, buildQty: 5000 }))).toContain('Build quantity | 999');
  });
});

describe('the hand-built sheet', () => {
  const { design, db } = fixture();
  const html = renderBuildSheet(design, db, { ...HAND_BUILT, depictions: true, buildQty: 5 });
  const sheet = text(html);

  it('runs its stages in the order the harness is built', () => {
    expect(stagesOf(html)).toEqual(['Kit', 'Cut', 'Slide on', 'Crimp and insert', 'Splices', 'Finish', 'Test']);
    expect(html).toContain('class="cs-root cs-sheet cs-bench cs-hand-built');
  });

  it('kits every part, wire, loom and label, for one unit and for the build', () => {
    const kit = section(sheet, 'Kit');
    expect(kit).toContain('Per unit | For 5 | Part | Description');
    // connectors and contacts by count
    expect(kit).toMatch(/^2 \| 10 \| \S+ \| JST XH 2-pin housing/m);
    expect(kit).toMatch(/^2 \| 10 \| \S+ \| Terminal block, 4-way/m);
    expect(kit).toMatch(/^4 \| 20 \| \S+ \| Crimp socket contact/m);
    // wire a colour, with the total length: 650 mm on the main line and 190 mm on the lead
    expect(kit).toMatch(/^840 mm \| 4200 mm \(4\.2 m\) \| \S+ \| Hook-up wire, 24 AWG, PVC, red$/m);
    expect(kit).toMatch(/^520 mm \| 2600 mm \(2\.6 m\) \| \S+ \| Hook-up wire, 24 AWG, PVC, green$/m);
    // the loom over every run, and the sleeve over the breakout
    expect(kit).toMatch(/^960 mm \| 4800 mm \(4\.8 m\) \| \S+ \| Braided sleeve, PET, 8 mm$/m);
    expect(kit).toMatch(/^1 \| 5 \| \S+ \| Heat-shrink sleeve/m);
    // the harness label and its clear cover
    expect(kit).toMatch(/^1 \| 5 \| P1 end \| .*Heat-shrink tube/m);
    expect(kit).toMatch(/^1 \| 5 \| P1 end cover \| Clear heat-shrink tube/m);
    // a wire is one row, not one a run
    expect(kit.match(/Hook-up wire, 24 AWG, PVC, red/g)).toHaveLength(1);
  });

  it('cuts every wire and each piece of loom in one table, named as the labels name the runs', () => {
    const cut = section(sheet, 'Cut');
    expect(cut).toContain('Wire | Twisted pair | Gauge | Stock | Cut | ft · in | From | To');
    expect(cut).toMatch(/^Red \| 24 AWG \| \S+ \| 650 mm \| 2 ft 1\.6 in \| J1 pin 1; splice to W3 red \(source end\) \| J2 pin 1 · \+V$/m);
    expect(cut).toMatch(/^White \| Twist with Green \(Data pair\) \| 24 AWG \| \S+ \| 520 mm \| 1 ft 8\.5 in \| J1 pin 3 \| J3 pin 1$/m);
    expect(cut).toMatch(/^Red \| 24 AWG \| \S+ \| 190 mm \| 7\.5 in \| splice to W1 red \(source end\) \| J4 pin 1 · \+V$/m);
    expect(cut).toMatch(/^Loom \| \S+ \| 400 mm \| 1 ft 3\.7 in \| over W1 trunk$/m);
    expect(cut).toMatch(/^Loom \| \S+ \| 190 mm \| 7\.5 in \| over W3 supply lead$/m);
    expect(html.match(/data-covering=/g)).toHaveLength(4);
    // the twisted pair is a prep step too
    expect(cut).toContain('Twist the pair together along its whole length before it goes into the loom: White with Green (Data pair).');
  });

  it('never names a run by its raw id', () => {
    expect(sheet).not.toMatch(/(^|[\s(|,;])w[1-4]([\s),;.|]|$)/m);
    expect(sheet).toContain('W1 trunk');
    expect(sheet).toContain('W2 data run');
    expect(sheet).toContain('W3 supply lead');
  });

  it('lists what slides on from each end, first on first', () => {
    const slide = section(sheet, 'Slide on');
    expect(slide).toContain('From | Order | Slide on | Ends up');
    expect(slide).toMatch(/^J1 end \| W1 trunk \| 1 \| Heat-shrink sleeve .* \| over the breakout \(branch point\)$/m);
    expect(slide).toMatch(/^2 \| Loom \| Braided sleeve, PET, 8 mm, 400 mm \| over W1 trunk$/m);
    expect(slide).toMatch(/^3 \| Label P1 end \| Heat-shrink tube .* \| 40 mm from the source end of W1$/m);
    expect(slide).toMatch(/^4 \| P1 end cover \| Clear heat-shrink tube .* \| over the label$/m);
    expect(slide).toMatch(/^J4 end \| W3 supply lead \| 1 \| Loom \| Braided sleeve, PET, 8 mm, 190 mm \| over W3 supply lead$/m);
    expect(slide).toMatch(/^J2 end \| W1 supply run \| 1 \| Loom /m);
  });

  it('gives each connector once, under its own name, with its pins', () => {
    const blocks = [...html.matchAll(/class="cs-conn" data-instance="([^"]+)"/g)].map((m) => m[1]);
    expect([...blocks].sort()).toEqual(['j1', 'j2', 'j3', 'j4']);
    const crimp = section(sheet, 'Crimp and insert');
    // the drawing letters its parts P1..P4: the heading says which one this is
    expect(crimp).toMatch(/^J1 terminal block \| \S+ · P1 on the layout/m);
    expect(crimp).toMatch(/^J2 supply plug \| \S+ · P2 on the layout/m);
    expect(sheet).toContain('P1 = J1 · P2 = J2 · P3 = J4 · P4 = J3');
    // a terminal block's pins in pin order, a crimp housing's cavities with the contact and the tool
    const j1 = between(crimp, 'J1 terminal block', 'J4 lead plug');
    expect(j1).toContain('Pin | Signal | Wire');
    expect(j1).toMatch(/^1 \| Red · W1\n2 \| Black · W1\n3 \| White · W1\n4 \| Green · W1$/m);
    const j4 = between(crimp, 'J4 lead plug', 'J3 data terminal block');
    expect(j4).toContain('Cavity | Signal | Wire | Contact');
    expect(j4).toMatch(/^1 \| \+V \| Red · W3 \| \S+$/m);
    expect(j4).toMatch(/^Tool: \S+ Hand crimp tool/m);
    expect(html.match(/data-compact/g)).toHaveLength(2);
    // every pin of the design is on the sheet once: no second table of the same landings
    expect(crimp.match(/Red · W1/g)).toHaveLength(2);
  });

  it('lists the wire-to-wire joints, and closes the harness from what was slid on', () => {
    const splices = section(sheet, 'Splices');
    expect(splices).toContain('Splice | Join | Where | Note');
    expect(splices).toMatch(/^S1 \| W3 Red \+ \| W1 Red \| at the J1 end of W1 \| spliced under the label sleeve$/m);
    expect(splices).toMatch(/^S2 \| W3 Black \+ \| W1 Black \| at the J1 end of W1$/m);
    expect(splices).toContain('Slide a piece of heat-shrink onto one wire of each splice');
    // the breakout passes every wire through uncut: it is not a splice and gets no table
    expect(html).not.toContain('data-breakout=');
    const finish = section(sheet, 'Finish');
    expect(finish).toContain('Dress the loom over each run from end to end: W1 trunk, W3 supply lead, W2 data run, W1 supply run.');
    expect(finish).toMatch(/Centre the heat-shrink sleeve .* over the breakout \(branch point\), lapping the loom ends, and shrink it\./);
    expect(finish).toContain('Label P1 end: set it 40 mm from the source end of W1 and shrink it; then slide its clear cover over it and shrink that.');
  });

  it('tests continuity and isolation, with no picture and sound check on a harness that carries neither', () => {
    const test = section(sheet, 'Test');
    expect(test).toMatch(/^7 \| Test\ncontinuity, isolation$/m);
    expect(test).toMatch(/^power \| J1 1 \| J2 1; J4 1 \| /m);
    expect(test).toContain('Isolation');
    expect(sheet).not.toContain('Picture and sound');
    expect(sheet).not.toContain('Functional check');
    expect(carriesPictureOrSound(deriveTestSpec(design, db))).toBe(false);
  });
});

describe('what slides on, and in what order', () => {
  const { design, db } = fixture();
  const bench = deriveBench(design, db);
  const names = sheetNames(design, db);

  it('puts the breakout sleeve on first, then the loom, then each tube label and its cover', () => {
    const slide = deriveSlideOn(design, db, bench, deriveHarnessLabels(design, db), names);
    expect(slide.unplaced).toEqual([]);
    expect(slide.ends.map((end) => [end.segment, end.end, end.parts, end.items.map((item) => item.kind)])).toEqual([
      ['w1', 'a', ['j1'], ['breakout-sleeve', 'covering', 'label', 'cover']],
      ['w4', 'b', ['j4'], ['covering']],
      ['w3', 'b', ['j3'], ['covering']],
      ['w2', 'b', ['j2'], ['covering']],
    ]);
  });

  it('orders two labels on one run by where each comes to rest, farthest first', () => {
    const two = structuredClone(design);
    two.labels = [
      { id: 'near', at: { segment: 'w1', end: 'a', offsetMm: 40 }, friendly: 'Near' },
      { id: 'far', at: { segment: 'w1', end: 'a', offsetMm: 300 }, friendly: 'Far', cover: true },
    ];
    const slide = deriveSlideOn(two, db, deriveBench(two, db), deriveHarnessLabels(two, db), sheetNames(two, db));
    expect(slide.ends[0]?.items.map((item) => item.what)).toEqual([expect.stringContaining('Heat-shrink sleeve'), 'Loom', 'Label Far', 'Far cover', 'Label Near']);
  });

  it('slides a label on from the far end when the end it is measured from is not free', () => {
    const lead = structuredClone(design);
    // the lead's source end is a splice, not a part: the label goes on from the plug
    lead.labels = [{ id: 'on-lead', at: { segment: 'w4', end: 'a', offsetMm: 30 }, friendly: 'Lead' }];
    const slide = deriveSlideOn(lead, db, deriveBench(lead, db), deriveHarnessLabels(lead, db), sheetNames(lead, db));
    const end = slide.ends.find((e) => e.segment === 'w4');
    expect(end?.end).toBe('b');
    expect(end?.items.map((item) => [item.kind, item.restMm])).toEqual([
      ['covering', undefined],
      ['label', 160],
    ]);
  });
});

describe('the splices of a design', () => {
  it('are its wire-to-wire joints, and a tap of two leads onto one wire is one splice', () => {
    const { design } = fixture();
    expect(deriveSplices(design).map((s) => [s.members.map((m) => `${m.instance}.${m.terminal}.${m.end}`), s.notes])).toEqual([
      [['w4.red.a', 'w1.red.a'], ['spliced under the label sleeve']],
      [['w4.black.a', 'w1.black.a'], []],
    ]);
    const tapped = structuredClone(design);
    tapped.joints.push({ a: { instance: 'w3', terminal: 'white', end: 'a' }, b: { instance: 'w1', terminal: 'red', end: 'a' } });
    expect(deriveSplices(tapped)[0]?.members).toHaveLength(3);
    expect(deriveSplices(tapped)).toHaveLength(2);
  });

  it('are none on a design with no wire-to-wire joint, and the stage is left out', () => {
    const design = loadDesign('de9-crossover');
    expect(deriveSplices(design)).toEqual([]);
    expect(stagesOf(renderBuildSheet(design, loadDb(), HAND_BUILT))).toEqual(['Kit', 'Cut', 'Crimp and insert', 'Finish', 'Test']);
  });
});

describe('the functional check', () => {
  it('is Picture and sound only on a design whose vocabulary says it carries video or audio', () => {
    const { design, db } = fixture();
    // a synthetic signal of kind audio, read from the part's role: the kind is the vocabulary's to say
    const signals = db.vocab!['signals']!;
    const withAudio: Db = {
      ...db,
      vocab: { ...db.vocab, signals: { ...signals, entries: [...signals.entries, { id: 'line-out', label: 'Line out', kind: 'audio', src: 'synthetic example' } as never] } },
    };
    const audio = structuredClone(design);
    audio.instances.connectors.find((c) => c.id === 'j3')!.role = 'Line out';
    expect(carriesPictureOrSound(deriveTestSpec(audio, withAudio))).toBe(true);
    const sheet = text(renderBuildSheet(audio, withAudio, HAND_BUILT));
    expect(section(sheet, 'Test')).toMatch(/^7 \| Test\ncontinuity, isolation, picture and sound$/m);
    expect(section(sheet, 'Test')).toMatch(/^Picture and sound$/m);
    // the same design read through a vocabulary with no such signal carries neither
    expect(carriesPictureOrSound(deriveTestSpec(audio, db))).toBe(false);
    expect(text(renderBuildSheet(audio, db, HAND_BUILT))).not.toContain('Picture and sound');
  });
});

describe('a provider of bench steps in the hand-built profile', () => {
  it('keeps its prep, end, assembly, solder and qa steps, each in the stage it belongs to', () => {
    const { design, db } = fixture();
    const off = registerBenchSteps({
      prep: () => [{ text: 'Strip per SHOP-WI-7.', src: 'shop work instruction 7' }],
      end: () => [{ text: 'Dress per SHOP-WI-8.', src: 'shop work instruction 8' }],
      assembly: () => [{ text: 'Close per SHOP-WI-10.', src: 'shop work instruction 10' }],
      solder: { text: 'Solder per SHOP-WI-9.', src: 'shop work instruction 9' },
      qa: [{ text: 'Final check per SHOP-WI-11.', src: 'shop work instruction 11' }],
    });
    try {
      const sheet = text(renderBuildSheet(design, db, HAND_BUILT));
      expect(section(sheet, 'Cut')).toContain('Strip per SHOP-WI-7.');
      expect(section(sheet, 'Crimp and insert')).toContain('Dress per SHOP-WI-8.');
      expect(section(sheet, 'Splices')).toContain('Solder per SHOP-WI-9.');
      expect(section(sheet, 'Finish')).toContain('Close per SHOP-WI-10.');
      const test = section(sheet, 'Test');
      expect(test).toMatch(/^7 \| Test\ncontinuity, isolation, functional check$/m);
      expect(test).toMatch(/^Functional check$/m);
      expect(test).toContain('Final check per SHOP-WI-11.');
      expect(test).not.toContain('Picture and sound');
    } finally {
      off();
    }
    expect(text(renderBuildSheet(design, db, HAND_BUILT))).not.toContain('SHOP-WI');
  });
});

describe('the hand-built profile on the starter designs', () => {
  it('prints every one, the kit first and the test last, with each connector once', () => {
    for (const id of ['dc-led-lead', 'dc-pigtail-lead', 'dc-y-from-leads', 'dc-y-splitter', 'de9-crossover', 'de9-terminal-board']) {
      const html = renderBuildSheet(loadDesign(id), loadDb(), HAND_BUILT);
      const stages = stagesOf(html);
      expect(stages[0], id).toBe('Kit');
      expect(stages.at(-1), id).toBe('Test');
      const blocks = [...html.matchAll(/class="cs-conn" data-instance="([^"]+)"/g)].map((m) => m[1]);
      expect(new Set(blocks).size, id).toBe(blocks.length);
    }
  });
});
