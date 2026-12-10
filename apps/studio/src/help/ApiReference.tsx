/**
 * The API reference in the in-app help (`/help/reference/api/`): this hub's own route table, read
 * from `GET /api/openapi.json` (server/api-routes.ts), one table per feature: method, path under
 * the stable prefix `/api/v1`, what it does and the token scope it needs.
 */

import { useEffect, useState, type JSX } from 'react';

interface Operation {
  summary?: string;
  tags?: string[];
  'x-wirehub-scope'?: string;
}
interface OpenApi {
  info?: { version?: string };
  paths?: Record<string, Record<string, Operation>>;
}

interface Row {
  method: string;
  path: string;
  summary: string;
  scope: string;
}

export function ApiReference(): JSX.Element {
  const [doc, setDoc] = useState<OpenApi | 'failed'>();
  useEffect(() => {
    let live = true;
    void fetch('/api/openapi.json')
      .then((r) => (r.ok ? (r.json() as Promise<OpenApi>) : Promise.reject(new Error(String(r.status)))))
      .then((d) => live && setDoc(d), () => live && setDoc('failed'));
    return () => {
      live = false;
    };
  }, []);
  const groups = new Map<string, Row[]>();
  if (doc !== undefined && doc !== 'failed') {
    for (const [path, ops] of Object.entries(doc.paths ?? {})) {
      for (const [method, op] of Object.entries(ops)) {
        const tag = op.tags?.[0] ?? 'api';
        const rows = groups.get(tag) ?? [];
        rows.push({ method: method.toUpperCase(), path: `/api/v1${path}`, summary: op.summary ?? '', scope: op['x-wirehub-scope'] ?? '' });
        groups.set(tag, rows);
      }
    }
  }
  return (
    <>
      <h1>API reference</h1>
      <p>
        Every route of this hub, under the stable prefix <code>/api/v1</code> (<code>/api</code> answers the same). The machine-readable form:{' '}
        <a href="/api/openapi.json" target="_blank" rel="noreferrer">/api/openapi.json</a> (OpenAPI 3.1). How to pair an outside system:{' '}
        <a href="../integration/">Pairing a business system</a>.
      </p>
      {doc === undefined ? <p>Loading…</p> : null}
      {doc === 'failed' ? <p>This hub did not answer its API description.</p> : null}
      {[...groups.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([tag, rows]) => (
        <section key={tag}>
          <h2 id={`api-${tag}`}>{tag}</h2>
          <div className="table-wrap">
            <table>
              <thead>
                <tr><th>Method</th><th>Path</th><th>What it does</th><th>Token scope</th></tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.method} ${r.path}`}>
                    <td><code>{r.method}</code></td>
                    <td><code>{r.path}</code></td>
                    <td>{r.summary}</td>
                    <td>{r.scope}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </>
  );
}
