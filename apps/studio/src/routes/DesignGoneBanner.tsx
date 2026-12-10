/**
 * The open design was deleted or renamed elsewhere while it was open (a
 * refetch answered 404). The draft stays on screen and editable, but it can
 * no longer be saved in place: this one-line banner says so and gives the
 * three ways out — save it as a new design under its id, download it as JSON,
 * or discard it. Nothing is dropped without the person choosing to.
 */

import { useState, type JSX } from 'react';
import { IconAlertTriangle } from '@tabler/icons-react';
import type { CableDesign } from '@wirehub/model';

import { PLAIN_BUTTON } from '../versions/shared.tsx';

export function DesignGoneBanner({ design, canSave, onSaveAsNew, onDiscard }: {
  design: CableDesign;
  /** false for a viewer: the copy can still be downloaded */
  canSave: boolean;
  onSaveAsNew: () => Promise<boolean>;
  onDiscard: () => void;
}): JSX.Element {
  const [busy, setBusy] = useState(false);
  const download = (): void => {
    const blob = new Blob([`${JSON.stringify(design, null, 2)}\n`], { type: 'application/json' });
    const href = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = href;
    link.download = `${design.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 0);
  };
  return (
    <div role="alert" data-testid="design-gone-banner" className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-warn bg-raised px-3 py-1 text-xs">
      <IconAlertTriangle size={14} className="shrink-0 text-warn" aria-hidden />
      <span className="min-w-0 flex-1 text-ink">Deleted or renamed elsewhere. This copy stays in this tab but can no longer be saved in place.</span>
      {canSave ? (
        <button type="button" className={PLAIN_BUTTON} disabled={busy} onClick={() => { setBusy(true); void onSaveAsNew().finally(() => setBusy(false)); }}>
          Save as new
        </button>
      ) : null}
      <button type="button" className={PLAIN_BUTTON} onClick={download}>Download JSON</button>
      <button type="button" className={PLAIN_BUTTON} disabled={busy} onClick={onDiscard}>Discard</button>
    </div>
  );
}
