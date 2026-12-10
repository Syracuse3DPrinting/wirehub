/**
 * The inventory names designs by id (lots and batches of a made design, reservations of a build,
 * unit test results). The catalog owns the id, so:
 *
 * - a **rename** is carried through once the catalog's change set has committed (`followDesignRenames`,
 *   called by the host after every write that answered with a `design.saved` rename event), offers
 *   included: on files the inventory is its own store, so it cannot join the catalog's commit, and it
 *   follows the catalog rather than lead it. On Postgres the catalog commit itself runs
 *   `studio.inv_rename_design` in its transaction (`pg/commit.ts`), so the two never disagree; the
 *   follow-up then finds nothing left to move. A rename onto an id the inventory already uses is
 *   refused up front.
 * - a **delete** of a design the inventory has any record of is refused (`inventoryRecordsOf`): the
 *   ledger and batches are kept for good, like saved revisions.
 */

import type { DomainEvent } from '../webhooks/events.ts';
import type { OfferStore } from '../sourcing/offers.ts';
import type { UnitTestStore } from '../units/store.ts';
import type { InventoryStore } from './store.ts';

export interface DesignInventoryDeps {
  inventory?: InventoryStore;
  unitTests?: UnitTestStore;
  offers?: OfferStore;
}

/** What the inventory holds of a design, in words; undefined when it has no record of it. */
export async function inventoryRecordsOf(deps: DesignInventoryDeps, design: string): Promise<string | undefined> {
  const store = deps.inventory;
  if (store === undefined) return undefined;
  const item = { kind: 'designs' as const, id: design };
  const found = await store.read(async (tx) => ({
    lots: (await tx.lots({ item, empty: true })).length,
    reservations: (await tx.reservations({ design })).length,
    batches: (await tx.batches({ item, limit: 1 })).length,
    movements: (await tx.movements({ item, limit: 1 })).length,
  }));
  const tests = deps.unitTests === undefined ? 0 : (await deps.unitTests.list({ design })).length;
  const parts = [
    found.lots > 0 ? `${found.lots} stock lot${found.lots === 1 ? '' : 's'}` : undefined,
    found.reservations > 0 ? `${found.reservations} build reservation${found.reservations === 1 ? '' : 's'}` : undefined,
    found.batches > 0 ? 'recorded batches' : undefined,
    found.movements > 0 && found.lots === 0 ? 'stock history' : undefined,
    tests > 0 ? 'unit test results' : undefined,
  ].filter((p): p is string => p !== undefined);
  return parts.length === 0 ? undefined : parts.join(', ');
}

/** The renames among a committed write's events (`design.saved` with `previousId`). */
export function designRenamesOf(events: readonly DomainEvent[] | undefined): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  for (const e of events ?? []) {
    const previous = e.type === 'design.saved' ? (e.summary as { previousId?: unknown } | undefined)?.previousId : undefined;
    if (typeof previous === 'string' && previous !== e.subject.id) out.push({ from: previous, to: e.subject.id });
  }
  return out;
}

/**
 * Carry committed design renames into the inventory: one inventory transaction per rename, then
 * the unit test results. Run only after the catalog committed (never on a dry run or a refusal).
 */
export async function followDesignRenames(deps: DesignInventoryDeps, events: readonly DomainEvent[] | undefined, actor: string): Promise<void> {
  for (const { from, to } of designRenamesOf(events)) {
    await deps.inventory?.transact(actor, (tx) => tx.renameDesign(from, to));
    await deps.unitTests?.renameDesign?.(from, to);
    await deps.offers?.renameDesign?.(from, to);
  }
}
