/**
 * The change store on files (`<dir>/state.json`, written atomically, one writer at a time) and in
 * memory; Postgres is `pg/changes.ts`. Same shape, same refusals.
 */

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { writeFileAtomic } from '../atomic-write.ts';
import { ChangeError, type ChangeRecord, type ChangeStore } from './types.ts';

export const newChangeId = (): string => `chg-${randomBytes(5).toString('hex')}`;

function apply(all: ChangeRecord[], record: Omit<ChangeRecord, 'events'>, expected: number | undefined, events: ChangeRecord['events']): ChangeRecord {
  const at = all.findIndex((r) => r.number === record.number);
  if (expected === undefined) {
    if (at >= 0) throw new ChangeError(409, `${record.number} exists already.`, 'Nothing was written. Try again: a new number is drawn.');
    const next: ChangeRecord = { ...record, version: 1, events: [...events] };
    all.push(next);
    return next;
  }
  const current = all[at];
  if (current === undefined) throw new ChangeError(404, `There is no ${record.number}.`);
  if (current.version !== expected) throw new ChangeError(409, `${record.number} was changed by someone else.`, 'Nothing was written. Reload it and try again.');
  const next: ChangeRecord = { ...record, version: expected + 1, events: [...current.events, ...events] };
  all[at] = next;
  return next;
}

export function memoryChangeStore(): ChangeStore {
  const all: ChangeRecord[] = [];
  return {
    backend: 'memory',
    list: async () => structuredClone(all),
    get: async (number) => structuredClone(all.find((r) => r.number === number)),
    save: async (record, expected, events) => structuredClone(apply(all, record, expected, events)),
  };
}

export function fileChangeStore(dir: string): ChangeStore {
  const path = join(dir, 'state.json');
  const load = (): ChangeRecord[] => {
    if (!existsSync(path)) return [];
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { records?: ChangeRecord[] };
    return Array.isArray(parsed.records) ? parsed.records : [];
  };
  let queue: Promise<unknown> = Promise.resolve();
  return {
    backend: 'files',
    list: async () => load(),
    get: async (number) => load().find((r) => r.number === number),
    save: (record, expected, events) => {
      const run = queue.then(() => {
        const all = load();
        const out = apply(all, record, expected, events);
        mkdirSync(dir, { recursive: true });
        writeFileAtomic(path, `${JSON.stringify({ records: all }, null, 1)}\n`);
        return out;
      });
      queue = run.catch(() => undefined);
      return run;
    },
  };
}
