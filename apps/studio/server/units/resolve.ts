/**
 * Built units from the inventory's design batches: each good unit of a batch, `<batch id>.<n>`.
 * Kept free of the router so the firmware commissioning record can link to a unit.
 */

import { UNIT_ID, type BuiltUnit } from '../../src/units.ts';
import type { InventoryStore } from '../inventory/store.ts';
import type { Batch } from '../inventory/types.ts';

export type UnitRow = Omit<BuiltUnit, 'latest' | 'tests'>;

const MAX_UNITS = 5000;

/** Every good unit of these design batches, in batch order (newest first) then place. */
export function unitsOfBatches(batches: readonly Batch[], labels: Map<string, string>): UnitRow[] {
  const out: UnitRow[] = [];
  for (const b of batches) {
    if (b.item.kind !== 'designs') continue;
    for (let n = 1; n <= Math.floor(b.units) && out.length < MAX_UNITS; n += 1) {
      const serial = b.serials[n - 1];
      out.push({
        id: `${b.id}.${n}`,
        design: b.item.id,
        label: labels.get(b.item.id) ?? b.item.id,
        batch: b.id,
        n,
        ...(serial === undefined ? {} : { serial }),
        ...(b.batchCode === undefined ? {} : { batchCode: b.batchCode }),
        ...(b.rev === undefined ? {} : { rev: b.rev }),
        builtAt: b.at,
        builtBy: b.by,
      });
    }
  }
  return out;
}

export async function designBatches(inventory: InventoryStore, design?: string): Promise<Batch[]> {
  return inventory.read((tx) => tx.batches(design === undefined ? {} : { item: { kind: 'designs', id: design } }));
}

/** The built unit `<batch id>.<n>`, when that batch is a design batch with that many good units. */
export async function unitRowById(inventory: InventoryStore, id: string, labels: Map<string, string> = new Map()): Promise<UnitRow | undefined> {
  if (!UNIT_ID.test(id)) return undefined;
  const batch = await inventory.read((tx) => tx.batch(id.slice(0, id.lastIndexOf('.'))));
  if (batch === undefined || batch.item.kind !== 'designs') return undefined;
  const n = Number(id.slice(id.lastIndexOf('.') + 1));
  return n >= 1 && n <= Math.floor(batch.units) ? unitsOfBatches([batch], labels)[n - 1] : undefined;
}

/**
 * The built unit a loose reference names (a commissioning record's unit): a unit id, else a serial
 * that exactly one built unit carries. Undefined when none does, or the serial is ambiguous (the
 * same serial on two designs). Both are lookups by key (the batch id; the serial index), never a
 * walk over every batch.
 */
export async function resolveUnitRef(deps: { inventory?: InventoryStore }, ref: string, serial?: string): Promise<string | undefined> {
  const inventory = deps.inventory;
  if (inventory === undefined) return undefined;
  for (const key of [ref, serial]) {
    if (key === undefined || key === '') continue;
    if (UNIT_ID.test(key) && (await unitRowById(inventory, key)) !== undefined) return key;
    const units = (await inventory.read((tx) => tx.batchesWithSerial(key)))
      .filter((b) => b.item.kind === 'designs')
      .flatMap((b) => {
        const n = b.serials.indexOf(key) + 1;
        return n >= 1 && n <= Math.floor(b.units) ? [`${b.id}.${n}`] : [];
      });
    if (units.length === 1) return units[0];
  }
  return undefined;
}
