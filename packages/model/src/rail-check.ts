/**
 * Supply and ground rails. A conductor may sit on a
 * supply or ground terminal only when it positively reads as that rail: its
 * own words (or its core's) say so, the stock names its lane, or it has no
 * words of its own and its colour code says so. Everything else on a rail is
 * a short a builder would solder without question — an error, whatever else
 * the design says:
 *
 * - `signal-on-power-rail`: a conductor that reads as a signal, on a supply rail
 * - `unknown-on-power-rail`: a conductor whose own words the vocabulary cannot
 *   read ("Video Sync" on a hub with no plain "sync" entry), on a supply or a
 *   ground; its colour code (yellow is a supply in one code) does not count
 * - `rail-mismatch`: a supply conductor on a ground, a ground on a supply, or
 *   one conductor joining two supplies of different voltages
 *
 * A conductor with no words of its own and no lane (a plain "Pin 9" core of
 * a straight-through lead) is the design's own choice of use and is not
 * flagged; the wizard never lands one on a rail by its reading alone.
 *
 * Softer: a signal tied to a ground (`signal-on-ground`), a supply conductor whose words name one voltage on a terminal of
 * another (`rail-voltage-differs`), and two different signals joined onto one
 * terminal (`signals-share-terminal`; a vocabulary stand-in, both audio
 * channels onto one mono pin, is fine) are warnings.
 *
 * Pin bonds (`ConnectorInstance.bonds`) are checked as the nodes they make:
 * `bond-rail-short` (error) when a bond joins a ground to a supply, and
 * `bond-rail-mismatch` (error) when it joins supplies of different voltages.
 * What each bonded pin is on comes from the pin's own interface and what is
 * already on its net without the bond: board pads and connector pins by their
 * interface, conductors by their own words, lane or construction (never their
 * colour code alone). Bonds inside placed sub-assemblies are checked too. Grounds bonded to
 * grounds — a shell and the ground returns of a SCART — are the common case
 * and pass; a signal tied to a ground by a bond is the design's own choice.
 */

import { profileDesignTerminal, type SignalHint } from './compat.ts';
import { readConductor, type ConductorReading } from './conductor-reading.ts';
import { findConnector, findPcba, findWire, type CableDesign, type Db, type Issue, type TerminalRef } from './model.ts';
import { resolveElementPath } from './paths.ts';
import { readSignalWords, signalOfLane, voltageOfSignal } from './signal-words.ts';
import { laneOfPadRole, signalOf } from './signals.ts';
import { deriveNets } from './nets.ts';
import { flattenSubassemblies, hasSubassemblies } from './subassemblies.ts';
import { findInstance, terminalKey } from './validate.ts';
import { signalIds, vocabEntry, type SignalEntry } from './vocab.ts';

/** How a trunk element reads: a conductor by `readConductor`; a shield, a foil or a pigtail is ground by construction. */
function elementReading(design: CableDesign, db: Db, ref: TerminalRef): ConductorReading | undefined {
  const seg = design.instances.segments.find((s) => s.id === ref.instance);
  const wire = seg === undefined ? undefined : findWire(db, seg.def);
  if (wire === undefined) return undefined;
  const element = resolveElementPath(wire.structure, ref.terminal);
  if (element === undefined) {
    // a pigtail (twisted screens) is a fact of the design, not the stock
    return profileDesignTerminal(design, db, ref)?.profile.class === 'shield' ? { basis: 'construction', hint: 'ground' } : undefined;
  }
  if (element.kind === 'shield') return { basis: 'construction', hint: 'ground' };
  return readConductor(db, wire, ref.terminal);
}

/** The vocab signal a board pad or connector pin carries exactly (`pwr-5v`), when its tags or words name one. */
function terminalSignal(design: CableDesign, db: Db, ref: TerminalRef): string | undefined {
  const instance = findInstance(design, ref.instance);
  if (instance === undefined || (instance.kind !== 'pcba' && instance.kind !== 'connector')) return undefined;
  const tags = signalOf(db, instance.kind, instance.def, ref.terminal);
  if (tags?.signal !== undefined) {
    const first = signalIds(tags.signal)[0];
    if (first !== undefined) return first;
  }
  if (tags?.role !== undefined) {
    const lane = laneOfPadRole(db, tags.role);
    const signal = lane === undefined ? undefined : signalOfLane(db.vocab, lane);
    if (signal !== undefined) return signal;
  }
  if (instance.kind === 'connector') {
    return readSignalWords(db.vocab, findConnector(db, instance.def)?.pins.find((p) => p.id === ref.terminal)?.label);
  }
  const pcba = findPcba(db, instance.def);
  const own = pcba?.terminals.find((t) => t.id === ref.terminal);
  if (own !== undefined) return readSignalWords(db.vocab, own.label) ?? readSignalWords(db.vocab, own.id);
  for (const integrated of pcba?.integratedConnectors ?? []) {
    const prefix = `${integrated.terminalPrefix}.`;
    if (!ref.terminal.startsWith(prefix)) continue;
    const pin = findConnector(db, integrated.connectorDefId)?.pins.find((p) => p.id === ref.terminal.slice(prefix.length));
    return readSignalWords(db.vocab, pin?.label);
  }
  return undefined;
}

const isSignal = (hint: SignalHint | undefined): hint is string => hint !== undefined && hint !== 'power' && hint !== 'ground';
const railName = (rail: 'power' | 'ground'): string => (rail === 'power' ? 'a supply rail' : 'a ground');

/** The conductor a joint end is, without the end: both ends of one conductor are one key. */
const conductorKey = (ref: TerminalRef): string => `${ref.instance}:${ref.terminal}`;

export function railIssues(design: CableDesign, db: Db): Issue[] {
  const issues: Issue[] = bondRailIssues(design, db);
  const onTerminal = new Map<string, { signals: Set<string>; terminalSignal?: string }>();
  /** per conductor: the supply voltages it is joined to, and where */
  const supplies = new Map<string, Map<string, string>>();
  design.joints.forEach((joint, index) => {
    for (const [wireEnd, other] of [[joint.a, joint.b], [joint.b, joint.a]] as const) {
      if (!design.instances.segments.some((s) => s.id === wireEnd.instance)) continue;
      if (design.instances.segments.some((s) => s.id === other.instance)) continue;
      const target = profileDesignTerminal(design, db, other);
      if (target === undefined) continue;
      const reading = elementReading(design, db, wireEnd);
      if (reading === undefined) continue;
      const carried = reading.hint;
      const rail = target.profile.signal === 'power' || target.profile.signal === 'ground' ? target.profile.signal : undefined;
      const where = `joints[${index}]`;
      const here = `${terminalKey(wireEnd)} lands on ${terminalKey(other)}`;

      if (rail !== undefined && carried !== rail) {
        if (isSignal(carried)) {
          if (rail === 'power') {
            issues.push({ code: 'signal-on-power-rail', severity: 'error', message: `${terminalKey(wireEnd)} carries ${carried} but lands on ${terminalKey(other)}, a supply rail: a short between a signal and the supply`, where });
          } else {
            // tying a line to its return is sometimes the build (a balanced cold leg in an unbalanced adapter)
            issues.push({ code: 'signal-on-ground', severity: 'warning', message: `${terminalKey(wireEnd)} carries ${carried} but lands on ${terminalKey(other)}, a ground: the signal is tied to ground`, where });
          }
        } else if (carried !== undefined) {
          issues.push({ code: 'rail-mismatch', severity: 'error', message: `${here}: a ${carried === 'power' ? 'supply' : 'ground'} conductor on ${railName(rail)} shorts the supply to ground`, where });
        } else if (reading.basis === 'unread') {
          const colour = reading.colourLane === undefined ? '' : ` (its colour code's ${reading.colourLane} lane does not count against its own label)`;
          issues.push({
            code: 'unknown-on-power-rail',
            severity: 'error',
            message: `${here}, ${railName(rail)}, but its label "${reading.words ?? ''}" does not read as ${rail === 'power' ? 'a supply' : 'a ground'}${colour}: name its signal in the vocabulary, or land it elsewhere`,
            where,
          });
        }
      }

      if (rail === 'power' && carried === 'power') {
        const at = terminalSignal(design, db, other);
        const volts = at === undefined ? undefined : voltageOfSignal(db.vocab, at);
        if (volts !== undefined) {
          const seen = supplies.get(conductorKey(wireEnd)) ?? new Map<string, string>();
          if (!seen.has(volts)) seen.set(volts, terminalKey(other));
          supplies.set(conductorKey(wireEnd), seen);
          const own = reading.signal === undefined ? undefined : voltageOfSignal(db.vocab, reading.signal);
          if (own !== undefined && own !== volts) {
            issues.push({ code: 'rail-voltage-differs', severity: 'warning', message: `${terminalKey(wireEnd)} is a ${own} V conductor but lands on ${terminalKey(other)}, a ${volts} V supply`, where });
          }
        }
      }

      if (!isSignal(carried)) continue;
      const key = terminalKey(other);
      const seen = onTerminal.get(key) ?? { signals: new Set<string>(), ...(isSignal(target.profile.signal) ? { terminalSignal: target.profile.signal } : {}) };
      seen.signals.add(carried);
      onTerminal.set(key, seen);
    }
  });
  for (const [conductor, volts] of supplies) {
    if (volts.size < 2) continue;
    issues.push({
      code: 'rail-mismatch',
      severity: 'error',
      message: `${conductor} joins supplies of different voltages: ${[...volts].map(([v, at]) => `${v} V at ${at}`).join(' and ')}`,
      where: conductor,
    });
  }
  for (const [key, { signals, terminalSignal }] of onTerminal) {
    if (signals.size < 2) continue;
    // both channels onto one mono pin is the vocabulary's own stand-in convention
    const standIns = [...signals].map((s) => vocabEntry<SignalEntry>(db.vocab, 'signals', s)?.standIn);
    if (terminalSignal !== undefined && standIns.every((s) => s === terminalSignal)) continue;
    issues.push({ code: 'signals-share-terminal', severity: 'warning', message: `${key} takes ${[...signals].join(' and ')}: two different signals joined on one terminal`, where: key });
  }
  return issues;
}

/* ------------------------------------------------------------------ *
 * Pin bonds
 * ------------------------------------------------------------------ */

interface RailOf {
  ground: boolean;
  /** supply voltages (`+5`), `?` for a supply of unknown voltage */
  supplies: Set<string>;
  /** where each fact came from, for the message */
  at: { ground?: string; supply: Map<string, string> };
}

const emptyRail = (): RailOf => ({ ground: false, supplies: new Set(), at: { supply: new Map() } });

function addGround(into: RailOf, key: string): void {
  into.ground = true;
  into.at.ground ??= key;
}

function addSupply(into: RailOf, volts: string, key: string): void {
  into.supplies.add(volts);
  if (!into.at.supply.has(volts)) into.at.supply.set(volts, key);
}

function mergeRail(into: RailOf, from: RailOf): void {
  if (from.ground && from.at.ground !== undefined) addGround(into, from.at.ground);
  for (const [volts, key] of from.at.supply) addSupply(into, volts, key);
}

/**
 * What one terminal on a net is: a ground, a supply (with its voltage), or
 * neither. A board pad or connector pin by its interface; a conductor only by
 * its own words, its lane or its construction (a shield, a drain) — never by
 * its colour code alone, which names a rail in one code and a signal in another.
 */
function railOfTerminal(design: CableDesign, db: Db, ref: TerminalRef, into: RailOf, kind: string): void {
  const key = terminalKey(ref);
  if (kind === 'segment') {
    const reading = elementReading(design, db, ref);
    if (reading === undefined || reading.basis === 'colour-code' || reading.basis === 'unread' || reading.basis === 'none') return;
    if (reading.hint === 'ground') addGround(into, key);
    else if (reading.hint === 'power') addSupply(into, (reading.signal === undefined ? undefined : voltageOfSignal(db.vocab, reading.signal)) ?? '?', key);
    return;
  }
  if (kind !== 'pcba' && kind !== 'connector') return;
  const instance = findInstance(design, ref.instance);
  if (instance === undefined || (instance.kind !== 'pcba' && instance.kind !== 'connector')) return;
  const signal = profileDesignTerminal(design, db, ref)?.profile.signal;
  if (signal === 'ground') addGround(into, key);
  else if (signal === 'power') {
    const at = terminalSignal(design, db, ref);
    addSupply(into, (at === undefined ? undefined : voltageOfSignal(db.vocab, at)) ?? '?', key);
  }
}

const withoutBonds = (design: CableDesign): CableDesign => ({
  ...design,
  instances: {
    ...design.instances,
    connectors: design.instances.connectors.map((c) => {
      if (c.bonds === undefined) return c;
      const { bonds: _gone, ...rest } = c;
      return rest;
    }),
  },
});

/**
 * `bond-rail-short` / `bond-rail-mismatch`: a pin bond that joins a ground to
 * a supply, or two supplies.
 *
 * A design placing sub-assemblies is checked flattened, so a bond inside a
 * placed design is checked against what the parent lands on its pins. The
 * nets are derived once without any bond; each bond is then judged against
 * those nets joined by every other bond (a short made through two bonds is
 * the second bond's finding), whatever the number of bonds.
 */
export function bondRailIssues(design0: CableDesign, db0: Db): Issue[] {
  const flat = hasSubassemblies(design0) ? flattenSubassemblies(design0, db0) : undefined;
  const design = flat?.design ?? design0;
  const db = flat?.db ?? db0;
  const bonds: { connector: string; index: number; pins: string[] }[] = [];
  for (const c of design.instances.connectors) {
    if (!Array.isArray(c.bonds)) continue;
    c.bonds.forEach((b, index) => {
      if (typeof b !== 'object' || b === null || !Array.isArray(b.pins)) return;
      const pins = [...new Set(b.pins.filter((p): p is string => typeof p === 'string'))];
      if (pins.length >= 2) bonds.push({ connector: c.id, index, pins });
    });
  }
  if (bonds.length === 0) return [];

  // nodes: each bond-less net a bonded pin is on (an unjoined pin is its own node), with its rail
  const base = deriveNets(withoutBonds(design), db);
  const netOf = new Map<string, number>();
  base.forEach((net, i) => {
    for (const t of net.terminals) netOf.set(t.key, i);
  });
  const rails = new Map<string, RailOf>();
  const nodeOf = (connector: string, pin: string): string => {
    const ref: TerminalRef = { instance: connector, terminal: pin };
    const net = netOf.get(terminalKey(ref));
    const id = net === undefined ? `pin:${terminalKey(ref)}` : `net:${net}`;
    if (!rails.has(id)) {
      const rail = emptyRail();
      if (net === undefined) railOfTerminal(design, db, ref, rail, 'connector');
      for (const t of net === undefined ? [] : (base[net]?.terminals ?? [])) railOfTerminal(design, db, { instance: t.instance, terminal: t.terminal }, rail, t.instanceKind);
      rails.set(id, rail);
    }
    return id;
  };
  const bondNodes = bonds.map((b) => [...new Set(b.pins.map((p) => nodeOf(b.connector, p)))]);
  const isRail = (r: RailOf): boolean => r.ground || r.supplies.size > 0;

  /** the nodes joined by every bond but `skip`, as node → root */
  const joinedWithout = (skip: number): ((node: string) => string) => {
    const parent = new Map<string, string>();
    const find = (x: string): string => {
      let root = x;
      while ((parent.get(root) ?? root) !== root) root = parent.get(root) as string;
      parent.set(x, root);
      return root;
    };
    bondNodes.forEach((nodes, i) => {
      if (i === skip) return;
      const [first, ...rest] = nodes;
      for (const n of rest) {
        const a = find(first as string);
        const b = find(n);
        if (a !== b) parent.set(b, a);
      }
    });
    return find;
  };

  const issues: Issue[] = [];
  bonds.forEach((bond, i) => {
    const nodes = bondNodes[i] ?? [];
    // usually no bonded pin is on a rail at all: nothing to join
    if (nodes.length < 2) return;
    const find = joinedWithout(i);
    const groups = new Map<string, RailOf>();
    let anyRail = false;
    for (const node of rails.keys()) {
      const root = find(node);
      if (!nodes.some((n) => find(n) === root)) continue;
      const rail = rails.get(node) as RailOf;
      if (isRail(rail)) anyRail = true;
      const group = groups.get(root) ?? emptyRail();
      mergeRail(group, rail);
      groups.set(root, group);
    }
    if (!anyRail || groups.size < 2) return;
    const list = [...groups.values()];
    const where = `${bond.connector}.bonds[${bond.index}]`;
    const name = `bond ${bond.index + 1} of '${bond.connector}'`;
    // a group that is already ground and supply is another check's finding, not this bond's
    const ground = list.find((g) => g.ground && g.supplies.size === 0);
    const supply = list.find((g) => g !== ground && g.supplies.size > 0 && !g.ground);
    if (ground !== undefined && supply !== undefined) {
      const [volts, at] = [...supply.at.supply][0] as [string, string];
      issues.push({ code: 'bond-rail-short', severity: 'error', message: `${name} joins a ground (${ground.at.ground}) to a supply (${at}${volts === '?' ? '' : `, ${volts} V`}): a short between the supply and ground`, where });
      return;
    }
    const known = new Map<string, string>();
    for (const g of list) {
      if (g.supplies.size !== 1) continue;
      const [volts, at] = [...g.at.supply][0] as [string, string];
      if (volts !== '?' && !known.has(volts)) known.set(volts, at);
    }
    if (known.size > 1) {
      issues.push({ code: 'bond-rail-mismatch', severity: 'error', message: `${name} joins supplies of different voltages: ${[...known].map(([v, at]) => `${v} V at ${at}`).join(' and ')}`, where });
    }
  });
  return issues;
}
