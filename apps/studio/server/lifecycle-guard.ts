/**
 * The lifecycle rule on the write path (`specs/item-backbone.md` §4.1), in one place for every
 * save that replaces a stored record (designs, library definitions): a state moves forward only;
 * back to Released from Superseded or Obsolete only as the owner (or a host without roles, or an
 * internal caller without a user). The editor offers the same moves (`lifecycleMoves`).
 */

import { LIFECYCLE_LABELS, lifecycleMoveAllowed, lifecycleOf } from '@wirehub/model';

import type { ApiResponse } from './api.ts';
import type { StudioUser } from './me.ts';

type Carrier = Parameters<typeof lifecycleOf>[0];

/** `undefined` = the move is allowed; otherwise the 422 to answer with. */
export function refuseLifecycleMove(where: string, current: object, next: object, user: StudioUser | undefined): ApiResponse | undefined {
  const from = lifecycleOf(current as Carrier);
  const to = lifecycleOf(next as Carrier);
  const owner = user === undefined || user.role === undefined || user.role === 'owner';
  if (lifecycleMoveAllowed(from, to, { owner })) return undefined;
  const back = to === 'released' && (from === 'superseded' || from === 'obsolete');
  return {
    status: 422,
    body: {
      error: `${where} is ${LIFECYCLE_LABELS[from]} and cannot be moved back to ${LIFECYCLE_LABELS[to]}.`,
      hint: back ? 'Nothing was saved. Only the hub owner may bring a Superseded or Obsolete item back to Released.' : 'Nothing was saved. A lifecycle moves forward only: Draft, Released, Superseded, Obsolete.',
      issues: [{ code: 'lifecycle-backward', severity: 'error', message: `${LIFECYCLE_LABELS[from]} → ${LIFECYCLE_LABELS[to]}`, where }],
    },
  };
}
