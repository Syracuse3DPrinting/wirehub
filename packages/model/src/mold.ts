/**
 * A molded part's own facts (`MechanicalDefinition.mould`): which body of an overmold it is, the
 * other body it pairs with, its material and where each cable leaves it. Published from a CAD
 * system with the part (`docs/cad-publish.md`, the `mold` block); the shot mass is the record's
 * `mass`, not a field here.
 */

import type { Issue } from './model.ts';

/** `inner`: the low-pressure mold over the joints and boards; `outer`: the cosmetic body. */
export const MOLD_BODIES = ['inner', 'outer'] as const;
export type MoldBody = (typeof MOLD_BODIES)[number];

/**
 * Where one cable leaves the mold, in the mold part's own STEP frame (the frame of the model it is
 * published with), in mm: the point on the exit and the direction the cable leaves along.
 */
export interface MoldExit {
  /** the fit context's end, `<segment>@<a|b>` */
  end: string;
  /** [x, y, z], mm, in the part's STEP frame */
  positionMm: [number, number, number];
  /** [x, y, z], a unit vector in the same frame, pointing out of the part along the cable */
  direction: [number, number, number];
}

export interface MoldSpec {
  body: MoldBody;
  /**
   * The other body of the same overmold: the paired mold record's id (`mechanicals/<id>`). A CAD
   * publish names it by its item key in the same publish; the hub stores the record id it resolves to.
   */
  pairWith?: string;
  material?: string;
  exits?: MoldExit[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= max && !/[\u0000-\u001f]/.test(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const END = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}@(a|b)$/;
const RECORD_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** how far from length 1 a stored direction may be */
const UNIT_TOLERANCE = 1e-6;

export const MAX_MOLD_EXITS = 20;

/** `v` scaled to length 1 (nine decimals), or undefined when it is not three finite numbers or has no length. */
export function unitVector(v: unknown): [number, number, number] | undefined {
  if (!Array.isArray(v) || v.length !== 3 || !v.every(finite)) return undefined;
  const [x, y, z] = v as [number, number, number];
  const length = Math.hypot(x, y, z);
  if (!(length > 1e-12) || !Number.isFinite(length)) return undefined;
  const round = (n: number): number => Math.round((n / length) * 1e9) / 1e9 + 0;
  return [round(x), round(y), round(z)];
}

/** A mold block with every exit direction scaled to a unit vector (the shape a publish stores); `value` as it is when it is not a block. */
export function normaliseMold(value: unknown): unknown {
  if (!isObject(value) || !Array.isArray(value['exits'])) return value;
  return {
    ...value,
    exits: value['exits'].map((e: unknown) => {
      if (!isObject(e)) return e;
      const unit = unitVector(e['direction']);
      return unit === undefined ? e : { ...e, direction: unit };
    }),
  };
}

/**
 * What is wrong with a `mold` block, as sentences; empty when it is well formed. `pairWith` is a
 * record id here; `pairWith: 'key'` checks the item key a publish sends instead.
 */
export function moldProblems(value: unknown, options: { pairWith?: 'record' | 'key' } = {}): string[] {
  if (!isObject(value)) return ['mold is { body, pairWith?, material?, exits? }'];
  const out: string[] = [];
  if (!(MOLD_BODIES as readonly unknown[]).includes(value['body'])) out.push(`mold.body is ${MOLD_BODIES.join(' or ')}`);
  const pair = value['pairWith'];
  if (pair !== undefined) {
    if (options.pairWith === 'key') {
      if (!(typeof pair === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/.test(pair))) out.push("mold.pairWith is the paired mold's item key in this publish");
    } else if (!(typeof pair === 'string' && RECORD_ID.test(pair) && pair.length <= 80)) out.push("mold.pairWith is the paired mold's record id");
  }
  if (value['material'] !== undefined && !text(value['material'], 200)) out.push('mold.material is text');
  const exits = value['exits'];
  if (exits !== undefined) {
    if (!Array.isArray(exits) || exits.length > MAX_MOLD_EXITS) out.push(`mold.exits lists at most ${MAX_MOLD_EXITS} exits`);
    else
      exits.forEach((e, i) => {
        const at = `mold.exits[${i}]`;
        if (!isObject(e)) return void out.push(`${at} is { end, positionMm, direction }`);
        if (typeof e['end'] !== 'string' || !END.test(e['end'])) out.push(`${at}.end is a cable end, <segment>@<a|b>`);
        const pos = e['positionMm'];
        if (!Array.isArray(pos) || pos.length !== 3 || !pos.every(finite)) out.push(`${at}.positionMm is [x, y, z] in mm, in the part's STEP frame`);
        const dir = e['direction'];
        if (e['directionDeg'] !== undefined) out.push(`${at}.directionDeg is replaced by direction: [x, y, z], a unit vector in the part's STEP frame`);
        else if (!Array.isArray(dir) || dir.length !== 3 || !dir.every(finite)) out.push(`${at}.direction is [x, y, z], a unit vector in the part's STEP frame`);
        else if (unitVector(dir) === undefined) out.push(`${at}.direction has no length: it is the way the cable leaves, not zero`);
        else if (Math.abs(Math.hypot(...(dir as [number, number, number])) - 1) > UNIT_TOLERANCE) out.push(`${at}.direction is a unit vector (length 1)`);
        for (const key of Object.keys(e)) if (!['end', 'positionMm', 'direction', 'directionDeg'].includes(key)) out.push(`${at}.${key} is not a field of an exit`);
      });
  }
  for (const key of Object.keys(value)) if (!['body', 'pairWith', 'material', 'exits'].includes(key)) out.push(`mold.${key} is not a field of a mold`);
  return out;
}

/** The library issues of a record's `mold` block (none when it has none). */
export function moldIssues(record: { mould?: unknown }, where: string): Issue[] {
  if (record.mould === undefined) return [];
  return moldProblems(record.mould).map((p) => ({ code: 'record-mould', severity: 'error' as const, message: `record '${where}': ${p}`, where }));
}
