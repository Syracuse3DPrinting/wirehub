/**
 * Crimp steps on the bench build sheet: per connector, a table of its
 * cavities — the wire that goes in, the contact, seal and tool, the strip
 * length and the crimp height where the contact's datasheet (or the design)
 * gives one — and the cavities to plug. The tools a design needs are listed on
 * the kit page. Everything reads `cavityRows` from the model, the same rows
 * the BOM counts.
 */

import { cavityRows, connectorConstruction, designTools, findConnector, type CableDesign, type CavityRow, type CavityWire, type Db, type MechanicalDefinition } from '@wirehub/model';

import { escapeHtml } from '../text.ts';

/**
 * Whether a connector definition is a crimp housing: its construction (its own, else its body's)
 * is `crimp`. Its cavities are loaded one by one, in no soldering order, from the wire side.
 */
export function isCrimpHousing(db: Db, def: string): boolean {
  const connector = findConnector(db, def);
  return connector !== undefined && connectorConstruction(connector, db.bodies) === 'crimp';
}

/** a measurement as printed: at most three decimals, no trailing zeros */
const num = (n: number, _places?: number): string => String(Math.round(n * 1000) / 1000);

function partText(part: MechanicalDefinition | undefined): string {
  if (part === undefined) return '—';
  return part.partNumber === undefined ? part.label : `${part.partNumber} ${part.label}`;
}

function wireText(row: CavityRow): string {
  if (row.wires.length === 0) return '';
  return row.wires.map((w) => `${w.segment}.${w.path}${w.areaMm2 === undefined ? '' : ` (${num(w.areaMm2, 3)} mm²)`}`).join(' + ');
}

/** How a sheet words the crimp table beyond its own defaults. */
export interface CrimpTableOptions {
  /** one wire of a cavity as HTML (already escaped): a sheet that names wires by colour and run designation; absent, `w1.red (0.205 mm²)` */
  wire?: (wire: CavityWire) => string;
  /**
   * A narrow table for a sheet whose kit already describes every part: the contact, seal and tool
   * by part number alone, the tool once under the table when every cavity takes the same one, no
   * column that would be empty, and the pin's label beside its number.
   */
  compact?: true;
}

/** The crimp table for one connector instance; `''` when it has no cavities on record. */
export function crimpTableHtml(design: CableDesign, db: Db, instance: string, options: CrimpTableOptions = {}): string {
  const rows = cavityRows(design, db, instance).filter((r) => r.contact !== undefined || r.seal !== undefined || r.plug !== undefined || r.wires.length > 0);
  if (rows.length === 0) return '';
  const crimped = rows.filter((r) => r.plug === undefined);
  const plugged = rows.filter((r) => r.plug !== undefined);
  if (options.compact === true) return compactTable(crimped, plugged, options);
  const body = crimped
    .map(
      (r) =>
        `<tr><td><span class="cs-check"></span></td><td class="cs-num">${escapeHtml(r.pin)}</td><td>${options.wire === undefined ? escapeHtml(wireText(r)) : r.wires.map(options.wire).join(' + ')}</td><td>${escapeHtml(partText(r.contact))}</td><td>${escapeHtml(
          r.seal === undefined ? '' : partText(r.seal),
        )}</td><td class="cs-num">${escapeHtml(r.stripMm === undefined ? '' : `${num(r.stripMm, 2)} mm`)}</td><td class="cs-num">${escapeHtml(
          r.crimpHeightMm === undefined ? '' : `${num(r.crimpHeightMm, 3)} mm${r.crimpWidthMm === undefined ? '' : ` × ${num(r.crimpWidthMm, 3)}`}`,
        )}</td><td>${escapeHtml(r.tool === undefined ? '' : partText(r.tool))}</td></tr>`,
    )
    .join('');
  const table =
    crimped.length === 0
      ? ''
      : `<table class="cs-cut cs-crimp"><thead><tr><th></th><th class="cs-num">Cavity</th><th>Wire</th><th>Contact</th><th>Seal</th><th class="cs-num">Strip</th><th class="cs-num">Crimp height</th><th>Tool</th></tr></thead><tbody>${body}</tbody></table>`;
  const plugs =
    plugged.length === 0
      ? ''
      : `<p class="cs-legend"><strong>Plug unused cavities</strong> ${escapeHtml(plugged.map((r) => `${r.pin}: ${partText(r.plug)}`).join(' · '))}</p>`;
  return `${table}${plugs}`;
}

/** A part by its number, else its name. */
function partRef(part: MechanicalDefinition | undefined): string {
  return part === undefined ? '' : (part.partNumber ?? part.label);
}

function compactTable(crimped: readonly CavityRow[], plugged: readonly CavityRow[], options: CrimpTableOptions): string {
  const sealed = crimped.some((r) => r.seal !== undefined);
  // one tool for the whole housing is named once under the table; a column only when the cavities differ
  const tools = new Set(crimped.map((r) => r.tool?.id));
  const tooled = tools.size > 1;
  const oneTool = tools.size === 1 ? crimped[0]?.tool : undefined;
  const stripped = crimped.some((r) => r.stripMm !== undefined);
  const measured = crimped.some((r) => r.crimpHeightMm !== undefined);
  const body = crimped
    .map(
      (r) =>
        `<tr><td><span class="cs-check"></span></td><td class="cs-num">${escapeHtml(r.pin)}</td><td>${escapeHtml(r.label === undefined || r.label === r.pin ? '' : r.label)}</td><td>${
          options.wire === undefined ? escapeHtml(wireText(r)) : r.wires.map(options.wire).join(' + ')
        }</td><td class="cs-sku">${escapeHtml(partRef(r.contact))}</td>${sealed ? `<td class="cs-sku">${escapeHtml(partRef(r.seal))}</td>` : ''}${
          stripped ? `<td class="cs-num">${escapeHtml(r.stripMm === undefined ? '' : `${num(r.stripMm, 2)} mm`)}</td>` : ''
        }${
          measured
            ? `<td class="cs-num">${escapeHtml(r.crimpHeightMm === undefined ? '' : `${num(r.crimpHeightMm, 3)} mm${r.crimpWidthMm === undefined ? '' : ` × ${num(r.crimpWidthMm, 3)}`}`)}</td>`
            : ''
        }${tooled ? `<td class="cs-sku">${escapeHtml(partRef(r.tool))}</td>` : ''}</tr>`,
    )
    .join('');
  const table =
    crimped.length === 0
      ? ''
      : `<table class="cs-cut cs-crimp" data-compact=""><thead><tr><th></th><th class="cs-num">Cavity</th><th>Signal</th><th>Wire</th><th>Contact</th>${sealed ? '<th>Seal</th>' : ''}${stripped ? '<th class="cs-num">Strip</th>' : ''}${
          measured ? '<th class="cs-num">Crimp height</th>' : ''
        }${tooled ? '<th>Tool</th>' : ''}</tr></thead><tbody>${body}</tbody></table>`;
  // the housing's one tool, under the table; the kit and the tools list carry every part's description
  const key = oneTool === undefined ? '' : `<p class="cs-legend">${escapeHtml(`Tool: ${partText(oneTool)}`)}</p>`;
  const plugs =
    plugged.length === 0
      ? ''
      : `<p class="cs-legend"><strong>Plug unused cavities</strong> ${escapeHtml(plugged.map((r) => `${r.pin}: ${partText(r.plug)}`).join(' · '))}</p>`;
  return `${table}${key}${plugs}`;
}

/** The tools the design's contacts need, as a list for the kit page; `''` when none. */
export function toolsHtml(design: CableDesign, db: Db): string {
  const tools = designTools(design, db);
  if (tools.length === 0) return '';
  return `<ul class="cs-notes">${tools
    .map((t) => `<li><span class="cs-check"></span> <span><strong>${escapeHtml(partText(t.tool))}</strong> <span class="cs-meta">for ${escapeHtml(t.contacts.join(', '))}</span></span></li>`)
    .join('')}</ul>`;
}
