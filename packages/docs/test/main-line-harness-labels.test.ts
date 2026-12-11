/**
 * Harness labels on a cable whose main line runs through a breakout: the assembly view flags a
 * label on the trunk, on the piece past the breakout and on the branch that hangs from it.
 */

import { loadDb } from '@wirehub/catalog';
import { withHarnessLabels, type HarnessLabel } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { MAIN_LINE, mainLineDesign } from '../../model/test/fixtures/main-line.ts';
import { deriveDrawing, drawingSheetsSvg } from '../src/index.ts';

const db = loadDb();
const on = (id: string, segment: string, friendly: string): HarnessLabel => ({ id, at: { segment, end: 'a', offsetMm: 40 }, friendly });
const sheet = (labels: HarnessLabel[]): string => drawingSheetsSvg(withHarnessLabels(mainLineDesign(), labels), db).join('');

/** Where a label's flag is drawn, and where its caption is. */
function flag(svg: string, id: string, caption: string): { x: number; y: number; captionY: number } {
  const at = new RegExp(`data-label="${id}" transform="translate\\(([\\d.-]+) ([\\d.-]+)\\)`).exec(svg);
  const text = new RegExp(`<text[^>]* y="([\\d.-]+)"[^>]*>${caption}<`).exec(svg);
  if (at === null || text === null) throw new Error(`no flag or caption for ${id}`);
  return { x: Number(at[1]), y: Number(at[2]), captionY: Number(text[1]) };
}

describe('harness labels along a main line', () => {
  it('each run of the line and the branch off it carries its flag', () => {
    const labels = [on('trunk', MAIN_LINE.trunk, 'TRUNK END'), on('far', MAIN_LINE.continuing, 'FAR PIECE'), on('branch', MAIN_LINE.branch, 'BRANCH LEG')];
    expect(deriveDrawing(withHarnessLabels(mainLineDesign(), labels), db).labels?.map((label) => label.segment)).toEqual([MAIN_LINE.trunk, MAIN_LINE.continuing, MAIN_LINE.branch]);
    const svg = sheet(labels);
    expect((svg.match(/class="ra-assembly-label"/g) ?? []).length).toBe(3);
    const [trunk, far, branch] = [flag(svg, 'trunk', 'TRUNK END'), flag(svg, 'far', 'FAR PIECE'), flag(svg, 'branch', 'BRANCH LEG')];
    // the line reads left to right on one level, the piece past the breakout after the trunk
    expect(far.y).toBe(trunk.y);
    expect(far.x).toBeGreaterThan(trunk.x);
    // the branch hangs under the line, from the breakout on
    expect(branch.y).toBeGreaterThan(trunk.y);
    expect(branch.x).toBeGreaterThan(trunk.x);
  });

  it("a branch's caption is under its flag, clear of the cable over it", () => {
    const svg = sheet([on('trunk', MAIN_LINE.trunk, 'TRUNK END'), on('branch', MAIN_LINE.branch, 'BRANCH LEG')]);
    const [trunk, branch] = [flag(svg, 'trunk', 'TRUNK END'), flag(svg, 'branch', 'BRANCH LEG')];
    expect(trunk.captionY).toBeLessThan(trunk.y);
    expect(branch.captionY).toBeGreaterThan(branch.y);
  });
});
