import { describe, expect, it } from 'vitest';

import { artDowngrade, artRank } from '../src/adopt/art-tier.ts';

const from = (art: string | undefined | null) => ({ name: 'BRD-1 Rev1', art });
const to = (art: string | undefined | null) => ({ name: 'BRD-1 Rev2', art });

describe('adopt: board art tier', () => {
  it('ranks Gerber art above a KiCad preview above no art', () => {
    expect(artRank('gerber')).toBeGreaterThan(artRank('kicad'));
    expect(artRank('kicad')).toBeGreaterThan(artRank(undefined));
  });

  it('warns when the newer revision only has a KiCad preview, naming the fix', () => {
    const warning = artDowngrade(from('gerber'), to('kicad'));
    expect(warning).toContain('BRD-1 Rev2 has a KiCad preview');
    expect(warning).toContain('BRD-1 Rev1 has Gerber art');
    expect(warning).toContain('Use generated Gerbers as art');
  });

  it('warns when the newer revision has no art at all', () => {
    expect(artDowngrade(from('kicad'), to(undefined))).toContain('BRD-1 Rev2 has no board art');
  });

  it('stays quiet when the art is as good or better, or still loading', () => {
    expect(artDowngrade(from('gerber'), to('gerber'))).toBeUndefined();
    expect(artDowngrade(from('kicad'), to('gerber'))).toBeUndefined();
    expect(artDowngrade(from(undefined), to(undefined))).toBeUndefined();
    expect(artDowngrade(from('gerber'), to(null))).toBeUndefined();
    expect(artDowngrade(from(null), to('kicad'))).toBeUndefined();
  });
});
