/**
 * The record page's fixed tabs, the same on every library kind and always in this order. A tab with
 * nothing to show for a kind is left out, never reordered; the host keeps the active one in the URL.
 */

import type { JSX, ReactNode } from 'react';

import { Tab, TabList, Tabs } from '../ui/Tabs.tsx';

export const RECORD_TABS = ['overview', 'definition', 'used', 'structure', 'revisions', 'files', 'stock', 'history'] as const;
export type RecordTabId = (typeof RECORD_TABS)[number];

export const RECORD_TAB_LABELS: Readonly<Record<RecordTabId, string>> = {
  overview: 'Overview',
  definition: 'Definition',
  used: 'Where used',
  structure: 'Structure',
  revisions: 'Revisions',
  files: 'Files',
  stock: 'Stock',
  history: 'History',
};

export function isRecordTab(value: unknown): value is RecordTabId {
  return typeof value === 'string' && (RECORD_TABS as readonly string[]).includes(value);
}

export function RecordTabBar(props: {
  value: RecordTabId;
  shown: ReadonlySet<RecordTabId>;
  onChange: (tab: RecordTabId) => void;
  /** a quiet count after a tab's name (Where used 4) */
  counts?: Partial<Record<RecordTabId, number>>;
}): JSX.Element {
  return (
    <Tabs value={props.value} onValueChange={(next) => { if (isRecordTab(next)) props.onChange(next); }}>
      <TabList aria-label="record" className="cs-record-tabs" data-testid="record-tabs">
        {RECORD_TABS.filter((tab) => props.shown.has(tab)).map((tab) => {
          const count = props.counts?.[tab];
          return (
            <Tab key={tab} value={tab} data-tab={tab} aria-controls={undefined}>
              {RECORD_TAB_LABELS[tab]}
              {count === undefined ? null : <span className="cs-record-tab-n">{count}</span>}
            </Tab>
          );
        })}
      </TabList>
    </Tabs>
  );
}

/** One tab's content: a plain block (the tab list above is its label). */
export function RecordTabPanel(props: { tab: RecordTabId; hidden?: boolean; children: ReactNode }): JSX.Element {
  return (
    <div className="cs-record-panel" role="tabpanel" aria-label={RECORD_TAB_LABELS[props.tab]} data-panel={props.tab} hidden={props.hidden || undefined}>
      {props.children}
    </div>
  );
}
