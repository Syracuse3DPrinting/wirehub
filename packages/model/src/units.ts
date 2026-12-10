/**
 * The units a quantity attribute may be typed in (`specs/item-backbone.md` §3.1): per dimension, the
 * units offered and their factor to the SI base unit. A value is stored in the unit the person typed
 * (`{ value: 3.2, unit: 'mm' }`); `toBaseUnit` normalises it for comparison and, later, the index.
 *
 * Pure: a table and two lookups.
 */

import type { Dimension } from './item-types.ts';

export interface UnitDef {
  unit: string;
  /** value in this unit × factor = value in the base unit (temperature uses `offset` too) */
  factor: number;
  offset?: number;
}

/** Per dimension, its units; the first is the base unit. */
export const UNITS: Readonly<Record<Dimension, readonly UnitDef[]>> = {
  length: [{ unit: 'm', factor: 1 }, { unit: 'mm', factor: 1e-3 }, { unit: 'cm', factor: 1e-2 }, { unit: 'µm', factor: 1e-6 }, { unit: 'km', factor: 1e3 }, { unit: 'in', factor: 0.0254 }, { unit: 'ft', factor: 0.3048 }],
  mass: [{ unit: 'kg', factor: 1 }, { unit: 'g', factor: 1e-3 }, { unit: 'mg', factor: 1e-6 }, { unit: 'lb', factor: 0.45359237 }, { unit: 'oz', factor: 0.028349523125 }],
  volume: [{ unit: 'm³', factor: 1 }, { unit: 'l', factor: 1e-3 }, { unit: 'ml', factor: 1e-6 }, { unit: 'cm³', factor: 1e-6 }, { unit: 'mm³', factor: 1e-9 }],
  area: [{ unit: 'm²', factor: 1 }, { unit: 'cm²', factor: 1e-4 }, { unit: 'mm²', factor: 1e-6 }],
  current: [{ unit: 'A', factor: 1 }, { unit: 'mA', factor: 1e-3 }, { unit: 'µA', factor: 1e-6 }],
  voltage: [{ unit: 'V', factor: 1 }, { unit: 'mV', factor: 1e-3 }, { unit: 'kV', factor: 1e3 }],
  resistance: [{ unit: 'Ω', factor: 1 }, { unit: 'mΩ', factor: 1e-3 }, { unit: 'kΩ', factor: 1e3 }, { unit: 'MΩ', factor: 1e6 }],
  capacitance: [{ unit: 'F', factor: 1 }, { unit: 'µF', factor: 1e-6 }, { unit: 'nF', factor: 1e-9 }, { unit: 'pF', factor: 1e-12 }],
  temperature: [{ unit: 'K', factor: 1 }, { unit: '°C', factor: 1, offset: 273.15 }, { unit: '°F', factor: 5 / 9, offset: 255.3722222222222 }],
  time: [{ unit: 's', factor: 1 }, { unit: 'ms', factor: 1e-3 }, { unit: 'min', factor: 60 }, { unit: 'h', factor: 3600 }, { unit: 'd', factor: 86400 }],
};

export const DIMENSIONS = Object.keys(UNITS) as Dimension[];

export function isDimension(value: unknown): value is Dimension {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(UNITS, value);
}

/** Whether `unit` is one of `dimension`'s units. */
export function isUnitOf(dimension: Dimension, unit: unknown): boolean {
  return typeof unit === 'string' && UNITS[dimension].some((u) => u.unit === unit);
}

/** `value` in `unit` as the dimension's base unit; undefined for a unit the dimension does not have. */
export function toBaseUnit(dimension: Dimension, value: number, unit: string): number | undefined {
  const def = UNITS[dimension].find((u) => u.unit === unit);
  return def === undefined ? undefined : value * def.factor + (def.offset ?? 0);
}
