/**
 * Whether a design's Device view means anything: it has a device layout already, or places a board
 * or an enclosure. Otherwise the view is offered from the design's ⋮ menu ("Add device view").
 */

import type { CableDesign, Db } from '@wirehub/model';

export function deviceViewApplies(design: CableDesign | undefined, db: Pick<Db, 'mechanicals'>): boolean {
  if (design === undefined) return false;
  if (design.device !== undefined || design.instances.pcbas.length > 0) return true;
  const enclosures = new Set((db.mechanicals ?? []).filter((m) => m.enclosure !== undefined).map((m) => m.id));
  return (design.instances.mechanical ?? []).some((m) => enclosures.has(m.def));
}
