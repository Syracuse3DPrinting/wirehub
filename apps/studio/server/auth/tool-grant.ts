/**
 * Tool-run grants (`docs/mcp.md`): a personal API token with scope
 * `tools:run` starts the tool-stage runs a person starts from a record's
 * panel — board outputs, enclosure generation, firmware compiles, print
 * slicing and device exports — and cancels jobs. Nothing else: no catalog
 * edits, deletes, releases, settings or packs. Reads come with `read`, as for
 * every token. Pure, so the gate can share it without the token store.
 */

import { DRAFT_SCOPE, isDraftWrite } from './draft-grant.ts';

export const TOOLS_SCOPE = 'tools:run';

const ID = '[^/]+';
/** The writes a tool-run grant (`tools:run`) may make: starting a tool stage, and stopping a job. */
const TOOL_RUNS: readonly [string, RegExp][] = [
  // board outputs (KiCad: renders, 3D, fabrication files, checks)
  ['POST', new RegExp(`^/api/tool-outputs/pcbas/${ID}$`)],
  // a shell's enclosure generated from its saved parameters
  ['POST', new RegExp(`^/api/enclosures/${ID}/generate$`)],
  // a firmware project compiled
  ['POST', new RegExp(`^/api/firmware/${ID}/compile$`)],
  // a printable part sliced (FDM or resin)
  ['POST', new RegExp(`^/api/print/mechanicals/${ID}$`)],
  // a device's assembly exported
  ['POST', new RegExp(`^/api/devices/${ID}/exports$`)],
  // stopping a run
  ['POST', new RegExp(`^/api/jobs/${ID}/cancel$`)],
];

/** Whether a tool-run grant may make this write: start a tool stage, or cancel a job. */
export function isToolRun(method: string, path: string): boolean {
  const m = method.toUpperCase();
  const p = path.split('?')[0] ?? '';
  return TOOL_RUNS.some(([tm, re]) => tm === m && re.test(p));
}

/** A token narrower than `catalog:write` (a draft-work or a tool-run grant, or both): whether its scopes allow this write. */
export function narrowGrantAllows(scopes: readonly string[], method: string, path: string): boolean {
  return (scopes.includes(DRAFT_SCOPE) && isDraftWrite(method, path)) || (scopes.includes(TOOLS_SCOPE) && isToolRun(method, path));
}
