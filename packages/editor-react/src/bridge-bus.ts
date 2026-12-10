/**
 * Same-part bridges drawn as a quiet ground bus — and pin bonds as a labelled one.
 *
 * A joint between two terminals of one part — the HD15's 6 ↔ 5/7/8/10
 * returns bridged in the head, a SCART's commoned ground returns, a DB-23's
 * 16 ↔ 17 strap, two ground pads of one board — is not a wire run anywhere:
 * it is solder or a short link inside the part. They
 * need not be rendered like wires on top of everything: they are drawn as a
 * faint grid-like structure behind the other bits, connecting the relevant
 * ground pads of the design.
 *
 * So the canvas draws no edge for them (`derive.ts` keeps their edge hidden,
 * unselectable and undeletable), and the part draws this instead: per group
 * of commoned terminals, one straight trunk in the channel between the pin
 * rows the group sits on, and a straight stub from each terminal to it —
 * rectilinear, thin, faint, under the pins, leads and labels, and never a
 * pointer target. Hovering or selecting the part brings it up; the Part tab
 * of the Inspector lists the bridges and adds or removes one.
 *
 * Pure geometry: points in, SVG path data out, in whatever coordinates the
 * caller's points are in.
 */

import type { XY } from './derive.ts';

/** One same-part joint, as the part's own node carries it. */
export interface Bridge {
  /** terminal keys of the two ends (`j1:6`, `j1:5`) */
  a: string;
  b: string;
  /** index into `design.joints` */
  index: number;
  /** the joint is (part of) the current selection */
  selected: boolean;
  /** the joint's note, for the Inspector's list */
  note?: string;
  /**
   * A pin bond (`ConnectorInstance.bonds`) rather than a joint: one of the
   * star of pairs that stands for it, `index` is -1. Its group is drawn as a
   * labelled bus that stays visible, not the faint one.
   */
  bond?: { index: number; label?: string };
}

/** One connected group of bridged terminals, drawn as one trunk and its stubs. */
export interface BusPath {
  /** SVG path data: the trunk, then one stub per terminal */
  d: string;
  /** the terminal keys the group joins, sorted */
  keys: string[];
  /** the joints it stands for */
  joints: number[];
  selected: boolean;
  /** the pin bond it draws (its index on the part), when it is one */
  bond?: number;
  /** the bond's label (`GND`) and where to write it: just past the trunk's end */
  label?: { text: string; x: number; y: number; anchor: 'start' | 'middle' };
  /** a bond's junctions: where each pin's tick meets the trunk, drawn as dots */
  junctions?: XY[];
  /** a bond on the selected net (`bondsOnNet`): the bus itself lights, not its pins' rows */
  onNet?: true;
}

export interface BusOptions {
  /**
   * Where a group whose terminals all sit on one line puts its trunk: this
   * far off that line, toward `toward` (default 4).
   */
  gap?: number;
  /** a point inside the part — a one-line group's trunk moves toward it */
  toward?: XY;
  /** how far past the trunk's end a bond's label sits (default 3) */
  labelGap?: number;
}

/** Terminal groups joined by `bridges` (union-find), each with its joints. */
export function bridgeGroups(bridges: readonly Bridge[]): { keys: string[]; bridges: Bridge[] }[] {
  const parent = new Map<string, string>();
  const find = (key: string): string => {
    let root = key;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root)!;
    parent.set(key, root);
    return root;
  };
  for (const bridge of bridges) {
    if (!parent.has(bridge.a)) parent.set(bridge.a, bridge.a);
    if (!parent.has(bridge.b)) parent.set(bridge.b, bridge.b);
    const [ra, rb] = [find(bridge.a), find(bridge.b)];
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const groups = new Map<string, { keys: Set<string>; bridges: Bridge[] }>();
  for (const bridge of bridges) {
    const root = find(bridge.a);
    const group = groups.get(root) ?? { keys: new Set<string>(), bridges: [] };
    group.keys.add(bridge.a);
    group.keys.add(bridge.b);
    group.bridges.push(bridge);
    groups.set(root, group);
  }
  return [...groups.values()]
    .map((group) => ({ keys: [...group.keys].sort(), bridges: group.bridges }))
    .sort((p, q) => (p.keys[0] ?? '').localeCompare(q.keys[0] ?? ''));
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** Distinct values, clustered within `tolerance`, ascending. */
function levels(values: readonly number[], tolerance: number): number[] {
  const sorted = [...values].sort((p, q) => p - q);
  const out: number[] = [];
  for (const value of sorted) {
    const last = out[out.length - 1];
    if (last === undefined || value - last > tolerance) out.push(value);
  }
  return out;
}

/**
 * Where the trunk runs across `across` (the coordinate the stubs travel in):
 * a group on several rows gets the channel between two neighbouring rows
 * that keeps the stubs shortest; a group on one row gets a line `gap` off it,
 * toward `toward`.
 */
function trunkAt(across: readonly number[], gap: number, toward: number | undefined): number {
  const rows = levels(across, 1.5);
  if (rows.length === 1) {
    const row = rows[0]!;
    const sign = toward === undefined || toward >= row ? 1 : -1;
    return row + sign * gap;
  }
  let best = (rows[0]! + rows[1]!) / 2;
  let cost = Infinity;
  for (let k = 0; k + 1 < rows.length; k += 1) {
    const channel = (rows[k]! + rows[k + 1]!) / 2;
    const total = across.reduce((sum, value) => sum + Math.abs(value - channel), 0);
    if (total < cost - 1e-6) {
      cost = total;
      best = channel;
    }
  }
  return best;
}

/**
 * The bus of each bridged group whose terminals all have a point. The trunk
 * runs along the group's longer spread (horizontal for a face's pin rows,
 * vertical for a column of pads), stubs square to it.
 */
export function busPaths(points: ReadonlyMap<string, XY>, bridges: readonly Bridge[], options: BusOptions = {}): BusPath[] {
  const gap = options.gap ?? 4;
  const labelGap = options.labelGap ?? 3;
  const out: BusPath[] = [];
  for (const group of bridgeGroups(bridges)) {
    const at = group.keys.map((key) => points.get(key));
    if (at.some((point) => point === undefined) || at.length < 2) continue;
    const pts = at as XY[];
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const spreadX = Math.max(...xs) - Math.min(...xs);
    const spreadY = Math.max(...ys) - Math.min(...ys);
    const parts: string[] = [];
    const bond = group.bridges.find((bridge) => bridge.bond !== undefined)?.bond;
    const text = group.bridges.find((bridge) => bridge.bond?.label !== undefined)?.bond?.label;
    let label: BusPath['label'];
    let junctions: XY[] | undefined;
    if (spreadX >= spreadY) {
      const y = round(trunkAt(ys, gap, options.toward?.y));
      parts.push(`M${round(Math.min(...xs))} ${y}H${round(Math.max(...xs))}`);
      // a bond's ticks: a stub to every pin, even one on the trunk's own line
      for (const p of pts) if (Math.abs(p.y - y) > 0.01) parts.push(`M${round(p.x)} ${round(p.y)}V${y}`);
      else if (bond !== undefined) parts.push(`M${round(p.x)} ${round(y - 1.5)}V${round(y + 1.5)}`);
      if (bond !== undefined) junctions = pts.map((p) => ({ x: round(p.x), y }));
      if (text !== undefined) label = { text, x: round(Math.max(...xs) + labelGap), y: round(y + 2.5), anchor: 'start' };
    } else {
      const x = round(trunkAt(xs, gap, options.toward?.x));
      parts.push(`M${x} ${round(Math.min(...ys))}V${round(Math.max(...ys))}`);
      for (const p of pts) if (Math.abs(p.x - x) > 0.01) parts.push(`M${round(p.x)} ${round(p.y)}H${x}`);
      else if (bond !== undefined) parts.push(`M${round(x - 1.5)} ${round(p.y)}H${round(x + 1.5)}`);
      if (bond !== undefined) junctions = pts.map((p) => ({ x, y: round(p.y) }));
      if (text !== undefined) label = { text, x, y: round(Math.min(...ys) - labelGap), anchor: 'middle' };
    }
    out.push({
      d: parts.join(''),
      keys: group.keys,
      joints: group.bridges
        .map((bridge) => bridge.index)
        .filter((index) => index >= 0)
        .sort((p, q) => p - q),
      selected: group.bridges.some((bridge) => bridge.selected),
      ...(bond === undefined ? {} : { bond: bond.index }),
      ...(label === undefined ? {} : { label }),
      ...(junctions === undefined ? {} : { junctions }),
    });
  }
  return out;
}

/**
 * The selected net through a part's pin bonds. A bonded pin is on a net
 * because its bond is, so the bond's bus shows it: each bond path with a pin
 * on the net (`onNet`) is marked to light, and all of its pins are `quiet` —
 * their rows (or face handles) skip the per-pin net highlight, which would
 * box every bonded row on top of the bus. Plain bridges (same-part joints)
 * and pins outside a drawn bond keep their own highlight.
 */
export function bondsOnNet(paths: readonly BusPath[], onNet: (key: string) => boolean): { paths: BusPath[]; quiet: Set<string> } {
  const quiet = new Set<string>();
  const out = paths.map((path) => {
    if (path.bond === undefined || !path.keys.some(onNet)) return path;
    for (const key of path.keys) quiet.add(key);
    return { ...path, onNet: true as const };
  });
  return { paths: out, quiet };
}

/* ------------------------------------------------------------------ *
 * A pin list's bus
 * ------------------------------------------------------------------ */

/** Every constant a pin list's bus is drawn with, in CSS pixels. */
export const PIN_LIST_BUS = {
  /** a pin row's height (`.cs-row`) */
  row: 19,
  /** a row's own padding on its handle side (`.cs-row`, `BOX.rowPadX`) */
  pad: 9,
  /** the first trunk: this far in from the handle's centre (the part's edge) */
  trunk: 13,
  /** each further trunk (bonds whose rows overlap): this much further in */
  lane: 6,
  /** a tick stops this short of the edge, at the pin dot's rim */
  dot: 4.5,
  /** room between the last trunk and the pin number */
  clear: 6,
} as const;

/** One side's bus of a pin list: an overlay `width` wide on that edge, its paths in the overlay's own coordinates. */
export interface PinListBusSide {
  side: 'left' | 'right';
  width: number;
  paths: BusPath[];
}

/**
 * A pin list's bus. Its pins are a column of rows, each with its dot on the
 * part's edge where the wires attach, so every group of commoned pins gets
 * one vertical trunk just *inside* that edge — between the pin numbers and
 * the dots, in a gutter the rows make room for (`gutter`) — and a short tick
 * from it to each pin's dot. Wires still reach the dots from outside; nothing
 * is drawn between two pins out where the wires run. Groups whose rows
 * overlap get trunks of their own, side by side.
 *
 * A group with pins on both sides of the list is left out (no such pin list
 * draws a bond today).
 */
export function pinListBus(
  rows: readonly { key: string; side: 'left' | 'right' }[],
  bridges: readonly Bridge[] | undefined,
): { sides: PinListBusSide[]; gutter: { left: number; right: number } } {
  const sides: PinListBusSide[] = [];
  const gutter = { left: 0, right: 0 };
  if (bridges === undefined || bridges.length === 0) return { sides, gutter };
  const at = new Map(rows.map((row, index) => [row.key, { side: row.side, y: index * PIN_LIST_BUS.row + PIN_LIST_BUS.row / 2 }]));
  for (const side of ['right', 'left'] as const) {
    const groups = bridgeGroups(bridges).filter(
      (group) => group.keys.length >= 2 && group.keys.every((key) => at.get(key)?.side === side),
    );
    if (groups.length === 0) continue;
    // lanes: the first trunk whose rows are clear of this group's
    const spans = groups
      .map((group) => {
        const ys = group.keys.map((key) => at.get(key)!.y);
        return { group, top: Math.min(...ys), bottom: Math.max(...ys) };
      })
      .sort((p, q) => p.top - q.top);
    const laneEnds: number[] = [];
    const placed = spans.map((span) => {
      let lane = laneEnds.findIndex((end) => end < span.top);
      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = span.bottom;
      return { ...span, lane };
    });
    const width = PIN_LIST_BUS.trunk + (laneEnds.length - 1) * PIN_LIST_BUS.lane + PIN_LIST_BUS.clear;
    // in the overlay's coordinates the edge is x = width (right) or x = 0 (left)
    const edge = side === 'right' ? width : 0;
    const inward = side === 'right' ? -1 : 1;
    const points = new Map<string, XY>();
    for (const [key, where] of at) if (where.side === side) points.set(key, { x: edge + inward * PIN_LIST_BUS.dot, y: where.y });
    const paths: BusPath[] = [];
    for (const { group, lane } of placed) {
      const gap = PIN_LIST_BUS.trunk - PIN_LIST_BUS.dot + lane * PIN_LIST_BUS.lane;
      paths.push(...busPaths(points, group.bridges, { gap, toward: { x: edge + inward * width, y: 0 }, labelGap: 6 }));
    }
    sides.push({ side, width, paths });
    gutter[side] = width;
  }
  return { sides, gutter };
}
