/**
 * The only reader of old design schema versions (storage seams).
 *
 * Every stored design is at `CURRENT_SCHEMA_VERSION` (4), or at
 * `SUBASSEMBLY_SCHEMA_VERSION` (5) when it places sub-assemblies, or at
 * `PIN_BOND_SCHEMA_VERSION` (6) when a connector bonds pins, or at
 * `REMOVED_PIN_SCHEMA_VERSION` (7) when a connector has pins pulled. Versions
 * only ever *added* optional structure (v2 pigtails / bonded stocks / pad
 * qualifiers, v3 `recipe`, v4 breakouts, v5 sub-assemblies, v6 pin bonds, v7 removed pins), so an older document upgrades by
 * taking the current number — nothing in its body moves. This module is what
 * the one-shot catalog migration (`packages/catalog/scripts/migrate-schema-version.ts`)
 * and the workbench API's body reader call; nothing else looks at a version
 * number below the current one.
 */

import { hasRemovedPins } from './body.ts';
import { CURRENT_SCHEMA_VERSION, PIN_BOND_SCHEMA_VERSION, REMOVED_PIN_SCHEMA_VERSION, SUBASSEMBLY_SCHEMA_VERSION, type CableDesign } from './model.ts';

/** Every schema version a document may arrive at. */
export const READABLE_SCHEMA_VERSIONS = [1, 2, 3, 4, 5, 6, 7] as const;

export function isReadableSchemaVersion(value: unknown): value is (typeof READABLE_SCHEMA_VERSIONS)[number] {
  return (READABLE_SCHEMA_VERSIONS as readonly unknown[]).includes(value);
}

/**
 * `design` at the schema version it is stored at: the current one, v5
 * when it places sub-assemblies, v6 when a connector bonds pins, v7 when pins are pulled
 * (`schemaVersionFor`; a document that gained
 * its first sub-assembly is raised to 5, one that lost its last goes back to
 * 4 — nothing in its body moves). Idempotent: a document already there comes
 * back as the same object, `changed: false`. Throws for a version this code
 * cannot read (a newer tool wrote it).
 */
export function upgradeDesignSchema<T extends Pick<CableDesign, 'schemaVersion'>>(sent: T): { design: T; from: number; changed: boolean } {
  const design = withStoredMoldKey(sent);
  const from = design.schemaVersion as unknown;
  if (!isReadableSchemaVersion(from)) throw new Error(`unsupported design schemaVersion ${String(from)}`);
  const instances = (design as { instances?: { subassemblies?: unknown; connectors?: unknown; pcbas?: unknown } }).instances;
  const removed = Array.isArray(instances?.connectors) && Array.isArray(instances.pcbas) && hasRemovedPins(instances as Parameters<typeof hasRemovedPins>[0]);
  const bonds = Array.isArray(instances?.connectors) && instances.connectors.some((c: unknown) => Array.isArray((c as { bonds?: unknown } | null)?.bonds) && ((c as { bonds: unknown[] }).bonds.length > 0));
  const target = removed
    ? REMOVED_PIN_SCHEMA_VERSION
    : bonds
    ? PIN_BOND_SCHEMA_VERSION
    : Array.isArray(instances?.subassemblies) && instances.subassemblies.length > 0
      ? SUBASSEMBLY_SCHEMA_VERSION
      : CURRENT_SCHEMA_VERSION;
  if (from === target) return { design, from, changed: design !== sent };
  return { design: { ...design, schemaVersion: target }, from, changed: true };
}

/**
 * A breakout's mold is stored as `mould` (its name from before the shop spelled it mold): one sent
 * as `mold` is taken as that. The same object back when no breakout spells it so.
 */
function withStoredMoldKey<T>(design: T): T {
  const breakouts = (design as { instances?: { breakouts?: unknown } }).instances?.breakouts;
  if (!Array.isArray(breakouts) || !breakouts.some((b: unknown) => typeof b === 'object' && b !== null && 'mold' in b && !('mould' in b))) return design;
  const instances = (design as unknown as { instances: Record<string, unknown> }).instances;
  return {
    ...design,
    instances: {
      ...instances,
      breakouts: breakouts.map((b: unknown) => {
        if (typeof b !== 'object' || b === null || !('mold' in b) || 'mould' in b) return b;
        const { mold, ...rest } = b as Record<string, unknown>;
        return { ...rest, mould: mold };
      }),
    },
  };
}
