/**
 * `?dryRun=1` never writes: every write route in the `/api`
 * index is classified in `dry-run-routes.ts` — it previews (and answers a
 * preview or a refusal) or it cannot (and is refused with 400 before it runs).
 * A new route fails here until it is classified.
 */

import { loadDb, loadDesign } from '@wirehub/catalog';
import type { Db } from '@wirehub/model';
import { describe, expect, it } from 'vitest';

import { handleWorkbenchRequest, type WorkbenchDeps } from '../server/api.ts';
import { formatDesignJson, type DesignStore } from '../server/designs.ts';
import { dryRunClass, honoursDryRun, isDryRunAnswer } from '../server/dry-run-routes.ts';
import type { WebhookEmitter } from '../server/webhooks/emitter.ts';

const db: Db = loadDb();

function memoryStore(): DesignStore & { files: Map<string, string> } {
  const seed = loadDesign('de9-crossover');
  const files = new Map<string, string>([[seed.id, formatDesignJson(seed)]]);
  return {
    files,
    list: () => [...files.keys()].map((id) => ({ id, label: id })),
    has: (id) => files.has(id),
    read: (id) => (files.has(id) ? JSON.parse(files.get(id) as string) : undefined),
    write: (id, design) => {
      const next = formatDesignJson(design);
      const changed = files.get(id) !== next;
      files.set(id, next);
      return { changed };
    },
    remove: (id) => void files.delete(id),
  };
}

/** `METHOD   /api/x/:id[?flag]` from the index, with its parameters filled in. */
function concrete(route: string): [string, string] | undefined {
  const [method = '', raw = ''] = route.trim().split(/\s+/);
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) || raw.includes('…')) return undefined;
  const path = (raw.split(/[[?]/)[0] ?? '')
    .replace(/\*path/g, 'data/x.json')
    .replace(/:[a-zA-Z]+/g, (p) => (p === ':id' ? 'de9-crossover' : 'x'));
  return [method, path];
}

describe('?dryRun=1 across the API', () => {
  it('previews or refuses every write route, and writes nothing', async () => {
    const store = memoryStore();
    const before = new Map(store.files);
    const emitted: unknown[] = [];
    const webhooks = { emit: async (events: unknown) => void emitted.push(events) } as unknown as WebhookEmitter;
    const deps: WorkbenchDeps = { designs: store, loadDb: () => db, webhooks };
    const index = await handleWorkbenchRequest({ method: 'GET', path: '/api' }, deps);
    const routes = (index.body as { routes: string[] }).routes.map(concrete).filter((r) => r !== undefined);
    expect(routes.length).toBeGreaterThan(50);
    const unclassified = routes.filter(([method, path]) => dryRunClass(method, path) === undefined);
    expect(unclassified, 'classify these in server/dry-run-routes.ts').toEqual([]);
    for (const [method, path] of routes) {
      const asked = `${path}?dryRun=1`;
      const answer = await handleWorkbenchRequest({ method, path: asked, body: {} }, deps).catch((error: Error) => ({ status: 599, body: { thrown: error.message } }));
      if (!honoursDryRun(method, asked)) {
        expect(answer.status, `${method} ${path}`).toBe(400);
        expect((answer.body as { error?: string }).error, `${method} ${path}`).toMatch(/cannot be dry-run/);
      } else if (answer.status < 400) {
        expect(isDryRunAnswer(answer.body), `${method} ${path} answered as a real write`).toBe(true);
      }
    }
    expect(store.files).toEqual(before);
    expect(emitted).toEqual([]);
  });
});
