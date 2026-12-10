import type { JSX, ReactNode } from 'react';

import { glossaryTip } from '../glossary.ts';
import { cx } from './cx.ts';

/** A label that uses a glossary word (`glossary.ts`): the word's entry on hover, nothing else on the page. */
export function Term({ id, children, className }: { id: string; children: ReactNode; className?: string }): JSX.Element {
  const tip = glossaryTip(id);
  if (tip === undefined) return <>{children}</>;
  return <span className={cx('cs-ui-term', className)} title={tip} data-term={id}>{children}</span>;
}
