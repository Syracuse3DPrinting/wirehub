// @vitest-environment jsdom
/** The base's generic compare (cs-5k1.21): a field diff of two records of one kind. */

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { RecordCompare } from '../src/panels/RecordCompare.tsx';
import type { RevisionsAdapter } from '../src/revisions.ts';
import { diffRecords, libraryRecord } from '../src/record-diff.ts';
import { choose } from './choose.ts';
import { loadDbFromDisk } from './fixture.ts';

const db = loadDbFromDisk();
afterEach(cleanup);

describe('diffRecords', () => {
  it('flattens, keys arrays of id-bearing objects by id, and names what changed or is on one side only', () => {
    const rows = diffRecords(
      { id: 'x', label: 'One', pins: [{ id: '1', signal: 'a' }, { id: '2', signal: 'b' }], only: 1, tags: ['p', 'q'] },
      { id: 'y', label: 'One', pins: [{ id: '2', signal: 'c' }, { id: '1', signal: 'a' }], extra: true, tags: ['p'] },
    );
    const by = Object.fromEntries(rows.map((r) => [r.path, r.status]));
    expect(by).toMatchObject({ id: 'changed', label: 'same', 'pins[1].signal': 'same', 'pins[2].signal': 'changed', only: 'only-a', extra: 'only-b', 'tags[0]': 'same', 'tags[1]': 'only-a' });
  });

  it('two equal records have no differing rows', () => {
    const c = db.connectors[0]!;
    expect(diffRecords(c, structuredClone(c)).every((r) => r.status === 'same')).toBe(true);
  });
});

describe('RecordCompare', () => {
  it('asks for the second record, then shows only the differing fields, and unchanged ones on request', async () => {
    const [first, second] = db.components;
    render(<RecordCompare db={db} a={{ kind: 'components', id: first!.id }} onClose={vi.fn()} />);
    expect(screen.queryByRole('table')).toBeNull();
    // offered by name and part number, never by id
    await choose('Compare with', `${second!.label}${second!.partNumber === undefined ? '' : ` · ${second!.partNumber}`}`);
    const table = await screen.findByRole('table', { name: 'Field differences' });
    const paths = within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('code')!.textContent);
    expect(paths).toContain('id');
    const shown = paths.length;
    fireEvent.click(screen.getByLabelText(/show unchanged fields/));
    expect(within(table).getAllByRole('row').length - 1).toBeGreaterThanOrEqual(shown);
  });

  it('opens with both records when both are given, and closes', async () => {
    const [first, second] = db.mechanicals!;
    const onClose = vi.fn();
    render(<RecordCompare db={db} a={{ kind: 'mechanicals', id: first!.id }} b={{ kind: 'mechanicals', id: second!.id }} onClose={onClose} />);
    expect(await screen.findByRole('table', { name: 'Field differences' })).toBeTruthy();
    expect(libraryRecord(db, 'mechanicals', first!.id)).toBe(first);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('compares a record with one of its revisions, in fields and in 2D', async () => {
    const c = db.connectors[0]!;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>';
    const revisions: RevisionsAdapter = {
      list: async () => ({ ok: true, value: { kind: 'connectors', id: c.id, label: c.label, current: {}, revisions: [{ rev: 1, note: 'older', savedAt: '2026-10-05T00:00:00.000Z', savedBy: '', type: 'connector', id: c.id, hasArt: true, label: 'Rev 1-dev.1', labelKind: 'save', released: false, state: 'saved', tag: '' }], external: [], whereUsed: { byRev: {}, unrecorded: [] }, etag: '' } }),
      read: async () => ({ ok: true, value: { format: 'wirehub/item-revision@1', type: 'connector', id: c.id, rev: 1, note: 'older', savedAt: '2026-10-05T00:00:00.000Z', savedBy: '', history: [], record: { ...c, label: 'the old label' }, art: { view: 'mating-face', svg } } }),
      save: async () => ({ ok: false, message: 'not here' }),
      nextNumber: async () => ({ ok: false, message: 'not here' }),
    };
    render(<RecordCompare db={db} a={{ kind: 'connectors', id: c.id, rev: 1 }} b={{ kind: 'connectors', id: c.id }} revisions={revisions} onClose={vi.fn()} />);
    const table = await screen.findByRole('table', { name: 'Field differences' });
    await vi.waitFor(() => expect(table.textContent).toContain('the old label'));
    fireEvent.click(screen.getByRole('tab', { name: '2D' }));
    const twoD = screen.getByTestId('compare-2d');
    expect(within(twoD).getByAltText(`${c.label}${c.partNumber === undefined ? '' : ` · ${c.partNumber}`} Rev 1-dev.1`)).toBeTruthy();
    expect(twoD.textContent).toContain('no drawn art');
  });
});
