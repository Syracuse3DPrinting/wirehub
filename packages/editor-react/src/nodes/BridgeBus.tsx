/**
 * The quiet ground bus a part draws for its own same-part bridges
 * (`bridge-bus.ts`): a faint rectilinear line network
 * under the pins, leads and labels. It is never a pointer target — a click
 * there is a click on the part — and it comes up when the part is hovered or
 * selected (`editor.css`, `.cs-bridge-bus`). A pin bond is drawn the same
 * way but stays up, ticked at every pin, a junction dot on each tick, and
 * labelled with its name (`GND`). A bond on the selected net (`onNet`)
 * lights as a whole — trunk, ticks, junctions, label — in place of its pins'
 * own net highlight; a hovered net lights it the same way (`net-hover.tsx`,
 * through `data-bond-bus`).
 */

import { useMemo, type JSX } from 'react';

import { busPaths, type Bridge, type BusOptions, type BusPath } from '../bridge-bus.ts';
import { classes } from '../context.ts';
import type { XY } from '../derive.ts';

/** The bus paths as an SVG group, in the points' own coordinates. */
export function BridgeBusPaths({
  points,
  bridges,
  options,
  paths: given,
}: {
  points: ReadonlyMap<string, XY>;
  bridges: readonly Bridge[] | undefined;
  options?: BusOptions;
  /** paths already laid out (a pin list's, `pinListBus`): drawn as they are */
  paths?: readonly BusPath[];
}): JSX.Element | null {
  const computed = useMemo(
    () => (given !== undefined || bridges === undefined || bridges.length === 0 ? [] : busPaths(points, bridges, options)),
    [given, points, bridges, options],
  );
  const paths = given ?? computed;
  if (paths.length === 0) return null;
  return (
    <g className="cs-bridge-bus" aria-hidden="true">
      {paths.map((path) => (
        <g
          key={path.keys.join('|')}
          className={path.onNet === true ? 'is-on-net' : undefined}
          {...(path.bond === undefined ? {} : { 'data-bond-bus': path.keys.join(' ') })}
        >
          <path
            className={classes('cs-bus-line', path.bond !== undefined && 'cs-bus-line--bond', path.selected && 'is-selected')}
            d={path.d}
            data-bus={path.keys.join(' ')}
            data-joints={path.joints.join(' ')}
            {...(path.bond === undefined ? {} : { 'data-bond': String(path.bond) })}
          />
          {path.junctions?.map((point) => (
            <circle key={`${point.x},${point.y}`} className="cs-bus-junction" cx={point.x} cy={point.y} r={1.9} />
          ))}
          {path.label === undefined ? null : (
            <text className="cs-bus-label" x={path.label.x} y={path.label.y} textAnchor={path.label.anchor}>
              {path.label.text}
            </text>
          )}
        </g>
      ))}
    </g>
  );
}

/**
 * A standalone overlay: an absolutely positioned SVG of `width` × `height`
 * (a board's artwork area, a pin list) holding the bus — for parts whose
 * art is not one SVG the bus can join.
 */
export function BridgeBusOverlay({
  width,
  height,
  left = 0,
  top = 0,
  ...rest
}: {
  width: number;
  height: number;
  left?: number;
  top?: number;
  points: ReadonlyMap<string, XY>;
  bridges: readonly Bridge[] | undefined;
  options?: BusOptions;
}): JSX.Element | null {
  if (rest.bridges === undefined || rest.bridges.length === 0) return null;
  return (
    <svg
      className="cs-bridge-bus-layer"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      style={{ left, top }}
      aria-hidden="true"
    >
      <BridgeBusPaths {...rest} />
    </svg>
  );
}
