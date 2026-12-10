/**
 * Pin bonds — a connector's pins that are simply common (`ConnectorInstance.bonds`).
 *
 * A SCART's ground returns bonded in the hood, a D-sub's shell-to-ground pins,
 * a strap across two pins of one plug: one electrical node, with no order and
 * no prescribed method. The design says *which* pins are common; how the
 * builder joins them (a bus wire, solder bridges, a strap) is the builder's
 * choice. Before bonds such a node was a chain of same-instance joints
 * (13 ↔ 4, 13 ↔ 9, 14 ↔ 13 …), which every document read as a wiring order.
 *
 * Connectivity treats a bond exactly as the joints it stands for: every reader
 * that builds a graph, a netlist or a pin-to-pin list asks `connectionJoints`
 * (the design's joints plus a star of joints per bond, first pin to each other
 * pin) instead of `design.joints`, so a bond and the equivalent joints give the
 * same nets everywhere. Documents that list *what to solder* (the build sheet)
 * read the bonds themselves (`pinBondsOf`).
 *
 * `bondsFromJoints` is the migration: it turns each connector's same-instance
 * joints into bonds and keeps the netlist exactly.
 *
 * Everything here is pure: design (and db) in, a new design or a list out.
 */

import {
  findConnector,
  type CableDesign,
  type ConnectorInstance,
  type Db,
  type Issue,
  type Joint,
  type PinBond,
} from './model.ts';
import { diffBodies, schemaVersionFor, type CableOverride } from './body.ts';
import { signalOf } from './signals.ts';
import { isGroundSignal, readSignalWords } from './signal-words.ts';
import { signalIds } from './vocab.ts';
import { terminalKey } from './validate.ts';

/* ------------------------------------------------------------------ *
 * Reading
 * ------------------------------------------------------------------ */

/** Natural order of pin ids: `2` before `10`, `A2` before `A10`. Deterministic (no locale). */
export function comparePinIds(x: string, y: string): number {
  const re = /(\d+)|(\D+)/g;
  const px = x.match(re) ?? [];
  const py = y.match(re) ?? [];
  for (let i = 0; i < Math.min(px.length, py.length); i += 1) {
    const a = px[i]!;
    const b = py[i]!;
    const na = /^\d/.test(a);
    const nb = /^\d/.test(b);
    if (na && nb) {
      const d = Number(a) - Number(b);
      if (d !== 0) return d;
      if (a.length !== b.length) return a.length - b.length;
    } else if (a !== b) {
      if (na !== nb) return na ? -1 : 1;
      return a < b ? -1 : 1;
    }
  }
  return px.length - py.length;
}

/** `pins` deduplicated and in natural order. */
export function sortPins(pins: readonly string[]): string[] {
  return [...new Set(pins)].sort(comparePinIds);
}

/** One bond with the connector instance it is on and its place in that instance's list. */
export interface PinBondRef {
  instance: string;
  index: number;
  bond: PinBond;
}

/** Every bond of the design, connector by connector, in declaration order. */
export function pinBondsOf(design: Pick<CableDesign, 'instances'>): PinBondRef[] {
  const out: PinBondRef[] = [];
  for (const connector of design.instances.connectors) {
    const bonds = Array.isArray(connector.bonds) ? connector.bonds : [];
    bonds.forEach((bond, index) => out.push({ instance: connector.id, index, bond }));
  }
  return out;
}

/** True when the design bonds any pins. */
export function hasPinBonds(design: Pick<CableDesign, 'instances'>): boolean {
  return design.instances.connectors.some((c) => Array.isArray(c.bonds) && c.bonds.length > 0);
}

/** The bond pin `pin` of connector `instance` is in, if any. */
export function bondOfPin(design: Pick<CableDesign, 'instances'>, instance: string, pin: string): PinBondRef | undefined {
  return pinBondsOf(design).find((ref) => ref.instance === instance && Array.isArray(ref.bond.pins) && ref.bond.pins.includes(pin));
}

/**
 * The joints a bond stands for: its first pin to each other pin (a star). The
 * net they make is the bond; no note rides on them — the bond's note belongs
 * to the bond, not to a pin pair. Malformed bonds (not a pin list) give none.
 */
export function jointsOfBond(instance: string, bond: PinBond): Joint[] {
  if (!Array.isArray(bond.pins)) return [];
  const pins = [...new Set(bond.pins.filter((p): p is string => typeof p === 'string'))];
  const [first, ...rest] = pins;
  if (first === undefined) return [];
  return rest.map((pin) => ({ a: { instance, terminal: first }, b: { instance, terminal: pin } }));
}

/** Every bond of the design as joints (`jointsOfBond`), connector by connector. */
export function bondJoints(design: Pick<CableDesign, 'instances'>): Joint[] {
  return pinBondsOf(design).flatMap((ref) => jointsOfBond(ref.instance, ref.bond));
}

/**
 * The joints connectivity is built from: the design's own joints, then each
 * bond's (`bondJoints`). Every graph, netlist and pin-to-pin reader uses this
 * rather than `design.joints`, so a bond and the joints it replaces make the
 * same nets. Indices past `design.joints.length` are bond joints — never use
 * them to address `design.joints`.
 */
export function connectionJoints(design: Pick<CableDesign, 'instances' | 'joints'>): Joint[] {
  const bonds = bondJoints(design);
  return bonds.length === 0 ? design.joints : [...design.joints, ...bonds];
}

/**
 * The design with its bonds written out as joints and the bonds removed — the
 * shape a reader that only knows joints (an older exporter, a graph builder
 * handed a whole design) sees as the same copper.
 */
export function withBondsAsJoints<T extends Pick<CableDesign, 'instances' | 'joints'>>(design: T): T {
  if (!hasPinBonds(design)) return design;
  return {
    ...design,
    instances: {
      ...design.instances,
      connectors: design.instances.connectors.map((c) => {
        if (c.bonds === undefined) return c;
        const { bonds: _bonds, ...rest } = c;
        return rest;
      }),
    },
    joints: connectionJoints(design),
  };
}

/** "GND: 4, 5, 9, 13" — a bond in a few words, for lists and history. */
export function bondText(bond: PinBond): string {
  const pins = Array.isArray(bond.pins) ? sortPins(bond.pins).join(', ') : '';
  return bond.label === undefined || bond.label.trim() === '' ? pins : `${bond.label}: ${pins}`;
}

/* ------------------------------------------------------------------ *
 * Ground
 * ------------------------------------------------------------------ */

/** Is pin `pin` of connector definition `def` a ground, per its interface (signal tag, else label)? */
export function isGroundPin(db: Db, def: string, pin: string): boolean {
  const tags = signalOf(db, 'connector', def, pin);
  const tagged = tags?.signal === undefined ? [] : signalIds(tags.signal);
  if (tagged.length > 0) return tagged.every((id) => isGroundSignal(db.vocab, id));
  const label = findConnector(db, def)?.pins.find((p) => p.id === pin)?.label;
  const read = readSignalWords(db.vocab, label);
  return read !== undefined && isGroundSignal(db.vocab, read);
}

/** `GND` when every pin of the group is a ground on the connector's interface, else `undefined`. */
export function groundLabelFor(db: Db, def: string, pins: readonly string[]): string | undefined {
  return pins.length > 0 && pins.every((pin) => isGroundPin(db, def, pin)) ? 'GND' : undefined;
}

/* ------------------------------------------------------------------ *
 * Validation
 * ------------------------------------------------------------------ */

function issue(code: string, severity: 'error' | 'warning', message: string, where: string): Issue {
  return { code, severity, message, where };
}

/**
 * Findings on the design's pin bonds:
 *
 * - `invalid-bonds` (refuses a save): `bonds` is not a list of `{ pins: string[] }`;
 * - `bond-too-few-pins`: fewer than two distinct pins;
 * - `bond-pin-unknown`: a pin the connector does not have;
 * - `bond-pin-duplicate`: a pin listed twice in one bond;
 * - `bond-pin-shared`: a pin in two bonds of one connector (they are one node: merge them);
 * - `bond-duplicates-joint` (warning): a same-connector joint between two pins of one bond.
 */
export function pinBondIssues(design: CableDesign, db: Db): Issue[] {
  const issues: Issue[] = [];
  for (const connector of design.instances.connectors) {
    if (connector.bonds === undefined) continue;
    const base = `${connector.id}.bonds`;
    if (!Array.isArray(connector.bonds)) {
      issues.push(issue('invalid-bonds', 'error', `connector '${connector.id}' has bonds that are not a list`, base));
      continue;
    }
    const def = findConnector(db, connector.def);
    const seen = new Map<string, number>();
    connector.bonds.forEach((bond, index) => {
      const where = `${base}[${index}]`;
      if (
        typeof bond !== 'object' ||
        bond === null ||
        !Array.isArray(bond.pins) ||
        bond.pins.some((p) => typeof p !== 'string') ||
        (bond.label !== undefined && typeof bond.label !== 'string') ||
        (bond.note !== undefined && typeof bond.note !== 'string')
      ) {
        issues.push(issue('invalid-bonds', 'error', `bond ${index + 1} of connector '${connector.id}' is not { pins: string[], label?, note? }`, where));
        return;
      }
      const distinct = new Set(bond.pins);
      if (distinct.size < 2) {
        issues.push(issue('bond-too-few-pins', 'error', `bond ${index + 1} of connector '${connector.id}' bonds ${distinct.size === 0 ? 'no pins' : 'one pin'}: a bond joins two pins or more`, where));
      }
      if (distinct.size !== bond.pins.length) {
        const twice = sortPins(bond.pins.filter((p, i) => bond.pins.indexOf(p) !== i));
        issues.push(issue('bond-pin-duplicate', 'error', `bond ${index + 1} of connector '${connector.id}' lists pin ${twice.join(', ')} more than once`, where));
      }
      for (const pin of distinct) {
        if (def !== undefined && !def.pins.some((p) => p.id === pin)) {
          issues.push(issue('bond-pin-unknown', 'error', `bond ${index + 1} of connector '${connector.id}' names pin '${pin}', which ${connector.def} does not have`, where));
        }
        const other = seen.get(pin);
        if (other !== undefined && other !== index) {
          issues.push(issue('bond-pin-shared', 'error', `pin ${pin} of connector '${connector.id}' is in bonds ${other + 1} and ${index + 1}: they are one node, so merge them into one bond`, where));
        } else seen.set(pin, index);
      }
    });
    design.joints.forEach((joint, index) => {
      if (joint.a.instance !== connector.id || joint.b.instance !== connector.id || joint.through !== undefined) return;
      const a = seen.get(joint.a.terminal);
      const b = seen.get(joint.b.terminal);
      if (a !== undefined && a === b) {
        issues.push(
          issue(
            'bond-duplicates-joint',
            'warning',
            `joint ${terminalKey(joint.a)} -- ${terminalKey(joint.b)} joins two pins that bond ${a + 1} of '${connector.id}' already bonds: remove the joint`,
            `joints[${index}]`,
          ),
        );
      }
    });
  }
  return issues;
}

/* ------------------------------------------------------------------ *
 * Edits
 * ------------------------------------------------------------------ */

function withConnector(design: CableDesign, instance: string, change: (bonds: PinBond[]) => PinBond[]): CableDesign {
  let found = false;
  const connectors = design.instances.connectors.map((c): ConnectorInstance => {
    if (c.id !== instance) return c;
    found = true;
    const next = change(Array.isArray(c.bonds) ? c.bonds : []).filter((b) => b.pins.length > 0);
    const { bonds: _old, ...rest } = c;
    return next.length === 0 ? rest : { ...rest, bonds: next };
  });
  if (!found) return design;
  const out: CableDesign = { ...design, instances: { ...design.instances, connectors } };
  // bonds raise the document to v6, removing the last one lowers it again (`schemaVersionFor`)
  const version = schemaVersionFor(out);
  return version === design.schemaVersion ? out : { ...out, schemaVersion: version };
}

/**
 * Bond `pins` of connector `instance` together. Pins already in a bond of that
 * connector pull their bonds in (one node), so the result is always one bond
 * holding all of them; same-connector joints between two of its pins go (the
 * bond says it), except one made through a carrier hole (`through`), which stays. `label`/`note` set the bond's, else the merged bonds' first.
 */
export function addPinBond(design: CableDesign, instance: string, pins: readonly string[], options: { label?: string; note?: string } = {}): CableDesign {
  const wanted = new Set(pins);
  let merged: PinBond | undefined;
  const out = withConnector(design, instance, (bonds) => {
    const touching = bonds.filter((b) => b.pins.some((p) => wanted.has(p)));
    const kept = bonds.filter((b) => !touching.includes(b));
    const all = sortPins([...touching.flatMap((b) => b.pins), ...pins]);
    const label = options.label ?? touching.find((b) => b.label !== undefined)?.label;
    const notes = [...new Set([options.note, ...touching.map((b) => b.note)].filter((n): n is string => n !== undefined && n.trim() !== ''))];
    merged = { pins: all, ...(label === undefined || label.trim() === '' ? {} : { label }), ...(notes.length === 0 ? {} : { note: notes.join(' · ') }) };
    const at = touching.length === 0 ? bonds.length : bonds.indexOf(touching[0]!);
    const next = [...kept];
    next.splice(Math.min(at, next.length), 0, merged);
    return next;
  });
  if (merged === undefined || merged.pins.length < 2) return out;
  const inBond = new Set(merged.pins);
  return {
    ...out,
    // a joint made through a carrier hole also puts that hole on the net: the bond does not say that, so it stays
    joints: out.joints.filter((j) => j.through !== undefined || !(j.a.instance === instance && j.b.instance === instance && inBond.has(j.a.terminal) && inBond.has(j.b.terminal))),
  };
}

/** Add pin `pin` to bond `index` of connector `instance` (merging any bond it was in). */
export function addPinToBond(design: CableDesign, instance: string, index: number, pin: string): CableDesign {
  const bond = design.instances.connectors.find((c) => c.id === instance)?.bonds?.[index];
  if (bond === undefined) return design;
  return addPinBond(design, instance, [...bond.pins, pin]);
}

/**
 * Take pin `pin` out of bond `index` of connector `instance`. A bond left
 * with one pin is no bond and goes.
 */
export function removePinFromBond(design: CableDesign, instance: string, index: number, pin: string): CableDesign {
  return withConnector(design, instance, (bonds) =>
    bonds.flatMap((b, i) => {
      if (i !== index) return [b];
      const pins = b.pins.filter((p) => p !== pin);
      return pins.length < 2 ? [] : [{ ...b, pins }];
    }),
  );
}

/** Delete bond `index` of connector `instance`: its pins are no longer common. */
export function removePinBond(design: CableDesign, instance: string, index: number): CableDesign {
  return withConnector(design, instance, (bonds) => bonds.filter((_, i) => i !== index));
}

/** Set (or, with an empty string / `undefined`, clear) the label and note of bond `index`. */
export function updatePinBond(design: CableDesign, instance: string, index: number, patch: { label?: string; note?: string }): CableDesign {
  return withConnector(design, instance, (bonds) =>
    bonds.map((b, i) => {
      if (i !== index) return b;
      const next: PinBond = { ...b };
      for (const key of ['label', 'note'] as const) {
        if (!(key in patch)) continue;
        const value = patch[key];
        if (value === undefined || value.trim() === '') delete next[key];
        else next[key] = value;
      }
      return next;
    }),
  );
}

/**
 * The quick action: turn the given joints — same-connector joints of one
 * connector, usually a chain 13 ↔ 4, 13 ↔ 9 … — into bonds. Each connected
 * group of their pins becomes one bond (merged with bonds those pins are in);
 * their notes, deduplicated, become the bond's note; the joints go. Joints
 * that are not same-connector joints of a connector are left as they are.
 */
export function jointsToBond(design: CableDesign, db: Db, indices: readonly number[]): CableDesign {
  return convertJoints(design, db, new Set(indices)).design;
}

/* ------------------------------------------------------------------ *
 * Migration
 * ------------------------------------------------------------------ */

/** One bond `bondsFromJoints` made. */
export interface BondFromJoints {
  instance: string;
  pins: string[];
  label?: string;
  note?: string;
  /** the joints it replaces, as `a -- b` terminal keys */
  joints: string[];
}

export interface BondsFromJointsResult {
  design: CableDesign;
  bonds: BondFromJoints[];
  /** true when the design changed */
  changed: boolean;
}

function connectorIds(design: CableDesign): Set<string> {
  return new Set(design.instances.connectors.map((c) => c.id));
}

function convertJoints(design: CableDesign, db: Db, only: Set<number> | undefined): BondsFromJointsResult {
  const connectors = connectorIds(design);
  // same-connector joints, by connector
  const byInstance = new Map<string, number[]>();
  design.joints.forEach((joint, index) => {
    if (only !== undefined && !only.has(index)) return;
    if (joint.a.instance !== joint.b.instance || !connectors.has(joint.a.instance)) return;
    if (joint.a.end !== undefined || joint.b.end !== undefined || joint.through !== undefined) return;
    if (joint.a.terminal === joint.b.terminal) return;
    const list = byInstance.get(joint.a.instance) ?? [];
    list.push(index);
    byInstance.set(joint.a.instance, list);
  });
  if (byInstance.size === 0) return { design, bonds: [], changed: false };

  const gone = new Set<Joint>();
  const made: BondFromJoints[] = [];
  let out = design;
  for (const connector of design.instances.connectors) {
    const indices = byInstance.get(connector.id);
    if (indices === undefined) continue;
    // connected components (union-find) of the joints' pins, seeded with the existing bonds so they merge
    const parent = new Map<string, string>();
    const find = (k: string): string => {
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r)!;
      parent.set(k, r);
      return r;
    };
    const add = (k: string): void => {
      if (!parent.has(k)) parent.set(k, k);
    };
    const union = (x: string, y: string): void => {
      add(x);
      add(y);
      const [rx, ry] = [find(x), find(y)];
      if (rx !== ry) parent.set(comparePinIds(rx, ry) < 0 ? ry : rx, comparePinIds(rx, ry) < 0 ? rx : ry);
    };
    for (const i of indices) union(design.joints[i]!.a.terminal, design.joints[i]!.b.terminal);
    const groups = new Map<string, number[]>();
    for (const i of indices) {
      const root = find(design.joints[i]!.a.terminal);
      groups.set(root, [...(groups.get(root) ?? []), i]);
    }
    const ordered = [...groups.values()].sort((x, y) => Math.min(...x) - Math.min(...y));
    for (const group of ordered) {
      const pins = sortPins(group.flatMap((i) => [design.joints[i]!.a.terminal, design.joints[i]!.b.terminal]));
      const notes = [...new Set(group.map((i) => design.joints[i]!.note?.replace(/\s+/g, ' ').trim()).filter((n): n is string => n !== undefined && n !== ''))];
      const existing = (out.instances.connectors.find((c) => c.id === connector.id)?.bonds ?? []).filter((b) => b.pins.some((p) => pins.includes(p)));
      const label = existing.find((b) => b.label !== undefined)?.label ?? groundLabelFor(db, connector.def, sortPins([...pins, ...existing.flatMap((b) => b.pins)]));
      const note = notes.length === 0 ? undefined : notes.join(' · ');
      out = addPinBond(out, connector.id, pins, { ...(label === undefined ? {} : { label }), ...(note === undefined ? {} : { note }) });
      for (const i of group) gone.add(design.joints[i]!);
      const bond = out.instances.connectors.find((c) => c.id === connector.id)?.bonds?.find((b) => pins.every((p) => b.pins.includes(p)));
      made.push({
        instance: connector.id,
        pins: bond?.pins ?? pins,
        ...(bond?.label === undefined ? {} : { label: bond.label }),
        ...(bond?.note === undefined ? {} : { note: bond.note }),
        joints: group.map((i) => `${terminalKey(design.joints[i]!.a)} -- ${terminalKey(design.joints[i]!.b)}`),
      });
    }
  }
  // addPinBond drops same-connector joints inside a bond as it goes; drop the converted ones too
  const joints = out.joints.filter((j) => !gone.has(j));
  const result: CableDesign = { ...out, joints };
  // a design derived from devices keeps the hand edit as overrides on its recipe, as any hand edit does
  const recipe =
    design.recipe === undefined
      ? undefined
      : {
          ...design.recipe,
          overrides: [
            ...(design.recipe.overrides ?? []),
            ...diffBodies({ instances: design.instances, joints: design.joints }, { instances: result.instances, joints: result.joints }).map(
              (o) => ({ ...o, reason: 'same-connector joints written as pin bonds' }) as CableOverride,
            ),
          ],
        };
  const final: CableDesign = { ...result, ...(recipe === undefined ? {} : { recipe }) };
  return { design: { ...final, schemaVersion: schemaVersionFor(final) }, bonds: made, changed: true };
}

/**
 * Migration: every connector's same-instance joints become bonds. The
 * connected groups of one connector's same-instance joints become one bond
 * each (pins in natural order); the joints' notes, deduplicated, become the
 * bond's note; the bond is labelled `GND` when all its pins are grounds on the
 * connector's interface. The joints are removed. Nets are unchanged
 * (`connectionJoints`). Joints made through a carrier hole, and same-instance
 * joints on segments, boards or components, are not touched. Idempotent.
 */
export function bondsFromJoints(design: CableDesign, db: Db): BondsFromJointsResult {
  return convertJoints(design, db, undefined);
}
