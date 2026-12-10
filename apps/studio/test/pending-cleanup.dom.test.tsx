// @vitest-environment jsdom
/** The Jobs page says which removed files wait for clean-up (cs-fyq). */

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { PendingCleanup } from '../src/routes/JobsRoute.tsx';

const realFetch = globalThis.fetch;
afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

const serve = (body: unknown): void => {
  globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch;
};
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><PendingCleanup /></QueryClientProvider>);

it('shows removed files as pending clean-up with count, size, last and next run', async () => {
  serve({
    available: true,
    pending: { count: 3, bytes: 3 * 1048576, marked: { count: 1, bytes: 1048576 }, unmarked: { count: 2, bytes: 2 * 1048576 }, earliestDeleteAt: '2026-12-01T10:00:00.000Z', retentionDays: 30, nextRunAt: '2026-11-06T09:30:00.000Z' },
    lastRun: { id: 'x', status: 'done', at: '2026-11-05T09:30:00.000Z' },
  });
  mount();
  const note = await screen.findByTestId('pending-cleanup');
  expect(note.textContent).toContain('Pending clean-up: 3 files (3.0 MB)');
  expect(note.textContent).toContain('2 wait for the next clean-up run');
  expect(note.textContent).toContain('1 are held 30 days');
  expect(note.textContent).toContain('Last ran');
  expect(note.textContent).toContain('Next run');
});

it('shows nothing once the job has removed them', async () => {
  serve({ available: true, pending: { count: 0, bytes: 0, marked: { count: 0, bytes: 0 }, unmarked: { count: 0, bytes: 0 }, retentionDays: 30 } });
  mount();
  await waitFor(() => expect(globalThis.fetch).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 20));
  expect(screen.queryByTestId('pending-cleanup')).toBeNull();
});
