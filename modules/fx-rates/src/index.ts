/** Built-in, switchable module: manual ECB requests and saved rate snapshots; it fetches only when a person asks. */
import { defineModule } from '@wirehub/modules';
import { convertTotals, costReportCsv, settingsOf } from './logic.ts';
import { fxIntegration } from './server.ts';
import { FxPanel } from './ui.ts';

export const fxRates = defineModule({
  id: 'fx-rates', label: 'FX reference rates', version: '0.2.0', license: 'MIT',
  integrations: [fxIntegration],
  // the build view's one-currency total, from this design's saved snapshot (the base reads no module data)
  costing: { convert: ({ totals, design }) => convertTotals(totals, design) },
  panels: [{ id: 'snapshot', label: 'FX cost snapshot', slot: 'cable-documents', component: FxPanel }],
  exporters: [{ id: 'cost-csv', label: 'FX cost report (saved snapshot)', render: (design, db, options?: Readonly<Record<string, unknown>>) => {
    const settings = settingsOf(design);
    if (settings === undefined) throw new Error('Save a valid FX snapshot and target currency on this design before exporting.');
    return { mimeType: 'text/csv', fileName: `${design.id}-fx-costs.csv`, body: costReportCsv(design, db, settings, options?.['builds'] === undefined ? settings.builds ?? 1 : Number(options['builds'])) };
  } }],
});

export { convertAmount, convertTotals, costReportCsv, settingsOf, snapshotProblems } from './logic.ts';
export type { FxSettings, FxSnapshot } from './types.ts';
