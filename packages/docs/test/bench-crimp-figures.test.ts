/**
 * The landing figure of a crimp housing on the bench build sheet (`fixtures/crimp-harness.ts`):
 * the caption says which side the face is seen from. A solder-cup connector keeps the caption
 * it had.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import { describe, expect, it } from 'vitest';

import { registerDrawingArt, renderBuildSheet, type FaceArt } from '../src/index.ts';
import { crimpHarness } from './fixtures/crimp-harness.ts';
import { SYNTHETIC_2X3_FACE } from './fixtures/crimp-housing-face.ts';

const { db, design } = crimpHarness();

/** the sheet with a traced face registered for the 2 x 3 housing */
function withFace(face: FaceArt): string {
  const off = registerDrawingArt({ faces: { 'synthetic-crimp-2x3': face } });
  try {
    return renderBuildSheet(design, db, { depictions: false });
  } finally {
    off();
  }
}

/** one connector's landing figure, by a word of its label */
function landingFigure(html: string, label: string): string {
  const figure = [...html.matchAll(/<svg[^>]*class="cs-svg cs-bench-fig"[^>]*aria-label="([^"]*): landings".*?<\/svg>/gs)].find((m) => m[1]!.includes(label));
  if (figure === undefined) throw new Error(`no landing figure for ${label}`);
  return figure[0];
}

describe('the landing figure caption', () => {
  it("is the face's own subtitle when its art sets one", () => {
    expect(landingFigure(withFace(SYNTHETIC_2X3_FACE), '2 x 3')).toContain('>Wire Side</text>');
    expect(landingFigure(withFace({ ...SYNTHETIC_2X3_FACE, subtitle: 'Rear, latch up' }), '2 x 3')).toContain('>Rear, latch up</text>');
  });

  it('is the wire side for a crimp housing whose face sets none', () => {
    const { subtitle: _subtitle, ...bare } = SYNTHETIC_2X3_FACE;
    expect(landingFigure(withFace(bare), '2 x 3')).toContain('>Wire side</text>');
    const plain = renderBuildSheet(design, db, { depictions: false });
    expect(landingFigure(plain, '2 x 3')).toContain('>Wire side</text>');
    expect(plain).not.toContain('>Solder side</text>');
  });

  it('stays the solder side for a solder-cup connector', () => {
    const soldered = renderBuildSheet(loadDesign('de9-crossover'), loadDb(), { depictions: false });
    expect(soldered).toContain('>Solder side</text>');
    expect(soldered).not.toContain('>Wire side</text>');
  });
});
