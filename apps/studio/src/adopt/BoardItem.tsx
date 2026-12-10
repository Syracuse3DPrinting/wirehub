/**
 * A board (or a mechanical part with a revision) as one item with revisions (`server/pinned-items.ts`,
 * `docs/board-items.md`): on a record's Revisions tab, once the hub has regrouped its boards, the
 * item's revisions in order, each with its builds (variants, one per record), whether it is
 * released, sent for fabrication or otherwise in use, and its steps: Release, Sent for fabrication,
 * Correction (a new revision `Rev6.1` copied from it; designs stay where they are until they adopt).
 */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { IconLock } from '@tabler/icons-react';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';
import { Button, Chip, LifecycleChip, Section, Textarea } from '@wirehub/editor-react';
import { compareRevisions, type PinnedItem, type PinnedRevision, type PinnedVariant } from '@wirehub/model';

import { request } from '../definitions.browser.ts';
import { unwrap } from '../products.browser.ts';
import { useStudio } from '../studio-context.tsx';

interface RevisionView extends PinnedRevision {
  label: string;
  released: boolean;
  locked: boolean;
  lockReasons: string[];
  variants: (PinnedVariant & { recordLabel: string; missing: boolean })[];
}
type Step = 'release' | 'submit' | 'approve' | 'reject' | 'fabricated' | 'correction';
const STEP_LABEL: Record<'submit' | 'approve' | 'reject', string> = { submit: 'Submit', approve: 'Approve', reject: 'Reject' };
interface ItemView {
  list: string;
  /** how this hub releases: directly, by approval, or only through a change order */
  releaseBy?: 'direct' | 'approval' | 'change-order';
  approverRoles?: ('owner' | 'editor')[];
  selfApproval?: boolean;
  item: Omit<PinnedItem, 'revisions'> & { revisions: RevisionView[] };
}

const key = (list: string, id: string) => ['pinned', list, id] as const;
const base = (list: string, id: string): string => `/api/pinned/${encodeURIComponent(list)}/${encodeURIComponent(id)}`;

/** Released (and how), Sent for fabrication, Correction of …, Superseded/Obsolete standing. */
function RevisionChips({ r }: { r: RevisionView }): JSX.Element {
  return (
    <>
      {r.release === undefined ? <Chip>Working</Chip> : <Chip tone="ok" title={r.release.src ?? `${r.release.approved === true ? 'Approved' : 'Released'} by ${r.release.by} on ${r.release.at.slice(0, 10)}${r.release.changeOrder === undefined ? '' : ` (${r.release.changeOrder})`}`}>Released</Chip>}
      {r.release === undefined && r.approval?.state === 'submitted' ? <Chip tone="warn" title={`${r.approval.by}: ${r.approval.comment}`}>Awaiting approval</Chip> : null}
      {r.release === undefined && r.approval?.state === 'rejected' ? <Chip tone="err" title={`${r.approval.by}: ${r.approval.comment}`}>Rejected</Chip> : null}
      {r.fabricated === undefined ? null : <Chip tone="info" title={`${r.fabricated.by}, ${r.fabricated.at.slice(0, 10)}${r.fabricated.note === undefined ? '' : ` — ${r.fabricated.note}`}`}>Sent for fabrication</Chip>}
      {r.correctionOf === undefined ? null : <Chip title={`A correction of ${r.correctionOf}`}>of {r.correctionOf}</Chip>}
      {r.standing === 'legacy' ? <LifecycleChip lifecycle="superseded" /> : r.standing === 'obsolete' ? <LifecycleChip lifecycle="obsolete" /> : null}
      {r.locked ? <span className="text-dim" title={`Not changed in place: ${r.lockReasons.join('; ')}`}><IconLock size={12} aria-label="In use" /></span> : null}
    </>
  );
}

export function BoardItemSection({ kind, id, readOnly, onOpen }: { kind: 'pcbas' | 'mechanicals'; id: string; readOnly: boolean; onOpen?: (id: string) => void }): JSX.Element | null {
  const queryClient = useQueryClient();
  const { me } = useStudio();
  const query = useQuery({ queryKey: key(kind, id), queryFn: () => unwrap(request<ItemView>(base(kind, id))), retry: false, staleTime: 5_000 });
  const [busy, setBusy] = useState<string>();
  // an approval step asks for a comment first (required)
  const [asking, setAsking] = useState<{ rev: number; step: 'submit' | 'approve' | 'reject'; comment: string }>();
  const view = query.data;
  if (view === undefined) return null;
  const { item } = view;
  const releaseBy = view.releaseBy ?? 'direct';
  // who may approve or reject (the server refuses the rest): an approver role; not the submitter unless the hub allows it
  const roles = view.approverRoles ?? ['owner'];
  const blocked = (r: RevisionView, a: 'submit' | 'approve' | 'reject'): string | undefined =>
    a === 'submit' ? undefined
      : me?.role !== undefined && !(roles as string[]).includes(me.role) ? `Only ${roles.join(' or ')} can approve or reject a release`
        : a === 'approve' && me !== undefined && r.approval?.by === me.name && !(view.selfApproval ?? me.source === 'local') ? 'You submitted it, so someone else approves it (Settings › Release approvals can allow self-approval)'
          : undefined;
  const step = async (r: RevisionView, action: Step, comment?: string): Promise<void> => {
    setBusy(`${r.rev}/${action}`);
    const out = await request<{ correction?: string; keys?: string[] }>(`${base(kind, item.id)}/revisions/${r.rev}/${action}`, { method: 'POST', body: comment === undefined ? {} : { comment } });
    setBusy(undefined);
    if (!out.ok) return void toast.error(out.message, out.hint === undefined ? {} : { description: out.hint });
    setAsking(undefined);
    const done: Record<Step, string> = { release: 'released', approve: 'approved and released', submit: 'submitted for approval', reject: 'rejected', fabricated: 'marked sent for fabrication', correction: '' };
    toast.success(action === 'correction' ? `${item.partNumber} ${out.value.correction ?? ''} made from ${r.label}` : `${item.partNumber} ${r.label} ${done[action]}`);
    await queryClient.invalidateQueries({ queryKey: ['pinned', kind] });
    if (action === 'correction' && out.value.keys?.[0] !== undefined) onOpen?.(out.value.keys[0]);
  };
  const revisions = [...item.revisions].sort((a, b) => compareRevisions(a.label, b.label) || a.rev - b.rev);
  return (
    <Section
      id="board-item"
      title={`${item.partNumber} revisions`}
      testId="board-item"
      summary={<><LifecycleChip lifecycle={item.lifecycle} />{' '}{revisions.length} revisions · {revisions.reduce((n, r) => n + r.variants.length, 0)} builds</>}
    >
      <ul className="flex flex-col gap-1">
        {revisions.map((r) => (
          <li key={r.rev} className="flex flex-col gap-0.5" data-testid="board-item-revision">
            <div className="flex items-center gap-1.5">
              <span className="font-medium">{r.label}</span>
              <RevisionChips r={r} />
              <span className="flex-1" />
              {readOnly ? null : (
                <>
                  {r.release !== undefined ? null
                    : releaseBy === 'direct' ? <Button size="xs" variant="ghost" loading={busy === `${r.rev}/release`} onClick={() => void step(r, 'release')}>Release</Button>
                      : releaseBy === 'change-order' ? <Chip title="This hub releases through change orders: add one of this revision's board records to a change order and release the order">Release by change order</Chip>
                        : (r.approval?.state === 'submitted' ? (['approve', 'reject'] as const) : (['submit'] as const)).map((a) => (
                          <Button key={a} size="xs" variant="ghost" disabled={asking?.rev === r.rev || blocked(r, a) !== undefined} title={blocked(r, a)} onClick={() => setAsking({ rev: r.rev, step: a, comment: '' })}>{STEP_LABEL[a]}…</Button>
                        ))}
                  {r.fabricated === undefined ? <Button size="xs" variant="ghost" loading={busy === `${r.rev}/fabricated`} title="Locks the revision: later changes become a correction" onClick={() => void step(r, 'fabricated')}>Sent for fabrication</Button> : null}
                  {r.locked ? <Button size="xs" loading={busy === `${r.rev}/correction`} title={`A new revision copied from ${r.label}; designs stay on ${r.label} until they adopt it`} onClick={() => void step(r, 'correction')}>Correction</Button> : null}
                </>
              )}
            </div>
            {asking?.rev !== r.rev ? null : (
              <div className="flex items-start gap-1.5 pl-3">
                <Textarea aria-label={`${STEP_LABEL[asking.step]} comment`} rows={2} className="flex-1" value={asking.comment} placeholder="Comment" onChange={(e) => setAsking({ ...asking, comment: e.target.value })} />
                <Button size="xs" variant="ghost" onClick={() => setAsking(undefined)}>Cancel</Button>
                <Button size="xs" variant="primary" disabled={asking.comment.trim() === ''} loading={busy === `${r.rev}/${asking.step}`} onClick={() => void step(r, asking.step, asking.comment.trim())}>{STEP_LABEL[asking.step]}</Button>
              </div>
            )}
            <div className="flex flex-wrap gap-1 pl-3">
              {r.variants.map((v) => (
                <Chip key={v.key} tone={v.key === id ? 'selected' : 'neutral'} title={v.recordLabel} {...(onOpen === undefined || v.key === id || v.missing ? {} : { onClick: () => onOpen(v.key), role: 'button', className: 'cursor-pointer' })}>
                  {v.label}{v.partNumber === undefined ? '' : ` · ${v.partNumber}`}
                </Chip>
              ))}
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}
