/**
 * The record head's revision picker: which revision this page shows, the other revisions of the same
 * part number (a board's Rev 2 beside its Rev 1 — separate records today) to open, the saved
 * revisions of this record to compare with it, and the way to the Revisions tab.
 */

import { IconChevronDown } from '@tabler/icons-react';
import type { JSX } from 'react';

import { Menu, type MenuEntry } from '../ui/Overlays.tsx';
import type { RevisionsView } from '../revisions.ts';

export interface RevisionSibling {
  id: string;
  /** `Rev 2 · full`: the revision and, where builds differ, the build */
  label: string;
  released: boolean;
}

/** What the picker names the page: the record's own revision field, else its saved revision state. */
export function revisionLabelOf(record: { revision?: unknown } | undefined, view: RevisionsView | undefined): string {
  if (record !== undefined && typeof record.revision === 'string' && record.revision !== '') return record.revision;
  const saved = view?.revisions.find((r) => r.rev === view.current.rev);
  if (view?.current.rev !== undefined) return saved?.label ?? view.current.label ?? 'Saved';
  if (view?.current.changedSince !== undefined) return `${view.current.changedSinceLabel ?? 'Saved'} +`;
  return 'Working';
}

export function RevisionPicker(props: {
  label: string;
  siblings: readonly RevisionSibling[];
  view: RevisionsView | undefined;
  onOpenSibling: (id: string) => void;
  /** compare this record with one of its saved revisions */
  onCompareSaved?: (rev: number) => void;
  onAll: () => void;
}): JSX.Element {
  const saved = [...(props.view?.revisions ?? [])].reverse();
  const items: MenuEntry[] = [
    ...props.siblings.map((s): MenuEntry => ({ label: `Open ${s.label}${s.released ? ' · released' : ''}`, onSelect: () => props.onOpenSibling(s.id) })),
    ...(props.siblings.length === 0 || saved.length === 0 || props.onCompareSaved === undefined ? [] : [{ type: 'separator' } as const]),
    ...(props.onCompareSaved === undefined
      ? []
      : saved.slice(0, 8).map((r): MenuEntry => ({ label: `Compare with ${r.label}${r.released ? ' · released' : ''}`, onSelect: () => props.onCompareSaved?.(r.rev) }))),
    ...(props.siblings.length + saved.length === 0 ? [] : [{ type: 'separator' } as const]),
    { label: 'All revisions', onSelect: props.onAll },
  ];
  return (
    <Menu
      aria-label="revisions"
      align="start"
      items={items}
      trigger={
        <button type="button" className="cs-ui-chip cs-rev-picker" data-mono="true" data-testid="revision-picker" title="Revision: open another, compare, or see them all">
          {props.label}
          <IconChevronDown size={10} stroke={1.75} aria-hidden="true" />
        </button>
      }
    />
  );
}
