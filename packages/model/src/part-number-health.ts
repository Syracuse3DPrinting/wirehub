/**
 * Part-number health: which numbers are taken twice, which parts have none, and
 * where the places that carry a design's number disagree.
 *
 * Pure, and pattern-free: a number's canonical spelling comes from the
 * deployment's `PartNumberScheme` (`parse`), and "this scheme numbers that kind"
 * is whether `suggest` answers for it. Nothing here knows what a number looks like.
 *
 * Identity. A duplicate is one number on two *different physical things*. A
 * connector and the body it is built on are twins — one part seen at two levels of
 * the catalog — and a design's product reference and its drawing's number are one
 * design saying its number twice; neither is a duplicate.
 */

import { DEFAULT_PART_NUMBER_SCHEME, canonicalPartNumber, type KnownPartNumber, type PartNumberScheme, type PnKind, type PnSuggestion } from './part-numbers.ts';
import type { CableDesign, Db, Issue } from './model.ts';
import { makersOf } from './items.ts';

/** One place a number is written. */
export interface PnHolder {
  /** the number as written */
  pn: string;
  /** its canonical spelling under the scheme, upper-cased for comparison */
  canonical: string;
  kind: PnKind;
  id: string;
  label: string;
  /** `connectors/de9-male` — also what an `Issue.where` says */
  where: string;
  /** what physical thing it names: twins share one */
  identity: string;
  /** which field: `partNumber`, `sku`, `productRef` or the drawing's `partNumber` */
  field: 'partNumber' | 'sku' | 'productRef' | 'drawing';
  /**
   * A board's revision and build (`rev|build`, lower-cased). Boards are numbered per part,
   * not per revision: two board records with one number and different revisions are one
   * part's revisions, not a duplicate (`pnRevisionKey`).
   */
  revision?: string;
}

export interface PnDuplicate {
  /** canonical, upper-cased */
  pn: string;
  holders: PnHolder[];
}

/** A number on several records that are not a clash, and why: shown so it does not read as a missed duplicate. */
export interface PnShared {
  /** canonical, upper-cased */
  pn: string;
  holders: PnHolder[];
  reason: string;
}

export interface PnUnnumbered {
  kind: PnKind;
  id: string;
  label: string;
  where: string;
  /** what the scheme would number it, given every number in use and the suggestions above it */
  suggestion?: PnSuggestion;
}

export interface PnDisagreement {
  designId: string;
  label: string;
  productRef: string;
  drawingPn: string;
}

export interface PnFormatFinding {
  holder: PnHolder;
  code: string;
  message: string;
}

export interface PartNumberReport {
  duplicates: PnDuplicate[];
  /** numbers several records carry on purpose (one body with several pinouts, a board's revisions) */
  shared: PnShared[];
  unnumbered: PnUnnumbered[];
  disagreements: PnDisagreement[];
  /** numbers the scheme itself objects to (`PartNumberScheme.check`) */
  format: PnFormatFinding[];
  /** how many numbered things were read */
  numbered: number;
  /** one maker part (or one customer's number) on two different records: a likely duplicate item */
  makerDuplicates: MakerDuplicate[];
}

export interface MakerDuplicate {
  kind: 'maker' | 'customer';
  /** `Maker MPN` or `Customer number`, as written on the first record */
  key: string;
  /** `connectors/de9-male` places */
  holders: { where: string; label: string }[];
}

export interface PnDrawings {
  [designId: string]: { partNumber?: string } | undefined;
}

const clean = (value: string | undefined): string | undefined => (value === undefined || value.trim() === '' ? undefined : value.trim());

function canon(pn: string, scheme: PartNumberScheme): string {
  return (canonicalPartNumber(pn, scheme) ?? pn).toUpperCase();
}

type Numbered = { id: string; label: string; partNumber?: string };

/** The revision key a board holder carries: revision and build, trimmed and lower-cased. */
export function pnRevisionKey(revision: string | undefined, build?: string): string {
  return `${(revision ?? '').trim().toLowerCase()}|${(build ?? '').trim().toLowerCase()}`;
}

/**
 * Whether two holders of one number name different things. Twins share an identity; two
 * revisions (or builds) of one board share a number by design.
 */
function clash(a: PnHolder, b: PnHolder): boolean {
  if (a.identity === b.identity) return false;
  return !(a.revision !== undefined && b.revision !== undefined && a.revision !== b.revision);
}

/** Every number written anywhere in the catalog, the designs and their drawings. */
export function partNumberHolders(
  db: Pick<Db, 'connectors' | 'wires' | 'components' | 'pcbas' | 'mechanicals' | 'bodies' | 'kits' | 'products'> & Partial<Pick<Db, 'items' | 'itemTypes'>>,
  designs: readonly Pick<CableDesign, 'id' | 'label' | 'productRef'>[] = [],
  drawings: PnDrawings = {},
  scheme: PartNumberScheme = DEFAULT_PART_NUMBER_SCHEME,
): PnHolder[] {
  const out: PnHolder[] = [];
  const add = (pn: string | undefined, kind: PnKind, id: string, label: string, where: string, identity: string, field: PnHolder['field']): void => {
    const text = clean(pn);
    if (text !== undefined) out.push({ pn: text, canonical: canon(text, scheme), kind, id, label, where, identity, field });
  };
  const plain = (list: readonly Numbered[] | undefined, group: string, kind: PnKind): void => {
    for (const r of list ?? []) add(r.partNumber, kind, r.id, r.label, `${group}/${r.id}`, `${group}/${r.id}`, 'partNumber');
  };
  for (const body of db.bodies ?? []) add(body.partNumber, 'connector', body.id, body.label, `bodies/${body.id}`, `body/${body.id}`, 'partNumber');
  for (const c of db.connectors) {
    const bodyPn = clean(db.bodies?.find((b) => b.id === c.body)?.partNumber);
    const connectorPn = clean(c.partNumber);
    const physical = bodyPn !== undefined && connectorPn !== undefined && canon(bodyPn, scheme) === canon(connectorPn, scheme);
    add(c.partNumber, 'connector', c.id, c.label, `connectors/${c.id}`, physical ? `body/${c.body}` : `connectors/${c.id}`, 'partNumber');
  }
  plain(db.wires, 'wires', 'wire');
  plain(db.components, 'components', 'component');
  for (const r of db.pcbas) {
    const text = clean(r.partNumber);
    if (text !== undefined) out.push({ pn: text, canonical: canon(text, scheme), kind: 'pcba', id: r.id, label: r.label, where: `pcbas/${r.id}`, identity: `pcbas/${r.id}`, field: 'partNumber', revision: pnRevisionKey(r.revision, r.build) });
  }
  for (const m of db.mechanicals ?? []) {
    const kind: PnKind = m.kind === 'shell' ? 'shell' : m.kind === 'fastener' ? 'fastener' : 'mechanical-other';
    add(m.partNumber, kind, m.id, m.label, `mechanicals/${m.id}`, `mechanicals/${m.id}`, 'partNumber');
  }
  for (const k of db.kits ?? []) add(k.sku, 'kit', k.id ?? k.sku, k.label, `kits/${k.id ?? k.sku}`, `kits/${k.id ?? k.sku}`, 'sku');
  for (const i of db.items ?? []) add(i.partNumber, db.itemTypes?.find((t) => t.id === i.type)?.numbering ?? i.type, i.id, i.label, `items/${i.id}`, `items/${i.id}`, 'partNumber');
  for (const d of designs) {
    add(d.productRef, 'design', d.id, d.label, `designs/${d.id}`, `designs/${d.id}`, 'productRef');
    add(drawings[d.id]?.partNumber, 'design', d.id, d.label, `drawings/${d.id}`, `designs/${d.id}`, 'drawing');
  }
  // a product family's own number, and each variant's — a variant is the design it names, so its number is not a second holder of that design's
  for (const p of db.products ?? []) {
    if (p.partNumber !== undefined && !/X/.test(p.partNumber)) add(p.partNumber, 'design', p.id, p.label, `products/${p.id}`, `products/${p.id}`, 'partNumber');
    for (const v of p.variants) add(v.partNumber, 'design', v.design, `${p.label} ${v.label ?? v.id}`, `products/${p.id}/${v.id}`, `designs/${v.design}`, 'partNumber');
  }
  return out;
}

/**
 * Numbers written on two or more different things (twins, a design's own two copies and
 * a board's revisions do not count).
 */
export function duplicatesOf(holders: readonly PnHolder[]): PnDuplicate[] {
  const byNumber = new Map<string, PnHolder[]>();
  for (const h of holders) byNumber.set(h.canonical, [...(byNumber.get(h.canonical) ?? []), h]);
  const out: PnDuplicate[] = [];
  for (const [pn, list] of byNumber) {
    if (list.some((a, i) => list.slice(i + 1).some((b) => clash(a, b)))) out.push({ pn, holders: list });
  }
  return out.sort((a, b) => (a.pn < b.pn ? -1 : a.pn > b.pn ? 1 : 0));
}

/**
 * Numbers on several records that do not clash, with the reason. A design's own two copies (product
 * reference and drawing) are not listed: they are one record saying its number twice.
 */
export function sharedOf(holders: readonly PnHolder[]): PnShared[] {
  const clashing = new Set(duplicatesOf(holders).map((d) => d.pn));
  const byNumber = new Map<string, PnHolder[]>();
  for (const h of holders) byNumber.set(h.canonical, [...(byNumber.get(h.canonical) ?? []), h]);
  const out: PnShared[] = [];
  for (const [pn, list] of byNumber) {
    if (clashing.has(pn)) continue;
    const seen = new Set<string>();
    const records = list.filter((h) => {
      const key = h.where.replace(/^drawings\//, 'designs/');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (records.length < 2) continue;
    const reason = records.every((h) => h.revision !== undefined)
      ? 'revisions of one board share its number'
      : records.some((h) => h.identity.startsWith('body/'))
        ? 'one body: its connectors (pinouts) carry the body’s number'
        : 'the same part, listed more than once';
    out.push({ pn, holders: records, reason });
  }
  return out.sort((a, b) => (a.pn < b.pn ? -1 : a.pn > b.pn ? 1 : 0));
}

/**
 * `validateDb`'s part: one `pn-duplicate` warning per record that shares a number with a
 * different part. Designs are not in the library, so they are the report's.
 */
export function pnDuplicateIssues(db: Db, scheme: PartNumberScheme = DEFAULT_PART_NUMBER_SCHEME): Issue[] {
  return duplicatesOf(partNumberHolders(db, [], {}, scheme)).flatMap((dup) =>
    dup.holders.flatMap((h) => {
      const others = dup.holders.filter((o) => clash(h, o)).map((o) => o.where);
      if (others.length === 0) return [];
      return [{
        code: 'pn-duplicate',
        severity: 'warning' as const,
        message: `part number '${h.pn}' is also on ${others.join(', ')}`,
        where: h.where,
      }];
    }),
  );
}

/** `validateDb`'s maker part: a warning on each record sharing a maker part (or a customer number) with another. */
export function makerDuplicateIssues(db: Parameters<typeof makerDuplicates>[0]): Issue[] {
  return makerDuplicates(db).flatMap((d) =>
    d.holders.map((h) => ({
      code: d.kind === 'maker' ? 'maker-duplicate' : 'customer-number-duplicate',
      severity: 'warning' as const,
      message: `${d.kind === 'maker' ? 'maker part' : 'customer number'} '${d.key}' is also on ${d.holders.filter((o) => o !== h).map((o) => o.where).join(', ')}`,
      where: h.where,
    })),
  );
}

/**
 * Which holders (other than `except`'s own identity) already carry `pn`. With `revision`
 * (a board's `pnRevisionKey`), other revisions of a board are not counted as taking it.
 */
export function holdersOfNumber(holders: readonly PnHolder[], pn: string, scheme: PartNumberScheme = DEFAULT_PART_NUMBER_SCHEME, exceptIdentity?: string, revision?: string): PnHolder[] {
  const wanted = canon(pn, scheme);
  return holders.filter((h) => h.canonical === wanted && h.identity !== exceptIdentity && !(revision !== undefined && h.revision !== undefined && h.revision !== revision));
}

const NUMBERED_GROUPS: readonly { group: 'connectors' | 'wires' | 'components' | 'pcbas'; kind: PnKind }[] = [
  { group: 'connectors', kind: 'connector' },
  { group: 'wires', kind: 'wire' },
  { group: 'components', kind: 'component' },
  { group: 'pcbas', kind: 'pcba' },
];

const MAKER_GROUPS = ['connectors', 'wires', 'components', 'pcbas', 'mechanicals', 'items'] as const;

/**
 * The same manufacturer + manufacturer part number, or the same customer's number, on two different
 * records (a connector body and its connector are one part and not counted; boards count per record id).
 */
export function makerDuplicates(db: Partial<Pick<Db, 'connectors' | 'wires' | 'components' | 'pcbas' | 'mechanicals' | 'items'>>): MakerDuplicate[] {
  const fold = (s: string): string => s.trim().toLowerCase();
  const found = new Map<string, MakerDuplicate>();
  const add = (kind: MakerDuplicate['kind'], id: string, shown: string, where: string, label: string): void => {
    const entry = found.get(`${kind}|${id}`) ?? { kind, key: shown, holders: [] };
    if (!entry.holders.some((h) => h.where === where)) entry.holders.push({ where, label });
    found.set(`${kind}|${id}`, entry);
  };
  for (const group of MAKER_GROUPS) {
    for (const r of (db[group] ?? []) as readonly (Numbered & { makers?: never; manufacturer?: string; mpn?: string })[]) {
      const where = `${group}/${r.id}`;
      const rec = r as unknown as Parameters<typeof makersOf>[0] & { customerNumbers?: { customer: string; number: string }[] };
      for (const m of makersOf(rec)) {
        if (fold(m.mpn) === '' || m.status === 'obsolete' || m.status === 'not-recommended') continue;
        add('maker', `${fold(m.manufacturer)}|${fold(m.mpn)}`, `${m.manufacturer} ${m.mpn}`, where, r.label);
      }
      for (const c of rec.customerNumbers ?? []) {
        if (fold(c.number) !== '') add('customer', `${fold(c.customer)}|${fold(c.number)}`, `${c.customer} ${c.number}`, where, r.label);
      }
    }
  }
  return [...found.values()].filter((d) => d.holders.length > 1).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The whole report: duplicates, unnumbered parts and designs, disagreements, and the scheme's own findings. */
export function partNumberReport(
  db: Pick<Db, 'connectors' | 'wires' | 'components' | 'pcbas' | 'mechanicals' | 'bodies' | 'kits'>,
  designs: readonly Pick<CableDesign, 'id' | 'label' | 'productRef'>[] = [],
  drawings: PnDrawings = {},
  scheme: PartNumberScheme = DEFAULT_PART_NUMBER_SCHEME,
  extra: readonly KnownPartNumber[] = [],
): PartNumberReport {
  const holders = partNumberHolders(db, designs, drawings, scheme);
  const known: KnownPartNumber[] = [
    ...holders.map((h) => ({ pn: h.pn, kind: h.kind, label: h.label, source: h.where })),
    ...extra,
  ];
  const unnumbered: PnUnnumbered[] = [];
  const numberedIds = new Set(holders.map((h) => h.where.split('/')[0] + '/' + h.id));
  const consider = (kind: PnKind, id: string, label: string, where: string): void => {
    const suggestion = scheme.suggest({ kind, label, id }, known);
    // a kind the scheme does not number is never "missing" a number
    if (suggestion === undefined) return;
    unnumbered.push({ kind, id, label, where, suggestion });
    known.push({ pn: suggestion.pn, kind, label, source: `suggested ${where}` });
  };
  for (const { group, kind } of NUMBERED_GROUPS) {
    for (const r of db[group] as readonly Numbered[]) if (!numberedIds.has(`${group}/${r.id}`)) consider(kind, r.id, r.label, `${group}/${r.id}`);
  }
  for (const m of db.mechanicals ?? []) {
    if (numberedIds.has(`mechanicals/${m.id}`)) continue;
    consider(m.kind === 'shell' ? 'shell' : m.kind === 'fastener' ? 'fastener' : 'mechanical-other', m.id, m.label, `mechanicals/${m.id}`);
  }
  const designHasNumber = new Set(holders.filter((h) => h.kind === 'design').map((h) => h.id));
  for (const d of designs) if (!designHasNumber.has(d.id)) consider('design', d.id, d.label, `designs/${d.id}`);

  const disagreements: PnDisagreement[] = [];
  for (const d of designs) {
    const ref = clean(d.productRef);
    const drawing = clean(drawings[d.id]?.partNumber);
    if (ref !== undefined && drawing !== undefined && canon(ref, scheme) !== canon(drawing, scheme)) {
      disagreements.push({ designId: d.id, label: d.label, productRef: ref, drawingPn: drawing });
    }
  }

  const format: PnFormatFinding[] = [];
  for (const h of holders) {
    for (const f of scheme.check(h.pn, h.kind)) format.push({ holder: h, code: f.code, message: f.message });
  }

  return { duplicates: duplicatesOf(holders), shared: sharedOf(holders), unnumbered, disagreements, format, numbered: holders.length, makerDuplicates: makerDuplicates(db) };
}
