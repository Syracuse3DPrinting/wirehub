/**
 * The Structure tab: an item's indented multi-level BOM (`GET /api/structure/:type/:id`), its CSV,
 * and for a design the comparison of two versions (added, removed and changed lines).
 */

import { useQuery } from '@tanstack/react-query';
import { useState, type JSX } from 'react';

import { Chip, Section, Select } from '@wirehub/editor-react';
import { qtyText, type Uom } from '@wirehub/model';

import { bomUrl, compareUrl, fetchCompare, fetchRollUp, fetchStructure, structureUrl, type ItemName } from './structure.browser.ts';

const nameText = (n: ItemName): string => n.label;

function Pn({ name }: { name: ItemName }): JSX.Element {
  return <span className={name.partNumber === undefined ? 'cs-mono is-faint' : 'cs-mono'}>{name.partNumber ?? '—'}</span>;
}

export interface StructurePanelProps {
  /** the item type: `cable`, `subassembly`, `kit`, `pcba` */
  type: string;
  id: string;
  /** a design's saved versions (rev, label), for Compare; absent: no compare */
  versions?: readonly { rev: number; label?: string }[];
  /** a saved version to show instead of the working copy */
  rev?: number;
  /** an item with authored lines: its cost and mass roll-up and its BOM document */
  authored?: boolean;
}

export function StructurePanel(props: StructurePanelProps): JSX.Element {
  const [levels, setLevels] = useState<'all' | 1>('all');
  const query = useQuery({
    queryKey: ['studio', 'structure', props.type, props.id, props.rev ?? 0, levels],
    queryFn: async () => {
      const out = await fetchStructure(props.type, props.id, { ...(props.rev === undefined ? {} : { rev: props.rev }), levels });
      if (!out.ok) throw new Error(out.message);
      return out.value;
    },
  });
  const rows = query.data?.rows ?? [];
  return (
    <div className="flex flex-col gap-4" data-testid="structure">
      <Section
        id="structure"
        title="Structure"
        summary={query.data === undefined ? '…' : rows.filter((r) => r.level === 1 && r.line.within === undefined).length}
        actions={
          <span className="flex items-center gap-2">
            <Select
              aria-label="Levels"
              value={String(levels)}
              onValueChange={(v) => setLevels(v === '1' ? 1 : 'all')}
              options={[{ value: 'all', label: 'All levels' }, { value: '1', label: 'One level' }]}
            />
            <a className="cs-ui-btn no-underline" data-variant="secondary" data-size="sm" href={structureUrl(props.type, props.id, { ...(props.rev === undefined ? {} : { rev: props.rev }), levels, csv: true })} download>
              CSV
            </a>
            {props.authored === true ? (
              <a className="cs-ui-btn no-underline" data-variant="secondary" data-size="sm" href={bomUrl(props.type, props.id, props.rev)} target="_blank" rel="noreferrer" title="The bill of materials as a printable sheet">
                BOM
              </a>
            ) : null}
          </span>
        }
      >
        {query.isError ? <p className="text-xs text-err">{(query.error as Error).message}</p> : null}
        {rows.length === 0 ? null : (
          <table className="cs-used-table cs-structure-table" data-testid="structure-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>PN</th>
                <th>Detail</th>
                <th className="text-right">Qty</th>
                <th className="text-right" title="Quantity per one of the top item">Total</th>
                <th>Refs</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.path.join('/')} data-level={r.level} className={r.line.within === undefined ? undefined : 'is-faint'}>
                  <td title={r.line.note}>
                    <span style={{ paddingLeft: `${(r.level - 1) * 16}px` }}>{nameText(r.name)}</span>
                    {r.line.within === undefined ? null : <Chip tone="neutral" className="ml-2">inside</Chip>}
                    {r.cycle === true ? <Chip tone="err" className="ml-2">cycle</Chip> : null}
                    {r.line.note === undefined ? null : <span className="ml-2 text-dim">{r.line.note}</span>}
                  </td>
                  <td><Pn name={r.name} /></td>
                  <td className="text-dim">{r.name.detail ?? ''}</td>
                  <td className="cs-mono text-right">{qtyText(r.line.qty, r.line.uom as Uom)}</td>
                  <td className="cs-mono text-right">{r.level === 1 ? '' : qtyText(r.extended, r.line.uom as Uom)}</td>
                  <td className="cs-mono" title={(r.line.refs ?? []).join(' ')}>{(r.line.refs ?? []).join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>
      {props.authored === true ? <RollUpSection type={props.type} id={props.id} {...(props.rev === undefined ? {} : { rev: props.rev })} /> : null}
      {props.versions === undefined || props.versions.length === 0 ? null : <StructureCompareSection type={props.type} id={props.id} versions={props.versions} />}
    </div>
  );
}

const sideLabel = (versions: readonly { rev: number; label?: string }[], side: number | 'working'): string =>
  side === 'working' ? 'Working copy' : (versions.find((v) => v.rev === side)?.label ?? `v${side}`);

function StructureCompareSection(props: { type: string; id: string; versions: readonly { rev: number; label?: string }[] }): JSX.Element {
  const latest = props.versions.at(-1)?.rev;
  const [a, setA] = useState<number | 'working'>(latest ?? 'working');
  const [b, setB] = useState<number | 'working'>('working');
  const options = [
    ...[...props.versions].reverse().map((v) => ({ value: String(v.rev), label: sideLabel(props.versions, v.rev) })),
    { value: 'working', label: 'Working copy' },
  ];
  const parse = (v: string): number | 'working' => (v === 'working' ? 'working' : Number(v));
  const query = useQuery({
    queryKey: ['studio', 'structure-compare', props.type, props.id, a, b],
    queryFn: async () => {
      const out = await fetchCompare(props.type, props.id, a, b);
      if (!out.ok) throw new Error(out.message);
      return out.value;
    },
  });
  const changes = query.data?.changes ?? [];
  return (
    <Section
      id="structure-compare"
      title="Compare"
      summary={query.data === undefined ? '…' : changes.length === 0 ? 'same' : changes.length}
      actions={
        <span className="flex items-center gap-2">
          <Select aria-label="From" value={String(a)} onValueChange={(v) => setA(parse(v))} options={options} />
          <span className="text-dim">→</span>
          <Select aria-label="To" value={String(b)} onValueChange={(v) => setB(parse(v))} options={options} />
          <a className="cs-ui-btn no-underline" data-variant="secondary" data-size="sm" href={compareUrl(props.type, props.id, a, b, true)} download>
            CSV
          </a>
        </span>
      }
    >
      {query.isError ? <p className="text-xs text-err">{(query.error as Error).message}</p> : null}
      {changes.length === 0 ? null : (
        <table className="cs-used-table" data-testid="structure-compare">
          <thead>
            <tr>
              <th>Change</th>
              <th>Item</th>
              <th>PN</th>
              <th className="text-right">Qty</th>
              <th>Refs</th>
            </tr>
          </thead>
          <tbody>
            {changes.map((c) => (
              <tr key={`${c.child.type}/${c.child.id}/${c.child.variant ?? ''}`}>
                <td>
                  <Chip tone={c.kind === 'added' ? 'ok' : c.kind === 'removed' ? 'err' : 'warn'}>{c.kind}</Chip>
                </td>
                <td>{c.name.label}{c.revision === undefined ? null : <span className="ml-2 text-dim">{c.revisionLabels === undefined ? `v${c.revision.from ?? 'working'} → v${c.revision.to ?? 'working'}` : `${c.revisionLabels.from} → ${c.revisionLabels.to}`}</span>}</td>
                <td><Pn name={c.name} /></td>
                <td className="cs-mono text-right">
                  {c.qty === undefined ? '' : `${qtyText(c.qty.from, c.qty.uom)} → ${qtyText(c.qty.to, c.qty.toUom ?? c.qty.uom)}`}
                </td>
                <td className="cs-mono">
                  {[...(c.refs?.added ?? []).map((r) => `+${r}`), ...(c.refs?.removed ?? []).map((r) => `−${r}`)].join(' ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {query.data !== undefined && changes.length === 0 ? <p className="text-xs text-dim">{`${sideLabel(props.versions, a)} and ${sideLabel(props.versions, b)} have the same structure.`}</p> : null}
    </Section>
  );
}

const money = (amount: number, currency?: string): string => `${amount.toFixed(2)}${currency === undefined ? '' : ` ${currency}`}`;
const grams = (g: number): string => (g >= 1000 ? `${Number((g / 1000).toPrecision(6))} kg` : `${Number(g.toPrecision(6))} g`);

/** Cost and mass for one, from the children's own roll-ups; what lacks a figure is counted, never zero. */
function RollUpSection(props: { type: string; id: string; rev?: number }): JSX.Element {
  const query = useQuery({
    queryKey: ['studio', 'structure-rollup', props.type, props.id, props.rev ?? 0],
    queryFn: async () => {
      const out = await fetchRollUp(props.type, props.id, props.rev);
      if (!out.ok) throw new Error(out.message);
      return out.value;
    },
  });
  const r = query.data;
  return (
    <Section id="structure-rollup" title="Roll-up" summary={r === undefined ? '…' : ''}>
      {query.isError ? <p className="text-xs text-err">{(query.error as Error).message}</p> : null}
      {r === undefined ? null : (
        <table className="cs-used-table" data-testid="structure-rollup">
          <tbody>
            <tr>
              <td>Cost, one</td>
              <td className="cs-mono text-right">{r.cost === undefined ? '—' : money(r.cost, r.currency)}</td>
              <td className="text-dim">
                {[r.unpriced.length === 0 ? '' : `${r.unpriced.length} line${r.unpriced.length === 1 ? '' : 's'} unpriced`, r.foreign.length === 0 ? '' : `${r.foreign.length} in another currency, left out`].filter((t) => t !== '').join(' · ')}
              </td>
            </tr>
            <tr>
              <td>Mass, one</td>
              <td className="cs-mono text-right">{r.g === undefined ? '—' : `${r.massBound === 'floor' ? '≥ ' : ''}${grams(r.g)}`}</td>
              <td className="text-dim">{r.unweighed.length === 0 ? '' : `${r.unweighed.length} line${r.unweighed.length === 1 ? '' : 's'} without a mass`}</td>
            </tr>
          </tbody>
        </table>
      )}
    </Section>
  );
}
