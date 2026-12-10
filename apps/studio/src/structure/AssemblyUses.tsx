/**
 * Where an item is used in assemblies (`GET /api/structure/:type/:id/where-used`): each assembly whose
 * lines name it, the quantity, the revision the line pins, and the saved revisions of the assembly
 * that froze it. Drawn only when there is one.
 */

import { useQuery } from '@tanstack/react-query';
import type { JSX } from 'react';

import { Chip, Section } from '@wirehub/editor-react';
import { qtyText, type Uom } from '@wirehub/model';

import { fetchWhereUsed } from './structure.browser.ts';

export function AssemblyUses(props: { type: string; id: string; onOpen: (id: string) => void }): JSX.Element | null {
  const query = useQuery({
    queryKey: ['studio', 'structure-where-used', props.type, props.id],
    queryFn: async () => {
      const out = await fetchWhereUsed(props.type, props.id);
      return out.ok ? out.value.assemblies : [];
    },
  });
  const uses = query.data ?? [];
  if (uses.length === 0) return null;
  return (
    <Section id="assembly-uses" title="In assemblies" summary={uses.length}>
      <table className="cs-used-table" data-testid="assembly-uses">
        <thead>
          <tr>
            <th>Assembly</th>
            <th>PN</th>
            <th className="text-right">Qty</th>
            <th title="The saved revisions of the assembly that use it">Revisions</th>
          </tr>
        </thead>
        <tbody>
          {uses.map((u) => (
            <tr key={u.parent.id}>
              <td>
                <button type="button" className="cs-link" onClick={() => props.onOpen(u.parent.id)}>{u.parent.label}</button>
                {u.alternate === true ? <Chip tone="neutral" className="ml-2">alternate</Chip> : null}
              </td>
              <td className="cs-mono">{u.parent.partNumber ?? '—'}</td>
              <td className="cs-mono text-right">{qtyText(u.qty, u.uom as Uom)}</td>
              <td className="cs-mono text-dim">{u.revisions.length === 0 ? 'working copy' : u.revisions.map((r) => r.label ?? `Rev ${r.rev}`).join(' · ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Section>
  );
}
