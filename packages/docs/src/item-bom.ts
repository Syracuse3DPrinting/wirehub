/**
 * The BOM document of an item with authored lines (a generic assembly, `specs/item-backbone.md`
 * §5.6): one printed line per line of its structure, grouped into the BOM sheet's sections and
 * printed by the BOM sheet's own renderer (`bomSheetBody`, `bomSheetMarkdown`), in the shared
 * frame with the item's part number, revision and release state in the title block.
 *
 * The host passes the lines already named (label, part number, the revision each child is pinned
 * to): nothing is looked up here. Pure and deterministic: the same lines give the same bytes; no
 * date unless the host passes one.
 */

import type { StructureLine } from '@wirehub/model';
import { convertQty } from '@wirehub/model';

import type { SheetHeader } from './bench/header.ts';
import { headerFrame } from './bench/header.ts';
import type { BomCategory } from './bom.ts';
import { bomSheetBody, bomSheetMarkdown, type BomSection, type BomSheet, type BomSheetLine } from './bom-sheet.ts';
import { standaloneDocument } from './standalone.ts';
import { num } from './units.ts';

/** One line of the item, named by the host. */
export interface ItemBomLine {
  line: StructureLine;
  label: string;
  partNumber?: string;
  /** the label of the revision the line pins (`Rev 2`); absent: it follows the child's working copy */
  revision?: string;
  /** a short fact printed after the name (a board's build, a component's value) */
  detail?: string;
}

export interface ItemBomInput {
  /** the item's id, label and number */
  id: string;
  title: string;
  partNumber?: string;
  /** the revision printed (its label), and whether it is released */
  revision?: string;
  released?: boolean;
  /** `draft`, `released`, `superseded`, `obsolete` */
  lifecycle?: string;
  lines: readonly ItemBomLine[];
  organisation?: string;
  generatedAt?: string;
}

const MM_PER_FT = 304.8;

/** The section and category a child type prints under. */
function placeOf(type: string): { section: BomSection; category: BomCategory } {
  switch (type) {
    case 'cable':
    case 'subassembly':
    case 'design':
    case 'assembly':
      return { section: 'subassemblies', category: 'subassembly' };
    case 'pcba':
      return { section: 'boards', category: 'pcba' };
    case 'connector':
      return { section: 'connectors', category: 'connector' };
    case 'wire':
      return { section: 'wire', category: 'wire' };
    case 'mechanical':
      return { section: 'shells', category: 'hardware' };
    case 'component':
      return { section: 'discretes', category: 'component' };
    default:
      return { section: 'items', category: 'hardware' };
  }
}

/** The quantity as printed: stock in feet (as the cable BOM), pieces as a number, anything else with its unit. */
function quantityOf(line: StructureLine, type: string): { quantity: string; unit: 'each' | 'ft' } {
  if (type === 'wire') {
    const mm = convertQty(line.qty, line.uom, 'mm');
    if (mm !== undefined) return { quantity: num(mm / MM_PER_FT, 2), unit: 'ft' };
  }
  const n = String(Number(line.qty.toPrecision(12)));
  return { quantity: line.uom === 'ea' ? n : `${n} ${line.uom === 'cm2' ? 'cm²' : line.uom}`, unit: 'each' };
}

/** The sheet: the BOM sheet's model, filled from the item's lines. */
export function itemBomSheet(input: ItemBomInput): BomSheet {
  const header: SheetHeader = {
    kind: 'BILL OF MATERIALS',
    title: input.title,
    ...(input.partNumber === undefined || input.partNumber === '' ? {} : { productPn: input.partNumber }),
    variations: [],
    ...(input.revision === undefined ? {} : { revision: input.revision }),
    release: input.released === true ? 'RELEASED' : 'UNRELEASED',
    designId: input.id,
    designLabel: input.title,
    stock: '—',
    status: input.lifecycle === 'draft' ? 'development' : input.lifecycle === 'superseded' ? 'legacy' : input.lifecycle === 'obsolete' ? 'retired' : 'active',
    designer: '—',
    ...(input.organisation === undefined ? {} : { organisation: input.organisation }),
    ...(input.generatedAt === undefined ? {} : { generatedAt: input.generatedAt }),
    frame: {},
  };
  const lines: BomSheetLine[] = input.lines
    .filter((l) => l.line.within === undefined)
    .map((l) => {
      const place = placeOf(l.line.child.type);
      const alternates = (l.line.alternates ?? []).length;
      const notes = [l.detail, l.revision, l.line.note, alternates === 0 ? undefined : `${alternates} alternate${alternates === 1 ? '' : 's'}`].filter((t): t is string => t !== undefined && t !== '').join(' · ');
      return {
        section: place.section,
        sourceKey: l.line.key,
        category: place.category,
        ...(l.partNumber === undefined || l.partNumber === '' ? {} : { sku: l.partNumber }),
        state: l.partNumber === undefined || l.partNumber === '' ? 'unmapped' : 'mapped',
        ...quantityOf(l.line, l.line.child.type),
        ref: l.line.child.id,
        label: notes === '' ? l.label : `${l.label} — ${notes}`,
        location: l.line.find ?? '',
        instances: [...(l.line.refs ?? [])],
        notes: l.line.note ?? '',
        ...(l.partNumber === undefined || l.partNumber === '' ? { reason: 'No part number' } : {}),
      } satisfies BomSheetLine;
    });
  return { header, products: input.partNumber === undefined ? [] : [input.partNumber], lines, kits: [], blockers: [], warnings: [], notes: [], subject: 'item' };
}

/** The printable document (a whole HTML page, or the fragment). */
export function renderItemBomSheet(input: ItemBomInput, options: { fragment?: boolean } = {}): string {
  const sheet = itemBomSheet(input);
  return standaloneDocument(`${input.title} — bill of materials`, bomSheetBody(sheet), options, headerFrame(sheet.header));
}

/** The same document as markdown. */
export function renderItemBomMarkdown(input: ItemBomInput): string {
  return bomSheetMarkdown(itemBomSheet(input));
}
