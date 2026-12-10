/**
 * How pickers treat an item's lifecycle (design part pickers, assembly lines, kit lines): Obsolete
 * items are hidden unless the person shows them (one preference for every picker), Superseded ones
 * are offered with their chip and, when named, their successor.
 */

import { lifecycleOf, supersededByName, type Db, type ItemRef, type LifecycleCarrier, type LifecycleState } from '@wirehub/model';
import type { JSX } from 'react';

import { Checkbox } from './ui/Controls.tsx';
import { usePref } from './ui/prefs.ts';

const KEY = 'pickers.showObsolete';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/** Whether pickers list Obsolete items (default no), and its setter. */
export function useShowObsolete(): [boolean, (next: boolean) => void] {
  return usePref(KEY, false, isBool);
}

/** A record's state for a picker row: its lifecycle, and "Superseded by …" when it names a successor. */
export function pickerLifecycle(db: Db, record: LifecycleCarrier & { supersededBy?: ItemRef }): { lifecycle: LifecycleState; note?: string } {
  const lifecycle = lifecycleOf(record);
  if (lifecycle === 'superseded') {
    const by = supersededByName(db, record);
    return { lifecycle, note: by === undefined ? 'Superseded' : `Superseded by ${by}` };
  }
  return lifecycle === 'obsolete' ? { lifecycle, note: 'Obsolete' } : { lifecycle };
}

/** The "Show obsolete" box beside a picker. */
export function ShowObsoleteToggle({ className }: { className?: string }): JSX.Element {
  const [show, setShow] = useShowObsolete();
  return <Checkbox className={className} checked={show} onCheckedChange={setShow} label="Show obsolete" aria-label="Show obsolete items" />;
}
