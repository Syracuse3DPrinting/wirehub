/**
 * The synthetic SCART extension (`scart-extension.ts`) with a second, separate run: a 2-core
 * screened audio lead `w2` from the socket's audio-out pins (1 right, 3 left, 4 audio ground) to a
 * 3.5 mm TRS plug `p3`. None of the trunk's cores reach it, so the sheet has to draw the lead and
 * its plug, and list its conductors, from the lead itself. A synthetic side-view TRS plug stands in
 * for the plug art a hub registers. Nothing here is a real product.
 */

import { fileURLToPath } from 'node:url';

import { createCatalog, fsCatalogSource } from '@wirehub/catalog';
import type { CableDesign, ConnectorDefinition, Db, WireDefinition } from '@wirehub/model';

import type { FaceArt } from '../../src/index.ts';
import { scartExtension } from './scart-extension.ts';

const PRO_AUDIO = fileURLToPath(new URL('../../../../modules/pro-audio/pack/', import.meta.url));

export const AUDIO_STOCK: WireDefinition = {
  id: 'synthetic-2core-audio',
  label: 'Synthetic 2-core screened audio, 28 AWG',
  odMm: 3.5,
  structure: {
    kind: 'group',
    id: 'synthetic-2core-audio',
    label: 'Cable',
    role: 'cable',
    children: [
      { kind: 'conductor', id: 'red', label: 'Core (red)', color: 'red', material: 'tinned-copper', areaMm2: 0.08, insulatedOdMm: 1 },
      { kind: 'conductor', id: 'white', label: 'Core (white)', color: 'white', material: 'tinned-copper', areaMm2: 0.08, insulatedOdMm: 1 },
      { kind: 'shield', id: 'screen', label: 'Overall spiral screen', construction: 'spiral', material: 'tinned-copper', odMm: 2.8 },
      { kind: 'insulation', id: 'jacket', label: 'Jacket', material: 'pvc', odMm: 3.5, color: 'black' },
    ],
  } as WireDefinition['structure'],
  src: 'synthetic example',
};

/**
 * A plain side view of a 3.5 mm TRS plug (tip left, lead leaving right), drawn here for the test:
 * the three contacts are pin-tagged so they take their conductor's colour.
 */
export const SYNTHETIC_TRS_PLUG: FaceArt = {
  material: 'Male 3.5 MM TRS',
  width: 120,
  height: 24,
  art: [
    { d: 'M40 2H112V22H40Z', fill: null, stroke: '#000', width: 1 },
    { d: 'M2 9H12V15H2Z', fill: '#fff', stroke: '#000', width: 0.8, pin: 'tip' },
    { d: 'M14 9H24V15H14Z', fill: '#fff', stroke: '#000', width: 0.8, pin: 'ring' },
    { d: 'M26 8H40V16H26Z', fill: '#fff', stroke: '#000', width: 0.8, pin: 'sleeve' },
    { d: 'M112 5H120V19H112Z', fill: null, stroke: '#000', width: 1 },
  ],
  pins: [],
  labels: [
    { text: 'T', x: 7, y: 0 },
    { text: 'R', x: 19, y: 0 },
    { text: 'S', x: 33, y: 0 },
  ],
  src: 'synthetic example',
  plug: { tip: 'left', lead: { x: 120, y: 12, dir: 'right' } },
};

export function scartAudioLead(): { db: Db; design: CableDesign } {
  const { db, design } = scartExtension();
  const pro = createCatalog(fsCatalogSource(PRO_AUDIO, 'pro-audio')).loadDb();
  const trs = pro.connectors.find((c) => c.id === 'trs-3-5mm-male') as ConnectorDefinition;
  const withLead: Db = {
    ...db,
    connectors: [...db.connectors, trs],
    bodies: [...(db.bodies ?? []), ...(pro.bodies ?? []).filter((b) => b.id === trs.body)],
    interfaces: [...(db.interfaces ?? []), ...(pro.interfaces ?? []).filter((i) => i.id === trs.interface)],
    wires: [...db.wires, AUDIO_STOCK],
  };
  const joints = [
    ...design.joints,
    { a: { instance: 'p1', terminal: '1' }, b: { instance: 'w2', terminal: 'red', end: 'a' } },
    { a: { instance: 'p1', terminal: '3' }, b: { instance: 'w2', terminal: 'white', end: 'a' } },
    { a: { instance: 'p1', terminal: '4' }, b: { instance: 'w2', terminal: 'screen', end: 'a' } },
    { a: { instance: 'w2', terminal: 'white', end: 'b' }, b: { instance: 'p3', terminal: 'tip' } },
    { a: { instance: 'w2', terminal: 'red', end: 'b' }, b: { instance: 'p3', terminal: 'ring' } },
    { a: { instance: 'w2', terminal: 'screen', end: 'b' }, b: { instance: 'p3', terminal: 'sleeve' } },
  ];
  return {
    db: withLead,
    design: {
      ...design,
      id: 'synthetic-scart-extension-audio',
      label: 'SCART Female to Male Extension with 3.5 mm Audio Lead',
      instances: {
        ...design.instances,
        connectors: [...design.instances.connectors, { id: 'p3', def: trs.id }],
        segments: [...design.instances.segments, { id: 'w2', def: AUDIO_STOCK.id, lengthMm: 500 }],
      },
      joints,
    } as CableDesign,
  };
}
