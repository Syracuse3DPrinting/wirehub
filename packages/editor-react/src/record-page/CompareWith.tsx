/**
 * "Compare with…" on the Revisions tab: any two of the working copy, its saved revisions and the
 * other revisions of the same part number, opened in the compare view (fields, 2D and 3D overlay).
 */

import { IconArrowsDiff } from '@tabler/icons-react';
import { useEffect, useMemo, useState, type JSX } from 'react';

import { Button } from '../ui/Button.tsx';
import { Select, type SelectOption } from '../ui/Select.tsx';
import type { RevisionsView } from '../revisions.ts';
import type { RevisionSibling } from './RevisionPicker.tsx';

export function CompareWith(props: {
  kind: string;
  id: string;
  view: RevisionsView | undefined;
  siblings: readonly RevisionSibling[];
  onCompare: (a: string, b: string) => void;
}): JSX.Element | null {
  const { kind, id } = props;
  const now = `${kind}/${id}`;
  const options = useMemo((): SelectOption[] => [
    { value: now, label: 'Working copy' },
    ...[...(props.view?.revisions ?? [])].reverse().map((r) => ({ value: `${now}@${r.rev}`, label: r.label, group: 'Saved' })),
    ...props.siblings.map((s) => ({ value: `${kind}/${s.id}`, label: s.label, group: 'Same part number' })),
  ], [now, kind, props.view, props.siblings]);
  const first = options[1]?.value ?? now;
  const [a, setA] = useState(first);
  const [b, setB] = useState(now);
  // a new list (another record, a revision just saved) starts again from the newest
  useEffect(() => {
    setA(first);
    setB(now);
  }, [first, now]);
  if (options.length < 2) return null;
  return (
    <div className="cs-compare-with" data-testid="compare-with">
      <span className="cs-compare-with-h">Compare</span>
      <Select aria-label="Compare from" value={a} onValueChange={setA} options={options} size="xs" className="cs-compare-with-pick" />
      <span className="cs-compare-with-to">with</span>
      <Select aria-label="Compare with" value={b} onValueChange={setB} options={options} size="xs" className="cs-compare-with-pick" />
      <Button size="xs" icon={<IconArrowsDiff size={13} aria-hidden />} disabled={a === b} onClick={() => props.onCompare(a, b)} data-testid="compare-with-open">
        Compare
      </Button>
    </div>
  );
}
