/**
 * A connector's outside, for a part made around it (a shell, an overmold): its body's envelope and
 * the zone behind it a backshell or mold takes (`envelope`), and the face that mates with the
 * clearance the mating part needs (`mating`). Both are in the frame of the connector's own 3D model
 * (the definition's model link), in mm; a CAD system places the model and reads these with it.
 * The fit context (`fit-context.ts`) carries them; absent, it says `null`, never a guess. Where a
 * cable leaves the part stays a design choice of the CAD system: no field here.
 *
 * Pure: shapes and checks only.
 */

import type { Issue } from './model.ts';

/** The faces of the model's frame: the outward normal of the mating face. */
export const MATING_FACES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const;
export type MatingFace = (typeof MATING_FACES)[number];

/** The connector body's bounding box and the zone behind it, in its model's frame (mm). */
export interface ConnectorEnvelope {
  /** the body's extent along x, y and z of the model's frame: [w, h, d] */
  bodyMm: [number, number, number];
  /** how far behind the body (opposite the mating face) a backshell or mold reaches, mm */
  backshellZoneMm: number;
  src: string;
}

/** Which face of the model mates, and the free space the mating connector needs in front of it. */
export interface ConnectorMating {
  face: MatingFace;
  /** clear space needed around the mating face, mm (a mold must not come closer); absent = not known */
  clearanceMm?: number;
  src: string;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1e5;
const nonNegative = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1e5;
const cited = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 2000;

/** What is wrong with a connector's `envelope` and `mating`, as sentences; empty when they are well formed. */
export function connectorGeometryProblems(record: { envelope?: unknown; mating?: unknown }): string[] {
  const out: string[] = [];
  const envelope = record.envelope;
  if (envelope !== undefined) {
    if (!isObject(envelope)) out.push('envelope is { bodyMm: [w, h, d], backshellZoneMm, src }');
    else {
      const body = envelope['bodyMm'];
      if (!Array.isArray(body) || body.length !== 3 || !body.every(positive)) out.push('envelope.bodyMm is [w, h, d] in mm, each more than 0');
      if (!nonNegative(envelope['backshellZoneMm'])) out.push('envelope.backshellZoneMm is a length in mm, 0 or more');
      if (!cited(envelope['src'])) out.push('envelope.src says where the dimensions come from');
      for (const key of Object.keys(envelope)) if (!['bodyMm', 'backshellZoneMm', 'src'].includes(key)) out.push(`envelope.${key} is not a field of an envelope`);
    }
  }
  const mating = record.mating;
  if (mating !== undefined) {
    if (!isObject(mating)) out.push('mating is { face, clearanceMm?, src }');
    else {
      if (!(MATING_FACES as readonly unknown[]).includes(mating['face'])) out.push(`mating.face is one of ${MATING_FACES.join(', ')} (the model frame's face that mates)`);
      if (mating['clearanceMm'] !== undefined && !nonNegative(mating['clearanceMm'])) out.push('mating.clearanceMm is a length in mm, 0 or more');
      if (!cited(mating['src'])) out.push('mating.src says where the mating face comes from');
      for (const key of Object.keys(mating)) if (!['face', 'clearanceMm', 'src'].includes(key)) out.push(`mating.${key} is not a field of a mating face`);
    }
  }
  return out;
}

/** The library issues of a connector's geometry (`record-connector-geometry`, errors). */
export function connectorGeometryIssues(record: { envelope?: unknown; mating?: unknown }, where: string): Issue[] {
  return connectorGeometryProblems(record).map((p) => ({ code: 'record-connector-geometry', severity: 'error' as const, message: `record '${where}': ${p}`, where }));
}
