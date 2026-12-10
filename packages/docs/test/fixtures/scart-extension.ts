/**
 * A synthetic SCART female → SCART male extension for drawing-sheet tests: six 75 Ω mini-coax
 * and two plain cores under an overall foil with a drain, the female end soldered straight to
 * its contacts, the male end through a small solder board (cable pads R G B S LA RA V GND, the
 * board's own SCART footprint carrying the plug). The S pad reaches pin 20 through a series part
 * and ground through a 75 Ω termination — the shape of net that used to drag every ground pin
 * into the sync row. Built over the starter catalog and the av-video pack; nothing here is a real
 * product.
 */

import { fileURLToPath } from 'node:url';

import { createCatalog, dataPath, fsCatalogSource, layeredCatalogSource } from '@wirehub/catalog';
import { registerConnectorArt } from '@wirehub/layout';
import { findConnector, type CableDesign, type ConnectorDefinition, type Db, type Element, type Joint, type PcbaDefinition, type WireDefinition } from '@wirehub/model';
import { readFileSync } from 'node:fs';

const PACK = fileURLToPath(new URL('../../../../modules/av-video/pack/', import.meta.url));

/** The av-video pack's SCART drawing, registered as the studio registers module art. */
export function registerScartArt(): () => void {
  const record = JSON.parse(readFileSync(`${PACK}art/connectors/scart-21.json`, 'utf8'));
  return registerConnectorArt([record]);
}

const coax = (color: string): Element => ({
  kind: 'group',
  id: `core-${color}`,
  label: `Coax (${color})`,
  role: 'coax',
  children: [
    { kind: 'conductor', id: 'center', color, material: 'tinned-copper', areaMm2: 0.08, odMm: 0.32 },
    { kind: 'insulation', id: 'dielectric', label: 'Dielectric', material: 'fm-pe', odMm: 1.3 },
    { kind: 'shield', id: 'shield', construction: 'spiral', material: 'tinned-copper', odMm: 1.6 },
    { kind: 'insulation', id: 'sheath', material: 'pvc', odMm: 2, color },
  ],
} as Element);

const COAX = ['red', 'green', 'blue', 'yellow', 'white', 'black'] as const;
const PLAIN = ['brown', 'purple'] as const;

export const SCART_STOCK: WireDefinition = {
  id: 'synthetic-6coax-2core',
  label: 'Synthetic 6 × 75 Ω mini-coax + 2 cores',
  partNumber: 'WIR-09001',
  odMm: 8,
  jacketMarking: { text: 'EXAMPLE CABLE CO', method: 'pressed', spacingMm: 305 },
  layOrder: { arrangement: '6-around-1', direction: 'ccw', ring: COAX.map((c) => `core-${c}`), center: 'brown', inner: ['purple'], src: 'synthetic example' },
  structure: {
    kind: 'group',
    id: 'synthetic-6coax-2core',
    label: 'Cable',
    role: 'cable',
    children: [
      ...COAX.map(coax),
      ...PLAIN.map((color) => ({ kind: 'conductor', id: color, label: `Core (${color})`, color, material: 'tinned-copper', areaMm2: 0.08, insulatedOdMm: 1 }) as Element),
      { kind: 'shield', id: 'foil', label: 'Overall foil', construction: 'foil', material: 'aluminium-foil', odMm: 7.2 },
      { kind: 'conductor', id: 'drain', label: 'Drain', bare: true, material: 'tinned-copper', areaMm2: 0.2, odMm: 0.5 },
      { kind: 'insulation', id: 'jacket', label: 'Jacket', material: 'pvc', odMm: 8, color: 'black' },
    ],
  } as WireDefinition['structure'],
  src: 'synthetic example',
};

/** colour → [P1 pin, board pad, P2 pin]; null pad = not landed */
const ROUTE: Readonly<Record<string, [string, string | null, string]>> = {
  red: ['15', 'R', '15'],
  green: ['11', 'G', '11'],
  blue: ['7', 'B', '7'],
  yellow: ['20', 'S', '20'],
  white: ['6', 'LA', '6'],
  black: ['2', 'RA', '2'],
  brown: ['8', 'V', '8'],
};
/** each coax screen's ground pin at the socket end */
const SCREEN: Readonly<Record<string, string>> = { red: '13', green: '9', blue: '5', yellow: '17', white: '4', black: '4' };

const BOARD: PcbaDefinition = {
  id: 'synthetic-scart-board',
  label: 'Synthetic SCART solder board',
  partNumber: 'PCA-09001',
  revision: 'Rev1',
  build: 'terminated',
  terminals: ['R', 'G', 'B', 'S', 'LA', 'RA', 'V', 'GND'].map((id) => ({ id, label: `${id} pad` })),
  integratedConnectors: [{ connectorDefId: 'scart-male', terminalPrefix: 'scart' }],
  internalLinks: [
    { from: 'R', to: 'scart.15' },
    { from: 'G', to: 'scart.11' },
    { from: 'B', to: 'scart.7' },
    { from: 'S', to: 'scart.20', via: 'R1 0 Ω', elements: [{ text: 'R1 0 Ω', kind: 'resistor', designator: 'R1', value: '0 Ω', ohms: 0 }] },
    { from: 'S', to: 'GND', via: 'R2 75 Ω', elements: [{ text: 'R2 75 Ω', kind: 'resistor', designator: 'R2', value: '75 Ω', ohms: 75 }] },
    { from: 'LA', to: 'scart.6' },
    { from: 'RA', to: 'scart.2' },
    { from: 'V', to: 'scart.8' },
    ...['4', '5', '9', '13', '14', '17', '18', '21'].map((pin) => ({ from: 'GND', to: `scart.${pin}` })),
  ],
  src: 'synthetic example',
} as PcbaDefinition;

export function scartExtension(): { db: Db; design: CableDesign } {
  const base = createCatalog(layeredCatalogSource([fsCatalogSource(dataPath(''), 'starter'), fsCatalogSource(PACK, 'av-video')])).loadDb();
  const male = findConnector(base, 'scart-male')!;
  const female: ConnectorDefinition = { ...male, id: 'scart-female', label: 'SCART female socket, EN 50049 pinout', gender: 'female', body: 'scart-21-female' };
  const maleBody = base.bodies?.find((b) => b.id === 'scart-21-male');
  const db: Db = {
    ...base,
    connectors: [...base.connectors, female],
    ...(maleBody === undefined ? {} : { bodies: [...(base.bodies ?? []), { ...maleBody, id: 'scart-21-female', label: 'SCART 21-pin female (cable socket)', gender: 'female' }] }),
    wires: [...base.wires, SCART_STOCK],
    pcbas: [...base.pcbas, BOARD],
  };
  const joints: Joint[] = [];
  const join = (a: Joint['a'], b: Joint['b']): void => void joints.push({ a, b });
  for (const [color, [p1, pad]] of Object.entries(ROUTE)) {
    const path = (COAX as readonly string[]).includes(color) ? `core-${color}.center` : color;
    join({ instance: 'p1', terminal: p1 }, { instance: 'w1', terminal: path, end: 'a' });
    if (pad !== null) join({ instance: 'w1', terminal: path, end: 'b' }, { instance: 'u2', terminal: pad });
  }
  for (const color of COAX) {
    join({ instance: 'p1', terminal: SCREEN[color]! }, { instance: 'w1', terminal: `core-${color}.shield`, end: 'a' });
    join({ instance: 'w1', terminal: `core-${color}.shield`, end: 'b' }, { instance: 'u2', terminal: 'GND' });
  }
  // the plug is drawn as its own instance on the board's own footprint (the board arrives with it fitted)
  for (let pin = 1; pin <= 21; pin += 1) join({ instance: 'p2', terminal: String(pin) }, { instance: 'u2', terminal: `scart.${pin}` });
  const design = {
    schemaVersion: 4,
    id: 'synthetic-scart-extension',
    label: 'SCART Female to Male Extension, 75 ohm Coaxial',
    productRef: 'CBL-09001',
    instances: {
      connectors: [
        { id: 'p1', def: 'scart-female' },
        { id: 'p2', def: 'scart-male' },
      ],
      segments: [{ id: 'w1', def: SCART_STOCK.id, lengthMm: 1830 }],
      components: [],
      pcbas: [{ id: 'u2', def: BOARD.id }],
    },
    joints,
  } as unknown as CableDesign;
  return { db, design };
}
