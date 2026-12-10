#!/usr/bin/env -S node --experimental-strip-types
/**
 * `import-profile-art`: side-view line art from a CAD system's 2D exports, as the hub's
 * drawing-art `profiles` (`specs/assembly-art.md`).
 *
 *   node --experimental-strip-types apps/studio/scripts/import-profile-art.ts <map.json> --out profiles.json
 *   node --experimental-strip-types apps/studio/scripts/import-profile-art.ts <map.json> --hub
 *
 * `map.json` names, per hub id (a mold, shell, connector or body id), the SVG to read and what to
 * call it; paths are relative to the map file:
 *
 *   { "overmold-minidin9": { "views": { "top": "art/minidin9/top-mono.svg", "side": "art/minidin9/side-mono.svg" },
 *                            "label": "Mini-DIN 9 overmold", "src": "CAD project x, rev y" } }
 *
 * `view` (optional) names the view the sheet draws: by default the top, where a mold's logo or key
 * mark is, when there is one, else the side. A key `<mold>.<connector>` is that mold over that
 * connector (a mold shared by plugs that differ).
 *
 * Each SVG is one view in millimetres (1 user unit = 1 mm, y down): silhouette paths under
 * `<g id="fills">` (a `data-role` each; `ring` takes a colour on the sheet), line paths under
 * `<g id="edges">`, and the anchors as root attributes — `data-anchor-cable-exit="x,y"`,
 * `data-cable-dir="dx,dy"`, `data-anchor-mating="x,y"` — and a breakout's legs as circles under
 * `<g id="anchor-legs-N">`. Anything else (`<g id="anchors">`, text) is ignored. The art is moved
 * so the cable leaves at the origin (a cable that does not leave towards -x keeps its direction,
 * `cableDir`; the part is never turned), rounded to 0.05 mm, and straight runs are merged, so a record is a few kB.
 *
 * `--out` writes `{ "profiles": { … } }`. `--hub` merges them into the hub's own drawing art over
 * the API (`WIREHUB_API_URL`, `WIREHUB_TOKEN`; `GET` then `PUT /api/settings/branding` with
 * If-Match), keeping every other setting and art entry; without `WIREHUB_API_URL` it writes to
 * the hub this checkout's environment opens (`WIREHUB_BACKEND`, `DATABASE_URL`, `WIREHUB_BLOBS`).
 * It reads only the files the map names and writes only where it is told to.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { ProfileArt, ProfileView } from '@wirehub/docs';

type Point = [number, number];

const STEP = 0.05;
const q = (v: number): number => Math.round(v / STEP) * STEP;
const num = (v: number): string => String(Math.round(q(v) * 100) / 100).replace(/^-0$/, '0');

function attr(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

function pair(value: string | undefined): Point | undefined {
  const parts = value?.split(',').map(Number);
  return parts !== undefined && parts.length === 2 && parts.every(Number.isFinite) ? [parts[0]!, parts[1]!] : undefined;
}

/** Absolute M L H V Z path data as polylines (closed or not). */
function polylines(d: string): { points: Point[]; closed: boolean }[] {
  const out: { points: Point[]; closed: boolean }[] = [];
  const tokens = d.match(/[MLHVZmlhvz]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let current: { points: Point[]; closed: boolean } | undefined;
  let cmd = '';
  let at: Point = [0, 0];
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i]!;
    if (/[A-Za-z]/.test(t)) {
      cmd = t;
      i += 1;
      if (cmd === 'Z' || cmd === 'z') {
        if (current !== undefined) current.closed = true;
        current = undefined;
      }
      continue;
    }
    if (cmd !== cmd.toUpperCase()) throw new Error(`relative path command '${cmd}' is not supported`);
    if (cmd === 'M' || cmd === 'L') {
      at = [Number(t), Number(tokens[i + 1])];
      i += 2;
      if (cmd === 'M' || current === undefined) out.push((current = { points: [], closed: false }));
      current.points.push(at);
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'H' || cmd === 'V') {
      at = cmd === 'H' ? [Number(t), at[1]] : [at[0], Number(t)];
      i += 1;
      if (current === undefined) out.push((current = { points: [at], closed: false }));
      else current.points.push(at);
    } else throw new Error(`path command '${cmd}' is not supported`);
  }
  return out;
}

/** Drop points within `tolerance` of the straight run through their neighbours (Ramer–Douglas–Peucker). */
function simplify(points: Point[], tolerance: number): Point[] {
  if (points.length < 3) return points;
  const [a, b] = [points[0]!, points[points.length - 1]!];
  let worst = 0;
  let at = 0;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  for (let i = 1; i < points.length - 1; i += 1) {
    const p = points[i]!;
    const d = len === 0 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / len;
    if (d > worst) [worst, at] = [d, i];
  }
  if (worst <= tolerance) return [a, b];
  return [...simplify(points.slice(0, at + 1), tolerance).slice(0, -1), ...simplify(points.slice(at), tolerance)];
}

function pathData(lines: { points: Point[]; closed: boolean }[], move: (p: Point) => Point): string {
  return lines
    .map(({ points, closed }) => {
      const kept = simplify(points.map(move), 0.02).map((p) => `${num(p[0])} ${num(p[1])}`);
      const dedup = kept.filter((p, i) => i === 0 || p !== kept[i - 1]);
      if (dedup.length < 2) return '';
      return `M${dedup[0]}${dedup.slice(1).map((p) => `L${p}`).join('')}${closed ? 'Z' : ''}`;
    })
    .join('');
}

/** One view's SVG (side or top) as a profile view. */
export function viewFromSvg(svg: string, label: string): ProfileView {
  const root = /<svg\b[^>]*>/.exec(svg)?.[0] ?? '';
  const exit = pair(attr(root, 'data-anchor-cable-exit')) ?? [0, 0];
  const dir = pair(attr(root, 'data-cable-dir')) ?? [-1, 0];
  const mating = pair(attr(root, 'data-anchor-mating'));
  // the exit at the origin, the part in its own orientation (never turned: a logo on it must read as
  // on the part); a cable that does not leave towards -x keeps its direction (`cableDir`)
  const move = (p: Point): Point => [q(p[0] - exit[0]), q(p[1] - exit[1])];
  const length = Math.hypot(dir[0], dir[1]) || 1;
  const cableDir: Point = [Math.round((dir[0] / length) * 1000) / 1000, Math.round((dir[1] / length) * 1000) / 1000];
  const along = cableDir[0] < -0.999 && Math.abs(cableDir[1]) < 0.001;
  const group = (id: string): string => new RegExp(`<g id="${id}"[^>]*>([\\s\\S]*?)</g>`).exec(svg)?.[1] ?? '';
  const paths = (body: string) => [...body.matchAll(/<path\b[^>]*>/g)].map((m) => ({ d: attr(m[0], 'd') ?? '', role: attr(m[0], 'data-role') }));
  const fills = paths(group('fills')).map((f) => ({ d: pathData(polylines(f.d), move), ...(f.role === undefined ? {} : { role: f.role }) })).filter((f) => f.d !== '');
  const edges = pathData(paths(group('edges')).flatMap((e) => polylines(e.d)), move);
  // a breakout's or splitter's legs (a whip's exit on an end), in their order
  const legs = [...svg.matchAll(/<g id="anchor-legs-(\d+)">\s*(<circle\b[^>]*>)/g)]
    .sort((a, b) => Number(a[1]) - Number(b[1]))
    .map((m) => move([Number(attr(m[2]!, 'cx')), Number(attr(m[2]!, 'cy'))]));
  const all = [...fills.map((f) => f.d), edges].join('').match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
  const xs = all.filter((_, i) => i % 2 === 0);
  const ys = all.filter((_, i) => i % 2 === 1);
  if (xs.length === 0 || edges === '') throw new Error(`${label}: no fills or edges in the SVG`);
  return {
    box: [q(Math.min(...xs)), q(Math.min(...ys)), q(Math.max(...xs)), q(Math.max(...ys))],
    fills,
    edges,
    exit: [0, 0],
    ...(along ? {} : { cableDir }),
    ...(mating === undefined ? {} : { mating: move(mating) }),
    ...(legs.length === 0 ? {} : { legs }),
  };
}

/** A map entry: the views' SVGs (relative to the map file) and which one the sheet draws (default: top where there is one). */
interface MapEntry {
  views: { top?: string; side?: string };
  view?: 'top' | 'side';
  label: string;
  src: string;
}

/** A map entry as a profile record, every view it names read. */
export function profileFromFiles(entry: MapEntry, read: (path: string) => string): ProfileArt {
  const views: { top?: ProfileView; side?: ProfileView } = {};
  for (const name of ['top', 'side'] as const) {
    const path = entry.views[name];
    if (path !== undefined) views[name] = viewFromSvg(read(path), `${entry.label} (${name})`);
  }
  const view = entry.view ?? (views.top !== undefined ? 'top' : 'side');
  if (views[view] === undefined) throw new Error(`${entry.label}: no ${view} view`);
  return { label: entry.label, units: 'mm', view, views, src: entry.src };
}

async function toHub(profiles: Record<string, ProfileArt>): Promise<void> {
  const url = (process.env['WIREHUB_API_URL'] ?? '').trim();
  let call: (method: string, body?: unknown, ifMatch?: string) => Promise<{ status: number; body: unknown; etag?: string }>;
  let close = async (): Promise<void> => {};
  if (url !== '') {
    const token = (process.env['WIREHUB_TOKEN'] ?? '').trim();
    call = async (method, body, ifMatch) => {
      const res = await fetch(new URL('/api/settings/branding', url), {
        method,
        headers: { ...(token === '' ? {} : { Authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(ifMatch === undefined ? {} : { 'If-Match': ifMatch }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: res.status, body: await res.json(), ...(res.headers.get('ETag') === null ? {} : { etag: res.headers.get('ETag')! }) };
    };
  } else {
    const [{ workbenchDepsFromEnv }, { handleWorkbenchRequest }, { blobStoreFromEnv }] = await Promise.all([import('../server/default-deps.ts'), import('../server/api.ts'), import('../server/blobs.ts')]);
    const blobs = blobStoreFromEnv(process.env);
    const built = await workbenchDepsFromEnv(process.env, blobs === undefined ? {} : { blobs });
    close = built.close;
    call = async (method, body, ifMatch) => {
      const out = await handleWorkbenchRequest({ method, path: '/api/settings/branding', ...(body === undefined ? {} : { body }), ...(ifMatch === undefined ? {} : { headers: { 'if-match': ifMatch } }) }, built.deps);
      return { status: out.status, body: out.body, ...(out.headers?.['ETag'] === undefined ? {} : { etag: out.headers['ETag'] }) };
    };
  }
  try {
    const got = await call('GET');
    if (got.status !== 200) throw new Error(`GET /api/settings/branding answered ${got.status}`);
    // send back the record's fields as they are (a PUT clears a text field it is not sent; the logo and the
    // typeface, left out, stay as they are), with the merged art
    const { ownArt, art: _inForce, font: _font, logo: _logo, logoDataUri: _uri, markingFonts: _marking, ...record } = got.body as Record<string, unknown> & { ownArt?: Record<string, unknown> };
    const own = ownArt ?? {};
    const art = { ...own, profiles: { ...((own['profiles'] as Record<string, unknown> | undefined) ?? {}), ...profiles } };
    const put = await call('PUT', { ...record, art }, got.etag);
    if (put.status !== 200) throw new Error(`PUT /api/settings/branding answered ${put.status}: ${JSON.stringify(put.body)}`);
    console.error(`${Object.keys(profiles).length} profile(s) merged into the hub's drawing art.`);
  } finally {
    await close();
  }
}

async function main(argv: string[]): Promise<number> {
  const [mapPath, ...flags] = argv;
  if (mapPath === undefined || (!flags.includes('--hub') && !flags.includes('--out'))) {
    console.error('usage: import-profile-art.ts <map.json> (--out <file.json> | --hub)');
    return 2;
  }
  const base = dirname(resolve(mapPath));
  const map = JSON.parse(readFileSync(mapPath, 'utf8')) as Record<string, MapEntry>;
  const profiles: Record<string, ProfileArt> = {};
  for (const [id, entry] of Object.entries(map)) {
    profiles[id] = profileFromFiles(entry, (path) => readFileSync(resolve(base, path), 'utf8'));
    console.error(`${id}: ${JSON.stringify(profiles[id]).length} bytes`);
  }
  const out = flags.indexOf('--out');
  if (out !== -1) writeFileSync(resolve(flags[out + 1] ?? 'profiles.json'), `${JSON.stringify({ profiles }, null, 1)}\n`);
  if (flags.includes('--hub')) await toHub(profiles);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exitCode = await main(process.argv.slice(2));
