/**
 * The bundled example designs write a connector's common pins as pin bonds,
 * not as chains of same-connector joints. The examples that were converted
 * (`bondsFromJoints`) keep their nets exactly: the joints they had are listed
 * here, put back in place of the bonds, and the nets compared.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { bondsFromJoints, deriveNets, validateDesign, type CableDesign, type Db, type Joint } from '@wirehub/model';

import { createCatalog, dataPath, fsCatalogSource, layeredCatalogSource } from '../src/index.ts';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

function catalogFor(pack: string | undefined) {
  const starter = fsCatalogSource(dataPath(''), 'starter');
  return createCatalog(pack === undefined ? starter : layeredCatalogSource([starter, fsCatalogSource(join(ROOT, pack), 'pack')]));
}

const j = (instance: string, a: string, b: string): Joint => ({ a: { instance, terminal: a }, b: { instance, terminal: b } });

/** The same-connector joints each example had before it was converted. */
const CONVERTED: { pack?: string; id: string; joints: Joint[] }[] = [
  {
    id: 'de9-crossover',
    joints: [j('j1', '7', '8'), j('j1', '4', '6'), j('j1', '4', '1'), j('j2', '7', '8'), j('j2', '4', '6'), j('j2', '4', '1')],
  },
  {
    pack: 'modules/pc-serial/pack',
    id: 'db9-null-modem',
    joints: [j('j1', '7', '8'), j('j1', '4', '6'), j('j1', '4', '1'), j('j2', '7', '8'), j('j2', '4', '6'), j('j2', '4', '1')],
  },
  { pack: 'modules/av-video/pack', id: 'vga-monitor-cable', joints: [j('j1', '10', '5'), j('j2', '10', '5')] },
];

const netlist = (design: CableDesign, db: Db): string[] =>
  deriveNets(design, db)
    .map((net) => net.terminals.map((t) => t.key).sort().join(' '))
    .sort();

/** The design as it was: no bonds, the old joints back. */
function asJoints(design: CableDesign, joints: Joint[]): CableDesign {
  return {
    ...design,
    schemaVersion: 4,
    instances: { ...design.instances, connectors: design.instances.connectors.map(({ bonds: _b, ...c }) => c) },
    joints: [...design.joints, ...joints],
  };
}

describe('bundled examples use pin bonds', () => {
  const packs = [undefined, ...readdirSync(join(ROOT, 'modules')).map((m) => `modules/${m}/pack`)].filter((p) => {
    try {
      return p === undefined || readdirSync(join(ROOT, p, 'designs')).length > 0;
    } catch {
      return false;
    }
  });

  it('no bundled design keeps a same-connector joint between two pins', () => {
    const found: string[] = [];
    for (const pack of packs) {
      const catalog = catalogFor(pack);
      for (const id of catalog.listDesignIds()) {
        const design = catalog.loadDesign(id);
        const connectors = new Set(design.instances.connectors.map((c) => c.id));
        for (const joint of design.joints) {
          if (joint.a.instance === joint.b.instance && connectors.has(joint.a.instance) && joint.through === undefined) {
            found.push(`${id}: ${joint.a.instance}:${joint.a.terminal} -- ${joint.b.terminal}`);
          }
        }
      }
    }
    expect(found).toEqual([]);
  });

  for (const example of CONVERTED) {
    describe(example.id, () => {
      const catalog = catalogFor(example.pack);
      const db = catalog.loadDb();
      const design = catalog.loadDesign(example.id);
      const legacy = asJoints(design, example.joints);

      it('has the same nets as the joints it replaced', () => {
        expect(netlist(design, db)).toEqual(netlist(legacy, db));
      });

      it('holds exactly the bonds bondsFromJoints makes, each with a one-sentence note', () => {
        const converted = bondsFromJoints(legacy, db).design;
        const shape = (d: CableDesign) => d.instances.connectors.map((c) => (c.bonds ?? []).map(({ pins, label }) => ({ pins, label })));
        expect(shape(design)).toEqual(shape(converted));
        for (const c of design.instances.connectors) {
          for (const bond of c.bonds ?? []) expect(bond.note).toMatch(/^[A-Z][^·]*\.$/);
        }
        expect(design.schemaVersion).toBe(6);
        expect(validateDesign(design, db).filter((i) => i.severity === 'error' || i.code.startsWith('bond'))).toEqual([]);
      });
    });
  }
});
