/**
 * A record's Changes section (History tab, a design's Versions and changes): the change orders and
 * deviations that name it, with the revisions they move between; a superseded revision names the
 * order that superseded it. Start change and New deviation open a draft with this record.
 */
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState, type JSX } from 'react';
import { Button, Section } from '@wirehub/editor-react';

import { fetchRecordChanges, recordChangesKey, type ChangeKind } from '../changes.browser.ts';
import { NewChangeDialog, StatusChip } from '../routes/ChangesRoute.tsx';
import { useStudio } from '../studio-context.tsx';
import { localDate } from '../when.ts';

export function RecordChanges(props: { record: string; label: string }): JSX.Element {
  const { me } = useStudio();
  const readOnly = me?.role === 'viewer';
  const query = useQuery({ queryKey: recordChangesKey(props.record), queryFn: () => fetchRecordChanges(props.record), retry: false });
  const [start, setStart] = useState<ChangeKind>();
  const changes = query.data?.changes ?? [];
  const orders = changes.filter((c) => c.kind === 'order');
  return (
    <Section id="record-changes" title="Changes" summary={query.data === undefined ? '…' : changes.length === 0 ? 'none' : `${changes.length}`} testId="record-changes"
      actions={readOnly ? undefined : <>
        <Button size="xs" onClick={() => setStart('order')} data-testid="start-change">Start change</Button>
        <Button size="xs" variant="ghost" onClick={() => setStart('deviation')}>New deviation</Button>
      </>}>
      {changes.length === 0 ? null : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {changes.map((c) => (
            <li key={c.id} className="flex min-w-0 items-baseline gap-2 text-sm" data-change={c.number}>
              <Link to="/changes/$number" params={{ number: c.number }} className="shrink-0 font-mono text-xs underline">{c.number}</Link>
              <StatusChip change={c} />
              <span className="min-w-0 flex-1 truncate">{c.title}</span>
              <span className="shrink-0 text-xs text-dim">
                {c.kind === 'deviation' ? `from ${c.item?.fromLabel ?? '—'}` : `${c.item?.fromLabel ?? 'new'} → ${c.item?.toLabel ?? 'working copy'}`}
              </span>
              <span className="shrink-0 text-xs text-faint">{localDate(c.updatedAt)}</span>
            </li>
          ))}
        </ul>
      )}
      {orders.some((c) => c.status === 'released' && c.item?.fromLabel !== undefined) ? (
        <p className="m-0 mt-1 text-xs text-dim" data-testid="superseded-by">
          {orders.filter((c) => c.status === 'released' && c.item?.fromLabel !== undefined).map((c) => `${c.item!.fromLabel} superseded by ${c.number}`).join(' · ')}
        </p>
      ) : null}
      {start === undefined ? null : <NewChangeDialog open onOpenChange={(open) => { if (!open) setStart(undefined); }} kind={start} record={props.record} recordLabel={props.label} />}
    </Section>
  );
}
