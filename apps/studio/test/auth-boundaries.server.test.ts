/** Security boundaries of the login gate's helpers: the sign-in redirect, batch paths, webhook targets. */

import { describe, expect, it } from 'vitest';

import { safeNext } from '../server/auth/gate.ts';
import { batchRefusal } from '../server/batch.ts';
import { targetProblem } from '../server/webhooks/target-guard.ts';

describe('safeNext (A5)', () => {
  it('keeps a same-origin path and refuses anything a browser would read as another origin', () => {
    expect(safeNext('/designs/x?tab=bom#a')).toBe('/designs/x?tab=bom#a');
    for (const bad of ['//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', '/\r\n/evil.example', '/x\\..\\..\\', 'https://evil.example', '/sign-in?next=/', undefined]) {
      expect(safeNext(bad), JSON.stringify(bad)).toBe('/');
    }
  });
});

describe('batch request paths (A6)', () => {
  it('refuses a non-canonical spelling, so the per-request checks see the route that answers', () => {
    expect(batchRefusal({ method: 'PUT', path: '/api/docs/data/x.json' })).toBeUndefined();
    for (const path of ['/api//docs/data/x.json', '/api/docs/', '/api/./docs/x', '/api/designs/../docs/x']) expect(batchRefusal({ method: 'PUT', path }), path).toBeDefined();
    // an encoded prefix is still that prefix
    expect(batchRefusal({ method: 'POST', path: '/api/%6Cocks/acquire' })).toBeDefined();
  });
});

describe('webhook targets (A7)', () => {
  const problem = (url: string, allowPrivate = false): string | undefined => targetProblem(new URL(url), allowPrivate);
  it('never goes to the stack itself, link-local or the Docker API', () => {
    for (const url of ['http://tool-proxy:2375/containers/json', 'http://postgres/', 'http://localhost:5183/api', 'http://169.254.169.254/latest', 'http://[::]/', 'http://0.0.0.0/', 'http://host.docker.internal/', 'https://hooks.example.com:2375/']) {
      expect(problem(url, true), url).toBeDefined();
    }
  });
  it('goes to private and loopback addresses only with the owner opt-in', () => {
    for (const url of ['http://10.1.2.3/hook', 'http://172.20.1.20/hook', `http://${[100, 64, 0, 1].join('.')}/hook`, 'http://127.0.0.1:8080/hook', 'http://[::1]/hook', 'http://[::ffff:10.0.0.1]/hook']) {
      expect(problem(url), url).toBeDefined();
      expect(problem(url, true), url).toBeUndefined();
    }
    expect(problem('https://hooks.example.com/wirehub')).toBeUndefined();
  });
});
