/**
 * What a build sheet calls its runs and parts when it names them as the labels do, and not by
 * their ids: a run by its designation (`W1`, the name on its wire labels; a piece of the main line
 * past a breakout carries the line's), a part by its instance in capitals (`J1`), which is what
 * the labels' lines and the cut table print.
 */

import { instanceName, type CableDesign, type Db } from '@wirehub/model';

import { runDesignations } from '../exports/labels.ts';

export interface SheetNames {
  /** a run as its labels name it: `W1` */
  run(segment: string): string;
  /** a run with what it is, where the design says: `W1 trunk`, `W2 data run` */
  runWithRole(segment: string): string;
  /** a part as the labels name it: `J1` */
  part(instance: string): string;
}

export function sheetNames(design: CableDesign, db: Db): SheetNames {
  const designations = runDesignations(design, db);
  const run = (segment: string): string => designations.get(segment) ?? instanceName({ instance: segment });
  return {
    run,
    runWithRole: (segment) => {
      const role = design.instances.segments.find((s) => s.id === segment)?.role?.replace(/\s*\(.*$/, '').trim();
      return role === undefined || role === '' ? run(segment) : `${run(segment)} ${role}`;
    },
    part: (instance) => instanceName({ instance }),
  };
}
