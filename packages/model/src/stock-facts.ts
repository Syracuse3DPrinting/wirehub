/**
 * A wire stock's physical facts a part has to fit against, besides its element tree and Ø: the
 * smallest radius it may be bent to (`bendRadius`), the twist pitch of its lay-up (`layPitch`), and
 * the non-electrical layers that close its stack-up (an `insulation` element with a `role`).
 *
 * Published from a CAD system with the stock (`docs/cad-publish.md`, the `wire` kind) or typed in
 * the stock form; read by the fit context (`fit-context.ts`). Pure: shapes and checks only.
 */

import type { Element, Issue } from './model.ts';

/** `rated`: the cable maker's figure; `default`: a rule of thumb (a multiple of Ø), not the maker's. */
export const BEND_RADIUS_BASES = ['rated', 'default'] as const;
export type BendRadiusBasis = (typeof BEND_RADIUS_BASES)[number];

/** The smallest bend radius, mm: installed and left (`staticMm`), and flexed in use (`dynamicMm`). */
export interface WireBendRadius {
  staticMm: number;
  dynamicMm: number;
  basis: BendRadiusBasis;
  src: string;
}

/** The hand of a lay: `right` (a Z lay) or `left` (an S lay). */
export const LAY_HANDS = ['right', 'left'] as const;
export type LayHand = (typeof LAY_HANDS)[number];

/** The twist pitch of the lay-up: the length along the cable over which a core goes once round. */
export interface WireLayPitch {
  lengthMm: number;
  hand: LayHand;
  src: string;
}

/**
 * The roles of a non-electrical layer that is not a dielectric, sheath or jacket: `filler` (strings
 * or a filling that rounds the lay up), `binder` (a thread or tape holding the lay together),
 * `tape` (a separator or wrap). An `insulation` element with one of them closes the stack-up
 * between the cores and the layer over them (a foil at Ø 8.1 over cores that lay up at Ø 7.14).
 */
export const LAYER_ROLES = ['filler', 'binder', 'tape'] as const;
export type LayerRole = (typeof LAYER_ROLES)[number];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1e6;
const cited = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= 2000;

/** What is wrong with a `bendRadius`, as sentences; empty when it is well formed. */
export function bendRadiusProblems(value: unknown): string[] {
  if (!isObject(value)) return ['bendRadius is { staticMm, dynamicMm, basis, src }'];
  const out: string[] = [];
  if (!positive(value['staticMm'])) out.push('bendRadius.staticMm is a radius in mm, more than 0');
  if (!positive(value['dynamicMm'])) out.push('bendRadius.dynamicMm is a radius in mm, more than 0');
  else if (positive(value['staticMm']) && value['dynamicMm'] < value['staticMm']) out.push('bendRadius.dynamicMm is at least staticMm (a cable flexed in use needs the larger radius)');
  if (!(BEND_RADIUS_BASES as readonly unknown[]).includes(value['basis'])) out.push(`bendRadius.basis is ${BEND_RADIUS_BASES.join(' or ')}`);
  if (!cited(value['src'])) out.push('bendRadius.src says where the radius comes from');
  for (const key of Object.keys(value)) if (!['staticMm', 'dynamicMm', 'basis', 'src'].includes(key)) out.push(`bendRadius.${key} is not a field of a bend radius`);
  return out;
}

/** What is wrong with a `layPitch`, as sentences; empty when it is well formed. */
export function layPitchProblems(value: unknown): string[] {
  if (!isObject(value)) return ['layPitch is { lengthMm, hand, src }'];
  const out: string[] = [];
  if (!positive(value['lengthMm'])) out.push('layPitch.lengthMm is the lay length in mm, more than 0');
  if (!(LAY_HANDS as readonly unknown[]).includes(value['hand'])) out.push(`layPitch.hand is ${LAY_HANDS.join(' or ')}`);
  if (!cited(value['src'])) out.push('layPitch.src says where the lay length comes from');
  for (const key of Object.keys(value)) if (!['lengthMm', 'hand', 'src'].includes(key)) out.push(`layPitch.${key} is not a field of a lay pitch`);
  return out;
}

/** The element paths of every insulation with a `role` that is not one of `LAYER_ROLES`, with what it is. */
function badRoles(element: Element, path: string, out: string[]): void {
  if (element.kind === 'insulation') {
    const role = (element as { role?: unknown }).role;
    if (role !== undefined && !(LAYER_ROLES as readonly unknown[]).includes(role)) out.push(`'${path}' has role ${JSON.stringify(role)}: an insulation layer's role is ${LAYER_ROLES.join(', ')}`);
  } else if (element.kind === 'group') {
    for (const child of element.children) badRoles(child, path === '' ? child.id : `${path}.${child.id}`, out);
  }
}

/** What is wrong with a stock's `bendRadius`, `layPitch` and layer roles, as sentences. */
export function stockFactProblems(record: { bendRadius?: unknown; layPitch?: unknown; structure?: unknown }): string[] {
  const out: string[] = [];
  if (record.bendRadius !== undefined) out.push(...bendRadiusProblems(record.bendRadius));
  if (record.layPitch !== undefined) out.push(...layPitchProblems(record.layPitch));
  const structure = record.structure as Element | undefined;
  if (isObject(structure) && structure.kind === 'group' && Array.isArray(structure.children)) for (const child of structure.children) if (isObject(child)) badRoles(child, child.id, out);
  return out;
}

/** The library issues of a stock's physical facts (`record-stock-facts`, errors). */
export function stockFactIssues(record: { bendRadius?: unknown; layPitch?: unknown; structure?: unknown }, where: string): Issue[] {
  return stockFactProblems(record).map((p) => ({ code: 'record-stock-facts', severity: 'error' as const, message: `record '${where}': ${p}`, where }));
}

/** The layers of a stock with a role (fillers, binders, tapes), with their element path. */
export function roledLayers(structure: Element): { path: string; role: LayerRole; odMm?: number }[] {
  const out: { path: string; role: LayerRole; odMm?: number }[] = [];
  const walk = (element: Element, path: string): void => {
    if (element.kind === 'insulation' && element.role !== undefined) out.push({ path, role: element.role, ...(element.odMm === undefined ? {} : { odMm: element.odMm }) });
    if (element.kind === 'group') for (const child of element.children) walk(child, path === '' ? child.id : `${path}.${child.id}`);
  };
  if (structure.kind === 'group') for (const child of structure.children) walk(child, child.id);
  return out;
}

/** An insulation that is a filler, binder or tape: never a core's dielectric, a sheath or the jacket. */
export const isRoledLayer = (element: Element): boolean => element.kind === 'insulation' && element.role !== undefined;
