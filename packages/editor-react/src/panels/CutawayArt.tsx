/**
 * "Art" — the cable cutaway on its own, as SVG (text outlined), a transparent
 * PNG or a PDF, with or without its callouts. The host says where the files
 * are (`CutawayArtContext`, the studio: `/api/definitions/wires/:id/cutaway`,
 * `/api/designs/:id/cutaway`); without one the menu is not shown.
 */

import { IconDownload } from '@tabler/icons-react';
import { createContext, useContext, type JSX } from 'react';

import { Button, Menu, type MenuEntry } from '../ui/index.ts';

export type CutawayArtFormat = 'svg' | 'png' | 'pdf';

/** Whose cutaway: a stock as the library holds it, or what a design's drawing prints (its trunk, or one segment, at a saved revision). */
export type CutawayArtTarget = { wire: string } | { design: string; segment?: string; rev?: number };

export interface CutawayArtAdapter {
  /** the address of the file */
  href(target: CutawayArtTarget, format: CutawayArtFormat, options?: { callouts?: boolean }): string;
}

export const CutawayArtContext = createContext<CutawayArtAdapter | undefined>(undefined);

/** The studio's adapter: its own API, same origin. */
export const apiCutawayArt: CutawayArtAdapter = {
  href(target, format, options) {
    const query = new URLSearchParams({ format });
    if (options?.callouts === false) query.set('callouts', '0');
    if ('wire' in target) return `/api/definitions/wires/${encodeURIComponent(target.wire)}/cutaway?${query}`;
    if (target.segment !== undefined) query.set('segment', target.segment);
    if (target.rev !== undefined) query.set('rev', String(target.rev));
    return `/api/designs/${encodeURIComponent(target.design)}/cutaway?${query}`;
  },
};

function save(href: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = '';
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

const CHOICES: readonly { label: string; format: CutawayArtFormat; callouts: boolean }[] = [
  { label: 'SVG', format: 'svg', callouts: true },
  { label: 'PNG (transparent)', format: 'png', callouts: true },
  { label: 'PDF', format: 'pdf', callouts: true },
  { label: 'SVG, no callouts', format: 'svg', callouts: false },
  { label: 'PNG, no callouts', format: 'png', callouts: false },
];

/** The download menu for one or more cutaways (a design with several stocks lists each, named by `label`). */
export function CutawayArtMenu(props: { targets: readonly { target: CutawayArtTarget; label?: string }[]; disabled?: boolean; title?: string }): JSX.Element | null {
  const adapter = useContext(CutawayArtContext);
  if (adapter === undefined || props.targets.length === 0) return null;
  const many = props.targets.length > 1;
  const items: MenuEntry[] = props.targets.flatMap(({ target, label }, index) => [
    ...(index === 0 ? [] : [{ type: 'separator' as const }]),
    ...CHOICES.map((choice) => ({
      label: many && label !== undefined ? `${label} · ${choice.label}` : choice.label,
      onSelect: () => save(adapter.href(target, choice.format, { callouts: choice.callouts })),
    })),
  ]);
  return (
    <Menu
      aria-label="Download the cutaway art"
      items={items}
      trigger={
        <Button disabled={props.disabled === true} title={props.title ?? 'The cable cutaway on its own: SVG with outlined text, transparent PNG or PDF'} icon={<IconDownload size={14} aria-hidden />}>
          Art
        </Button>
      }
    />
  );
}
