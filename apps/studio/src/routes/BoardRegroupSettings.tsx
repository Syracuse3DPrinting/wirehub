/**
 * Settings › Engineering › Boards as items (owners; `server/pinned-items.ts`, `docs/board-items.md`):
 * regroup the board and revised mechanical records into one item per part number. Dry run shows
 * per part number its records, revisions and which are released; the releases come from a pasted
 * or uploaded release mapping, or the status-based proposal. Apply, Undo (until confirmed), Confirm.
 */

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type JSX } from 'react';
import { toast } from 'sonner';

import { Button, Chip, ConfirmDialog, DataTable, LifecycleChip, SegmentedControl, Textarea, type DataColumn } from '@wirehub/editor-react';
import type { RegroupProblem, RegroupRow } from '@wirehub/model';

import { request } from '../definitions.browser.ts';

type List = 'pcbas' | 'mechanicals';
const LISTS: readonly List[] = ['pcbas', 'mechanicals'];
const LIST_NOUN: Record<List, string> = { pcbas: 'Board', mechanicals: 'Mechanical' };

interface ListReport {
  rows: RegroupRow[];
  problems: RegroupProblem[];
  ungrouped: string[];
  counts: { records: number; items: number; revisions: number; keys: number; released: number; unreleased: number };
  confirmed?: boolean;
}
interface RegroupAnswer {
  dryRun: boolean;
  applied: boolean;
  unchanged: string[];
  lists: Partial<Record<List, ListReport>>;
}
interface ListState {
  regrouped: boolean;
  confirmed?: { at: string; by: string };
}

type Row = RegroupRow & { list: List };

const stateKey = ['pinned', 'regroup-state'] as const;

async function readState(): Promise<Record<List, ListState>> {
  const out = {} as Record<List, ListState>;
  for (const list of LISTS) {
    const answer = await request<ListState>(`/api/pinned/${list}`);
    out[list] = answer.ok ? answer.value : { regrouped: false };
  }
  return out;
}

const columns: readonly DataColumn<Row>[] = [
  { id: 'pn', header: 'Part number', fixed: true, mono: true, cell: (r) => r.partNumber, sortValue: (r) => r.partNumber },
  { id: 'list', header: 'Kind', cell: (r) => LIST_NOUN[r.list], sortValue: (r) => r.list, width: 90 },
  {
    id: 'records',
    header: 'Records',
    numeric: true,
    width: 80,
    title: 'Records that become this item (each stays as a placement key)',
    cell: (r) => <span title={r.revisions.flatMap((v) => v.keys).join('\n')}>{r.revisions.reduce((n, v) => n + v.keys.length, 0)}</span>,
    sortValue: (r) => r.revisions.reduce((n, v) => n + v.keys.length, 0),
  },
  {
    id: 'revisions',
    header: 'Revisions',
    cell: (r) => (
      <span className="flex flex-wrap gap-1">
        {r.revisions.map((v) => (
          <Chip
            key={v.label}
            tone={v.released ? (v.basis === 'proposal' ? 'warn' : 'ok') : 'neutral'}
            title={`${v.released ? `Released (${v.basis ?? 'mapping'})` : 'Working'} · ${v.variants} build${v.variants === 1 ? '' : 's'} · ${Object.entries(v.statuses).map(([s, n]) => `${n} ${s}`).join(', ')}`}
          >
            {v.label}
          </Chip>
        ))}
      </span>
    ),
  },
  { id: 'lifecycle', header: 'Lifecycle', width: 100, cell: (r) => <LifecycleChip lifecycle={r.lifecycle} />, sortValue: (r) => r.lifecycle },
];

export function BoardRegroupSettings(): JSX.Element {
  const client = useQueryClient();
  const state = useQuery({ queryKey: stateKey, queryFn: readState, retry: false });
  const [basis, setBasis] = useState<'proposal' | 'mapping'>('proposal');
  const [mapping, setMapping] = useState('');
  const [report, setReport] = useState<{ answer: RegroupAnswer; input: string }>();
  const [busy, setBusy] = useState<string>();
  const [ask, setAsk] = useState<'undo' | 'confirm'>();

  const input = basis === 'proposal' ? 'proposal' : mapping.trim();
  const body = (): { proposal: true } | { mapping: unknown } | undefined => {
    if (basis === 'proposal') return { proposal: true };
    try {
      return { mapping: JSON.parse(mapping) as unknown };
    } catch {
      toast.error('The release mapping is not JSON.');
      return undefined;
    }
  };

  const send = async (path: string, payload: object): Promise<RegroupAnswer | Record<string, unknown> | undefined> => {
    const out = await request<RegroupAnswer>(path, { method: 'POST', body: payload });
    if (!out.ok) {
      toast.error(out.message, out.hint === undefined ? {} : { description: out.hint });
      return undefined;
    }
    return out.value;
  };

  const run = async (dryRun: boolean): Promise<void> => {
    const payload = body();
    if (payload === undefined) return;
    setBusy(dryRun ? 'dry' : 'apply');
    const answer = (await send(`/api/admin/regroup-pinned${dryRun ? '?dryRun=1' : ''}`, payload)) as RegroupAnswer | undefined;
    setBusy(undefined);
    if (answer === undefined) return;
    setReport({ answer, input });
    if (!dryRun) {
      toast.success(answer.applied ? 'Regrouped' : 'Nothing changed');
      await client.invalidateQueries({ queryKey: ['pinned'] });
    }
  };

  const step = async (which: 'undo' | 'confirm'): Promise<void> => {
    setBusy(which);
    const answer = await send(`/api/admin/regroup-pinned/${which}`, {});
    setBusy(undefined);
    setAsk(undefined);
    if (answer === undefined) return;
    toast.success(which === 'undo' ? 'Regroup undone; records untouched' : 'Regroup kept for good');
    setReport(undefined);
    await client.invalidateQueries({ queryKey: ['pinned'] });
  };

  const lists = state.data;
  const regrouped = lists !== undefined && LISTS.some((l) => lists[l].regrouped);
  const confirmed = lists !== undefined && LISTS.every((l) => !lists[l].regrouped || lists[l].confirmed !== undefined);
  const rows: Row[] = report === undefined ? [] : LISTS.flatMap((l) => (report.answer.lists[l]?.rows ?? []).map((r) => ({ ...r, list: l })));
  const problems = report === undefined ? [] : LISTS.flatMap((l) => report.answer.lists[l]?.problems ?? []).filter((p) => p.code !== 'proposal');
  const counts = report === undefined ? undefined : LISTS.map((l) => report.answer.lists[l]?.counts).filter((c) => c !== undefined);
  const total = (k: keyof ListReport['counts']): number => (counts ?? []).reduce((n, c) => n + c[k], 0);
  const stale = report !== undefined && report.input !== input;

  return (
    <div className="mt-6 flex flex-col gap-2" data-testid="board-regroup">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">Boards as items</h2>
        {lists === undefined ? null : LISTS.map((l) => (
          <Chip key={l} tone={lists[l].confirmed !== undefined ? 'ok' : lists[l].regrouped ? 'info' : 'neutral'} title={lists[l].confirmed === undefined ? undefined : `Confirmed by ${lists[l].confirmed!.by} on ${lists[l].confirmed!.at.slice(0, 10)}`}>
            {LIST_NOUN[l]}s: {lists[l].confirmed !== undefined ? 'confirmed' : lists[l].regrouped ? 'regrouped' : 'not regrouped'}
          </Chip>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl
          aria-label="Which revisions are released"
          value={basis}
          onValueChange={(v) => setBasis(v as 'proposal' | 'mapping')}
          options={[{ value: 'proposal', label: 'From status' }, { value: 'mapping', label: 'Release mapping' }]}
        />
        <Button loading={busy === 'dry'} disabled={basis === 'mapping' && mapping.trim() === ''} onClick={() => void run(true)}>Dry run</Button>
        <Button variant="primary" loading={busy === 'apply'} disabled={report === undefined || stale} title={report === undefined || stale ? 'Dry run this input first' : undefined} onClick={() => void run(false)}>Apply</Button>
        <Button variant="ghost" loading={busy === 'undo'} disabled={!regrouped || confirmed} onClick={() => setAsk('undo')}>Undo</Button>
        <Button variant="ghost" loading={busy === 'confirm'} disabled={!regrouped || confirmed} onClick={() => setAsk('confirm')}>Confirm</Button>
      </div>
      {basis === 'mapping' ? (
        <div className="flex flex-col gap-1">
          <Textarea
            mono
            className="min-h-24"
            aria-label="Release mapping (JSON)"
            placeholder='{ "format": "wirehub/release-mapping@1", "source": "…", "items": [{ "partNumber": "PCA-00001", "released": ["Rev3"] }] }'
            value={mapping}
            spellCheck={false}
            onChange={(e) => setMapping(e.target.value)}
          />
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Release mapping file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file !== undefined) void file.text().then(setMapping);
            }}
          />
        </div>
      ) : null}
      {report === undefined ? null : (
        <>
          <div className="text-2xs text-faint" data-testid="board-regroup-counts">
            {report.answer.dryRun ? 'Dry run' : report.answer.applied ? 'Applied' : 'Unchanged'}: {total('records')} records → {total('items')} items, {total('revisions')} revisions, {total('released')} released
            {stale ? ' · input changed since' : ''}
          </div>
          {problems.length === 0 ? null : (
            <ul className="text-2xs text-warn" aria-label="Problems">
              {problems.map((p, i) => <li key={i}>{p.message}</li>)}
            </ul>
          )}
          <DataTable label="Regroup" rows={rows} columns={columns} getRowId={(r) => `${r.list}/${r.item}`} empty="No records with a part number and a revision." noColumnMenu />
        </>
      )}
      <ConfirmDialog
        open={ask !== undefined}
        title={ask === 'undo' ? 'Undo the regroup?' : 'Keep the regroup for good?'}
        confirmLabel={ask === 'undo' ? 'Undo' : 'Confirm'}
        destructive={ask === 'undo'}
        busy={busy === ask}
        onConfirm={() => void step(ask!)}
        onCancel={() => setAsk(undefined)}
      >
        {ask === 'undo' ? 'The items go; the records were never changed.' : 'Undo is no longer possible afterwards.'}
      </ConfirmDialog>
    </div>
  );
}
