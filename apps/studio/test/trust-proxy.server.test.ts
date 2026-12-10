/** WIREHUB_TRUST_PROXY: forwarded headers count only behind a trusted proxy. */

import { describe, expect, it } from 'vitest';

import { clientAddress, requestHost, requestOrigin, trustProxy } from '../server/env.ts';

const forwarded = new Request('http://10.0.0.5:5183/api/designs', { headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'hub.example.com' } });

describe('trusted proxy', () => {
  it('is off unless asked', () => {
    expect(trustProxy({})).toBe(false);
    expect(requestOrigin(forwarded, {})).toBe('http://10.0.0.5:5183');
    expect(clientAddress(forwarded.headers, '10.0.0.1', {})).toBe('10.0.0.1');
  });
  it('reads the forwarded client, scheme and host when on', () => {
    const env = { WIREHUB_TRUST_PROXY: '1' };
    expect(trustProxy(env)).toBe(true);
    expect(requestOrigin(forwarded, env)).toBe('https://hub.example.com');
    expect(clientAddress(new Headers({ 'x-forwarded-for': '198.51.100.9' }), '10.0.0.1', env)).toBe('198.51.100.9');
    expect(clientAddress(new Headers(), '10.0.0.1', env)).toBe('10.0.0.1');
  });
  it('takes the right-most untrusted hop, never an entry the client sent itself', () => {
    // the client sent "203.0.113.7"; the one proxy appended the address it saw, 198.51.100.9
    const spoofed = new Headers({ 'x-forwarded-for': '203.0.113.7, 198.51.100.9' });
    expect(clientAddress(spoofed, '10.0.0.1', { WIREHUB_TRUST_PROXY: '1' })).toBe('198.51.100.9');
    // two proxies append (a CDN, then the local proxy): the client is second from the right
    expect(clientAddress(new Headers({ 'x-forwarded-for': '203.0.113.7, 198.51.100.9, 192.0.2.4' }), '10.0.0.1', { WIREHUB_TRUST_PROXY: '1', WIREHUB_TRUST_PROXY_HOPS: '2' })).toBe('198.51.100.9');
    // the scheme and host follow the same rule: a client-sent entry on the left never counts
    const appended = new Request('http://10.0.0.5:5183/api/designs', { headers: { 'x-forwarded-proto': 'http, https', 'x-forwarded-host': 'evil.example, hub.example.com' } });
    expect(requestOrigin(appended, { WIREHUB_TRUST_PROXY: '1' })).toBe('https://hub.example.com');
    expect(requestHost('evil.example, hub.example.com', '10.0.0.5:5183', {})).toBe('hub.example.com');
    expect(requestHost(undefined, '10.0.0.5:5183', {})).toBe('10.0.0.5:5183');
  });
});
