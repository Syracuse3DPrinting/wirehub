import { describe, expect, it } from 'vitest';

import { correctionLabel, pinnedKey, regroupRecords, revisionLockReasons, samePinnedItems, type RevisedRecord } from '../src/index.ts';

// synthetic example boards: two revisions × three builds, one development revision, one retired
const records: RevisedRecord[] = [
  { id: 'pca-00009-rev1', partNumber: 'PCA-00009', revision: 'Rev1', build: 'as built', status: 'retired' },
  ...['', '-lite', '-full'].flatMap((v) => [
    { id: `pca-00009-rev2${v}`, partNumber: 'PCA-00009', revision: 'Rev2', build: `build${v}` },
    { id: `pca-00009-rev10${v}`, partNumber: 'PCA-00009', revision: 'Rev10', build: `build${v}`, status: 'development' },
  ]),
  { id: 'loose-board', partNumber: '', revision: 'Rev1' },
];
const at = '2026-01-01T00:00:00.000Z';

describe('board regroup', () => {
  it('keeps every record slug as exactly one placement key, in revision order, released only as the mapping says', () => {
    const r = regroupRecords({ list: 'pcbas', records, mapping: { format: 'wirehub/release-mapping@1', source: 'test', items: [{ partNumber: 'pca-00009', released: ['Rev 10'] }] }, at, by: 'test' });
    expect(r.ungrouped).toEqual(['loose-board']);
    const keys = r.file.items.flatMap((i) => i.revisions.flatMap((x) => x.variants.map((v) => v.key))).sort();
    expect(keys).toEqual(records.filter((x) => x.partNumber !== '').map((x) => x.id).sort());
    const item = r.file.items[0]!;
    expect(item.revisions.map((x) => x.sourceLabel)).toEqual(['Rev1', 'Rev2', 'Rev10']);
    expect(item.revisions.map((x) => x.release !== undefined)).toEqual([false, false, true]);
    expect(item.revisions[0]!.standing).toBe('obsolete');
    expect(pinnedKey(r.file, 'pca-00009-rev2-lite')?.variant.id).toBe('lite');
    expect(pinnedKey(r.file, 'pca-00009-rev2')?.variant.id).toBe('default');
    // a re-run over the same input changes nothing
    const again = regroupRecords({ list: 'pcbas', records, mapping: { format: 'wirehub/release-mapping@1', source: 'test', items: [{ partNumber: 'PCA-00009', released: ['Rev10'] }] }, previous: r.file, at: '2026-02-01T00:00:00.000Z', by: 'other' });
    expect(samePinnedItems(r.file, again.file)).toBe(true);
  });

  it('without a mapping proposes releases from status, never silently', () => {
    const r = regroupRecords({ list: 'pcbas', records, at, by: 'test' });
    expect(r.file.items[0]!.revisions.map((x) => x.release?.basis)).toEqual(['proposal', 'proposal', undefined]);
    expect(r.problems.some((p) => p.code === 'proposal')).toBe(true);
  });

  it('locks a revision in use and names its correction', () => {
    const r = regroupRecords({ list: 'pcbas', records, at, by: 'test' }).file.items[0]!.revisions[2]!;
    expect(revisionLockReasons(r, { releasedDesignVersions: [], stock: [] })).toEqual([]);
    expect(revisionLockReasons({ ...r, fabricated: { at, by: 'x' } }, { releasedDesignVersions: [], stock: [] })).toEqual(['sent for fabrication']);
    expect(correctionLabel('Rev6', ['Rev6', 'Rev6.1', 'Rev7'])).toBe('Rev6.2');
    expect(correctionLabel('Rev6.2', ['Rev6', 'Rev6.1', 'Rev6.2'])).toBe('Rev6.3');
  });
});
