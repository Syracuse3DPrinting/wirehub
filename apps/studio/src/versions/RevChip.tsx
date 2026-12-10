/**
 * The cable list's release chip: the label of the saved version the working copy is based on
 * (`Rev 3`, `Rev 4-PT1` …, derived from the label scheme), amber with a dot when the working copy has
 * changes not saved as a version. Nothing when no version is saved (or the host keeps none).
 */

import type { JSX } from 'react';

export function RevChip(props: { rev: number | undefined; label?: string | undefined; released?: boolean | undefined; unreleased: boolean | undefined }): JSX.Element | null {
  if (props.unreleased === undefined) return null;
  // never saved: nothing — the list stays quiet; the workspace header says "unreleased"
  if (props.rev === undefined) return null;
  const label = props.label ?? `Rev ${props.rev}`;
  const state = props.released === false ? ' (not released)' : '';
  return (
    <span
      title={props.unreleased ? `${label}${state} saved — the working copy has changes not saved as a version` : `${label}${state} — the working copy matches it`}
      data-testid="rev-chip"
      className={`flex shrink-0 items-center gap-0.5 rounded-sm border px-1 font-mono text-2xs leading-[14px] ${
        props.unreleased ? 'border-warn text-warn' : 'border-line2 text-dim'
      }`}
    >
      {label.replace(/^Rev\s+/, 'R')}
      {props.unreleased ? <span className="h-[4px] w-[4px] rounded-full bg-warn" aria-label="changes not saved as a version" /> : null}
    </span>
  );
}
