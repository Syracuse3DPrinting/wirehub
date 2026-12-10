/**
 * Ring colours — the coloured band a plug carries to tell it from its twin (the white and the red
 * RCA of an audio pair, the yellow video RCA).
 *
 * That colour is a fact about one occurrence of a part in one design, not about the part: two
 * identical nickel-plated RCA plugs in one overmold are one part (one BOM line) with different
 * rings. It is held on the instance that carries the band:
 *
 *  - `ConnectorInstance.ringColor`: the plug's own ring;
 *  - `MechanicalInstance.ringColor`: the ring molded into a mold or hood attached to the plug.
 *
 * The value is an id of the `colours` vocabulary (`red`, `white`, …). Absent = no ring recorded:
 * a drawing then reads a colour word in the connector's name ("RCA male, red"), else the colour of
 * the conductor landing on it (`assembly.ts` in `@wirehub/docs`).
 *
 * Pure: design (and db) in, a colour id or a list of issues out.
 */

import type { CableDesign, Db, Issue } from './model.ts';

function issue(code: string, severity: Issue['severity'], message: string, where: string): Issue {
  return { code, severity, message, where };
}

/**
 * The ring colour set for a connector instance: its own, else that of a mold or hood attached to it
 * (the first, in design order, that has one). `undefined` when none is set.
 */
export function ringColorOf(design: Pick<CableDesign, 'instances'>, connector: string): string | undefined {
  const own = design.instances.connectors.find((c) => c.id === connector)?.ringColor;
  if (typeof own === 'string' && own !== '') return own;
  for (const m of design.instances.mechanical ?? []) {
    if (m.attachedTo === connector && typeof m.ringColor === 'string' && m.ringColor !== '') return m.ringColor;
  }
  return undefined;
}

/** A ring colour that is not text, or not a colour of the `colours` vocabulary (when the catalog has one). */
export function ringColorIssues(design: CableDesign, db: Db): Issue[] {
  const issues: Issue[] = [];
  const colours = db.vocab?.['colours']?.entries;
  const check = (where: string, label: string, value: unknown): void => {
    if (value === undefined) return;
    if (typeof value !== 'string' || value === '') {
      issues.push(issue('invalid-ring-color', 'error', `${label} has a ring colour that is not a colour id`, where));
      return;
    }
    if (colours !== undefined && !colours.some((e) => e.id === value)) {
      issues.push(issue('ring-color-unknown', 'error', `${label} has ring colour '${value}', which is not in the colours vocabulary`, where));
    }
  };
  for (const c of design.instances.connectors) check(`${c.id}.ringColor`, `connector '${c.id}'`, c.ringColor);
  for (const m of design.instances.mechanical ?? []) check(`${m.id}.ringColor`, `part '${m.id}'`, m.ringColor);
  return issues;
}
