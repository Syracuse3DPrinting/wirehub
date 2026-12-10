/**
 * The lifecycle chip and menu (`specs/item-backbone.md` §4.1): one wording and one colour per
 * state everywhere an item's lifecycle is shown — lists, record heads, pickers. Draft is blue,
 * Released green, Superseded amber, Obsolete muted; the tones come from the tokens, so light and
 * dark both follow. Read the state with the model's `lifecycleOf(record)` (it reads an old
 * `status` too) and write it with `withLifecycle(record, state)`.
 */

import { IconChevronDown } from '@tabler/icons-react';
import { LIFECYCLE_HINTS, LIFECYCLE_LABELS, lifecycleMoves, type LifecycleState } from '@wirehub/model';
import type { JSX } from 'react';

import { Chip, type Tone } from './Chip.tsx';
import { cx } from './cx.ts';
import { Menu } from './Overlays.tsx';

const TONE: Readonly<Record<LifecycleState, Tone>> = { draft: 'info', released: 'ok', superseded: 'warn', obsolete: 'neutral' };

export interface LifecycleChipProps {
  /** the item's state: `lifecycleOf(record)` */
  lifecycle: LifecycleState;
  /** a revision label shown after the state (`Rev 3`, `Rev7`) */
  revision?: string;
  /** a list row: show nothing for Released without a revision label (most rows), so the chip marks the exceptions */
  quiet?: boolean;
  className?: string;
  /** the tooltip, when it says more than the state's hint (`Superseded by …`) */
  title?: string;
}

/** An item's lifecycle state as a chip: `Draft`, `Released · Rev 3`, `Superseded`, `Obsolete`. */
export function LifecycleChip({ lifecycle, revision, quiet = false, className, title }: LifecycleChipProps): JSX.Element | null {
  if (quiet && lifecycle === 'released' && revision === undefined) return null;
  const label = LIFECYCLE_LABELS[lifecycle];
  return (
    <Chip tone={TONE[lifecycle]} className={cx('cs-ui-lifecycle', className)} data-lifecycle={lifecycle} title={title ?? LIFECYCLE_HINTS[lifecycle]}>
      {label}
      {revision === undefined ? null : <span className="cs-ui-lifecycle-rev">{revision}</span>}
    </Chip>
  );
}

export interface LifecycleMenuProps {
  lifecycle: LifecycleState;
  /** the person picked a new state (one of `lifecycleMoves`) */
  onChange: (next: LifecycleState) => void;
  revision?: string;
  /** the owner may move a Superseded or Obsolete item back to Released */
  owner?: boolean;
  /** read-only: the chip alone */
  disabled?: boolean;
  className?: string;
}

const VERB: Readonly<Record<LifecycleState, string>> = { draft: 'Back to Draft', released: 'Mark Released', superseded: 'Mark Superseded', obsolete: 'Mark Obsolete' };

/** The chip as the control that changes the state: the moves the model allows (`lifecycleMoves`), never back to Draft. */
export function LifecycleMenu({ lifecycle, onChange, revision, owner = false, disabled = false, className }: LifecycleMenuProps): JSX.Element {
  const moves = lifecycleMoves(lifecycle, { owner });
  const chip = <LifecycleChip lifecycle={lifecycle} {...(revision === undefined ? {} : { revision })} />;
  if (disabled || moves.length === 0) return <span className={className}>{chip}</span>;
  return (
    <Menu
      aria-label="Lifecycle"
      align="start"
      items={moves.map((state) => ({ label: VERB[state], onSelect: () => onChange(state), danger: state === 'obsolete' }))}
      trigger={
        <button type="button" className={cx('cs-ui-lifecycle-btn', className)} aria-label={`Lifecycle: ${LIFECYCLE_LABELS[lifecycle]}. Change…`} title={LIFECYCLE_HINTS[lifecycle]}>
          {chip}
          <IconChevronDown size={12} aria-hidden />
        </button>
      }
    />
  );
}
