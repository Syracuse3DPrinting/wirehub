/**
 * The data boundary of the mold spelling (`docs/document-manifest.md`, "Mold, not mould"): what was
 * stored and sent as `mould` still loads, `mold` input is stored under the stored names, and the
 * documents of a revision released before keep their words.
 */

import { spell, upgradeDesignSchema, validateDesign, withMouldSpelling, type CableDesign } from '@wirehub/model';
import { createCatalog, fsCatalogSource, dataPath } from '@wirehub/catalog';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { readManifest } from '../server/cad-publish.ts';

const stored = JSON.parse(readFileSync(dataPath('designs/dc-y-splitter.json'), 'utf8')) as CableDesign;

describe('mold spelling', () => {
  it('reads old stored designs and both spellings of design and CAD publish input', () => {
    // a stored design names its breakout's mold `mould`: it loads as it is, and validates
    expect(stored.instances.breakouts?.[0]?.mould).toBe('m1');
    expect(upgradeDesignSchema(stored).design).toBe(stored);
    const db = createCatalog(fsCatalogSource(dataPath(''), 'starter')).loadDb();
    expect(validateDesign(stored, db).filter((i) => i.severity === 'error')).toEqual([]);
    // the same design sent with `mold` is stored as `mould`
    const { mould, ...rest } = stored.instances.breakouts![0]!;
    const sent = { ...stored, instances: { ...stored.instances, breakouts: [{ ...rest, mold: mould }] } };
    const breakout = upgradeDesignSchema(sent).design.instances.breakouts![0]! as unknown as Record<string, unknown>;
    expect(breakout['mould']).toBe('m1');
    expect(breakout['mold']).toBeUndefined();

    // a CAD publish written before: kind mould and a mould block, answered with the kind it sent
    const base = { schema: 'wirehub.cad-publish/1', source: { system: 'cad', project: 'p', revision: 'r1' } };
    const old = readManifest({ ...base, items: [{ key: 'k', kind: 'mould', label: 'Y outer', mould: { body: 'outer' }, files: [] }] });
    const now = readManifest({ ...base, items: [{ key: 'k', kind: 'mold', label: 'Y outer', mold: { body: 'outer' }, files: [] }] });
    expect(old).toMatchObject({ ok: true, manifest: { items: [{ kind: 'mold', sentKind: 'mould', mold: { body: 'outer' } }] } });
    expect(now).toMatchObject({ ok: true, manifest: { items: [{ kind: 'mold', mold: { body: 'outer' } }] } });

    // a revision released before keeps the renderers' words, never the data's
    expect(withMouldSpelling(true, () => spell`terminated in the mold on ${'mold-1'}`)).toBe('terminated in the mould on mold-1');
    expect(spell`terminated in the mold on ${'mold-1'}`).toBe('terminated in the mold on mold-1');
  });
});
