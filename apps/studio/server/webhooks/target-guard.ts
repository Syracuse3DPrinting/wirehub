/**
 * Where an outbound webhook may go. A delivery is a POST the hub makes from
 * inside its own network, so an address the owner types could otherwise reach
 * what only the hub should: the container's own loopback, the stack's internal
 * services (the tool runner's Docker socket proxy above all), a cloud metadata
 * endpoint or the LAN.
 *
 * - Always refused: single-label host names (`tool-proxy`, `postgres` — the
 *   stack's service names), `localhost` and `*.localhost`, `*.internal`, the
 *   Docker API ports 2375/2376, and the unspecified, link-local (cloud
 *   metadata), multicast and reserved addresses.
 * - Refused unless the owner opts in (`WIREHUB_WEBHOOK_ALLOW_PRIVATE`, Settings
 *   › Integrations): private, shared (CGNAT, tailnets), unique-local and
 *   loopback addresses — a receiver on the LAN.
 *
 * Checked when a subscription is saved (the address as written) and again at
 * every delivery, where the host name's resolved addresses are checked and the
 * connection goes to exactly the address that was checked (no second lookup a
 * rebinding DNS server could answer differently).
 */

import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP } from 'node:net';

type Env = Readonly<Record<string, string | undefined>>;

/** `WIREHUB_WEBHOOK_ALLOW_PRIVATE=1`: the owner's opt-in to receivers on private addresses. */
export function webhookAllowPrivate(env: Env): boolean {
  return /^(1|true|yes|on)$/i.test((env['WIREHUB_WEBHOOK_ALLOW_PRIVATE'] ?? '').trim());
}

const DOCKER_API_PORTS = new Set(['2375', '2376']);

const never = new BlockList();
for (const [net, prefix] of [['0.0.0.0', 8], ['169.254.0.0', 16], ['224.0.0.0', 4], ['240.0.0.0', 4], ['192.0.0.0', 24], ['192.0.2.0', 24], ['198.51.100.0', 24], ['203.0.113.0', 24]] as const) never.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::', 96], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32]] as const) never.addSubnet(net, prefix, 'ipv6');

const privateNets = new BlockList();
for (const [net, prefix] of [['10.0.0.0', 8], ['172.16.0.0', 12], [[192, 168, 0, 0].join('.'), 16], [[100, 64, 0, 0].join('.'), 10], ['127.0.0.0', 8], ['198.18.0.0', 15]] as const) privateNets.addSubnet(net, prefix, 'ipv4');
for (const [net, prefix] of [['::1', 128], ['fc00::', 7], ['64:ff9b::', 96]] as const) privateNets.addSubnet(net, prefix, 'ipv6');

/** An IPv4-mapped IPv6 address (`::ffff:10.0.0.1`, or as a URL writes it `::ffff:a00:1`) is that IPv4 address. */
function unmapped(address: string): { address: string; family: 'ipv4' | 'ipv6' } | undefined {
  const bare = address.replace(/^\[|\]$/g, '');
  const dotted = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (dotted !== null && isIP(dotted[1]!) === 4) return { address: dotted[1]!, family: 'ipv4' };
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(bare);
  if (hex !== null) {
    const hi = parseInt(hex[1]!, 16);
    const lo = parseInt(hex[2]!, 16);
    return { address: `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`, family: 'ipv4' };
  }
  const kind = isIP(bare);
  return kind === 4 ? { address: bare, family: 'ipv4' } : kind === 6 ? { address: bare, family: 'ipv6' } : undefined;
}

/** Why a delivery may not go to this IP address, or `undefined` when it may. */
export function addressProblem(address: string, allowPrivate: boolean): string | undefined {
  const ip = unmapped(address);
  if (ip === undefined) return `${address} is not an IP address`;
  // any other spelling of a mapped address is refused rather than guessed at
  if (ip.family === 'ipv6' && /^(::ffff:|::ffff:0:)/i.test(ip.address)) return `${address} is a mapped address; give the IPv4 address`;
  if (privateNets.check(ip.address, ip.family)) return allowPrivate ? undefined : `${address} is a private or loopback address; an owner allows receivers on the local network with WIREHUB_WEBHOOK_ALLOW_PRIVATE (Settings, Integrations)`;
  // (::/96 also holds the IPv4-compatible forms, ::7f00:1 among them)
  if (never.check(ip.address, ip.family)) return `${address} is an unspecified, reserved, link-local or multicast address, which a webhook never goes to`;
  return undefined;
}

/**
 * Why a delivery may not go to `url` as written (no DNS lookup), or
 * `undefined`. The host's addresses are checked again at delivery.
 */
export function targetProblem(url: URL, allowPrivate: boolean): string | undefined {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (DOCKER_API_PORTS.has(url.port)) return `port ${url.port} is the Docker API, which a webhook never goes to`;
  if (isIP(host) !== 0) return addressProblem(host, allowPrivate);
  if (host === 'localhost' || host.endsWith('.localhost')) return 'localhost is this server itself';
  if (host.endsWith('.internal')) return `${host} is an internal name of the server's own network`;
  // a name without a dot is one of the stack's own services (tool-proxy, postgres …) or a search-domain guess
  if (!host.includes('.')) return `${host} is a single-label name, which on the server means one of its own services; use a full domain name or an IP address`;
  return undefined;
}

/** A `lookup` that refuses a host name whose addresses include one a delivery may not go to. */
export function guardedLookup(allowPrivate: boolean): (hostname: string, options: object, callback: (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void) => void {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...(options as object), all: true }, (error, addresses) => {
      if (error !== null) return callback(error, '');
      const list = addresses as LookupAddress[];
      const bad = list.map((a) => addressProblem(a.address, allowPrivate)).find((p) => p !== undefined);
      if (bad !== undefined || list.length === 0) {
        const refusal = new Error(`${hostname} resolves to ${bad ?? 'no address'}`) as NodeJS.ErrnoException;
        refusal.code = 'EWEBHOOKTARGET';
        return callback(refusal, '');
      }
      if ((options as { all?: boolean }).all === true) return callback(null, list);
      return callback(null, list[0]!.address, list[0]!.family);
    });
  };
}

/**
 * POST `body` to `url` through the guarded lookup: redirects are not followed
 * and the answer is drained. Resolves with the status, or rejects with what
 * went wrong (a refused target included).
 */
export function guardedPost(url: string, init: { headers: Record<string, string>; body: string; signal: AbortSignal; allowPrivate: boolean }): Promise<{ status: number }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const problem = targetProblem(target, init.allowPrivate);
    if (problem !== undefined) return reject(new Error(`the address is refused: ${problem}`));
    const send = target.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(target, { method: 'POST', headers: { ...init.headers, 'content-length': String(Buffer.byteLength(init.body)) }, signal: init.signal, lookup: guardedLookup(init.allowPrivate) as never }, (res: IncomingMessage) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(init.body);
  });
}
