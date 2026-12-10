#!/usr/bin/env node
/**
 * Turn every design's same-connector joint chains into pin bonds on a running
 * hub, through its API (`bondsFromJoints`, packages/model/src/pin-bonds.ts).
 *
 *   node scripts/migrate-bonds.mjs --hub https://hub.example.org --dry-run
 *   node scripts/migrate-bonds.mjs --hub https://hub.example.org [--design <id> ...]
 *
 * The API token is read from WIREHUB_API_TOKEN (never printed); a hub with the
 * login off needs none. For each design it reads the working copy and its
 * ETag (GET /api/designs/:id), converts, checks that the netlist is exactly the
 * same before and after (deriveNets over GET /api/db), prints the bonds it
 * makes and the joints they replace, and — unless --dry-run — saves with
 * If-Match (PUT /api/designs/:id). A design changed since it was read (409),
 * held under an edit lock (423) or refused for any other reason is reported
 * and skipped; nothing is retried. Saved versions are never touched: the next
 * released version carries the bonds.
 *
 * Exit status: 0 when every design was converted or needed nothing, 1 when any
 * was skipped or failed, 2 for a usage error.
 */

import { bondsFromJoints, deriveNets } from '../packages/model/src/index.ts';

function usage(message) {
  if (message) process.stderr.write(`${message}\n`);
  process.stderr.write('usage: node scripts/migrate-bonds.mjs --hub <url> [--dry-run] [--design <id>]...\n');
  process.exit(2);
}

function parseArgs(argv) {
  const out = { hub: undefined, dryRun: false, designs: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') out.dryRun = true;
    else if (arg === '--hub') out.hub = argv[(i += 1)];
    else if (arg === '--design') out.designs.push(argv[(i += 1)]);
    else if (arg === '--help' || arg === '-h') usage();
    else usage(`unknown argument ${arg}`);
  }
  if (out.hub === undefined || !/^https?:\/\//.test(out.hub)) usage('--hub <url> is required (http or https)');
  out.hub = out.hub.replace(/\/+$/, '');
  return out;
}

const netlist = (design, db) =>
  deriveNets(design, db)
    .map((net) => net.terminals.map((t) => t.key).sort().join(' '))
    .sort()
    .join('\n');

/**
 * Migrate the hub's designs. `fetchImpl` and `log` are injectable so the run
 * can be exercised against a stand-in server.
 */
export async function migrateHub({ hub, token, dryRun, designs: only = [], fetchImpl = fetch, log = (line) => process.stdout.write(`${line}\n`) }) {
  const headers = { accept: 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) };
  const get = async (path) => {
    const res = await fetchImpl(`${hub}${path}`, { headers });
    if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return { body: await res.json(), etag: res.headers.get('etag') ?? undefined };
  };

  const db = (await get('/api/db')).body;
  const ids = only.length > 0 ? only : (await get('/api/designs')).body.designs.map((d) => d.id);
  const summary = { converted: 0, unchanged: 0, skipped: 0 };

  for (const id of ids) {
    let read;
    try {
      read = await get(`/api/designs/${encodeURIComponent(id)}`);
    } catch (error) {
      log(`! ${id}: ${error.message}`);
      summary.skipped += 1;
      continue;
    }
    const before = read.body;
    const result = bondsFromJoints(before, db);
    if (!result.changed) {
      summary.unchanged += 1;
      continue;
    }
    if (netlist(result.design, db) !== netlist(before, db)) {
      log(`! ${id}: the nets would change — not migrated (please report this)`);
      summary.skipped += 1;
      continue;
    }
    log(`${dryRun ? '~' : '+'} ${id} (${before.label})`);
    for (const bond of result.bonds) {
      log(`    ${bond.instance}: bond ${bond.pins.join(', ')}${bond.label === undefined ? '' : ` (${bond.label})`}${bond.note === undefined ? '' : ` — note: ${bond.note}`}`);
      for (const joint of bond.joints) log(`      replaces ${joint}`);
    }
    if (dryRun) {
      summary.converted += 1;
      continue;
    }
    if (read.etag === undefined) {
      log(`! ${id}: the hub sent no ETag — not saved`);
      summary.skipped += 1;
      continue;
    }
    const res = await fetchImpl(`${hub}/api/designs/${encodeURIComponent(id)}`, {
      method: 'PUT',
      headers: { ...headers, 'content-type': 'application/json', 'if-match': read.etag },
      body: JSON.stringify(result.design),
    });
    if (res.ok) {
      summary.converted += 1;
      continue;
    }
    const why = res.status === 409 ? 'changed since it was read' : res.status === 423 ? 'held under an edit lock' : `refused`;
    log(`! ${id}: ${why} (${res.status}) — skipped. ${(await res.text()).slice(0, 300)}`);
    summary.skipped += 1;
  }
  log(`${dryRun ? 'dry run: would convert' : 'converted'} ${summary.converted}, unchanged ${summary.unchanged}, skipped ${summary.skipped}`);
  return summary;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = parseArgs(process.argv.slice(2));
  migrateHub({ hub: args.hub, token: process.env.WIREHUB_API_TOKEN, dryRun: args.dryRun, designs: args.designs })
    .then((summary) => process.exit(summary.skipped > 0 ? 1 : 0))
    .catch((error) => {
      process.stderr.write(`${error.message}\n`);
      process.exit(1);
    });
}
