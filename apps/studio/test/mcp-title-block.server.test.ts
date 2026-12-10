/** The MCP document tools pass a title block choice through to the API's `?titleBlock=` (docs/mcp.md). */

import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { afterEach, describe, expect, it } from 'vitest';

import type { ApiClient } from '../server/mcp/api-client.ts';
import { createWireHubMcpServer, documentPath, wireSpecPath } from '../server/mcp/tools.ts';

const calls: string[] = [];
const api: ApiClient = {
  async call(method, path) {
    calls.push(`${method} ${path}`);
    return { status: 200, ok: true, contentType: 'image/svg+xml', body: undefined, bytes: new TextEncoder().encode('<svg/>') };
  },
};

let client: Client | undefined;

async function connected(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createWireHubMcpServer(api).connect(a);
  client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
  return client;
}

afterEach(async () => {
  calls.length = 0;
  await client?.close();
  client = undefined;
});

describe('title block choice over MCP', () => {
  it('builds the routes with and without it', () => {
    expect(documentPath('de9-x', 'drawing', { format: 'svg', rev: '2', titleBlock: 'iso' })).toBe('/api/designs/de9-x/documents/drawing?format=svg&rev=2&titleBlock=iso');
    expect(documentPath('de9-x', 'drawing')).toBe('/api/designs/de9-x/documents/drawing');
    expect(wireSpecPath('w 1', { format: 'pdf', paper: 'letter', titleBlock: 'ansi' })).toBe('/api/definitions/wires/w%201/wire-spec?format=pdf&paper=letter&titleBlock=ansi');
    expect(wireSpecPath('w1')).toBe('/api/definitions/wires/w1/wire-spec');
  });

  it('generate_document and generate_wire_spec send titleBlock and list it in their schemas', async () => {
    const c = await connected();
    const tools = (await c.listTools()).tools;
    for (const name of ['generate_document', 'generate_wire_spec']) {
      const schema = tools.find((t) => t.name === name)?.inputSchema as { properties?: Record<string, { enum?: string[] }> } | undefined;
      expect(schema?.properties?.['titleBlock']?.enum?.slice().sort(), name).toEqual(['ansi', 'default', 'iso', 'studio']);
    }
    const doc = await c.callTool({ name: 'generate_document', arguments: { id: 'de9-x', kind: 'drawing', format: 'svg', titleBlock: 'studio' } });
    expect(doc.isError).toBeFalsy();
    const spec = await c.callTool({ name: 'generate_wire_spec', arguments: { id: 'w1', format: 'svg', titleBlock: 'iso' } });
    expect(spec.isError).toBeFalsy();
    await c.callTool({ name: 'generate_document', arguments: { id: 'de9-x', kind: 'bom' } });
    expect(calls).toEqual([
      'GET /api/designs/de9-x/documents/drawing?format=svg&titleBlock=studio',
      'GET /api/designs/de9-x/documents/drawing/caveats',
      'GET /api/definitions/wires/w1/wire-spec?format=svg&titleBlock=iso',
      'GET /api/designs/de9-x/documents/bom',
    ]);
    // a layout the API does not draw is refused before any request
    const bad = await c.callTool({ name: 'generate_document', arguments: { id: 'de9-x', kind: 'drawing', titleBlock: 'din' } });
    expect(bad.isError).toBe(true);
    expect(calls).toHaveLength(4);
  });
});
