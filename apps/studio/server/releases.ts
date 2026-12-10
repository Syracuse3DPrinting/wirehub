/**
 * Which saved versions of a design are released, and what each is called: the one reading the
 * version routes, documents, the document manifest, the lineup, pins and webhooks share
 * (`isReleased`, `revisionLabels` in @wirehub/model; the hub's approvals and label scheme settings).
 */

import { labelSummaries, releasedRevision, versionSummary, type DesignVersionFile, type RevisionLabelScheme, type VersionSummary } from '@wirehub/model';

import type { ApiResponse } from './api.ts';
import type { StudioUser } from './me.ts';
import { approvalPolicy, changeControlRequired, revisionLabelScheme } from './settings.ts';
import type { Awaitable } from './storage/change-set.ts';
import type { DocStore } from './storage/doc-store.ts';

/** A design's saved versions as summaries with `released` and `label`, and the rules they were read under. */
export interface DesignReleases {
  summaries: VersionSummary[];
  approvalsOn: boolean;
  scheme: RevisionLabelScheme;
  releasedRev?: number;
}

/** Every saved version of `id`, labelled — the one reading of "released" the version routes, documents, the lineup and pins share. */
export async function designReleases(deps: { docs?: DocStore }, store: { revisions(id: string): Awaitable<number[]>; read(id: string, rev: number): Awaitable<DesignVersionFile | undefined> } | undefined, id: string): Promise<DesignReleases> {
  const approvalsOn = (await approvalPolicy(deps.docs)).enabled;
  const scheme = await revisionLabelScheme(deps.docs);
  const raw: VersionSummary[] = [];
  for (const rev of (await store?.revisions(id)) ?? []) {
    const file = await store?.read(id, rev);
    if (file !== undefined) raw.push(versionSummary(file));
  }
  const summaries = labelSummaries(raw, scheme, approvalsOn);
  const releasedRev = releasedRevision(summaries, approvalsOn);
  return { summaries, approvalsOn, scheme, ...(releasedRev === undefined ? {} : { releasedRev }) };
}


/* ------------------------------------------------------------------ *
 * The release rule every release step shares (designs, library records, board revisions)
 * ------------------------------------------------------------------ */

const refuse = (status: number, error: string, hint: string): ApiResponse => ({ status, body: { error, hint } });

/**
 * Why a person may not release directly, or `undefined`: a hub that requires change orders
 * releases through one; with approvals on, approving releases. A change order being released
 * (`changeRelease`) stands for both. `what` names the record (`the design`), `unit` what is released.
 */
export async function directReleaseRefusal(deps: { docs?: DocStore; changeRelease?: { number: string } }, what: string, unit: 'version' | 'revision'): Promise<ApiResponse | undefined> {
  if (deps.changeRelease !== undefined) return undefined;
  if (await changeControlRequired(deps.docs)) return refuse(409, 'This hub releases through change orders.', `Start a change on ${what}, add this ${unit} and release the change order.`);
  if ((await approvalPolicy(deps.docs)).enabled) return refuse(409, `Release approvals are on for this hub: a ${unit} is released by approving it.`, 'Submit it for approval instead.');
  return undefined;
}

/**
 * Who may take an approval step, or why not: approvals must be on, an approve or reject needs an
 * approver role, whoever submitted does not approve unless the hub allows it, a comment is
 * required, and with change orders required an approval does not release.
 */
export async function approvalRefusal(
  deps: { docs?: DocStore },
  user: StudioUser,
  step: 'submit' | 'approve' | 'reject',
  submittedBy: string | undefined,
  comment: string,
  noun: string,
  what: string,
): Promise<ApiResponse | undefined> {
  const policy = await approvalPolicy(deps.docs);
  if (!policy.enabled) return refuse(409, 'Release approvals are not turned on for this hub.', (await changeControlRequired(deps.docs)) ? `This hub releases through change orders: start a change on ${what}.` : 'Release it directly, or have an owner turn approvals on under Settings.');
  if (user.role === 'viewer') return refuse(403, 'Your role can view revisions but not submit or approve them.', 'Ask an editor or an owner.');
  if (step !== 'submit' && user.role !== undefined && !policy.approverRoles.includes(user.role)) return refuse(403, `Only ${policy.approverRoles.join(' or ')} can ${step} a release.`, 'Ask someone with that role, or have the hub settings allow editors to approve.');
  if (step === 'approve' && submittedBy === user.name && !(policy.selfApproval ?? user.source === 'local')) {
    return refuse(403, `${user.name} submitted ${noun}, so someone else approves it.`, 'Ask another approver, or have an owner allow self-approval under Settings, Release approvals.');
  }
  if (comment === '') return { status: 400, body: { error: `A ${step} needs a comment.` } };
  if (step === 'approve' && (await changeControlRequired(deps.docs))) return refuse(409, 'This hub releases through change orders.', `Start a change on ${what}, add this revision and release the change order.`);
  return undefined;
}
