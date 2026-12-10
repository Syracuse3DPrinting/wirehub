/**
 * The frame spec a sheet is drawn with, from what the sheet knows. One place
 * decides the defaults every sheet shares: the paper (the sheet's own, else
 * the organisation's, else A4), the title-block layout (the sheet's own, else
 * the studio block when the organisation switched it on, else the
 * organisation's standard, else the paper's convention), the issuing
 * organisation, its logo, rights line and website.
 */

import { registeredLogo, registeredTitleBlock } from '../drawing/assets.ts';
import type { FrameExtras, FrameLogo, RevisionRow, SheetFrameSpec } from './layout.ts';
import { PAPERS, isPaperId, isTitleBlockLayout, isTitleBlockStandard, type Orientation, type PaperId, type TitleBlockLayoutId } from './paper.ts';

export interface FrameInput {
  kind: string;
  title: string;
  orientation: Orientation;
  variant?: 'full' | 'strip';
  paper?: PaperId;
  standard?: TitleBlockLayoutId;
  org?: string;
  pn?: string;
  rev?: string;
  state?: string;
  drawn?: string;
  checked?: string;
  date?: string;
  sheet?: string;
  revisions?: readonly RevisionRow[];
  extras?: FrameExtras;
  /** a slightly lower title block (`SheetFrameSpec.compact`) */
  compact?: boolean;
  /** the title fitted for any face of its stack (`SheetFrameSpec.titleFit`) */
  titleFit?: 'stack';
}

/** The paper a sheet prints on: asked for, else the organisation's setting, else A4. */
export function effectivePaper(asked?: PaperId): PaperId {
  if (asked !== undefined && isPaperId(asked)) return asked;
  const set = registeredTitleBlock().paper;
  return set !== undefined && isPaperId(set) ? set : 'A4';
}

export function effectiveStandard(paper: PaperId, asked?: TitleBlockLayoutId): TitleBlockLayoutId {
  if (asked !== undefined && isTitleBlockLayout(asked)) return asked;
  const registered = registeredTitleBlock();
  if (registered.studioBlock === true) return 'studio';
  const set = registered.titleBlock;
  return set !== undefined && isTitleBlockStandard(set) ? set : PAPERS[paper].standard;
}

function registeredFrameLogo(): FrameLogo | undefined {
  const logo = registeredLogo();
  if (logo === undefined) return undefined;
  const [, , w, h] = logo.box;
  return h > 0 && w > 0 ? { pngBase64: logo.pngBase64, aspect: w / h } : undefined;
}

export function frameSpecFor(input: FrameInput): SheetFrameSpec {
  const paper = effectivePaper(input.paper);
  const org = input.org ?? registeredTitleBlock().organisation;
  const logo = registeredFrameLogo();
  const { rights, website } = registeredTitleBlock();
  return {
    paper,
    orientation: input.orientation,
    standard: effectiveStandard(paper, input.standard),
    variant: input.variant ?? 'full',
    kind: input.kind,
    ...(org === undefined || org === '' ? {} : { org }),
    ...(logo === undefined ? {} : { logo }),
    ...(rights === undefined || rights === '' ? {} : { rights }),
    ...(website === undefined || website === '' ? {} : { website }),
    title: input.title,
    ...(input.pn === undefined || input.pn === '' ? {} : { pn: input.pn }),
    ...(input.rev === undefined || input.rev === '' ? {} : { rev: input.rev }),
    ...(input.state === undefined || input.state === '' ? {} : { state: input.state }),
    ...(input.drawn === undefined || input.drawn === '' || input.drawn === '—' ? {} : { drawn: input.drawn }),
    ...(input.checked === undefined || input.checked === '' ? {} : { checked: input.checked }),
    ...(input.date === undefined || input.date === '' ? {} : { date: input.date }),
    ...(input.sheet === undefined ? {} : { sheet: input.sheet }),
    ...(input.revisions === undefined ? {} : { revisions: input.revisions }),
    ...(input.extras === undefined ? {} : { extras: input.extras }),
    ...(input.compact === true ? { compact: true } : {}),
    ...(input.titleFit === 'stack' ? { titleFit: 'stack' as const } : {}),
  };
}
