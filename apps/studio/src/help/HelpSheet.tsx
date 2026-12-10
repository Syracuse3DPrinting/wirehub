/**
 * The `?` sheet: every keyboard shortcut (`shortcuts.ts`) and the glossary (`@wirehub/editor-react`'s
 * `glossary.ts`), in one compact dialog. `?` opens it from anywhere but a text field; the command
 * palette opens it too, at a glossary term (`AppCommands.tsx`). Mounted once, in the shell.
 */

import { Dialog, GLOSSARY, Input, Kbd } from '@wirehub/editor-react';
import { useEffect, useState, useSyncExternalStore, type JSX } from 'react';

import { SHORTCUTS } from './shortcuts.ts';

/** what the sheet shows: closed, or open at an optional glossary term */
let state: { open: boolean; term?: string } = { open: false };
const listeners = new Set<() => void>();
function set(next: typeof state): void {
  state = next;
  for (const l of listeners) l();
}

export function openHelpSheet(term?: string): void {
  set(term === undefined ? { open: true } : { open: true, term });
}

export function HelpSheet(): JSX.Element {
  const current = useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => state);
  const [filter, setFilter] = useState('');
  useEffect(() => {
    if (current.open) setFilter('');
  }, [current.open]);
  useEffect(() => {
    if (!current.open || current.term === undefined) return;
    const timer = window.setTimeout(() => document.getElementById(`glossary-${current.term}`)?.scrollIntoView({ block: 'center' }), 50);
    return () => window.clearTimeout(timer);
  }, [current]);
  const q = filter.trim().toLowerCase();
  const terms = GLOSSARY.filter((e) => q === '' || e.term.toLowerCase().includes(q) || e.text.toLowerCase().includes(q) || (e.aka ?? []).some((a) => a.includes(q)));
  const groups = SHORTCUTS.map((g) => ({ ...g, keys: g.keys.filter((k) => q === '' || k.what.toLowerCase().includes(q) || k.keys.toLowerCase().includes(q)) })).filter((g) => g.keys.length > 0);
  return (
    <Dialog open={current.open} onOpenChange={(open) => set({ open })} title="Shortcuts and glossary" size="lg" testId="help-sheet">
      <Input aria-label="Filter shortcuts and terms" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} className="mb-2" />
      <div className="grid max-h-[65vh] grid-cols-1 gap-x-6 overflow-auto text-sm md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <section aria-label="Keyboard shortcuts">
          {groups.map((g) => (
            <div key={g.title} className="mb-2">
              <h3 className="m-0 mb-0.5 font-mono text-2xs font-medium uppercase tracking-wide text-faint">{g.title}</h3>
              <dl className="m-0 grid grid-cols-[10rem_1fr] items-baseline gap-x-3 gap-y-0.5">
                {g.keys.map((k) => (
                  <div key={`${g.title}:${k.keys}`} className="contents">
                    <dt className="whitespace-nowrap">{k.keys.split(' / ').map((alt, i) => <span key={alt}>{i > 0 ? <span className="text-faint"> / </span> : null}{alt.split(' ').map((key) => <Kbd key={key}>{key}</Kbd>)}</span>)}</dt>
                    <dd className="m-0 text-dim">{k.what}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
        <section aria-label="Glossary">
          <h3 className="m-0 mb-0.5 font-mono text-2xs font-medium uppercase tracking-wide text-faint">Glossary</h3>
          <dl className="m-0">
            {terms.map((e) => (
              <div key={e.id} id={`glossary-${e.id}`} data-term={e.id} className={`mb-1 rounded-sm px-1 ${current.term === e.id ? 'bg-accent-soft' : ''}`}>
                <dt className="inline font-medium">{e.term}</dt>{' '}
                <dd className="m-0 inline text-dim">{e.text}</dd>
              </div>
            ))}
          </dl>
          {terms.length === 0 && groups.length === 0 ? <p className="text-faint">Nothing matches.</p> : null}
        </section>
      </div>
    </Dialog>
  );
}
