/**
 * Units of measure for structure quantities (`specs/item-backbone.md` §5.2): what a child is
 * counted in — pieces, a length of stock, a mass, a volume or an area. A quantity converts within
 * its dimension (`1830 mm` = `1.83 m`), never across one (pieces are not metres).
 *
 * Pure: no IO.
 */

/** The unit an item is counted in as a child of a structure. */
export type Uom = 'ea' | 'set' | 'mm' | 'm' | 'g' | 'kg' | 'ml' | 'l' | 'cm2';

/** What a unit measures: `count` for pieces and sets. */
export type UomDimension = 'count' | 'length' | 'mass' | 'volume' | 'area';

interface UomDef {
  dimension: UomDimension;
  /** how many of the dimension's base unit one of this is (count: ea; length: m; mass: kg; volume: l; area: cm²) */
  factor: number;
  label: string;
}

const UOMS: Readonly<Record<Uom, UomDef>> = {
  ea: { dimension: 'count', factor: 1, label: 'ea' },
  // a set is counted, but is not a number of pieces: it converts to nothing else
  set: { dimension: 'count', factor: Number.NaN, label: 'set' },
  mm: { dimension: 'length', factor: 0.001, label: 'mm' },
  m: { dimension: 'length', factor: 1, label: 'm' },
  g: { dimension: 'mass', factor: 0.001, label: 'g' },
  kg: { dimension: 'mass', factor: 1, label: 'kg' },
  ml: { dimension: 'volume', factor: 0.001, label: 'ml' },
  l: { dimension: 'volume', factor: 1, label: 'l' },
  cm2: { dimension: 'area', factor: 1, label: 'cm²' },
};

export const UOM_LIST: readonly Uom[] = Object.keys(UOMS) as Uom[];

export function isUom(value: unknown): value is Uom {
  return typeof value === 'string' && Object.hasOwn(UOMS, value);
}

export function uomDimension(uom: Uom): UomDimension {
  return UOMS[uom].dimension;
}

/** `cm²` for `cm2`; the code itself otherwise. */
export function uomLabel(uom: Uom): string {
  return UOMS[uom].label;
}

/** A quantity in another unit of the same dimension; undefined across dimensions (or for a set). */
export function convertQty(qty: number, from: Uom, to: Uom): number | undefined {
  if (from === to) return qty;
  const a = UOMS[from];
  const b = UOMS[to];
  if (a.dimension !== b.dimension || Number.isNaN(a.factor) || Number.isNaN(b.factor)) return undefined;
  // round away float noise (1830 mm → 1.83 m, not 1.8300000000000003)
  return Number(((qty * a.factor) / b.factor).toPrecision(12));
}

/** `3 ea`, `1.83 m`. */
export function qtyText(qty: number, uom: Uom): string {
  return `${Number(qty.toPrecision(12))} ${uomLabel(uom)}`;
}
