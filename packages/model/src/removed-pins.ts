/**
 * Removed pins — contacts pulled out of a connector before it is built.
 *
 * A console plug often carries contacts the cable never uses; some of them must
 * physically come out (they would short against a board, foul a molding, or
 * the vendor's sheet says "Remove pins 6, 7, 10"). That is a fact about one
 * occurrence of the plug in one design, not about the part: the BOM line stays
 * the stock plug, and the instruction travels with the design.
 *
 * Where it is held:
 *  - `ConnectorInstance.removedPins`: a plug placed as its own instance;
 *  - `PcbaInstance.removedPins[prefix]`: a plug a board carries as its own
 *    connector (`PcbaDefinition.integratedConnectors`, by terminal prefix).
 *
 * A removed pin has nothing joined to it — no joint, no bond, no board link;
 * validation says so when one has.
 *
 * Everything here is pure: design (and db) in, a new design or a list out.
 */

import { hasRemovedPins, schemaVersionFor } from './body.ts';
import { findConnector, findPcba, type CableDesign, type Db, type Issue } from './model.ts';
import { connectionJoints, sortPins } from './pin-bonds.ts';

/** One connector's removed pins: the instance holding them, the integrated connector's prefix on a board, the pins. */
export interface RemovedPinsRef {
  instance: string;
  /** the board's terminal prefix of the plug it carries (`j1`); absent for a connector instance */
  prefix?: string;
  /** the connector definition the pins are of */
  connectorDef: string;
  pins: string[];
}

/** Every connector of the design with pins removed, connector instances first, in design order. */
export function removedPinsOf(design: Pick<CableDesign, 'instances'>, db?: Db): RemovedPinsRef[] {
  const out: RemovedPinsRef[] = [];
  for (const c of design.instances.connectors) {
    if (!Array.isArray(c.removedPins) || c.removedPins.length === 0) continue;
    out.push({ instance: c.id, connectorDef: c.def, pins: sortPins(c.removedPins.filter((p) => typeof p === 'string')) });
  }
  for (const b of design.instances.pcbas) {
    if (b.removedPins === undefined || b.removedPins === null || typeof b.removedPins !== 'object') continue;
    const pcba = db === undefined ? undefined : findPcba(db, b.def);
    for (const [prefix, pins] of Object.entries(b.removedPins)) {
      if (!Array.isArray(pins) || pins.length === 0) continue;
      const def = pcba?.integratedConnectors?.find((e) => e.terminalPrefix === prefix)?.connectorDefId ?? '';
      out.push({ instance: b.id, prefix, connectorDef: def, pins: sortPins(pins.filter((p) => typeof p === 'string')) });
    }
  }
  return out;
}

/** The removed pins of one connector: a connector instance's, or (with `prefix`) a board's own connector's. */
export function removedPinsAt(design: Pick<CableDesign, 'instances'>, instance: string, prefix?: string): string[] {
  if (prefix === undefined) {
    const c = design.instances.connectors.find((x) => x.id === instance);
    return Array.isArray(c?.removedPins) ? sortPins(c.removedPins) : [];
  }
  const pins = design.instances.pcbas.find((x) => x.id === instance)?.removedPins?.[prefix];
  return Array.isArray(pins) ? sortPins(pins) : [];
}

/** "Remove pins 6, 7, 10" — the line the drawing and the build sheet print. */
export function removedPinsText(pins: readonly string[]): string {
  const list = sortPins(pins);
  return `Remove pin${list.length === 1 ? '' : 's'} ${list.join(', ')}`;
}

/**
 * Not-connected pins (`ConnectorInstance.ncPins`): left in the plug, crossed out on the face like a
 * removed pin, but nothing is pulled, so no build step — "X = Not connected: 1, 2, 3, 4, 10".
 */
export function ncPinsAt(design: Pick<CableDesign, 'instances'>, instance: string): string[] {
  const c = design.instances.connectors.find((x) => x.id === instance);
  return Array.isArray(c?.ncPins) ? sortPins(c.ncPins) : [];
}

/** "X = Not connected: 1, 2, 3, 4, 10" — the line the drawing prints over the face. */
export function ncPinsText(pins: readonly string[]): string {
  return `X = Not connected: ${sortPins(pins).join(', ')}`;
}

/** The design with this connector's not-connected pins set to `pins` (sorted, each once; empty removes the field). */
export function setNcPins(design: CableDesign, instance: string, pins: readonly string[]): CableDesign {
  const list = sortPins([...new Set(pins.filter((p) => p !== ''))]);
  return {
    ...design,
    instances: {
      ...design.instances,
      connectors: design.instances.connectors.map((c) => {
        if (c.id !== instance) return c;
        const { ncPins: _old, ...rest } = c;
        return list.length === 0 ? rest : { ...rest, ncPins: list };
      }),
    },
  };
}

function issue(code: string, severity: Issue['severity'], message: string, where: string): Issue {
  return { code, severity, message, where };
}

/**
 * What is wrong with the design's removed pins: not a list of pin ids, a pin
 * the connector does not have, a pin listed twice, a prefix the board does not
 * carry — and, the point of it, a removed pin something is joined to.
 */
export function removedPinIssues(design: CableDesign, db: Db): Issue[] {
  const issues: Issue[] = [];
  const joints = connectionJoints(design);
  const joinedAt = (instance: string, terminal: string): boolean =>
    joints.some((j) => [j.a, j.b, ...(j.through === undefined ? [] : [j.through])].some((r) => r.instance === instance && r.terminal === terminal));

  const check = (where: string, label: string, raw: unknown, connectorDef: string | undefined, instance: string, terminalOf: (pin: string) => string, linked: (pin: string) => boolean): void => {
    if (!Array.isArray(raw) || raw.some((p) => typeof p !== 'string' || p === '')) {
      issues.push(issue('invalid-removed-pins', 'error', `${label} has removed pins that are not a list of pin ids`, where));
      return;
    }
    const pins = raw as string[];
    const twice = sortPins(pins.filter((p, i) => pins.indexOf(p) !== i));
    if (twice.length > 0) issues.push(issue('removed-pin-duplicate', 'error', `${label} lists removed pin ${twice.join(', ')} more than once`, where));
    const def = connectorDef === undefined ? undefined : findConnector(db, connectorDef);
    for (const pin of sortPins(pins)) {
      if (def !== undefined && !def.pins.some((p) => p.id === pin)) {
        issues.push(issue('removed-pin-unknown', 'error', `${label} removes pin '${pin}', which ${def.id} does not have`, where));
        continue;
      }
      if (joinedAt(instance, terminalOf(pin)) || linked(pin)) {
        issues.push(issue('removed-pin-joined', 'error', `${label} removes pin ${pin}, but something is joined to it: a removed pin carries nothing`, where));
      }
    }
  };

  for (const c of design.instances.connectors) {
    if (c.removedPins === undefined) continue;
    check(`${c.id}.removedPins`, `connector '${c.id}'`, c.removedPins, c.def, c.id, (pin) => pin, () => false);
  }
  // not-connected pins: the same rules, and a pin is either removed or not connected, not both
  for (const c of design.instances.connectors) {
    if (c.ncPins === undefined) continue;
    const where = `${c.id}.ncPins`;
    if (!Array.isArray(c.ncPins) || c.ncPins.some((p) => typeof p !== 'string' || p === '')) {
      issues.push(issue('invalid-nc-pins', 'error', `connector '${c.id}' has not-connected pins that are not a list of pin ids`, where));
      continue;
    }
    const pins = c.ncPins;
    const twice = sortPins(pins.filter((p, i) => pins.indexOf(p) !== i));
    if (twice.length > 0) issues.push(issue('nc-pin-duplicate', 'error', `connector '${c.id}' lists not-connected pin ${twice.join(', ')} more than once`, where));
    const def = findConnector(db, c.def);
    const removed = Array.isArray(c.removedPins) ? c.removedPins : [];
    for (const pin of sortPins([...new Set(pins)])) {
      if (def !== undefined && !def.pins.some((p) => p.id === pin)) {
        issues.push(issue('nc-pin-unknown', 'error', `connector '${c.id}' marks pin '${pin}' not connected, which ${def.id} does not have`, where));
      } else if (removed.includes(pin)) {
        issues.push(issue('nc-pin-removed', 'error', `connector '${c.id}' pin ${pin} is both removed and marked not connected: keep one`, where));
      } else if (joinedAt(c.id, pin)) {
        issues.push(issue('nc-pin-joined', 'error', `connector '${c.id}' marks pin ${pin} not connected, but something is joined to it`, where));
      }
    }
  }
  for (const b of design.instances.pcbas) {
    if (b.removedPins === undefined) continue;
    const where = `${b.id}.removedPins`;
    if (typeof b.removedPins !== 'object' || b.removedPins === null || Array.isArray(b.removedPins)) {
      issues.push(issue('invalid-removed-pins', 'error', `board '${b.id}' has removed pins that are not { <connector prefix>: [pin ids] }`, where));
      continue;
    }
    const pcba = findPcba(db, b.def);
    for (const [prefix, raw] of Object.entries(b.removedPins)) {
      const entry = pcba?.integratedConnectors?.find((e) => e.terminalPrefix === prefix);
      if (pcba !== undefined && entry === undefined) {
        issues.push(issue('removed-pin-unknown', 'error', `board '${b.id}' removes pins of '${prefix}', a connector ${pcba.id} does not carry`, `${where}.${prefix}`));
        continue;
      }
      // the board's own copper to that pin counts as joined (its internal links and netlist)
      const links = new Set((pcba?.internalLinks ?? []).flatMap((l) => [l.from, l.to]));
      const nets = (pcba as { netlist?: { terminals?: Record<string, string> } } | undefined)?.netlist?.terminals ?? {};
      check(
        `${where}.${prefix}`,
        `board '${b.id}' connector ${prefix}`,
        raw,
        entry?.connectorDefId,
        b.id,
        (pin) => `${prefix}.${pin}`,
        (pin) => links.has(`${prefix}.${pin}`) || (nets[`${prefix}.${pin}`] !== undefined && nets[`${prefix}.${pin}`] !== ''),
      );
    }
  }
  return issues;
}

/**
 * The design with this connector's removed pins set to `pins` (sorted, each
 * once; an empty list removes the field), and its schema version to match.
 * `prefix` names a board's own connector (the instance is then the board).
 */
export function setRemovedPins(design: CableDesign, instance: string, pins: readonly string[], prefix?: string): CableDesign {
  const list = sortPins(pins.filter((p) => p !== ''));
  let instances = design.instances;
  if (prefix === undefined) {
    instances = {
      ...instances,
      connectors: instances.connectors.map((c) => {
        if (c.id !== instance) return c;
        const { removedPins: _old, ...rest } = c;
        return list.length === 0 ? rest : { ...rest, removedPins: list };
      }),
    };
  } else {
    instances = {
      ...instances,
      pcbas: instances.pcbas.map((b) => {
        if (b.id !== instance) return b;
        const { removedPins: old, ...rest } = b;
        const next: Record<string, string[]> = { ...(old ?? {}) };
        if (list.length === 0) delete next[prefix];
        else next[prefix] = list;
        return Object.keys(next).length === 0 ? rest : { ...rest, removedPins: next };
      }),
    };
  }
  const next: CableDesign = { ...design, instances };
  return { ...next, schemaVersion: schemaVersionFor(next) };
}

/** Pin `pin` of a connector removed or put back (`setRemovedPins` with it added or taken out). */
export function toggleRemovedPin(design: CableDesign, instance: string, pin: string, prefix?: string): CableDesign {
  const now = removedPinsAt(design, instance, prefix);
  return setRemovedPins(design, instance, now.includes(pin) ? now.filter((p) => p !== pin) : [...now, pin], prefix);
}

export { hasRemovedPins };
