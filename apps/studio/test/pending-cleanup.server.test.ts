/**
 * Pending clean-up (cs-fyq): `GET /api/jobs/cleanup` answers the files waiting for the clean-up
 * job, the job's last run, and the next scheduled run; `nextDailyRun` reads the daily schedule.
 */

import { describe, expect, it } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { createJobService, memoryJobStore } from '../server/jobs/service.ts';
import type { CleanupPending } from '../server/jobs/types.ts';
import { nextDailyRun } from '../server/pg/gc.ts';

const pending: CleanupPending = { count: 3, bytes: 4096, marked: { count: 1, bytes: 1024 }, unmarked: { count: 2, bytes: 3072 }, retentionDays: 30 };

function depsWith(cleanup: (() => CleanupPending) | undefined): WorkbenchDeps {
  const store = memoryJobStore();
  return { jobs: createJobService({ store, runner: { describe: 'test', enqueue: async () => undefined } as never, kinds: ['blob-gc'], ...(cleanup === undefined ? {} : { cleanup }) }) } as unknown as WorkbenchDeps;
}

describe('GET /api/jobs/cleanup', () => {
  it('answers the pending files and the clean-up job state', async () => {
    const deps = depsWith(() => ({ ...pending, nextRunAt: '2026-11-06T04:30:00.000Z' }));
    const answer = await handleWorkbenchRequest({ method: 'GET', path: '/api/jobs/cleanup' }, deps);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ available: true, pending: { count: 3, bytes: 4096, unmarked: { count: 2 }, marked: { count: 1 }, nextRunAt: '2026-11-06T04:30:00.000Z' } });
  });

  it('says so when this hub keeps no clean-up (files backend)', async () => {
    const answer = await handleWorkbenchRequest({ method: 'GET', path: '/api/jobs/cleanup' }, depsWith(undefined));
    expect(answer.body).toEqual({ available: false });
  });

  it('refuses a write', async () => {
    expect((await handleWorkbenchRequest({ method: 'POST', path: '/api/jobs/cleanup', body: {} }, depsWith(() => pending))).status).toBe(405);
  });
});

describe('nextDailyRun', () => {
  it('finds the next daily time in the zone, today or tomorrow', () => {
    expect(nextDailyRun('30 4 * * *', new Date('2026-11-05T01:00:00Z'), 'UTC')?.toISOString()).toBe('2026-11-05T04:30:00.000Z');
    expect(nextDailyRun('30 4 * * *', new Date('2026-11-05T05:00:00Z'), 'UTC')?.toISOString()).toBe('2026-11-06T04:30:00.000Z');
    // New York is UTC-5 in November
    expect(nextDailyRun('30 4 * * *', new Date('2026-11-05T05:00:00Z'), 'America/New_York')?.toISOString()).toBe('2026-11-05T09:30:00.000Z');
    expect(nextDailyRun('*/5 * * * *', new Date(), 'UTC')).toBeUndefined();
  });
});
