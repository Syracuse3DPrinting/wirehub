/**
 * Pass-through runs in cut terms: a run out of a breakout that every conductor passes through
 * uncut is no piece of its own — its trunk is cut to the trunk's length plus the longest such run
 * (the jacket stripped back past the mold). The BOM, the cut lists and the BOM sheet's length
 * variants all read the cut through here so they agree.
 */

import { passThroughRuns, type CableDesign, type Db } from '@wirehub/model';

export interface TrunkRuns {
  /** the run segments cut from this trunk, in design order */
  ids: string[];
  /** the longest run (mm): undefined when there is none, or any run has no length */
  longestMm?: number;
  /** some run has no length: the cut is the trunk plus an unknown run */
  unknown: boolean;
}

/** Every run segment that is part of another segment's cut. */
export function runSegmentIds(design: CableDesign, db: Db): Set<string> {
  return new Set(passThroughRuns(design, db).map((r) => r.segment));
}

/** The runs cut from one trunk segment, and the length they add to its cut. */
export function runsOfTrunk(design: CableDesign, db: Db, trunk: string): TrunkRuns {
  const own = passThroughRuns(design, db).filter((r) => r.trunk === trunk);
  const lengths = own.map((r) => r.lengthMm);
  const unknown = lengths.some((l) => l === undefined);
  return {
    ids: own.map((r) => r.segment),
    ...(own.length === 0 || unknown ? {} : { longestMm: Math.max(...(lengths as number[])) }),
    unknown,
  };
}

/** The cut for a trunk at `mm` (its own length, or one variation's): plus its longest run. */
export function cutWithRuns(mm: number | undefined, runs: TrunkRuns): number | undefined {
  if (mm === undefined || runs.ids.length === 0) return mm;
  return runs.longestMm === undefined ? mm : mm + runs.longestMm;
}
