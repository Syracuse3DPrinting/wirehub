/**
 * The title block a sheet is previewed, printed and downloaded in, chosen on the sheet: the hub's
 * setting (Settings › Documents: the studio block, else the standard, else the paper's convention)
 * or another layout for this view only. Nothing is saved to the hub; the last choice is remembered
 * in this browser alone (`localStorage`), and a choice other than the hub's default is a preview.
 */

import { TITLE_BLOCK_CHOICES, TITLE_BLOCK_LABELS, effectivePaper, effectiveStandard, parseTitleBlockChoice, titleBlockOverride, type PaperId, type TitleBlockChoice, type TitleBlockLayoutId } from '@wirehub/docs';
import { useCallback, useState, type JSX } from 'react';

import { classes } from '../context.ts';
import { Select } from '../ui/index.ts';

const STORAGE_KEY = 'wirehub:sheet-title-block';

function stored(): TitleBlockChoice {
  try {
    return parseTitleBlockChoice(globalThis.localStorage?.getItem(STORAGE_KEY)) ?? 'default';
  } catch {
    return 'default';
  }
}

/** The choice and its setter; the layout to render with (`undefined`: the hub's setting). */
export function useTitleBlockChoice(): { choice: TitleBlockChoice; setChoice: (next: TitleBlockChoice) => void; titleBlock: TitleBlockLayoutId | undefined } {
  const [choice, setLocal] = useState<TitleBlockChoice>(stored);
  const setChoice = useCallback((next: TitleBlockChoice) => {
    setLocal(next);
    try {
      if (next === 'default') globalThis.localStorage?.removeItem(STORAGE_KEY);
      else globalThis.localStorage?.setItem(STORAGE_KEY, next);
    } catch {
      // a private window or blocked storage: the choice lasts this page only
    }
  }, []);
  return { choice, setChoice, titleBlock: titleBlockOverride(choice) };
}

/** `Hub default (Studio)`: the hub's layout on this paper, named. */
export function hubDefaultLabel(paper?: PaperId): string {
  let layout: TitleBlockLayoutId;
  try {
    layout = effectiveStandard(effectivePaper(paper));
  } catch {
    return 'Hub default';
  }
  return `Hub default (${TITLE_BLOCK_LABELS[layout]})`;
}

/** The compact control: `Title block [Hub default (Studio) | Studio | ANSI | ISO]`. */
export function TitleBlockSelect({ value, onChange, paper, disabled }: { value: TitleBlockChoice; onChange: (next: TitleBlockChoice) => void; paper?: PaperId; disabled?: boolean }): JSX.Element {
  const options = TITLE_BLOCK_CHOICES.map((each) => ({ value: each, label: each === 'default' ? hubDefaultLabel(paper) : TITLE_BLOCK_LABELS[each] }));
  return (
    <label className={classes('cs-doc-block', value !== 'default' && 'is-override')} title="The title block this sheet is shown, printed and downloaded in. For this view only: the hub’s setting (Settings › Documents) is not changed.">
      <span>Title block</span>
      <Select className="cs-doc-variation" aria-label="Title block for this sheet" value={value} disabled={disabled === true}
        onValueChange={(next) => onChange(parseTitleBlockChoice(next) ?? 'default')} options={options} />
    </label>
  );
}
