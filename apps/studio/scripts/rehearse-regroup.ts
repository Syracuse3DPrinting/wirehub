/**
 * Rehearsal capture for the board regroup (`specs/item-backbone.md` §9.1, `docs/board-items.md`):
 * read-only API calls against a hub (a throwaway copy, never a live one), written as one JSON file
 * to compare before and after `POST /api/admin/regroup-pinned`.
 *
 *   node --experimental-strip-types apps/studio/scripts/rehearse-regroup.ts <base-url> <out.json> [cookie]
 *   node --experimental-strip-types apps/studio/scripts/rehearse-regroup.ts --diff <before.json> <after.json>
 *
 * Per design: the issues (codes and counts), the nets (`deriveNets`), and per placed board or
 * mechanical part the record, its art manifest and model link (hashed). Per board and mechanical
 * record: where used. Per released design version: the document package hash.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

import { deriveNets, stableJson, type CableDesign, type Db } from '@wirehub/model';

const sha = (v: unknown): string => createHash('sha256').update(typeof v === 'string' ? v : stableJson(v)).digest('hex').slice(0, 16);

async function capture(base: string, out: string, cookie?: string): Promise<void> {
  const get = async (path: string): Promise<{ status: number; body: unknown }> => {
    const res = await fetch(`${base}${path}`, { headers: cookie === undefined ? {} : { cookie } });
    const textBody = await res.text();
    let body: unknown = textBody;
    try { body = JSON.parse(textBody); } catch { /* text */ }
    return { status: res.status, body };
  };
  const db = (await get('/api/db')).body as Db;
  const list = ((await get('/api/designs')).body as { designs?: { id: string }[] } | { id: string }[]);
  const ids = (Array.isArray(list) ? list : (list.designs ?? [])).map((d) => d.id).sort();
  const designs: Record<string, unknown> = {};
  const art = new Map<string, string>();
  const models = new Map<string, string>();
  const artOf = async (id: string): Promise<string> => {
    if (!art.has(id)) { const r = await get(`/api/depictions/${encodeURIComponent(id)}`); art.set(id, `${r.status}:${sha(r.body)}`); }
    return art.get(id)!;
  };
  const modelOf = async (kind: string, id: string): Promise<string> => {
    const k = `${kind}/${id}`;
    if (!models.has(k)) { const r = await get(`/api/models/${kind}/${encodeURIComponent(id)}`); models.set(k, `${r.status}:${sha(r.body)}`); }
    return models.get(k)!;
  };
  let versionsReleased = 0;
  const packages: Record<string, string> = {};
  for (const id of ids) {
    const design = (await get(`/api/designs/${encodeURIComponent(id)}`)).body as CableDesign & { design?: CableDesign };
    const d = (design.design ?? design) as CableDesign;
    const issues = (await get(`/api/designs/${encodeURIComponent(id)}/issues`)).body as { issues?: { code: string; severity: string }[] } | { code: string; severity: string }[];
    const list = Array.isArray(issues) ? issues : (issues.issues ?? []);
    const counts = { error: list.filter((i) => i.severity === 'error').length, warning: list.filter((i) => i.severity === 'warning').length };
    const nets = sha(deriveNets(d, db).map((n) => stableJson(n)).sort());
    const placements: Record<string, unknown> = {};
    for (const inst of d.instances?.pcbas ?? []) {
      const rec = db.pcbas.find((p) => p.id === inst.def);
      placements[`pcba:${inst.id}`] = { def: inst.def, record: sha(rec ?? null), art: await artOf(inst.def), model: await modelOf('pcbas', inst.def), build: rec?.build ?? null, revision: rec?.revision ?? null };
    }
    for (const inst of (d.instances as { mechanicals?: { id: string; def: string }[] }).mechanicals ?? []) {
      const rec = (db.mechanicals ?? []).find((p) => p.id === inst.def);
      placements[`mech:${inst.id}`] = { def: inst.def, record: sha(rec ?? null), model: await modelOf('mechanicals', inst.def) };
    }
    const versions = (await get(`/api/designs/${encodeURIComponent(id)}/versions`)).body as { revisions?: { rev: number; released?: boolean }[] };
    for (const v of versions.revisions ?? []) {
      if (v.released !== true) continue;
      versionsReleased += 1;
      const m = (await get(`/api/designs/${encodeURIComponent(id)}/versions/${v.rev}/documents`)).body as { packageHash?: string };
      packages[`${id}@${v.rev}`] = m.packageHash ?? '(none)';
    }
    designs[id] = { counts, issues: sha(list.map((i) => `${i.severity}:${i.code}`).sort()), nets, placements };
  }
  const usage: Record<string, string> = {};
  for (const kind of ['pcbas', 'mechanicals'] as const) {
    for (const r of (kind === 'pcbas' ? db.pcbas : (db.mechanicals ?? []))) {
      const u = (await get(`/api/definitions/${kind}/${encodeURIComponent(r.id)}/usage`)).body;
      usage[`${kind}/${r.id}`] = sha(u);
    }
  }
  const records = { pcbas: db.pcbas.length, mechanicals: (db.mechanicals ?? []).length, recordsHash: sha({ p: db.pcbas, m: db.mechanicals ?? [] }) };
  writeFileSync(out, `${JSON.stringify({ base, records, versionsReleased, packages, designs, usage }, null, 1)}\n`);
  console.log(`captured ${ids.length} designs, ${Object.keys(usage).length} records, ${versionsReleased} released versions → ${out}`);
}

function diff(a: string, b: string): void {
  const x = JSON.parse(readFileSync(a, 'utf8')) as Record<string, unknown>;
  const y = JSON.parse(readFileSync(b, 'utf8')) as Record<string, unknown>;
  const out: string[] = [];
  const walk = (p: string, u: unknown, v: unknown): void => {
    if (p === 'base') return;
    if (typeof u === 'object' && u !== null && typeof v === 'object' && v !== null) {
      for (const k of new Set([...Object.keys(u), ...Object.keys(v)])) walk(`${p}.${k}`, (u as Record<string, unknown>)[k], (v as Record<string, unknown>)[k]);
    } else if (stableJson(u ?? null) !== stableJson(v ?? null)) out.push(`${p}: ${JSON.stringify(u)} → ${JSON.stringify(v)}`);
  };
  walk('', x, y);
  console.log(out.length === 0 ? 'no differences' : `${out.length} differences:\n${out.join('\n')}`);
}

const args = process.argv.slice(2);
if (args[0] === '--diff') diff(args[1]!, args[2]!);
else await capture(args[0]!, args[1]!, args[2]);
