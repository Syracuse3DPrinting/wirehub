/**
 * The node types — the whole reason the authoring canvas is React Flow and not
 * the schematic renderer: a node **looks like the part**, and every terminal
 * the definition declares is an individually-addressable handle.
 *
 *   connector  of a known family: its mating face or side profile, a handle on
 *              every drawn pin (`ConnectorNode.tsx`), docked inside its board
 *              when mounted on one; otherwise pins in definition order, pin
 *              number + label, facing the cable
 *   pcba       with gerber artwork: both faces of the real board, a handle
 *              on every pad (`BoardNode.tsx`); otherwise cable-side pads on
 *              the wire's side, the connector it is sold soldered to opposite,
 *              titled with part number / revision / build
 *   segment    with a documented cut face: both ends as cutaways, a handle
 *              on every element of each (`WireNode.tsx`); otherwise one row
 *              per electrical element (conductor / shield / drain), painted
 *              the conductor's colour, with an `a` and a `b` handle
 *   component  a two-lead part with its value
 */

import { parseTerminalKey } from '@wirehub/model';
import { IconList, IconPlug } from '@tabler/icons-react';
import { Handle, Position, useUpdateNodeInternals, type NodeProps, type NodeTypes, type Node } from '@xyflow/react';
import { useEffect, useMemo, useRef, type CSSProperties, type JSX, type MouseEvent, type ReactNode } from 'react';

import { classes, useEditorApi } from '../context.ts';
import type {
  ComponentNodeData,
  ConnectorNodeData,
  EditorNodeData,
  ElementRow,
  PcbaNodeData,
  SegmentNodeData,
  SubassemblyNodeData,
  TerminalRow,
} from '../derive.ts';
import { estimateNodeSize, nodeHeading } from '../layout-size.ts';
import { BoardArtNode, NewerRevisionMark, NoPadsHint } from './BoardNode.tsx';
import { bondsOnNet, pinListBus } from '../bridge-bus.ts';
import { BridgeBusPaths } from './BridgeBus.tsx';
import { ConnectorArtNode, ConnectorThumb } from './ConnectorNode.tsx';
import { WireArtNode } from './WireNode.tsx';
import { CardNode } from './CardNode.tsx';
import { PinRow } from './PinRow.tsx';
import { TitleCaption } from './TitleCaption.tsx';
import type { MoldNodeData } from '../molds.ts';

interface ShellProps {
  data: EditorNodeData;
  selected: boolean;
  children: ReactNode;
  /** extra header content, after the title (a connector's face thumbnail and toggle) */
  adornment?: ReactNode;
}

/**
 * The frame every node draws in.
 *
 * Its header is the node's `dragHandle` (see `NODE_DRAG_HANDLE`): the one strip
 * of a node that is not a handle or a row, so grabbing a part there always
 * moves it. Its width is `estimateNodeSize`'s, which is the same number
 * `autoLayout` reserved — the drawn box and the placed box are one box.
 */
function NodeShell(props: ShellProps): JSX.Element {
  const { dispatch } = useEditorApi();
  const { data } = props;
  const heading = nodeHeading(data);
  const select = (event: MouseEvent): void => {
    event.stopPropagation();
    dispatch({ type: 'select', selection: { kind: 'instance', id: data.instanceId } });
  };
  return (
    <div
      className={classes(
        'cs-node',
        `cs-node-${heading.badge}`,
        props.selected && 'is-selected',
        data.missingDef && 'is-broken',
      )}
      style={{ width: estimateNodeSize(data).width }}
      onClick={select}
    >
      <header className="cs-node-head" title={`drag ${data.instanceId} by this bar to move it`}>
        <span className="cs-badge">{heading.badge}</span>
        <span className="cs-instance">{data.instanceId}</span>
        <span className="cs-title" title={heading.title}>
          {heading.title}
        </span>
        <span className="cs-subtitle">{heading.subtitle}</span>
        {heading.meta === undefined ? null : <span className="cs-meta">{heading.meta}</span>}
        {props.adornment}
      </header>
      <div className="cs-node-body">{props.children}</div>
      <TitleCaption data={data} />
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Connector
 * ------------------------------------------------------------------ */

export function ConnectorNode({
  id,
  data,
  selected,
}: NodeProps<Node<ConnectorNodeData, 'connector'>>): JSX.Element {
  const { dispatch } = useEditorApi();
  const face = data.face === true;
  // the bus, with any bond on the selected net lit; its pins' rows stay unboxed (`bondsOnNet`)
  const { bus, quiet } = useMemo(() => {
    const laid = pinListBus(data.rows, data.bridges);
    const onNet = new Set(data.rows.filter((row) => row.onSelectedNet).map((row) => row.key));
    const quietKeys = new Set<string>();
    const sides = laid.sides.map((side) => {
      const lit = bondsOnNet(side.paths, (key) => onNet.has(key));
      for (const key of lit.quiet) quietKeys.add(key);
      return { ...side, paths: lit.paths };
    });
    return { bus: { ...laid, sides }, quiet: quietKeys };
  }, [data.rows, data.bridges]);
  const updateInternals = useUpdateNodeInternals();
  // the node changes size and its handles move when the face toggles: tell React Flow once it has painted
  const shown = useRef(face);
  useEffect(() => {
    if (shown.current === face) return;
    shown.current = face;
    updateInternals(id);
  }, [face, id, updateInternals]);
  // docked on a board or housed in a mold: the drawing is the node (no header, no list)
  if (data.art !== undefined && data.dock !== undefined) {
    return <ConnectorArtNode data={data} layout={data.art} selected={selected === true} />;
  }
  // the face view: the drawing with its pins as targets, on request only
  if (data.art !== undefined && face) {
    return (
      <div className="cs-conn-faceview">
        <ConnectorArtNode data={data} layout={data.art} selected={selected === true} />
        <button
          type="button"
          className="cs-conn-face-toggle is-on"
          aria-pressed="true"
          title="Back to the pin list"
          aria-label={`${data.instanceId} pin list`}
          onClick={() => dispatch({ type: 'set-face', id: data.instanceId, on: false })}
        >
          <IconList size={12} />
        </button>
      </div>
    );
  }
  // every connector is its pin list: number, name, direction, with a 16 px handle each
  return (
    <NodeShell
      data={data}
      selected={selected === true}
      adornment={
        data.art === undefined ? null : (
          <span className="cs-conn-adorn">
            <ConnectorThumb art={data.art.art} />
            <button
              type="button"
              className="cs-conn-face-toggle nodrag"
              aria-pressed="false"
              title="Show the face"
              aria-label={`${data.instanceId} face`}
              onClick={(event) => {
                event.stopPropagation();
                dispatch({ type: 'set-face', id: data.instanceId, on: true });
              }}
            >
              <IconPlug size={12} />
            </button>
          </span>
        )
      }
    >
      <div
        className={classes('cs-pins', bus.sides.length > 0 && 'has-bus')}
        style={
          bus.sides.length === 0
            ? undefined
            : ({ '--cs-bus-gutter-left': `${bus.gutter.left}px`, '--cs-bus-gutter-right': `${bus.gutter.right}px` } as CSSProperties)
        }
      >
        {data.rows.map((row) => (
          <PinRow key={row.key} row={row} nodeSelected={selected === true} netOnBus={quiet.has(row.key)} />
        ))}
        <PinListBus bus={bus} />
      </div>
    </NodeShell>
  );
}

/**
 * A pin list's ground bus (`pinListBus`): per side, an overlay in the gutter
 * the rows leave between their pin numbers and their dots — one trunk per
 * group of commoned pins, a tick to each dot — over the rows' own highlights.
 */
function PinListBus({ bus }: { bus: ReturnType<typeof pinListBus> }): JSX.Element | null {
  if (bus.sides.length === 0) return null;
  return (
    <>
      {bus.sides.map((side) => (
        <svg
          key={side.side}
          className={classes('cs-bridge-bus-layer', 'cs-pin-bus', `is-${side.side}`)}
          width={side.width}
          height="100%"
          aria-hidden="true"
        >
          <BridgeBusPaths points={NO_POINTS} bridges={undefined} paths={side.paths} />
        </svg>
      ))}
    </>
  );
}

const NO_POINTS: ReadonlyMap<string, { x: number; y: number }> = new Map();

/* ------------------------------------------------------------------ *
 * PCBA
 * ------------------------------------------------------------------ */

export function PcbaNode({
  data,
  selected,
}: NodeProps<Node<PcbaNodeData, 'pcba'>>): JSX.Element {
  // a board with gerber artwork draws as itself; everything else keeps the
  // pin list (see `BoardArtNode` and `board-art.ts`)
  if (data.board !== undefined) {
    return <BoardArtNode data={data} board={data.board} selected={selected === true} />;
  }
  return (
    <NodeShell
      data={data}
      selected={selected === true}
      {...(data.pads.length + data.integrated.length === 0 || data.newer !== undefined
        ? { adornment: <>{data.newer === undefined ? null : <NewerRevisionMark newer={data.newer} />}{data.pads.length + data.integrated.length === 0 ? <NoPadsHint /> : null}</> }
        : {})}
    >
      <div className="cs-board">
        {data.cableFacing === 'right' ? (
          <>
            <IntegratedColumn rows={data.integrated} nodeSelected={selected === true} />
            <PadColumn rows={data.pads} nodeSelected={selected === true} />
          </>
        ) : (
          <>
            <PadColumn rows={data.pads} nodeSelected={selected === true} />
            <IntegratedColumn rows={data.integrated} nodeSelected={selected === true} />
          </>
        )}
      </div>
    </NodeShell>
  );
}

/** The cable-side pads: the column on the wire's side of the node. */
function PadColumn({ rows, nodeSelected }: { rows: TerminalRow[]; nodeSelected: boolean }): JSX.Element {
  return (
    <div className="cs-board-side">
      <div className="cs-side-label">cable side</div>
      {rows.map((row) => (
        <PinRow key={row.key} row={row} nodeSelected={nodeSelected} />
      ))}
    </div>
  );
}

function IntegratedColumn({ rows, nodeSelected }: { rows: TerminalRow[]; nodeSelected: boolean }): JSX.Element {
  return (
    <div className="cs-board-side">
      <div className="cs-side-label">integrated connector</div>
      {rows.map((row) => (
        <PinRow key={row.key} row={row} nodeSelected={nodeSelected} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Wire segment
 * ------------------------------------------------------------------ */

function WireEndpoint({
  row,
  role,
  color,
  side,
  nodeSelected,
}: {
  row: TerminalRow;
  role: ElementRow['role'];
  color: string | undefined;
  side: 'left' | 'right';
  nodeSelected: boolean;
}): JSX.Element {
  const { dispatch, openPicker } = useEditorApi();
  const select = (event: MouseEvent): void => {
    event.stopPropagation();
    dispatch({
      type: 'select',
      selection: { kind: 'terminal', ref: parseTerminalKey(row.key) },
    });
  };
  const add = (event: MouseEvent): void => {
    event.stopPropagation();
    openPicker(parseTerminalKey(row.key));
  };
  const handle = (
    <Handle
      type="source"
      position={side === 'left' ? Position.Left : Position.Right}
      id={row.key}
      className={classes('cs-handle', `cs-handle-${role}`)}
      style={{ '--handle-fill': color ?? 'var(--foil)' } as CSSProperties}
    />
  );
  return (
    <span className={classes('cs-endpoint', row.used && 'is-used')} onClick={select}>
      {side === 'left' ? handle : null}
      {row.end}
      {side === 'right' ? handle : null}
      {row.used ? null : (
        <button
          type="button"
          className={classes('cs-handle-add', nodeSelected && 'is-node-selected')}
          title={`add a part at ${row.key}`}
          aria-label={`add a part at ${row.key}`}
          onClick={add}
        >
          +
        </button>
      )}
    </span>
  );
}

/** One element: its two ends' handles either side — `a` left, unless the node is flipped. */
function WireElementRow({
  element,
  flipped,
  nodeSelected,
}: {
  element: ElementRow;
  flipped: boolean;
  nodeSelected: boolean;
}): JSX.Element {
  const highlighted = element.a.onSelectedNet || element.b.onSelectedNet;
  const selected = element.a.selected || element.b.selected;
  const [left, right] = flipped ? [element.b, element.a] : [element.a, element.b];
  return (
    <div
      className={classes(
        'cs-element',
        `cs-element-${element.role}`,
        highlighted && 'is-on-net',
        selected && 'is-selected',
      )}
      title={`${element.path}${element.label === undefined ? '' : ` — ${element.label}`}`}
    >
      <WireEndpoint row={left} role={element.role} color={element.color} side="left" nodeSelected={nodeSelected} />
      <span className="cs-conductor" style={{ background: element.color ?? 'var(--foil)' }} />
      <span className="cs-element-name">{element.path}</span>
      <WireEndpoint row={right} role={element.role} color={element.color} side="right" nodeSelected={nodeSelected} />
    </div>
  );
}

export function WireNode({
  data,
  selected,
}: NodeProps<Node<SegmentNodeData, 'segment'>>): JSX.Element {
  // a stock with a documented cut face draws both ends; everything else keeps
  // the element rows (see `WireArtNode` and `wire-art.ts`)
  if (data.wire !== undefined) {
    return <WireArtNode data={data} art={data.wire} selected={selected === true} />;
  }
  return (
    <NodeShell data={data} selected={selected === true}>
      <div className="cs-elements">
        {data.elements.map((element) => (
          <WireElementRow
            key={element.path}
            element={element}
            flipped={data.flipped === true}
            nodeSelected={selected === true}
          />
        ))}
      </div>
    </NodeShell>
  );
}

/* ------------------------------------------------------------------ *
 * Component
 * ------------------------------------------------------------------ */

export function ComponentNode({
  data,
  selected,
}: NodeProps<Node<ComponentNodeData, 'component'>>): JSX.Element {
  return (
    <NodeShell data={data} selected={selected === true}>
      <div className={classes('cs-part', `cs-part-${data.componentKind}`)}>
        {data.rows.map((row) => (
          <PinRow key={row.key} row={row} nodeSelected={selected === true} />
        ))}
      </div>
    </NodeShell>
  );
}

/* ------------------------------------------------------------------ *
 * Breakout mold
 * ------------------------------------------------------------------ */

/**
 * A breakout mold: a compact block, one row per conductor of the trunk end
 * that enters it. A pass-through runs straight across (in on the left, out on
 * the right, the same colour all the way); a terminated one stops on a solder
 * dot inside — its joints leave from the right; an NC one is cut back and
 * says why. The leg ends' own spare cores are listed underneath.
 */
export function MoldNode({ data, selected }: NodeProps<Node<MoldNodeData, 'breakout'>>): JSX.Element {
  return (
    <NodeShell data={data} selected={selected === true}>
      <div className="cs-mold">
        {data.rows.map((row) => (
          <div
            key={row.key}
            className={classes('cs-mold-row', `is-${row.fate}`, `cs-mold-${row.role}`)}
            title={`${row.key} — ${row.fate === 'nc' ? `NC${row.reason === undefined ? '' : `: ${row.reason}`}` : row.fate}${row.detail === undefined ? '' : ` ${row.detail}`}`}
            data-terminal={row.key}
            style={row.color === undefined ? undefined : ({ '--run': row.color } as CSSProperties)}
          >
            {row.inHandle === undefined ? null : (
              <Handle type="source" position={Position.Left} id={row.inHandle} className="cs-handle cs-mold-handle" isConnectable={false} />
            )}
            <span className="cs-mold-run" aria-hidden="true" />
            {row.fate === 'terminated' && row.role !== 'pigtail' ? <span className="cs-mold-dot" aria-hidden="true" /> : null}
            <span className="cs-mold-label">{row.label}</span>
            <span className="cs-mold-fate">{row.fate === 'nc' ? 'NC' : row.fate === 'through' ? (row.detail ?? '') : (row.detail ?? '')}</span>
            {row.outHandle === undefined ? null : (
              <Handle type="source" position={Position.Right} id={row.outHandle} className="cs-handle cs-mold-handle" isConnectable={false} />
            )}
          </div>
        ))}
        {data.legNotes.map((note) => (
          <div key={note} className="cs-mold-note" title={note}>
            {note}
          </div>
        ))}
      </div>
    </NodeShell>
  );
}

/* ------------------------------------------------------------------ *
 * Sub-assembly
 * ------------------------------------------------------------------ */

/**
 * Another design placed as a part: a block with its free ends as rows —
 * its connectors' pins and its flying leads, a heading per end. Double-click
 * opens the design in its own editor (when the host can).
 */
export function SubassemblyNode({ data, selected }: NodeProps<Node<SubassemblyNodeData, 'subassembly'>>): JSX.Element {
  const { openDesign } = useEditorApi();
  return (
    <div onDoubleClick={openDesign === undefined ? undefined : () => openDesign(data.def)}>
      <NodeShell data={data} selected={selected === true}>
        <div className="cs-subassembly-ports">
          {data.groups.map((group) => (
            <div key={`${group.start}:${group.label}`} className="cs-subassembly-group">
              <div className="cs-side-label" title={group.label}>
                {group.label}
              </div>
              {data.rows.slice(group.start, group.start + group.count).map((row) => (
                <PinRow key={row.key} row={row} nodeSelected={selected === true} />
              ))}
            </div>
          ))}
        </div>
      </NodeShell>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * Registry
 * ------------------------------------------------------------------ */

export const nodeTypes = {
  connector: ConnectorNode,
  pcba: PcbaNode,
  segment: WireNode,
  component: ComponentNode,
  card: CardNode,
  breakout: MoldNode,
  subassembly: SubassemblyNode,
} as unknown as NodeTypes;
