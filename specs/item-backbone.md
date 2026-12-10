# Spec — Item backbone: one record, one lifecycle, one revision engine, one structure

Status: design (2026-11-26); P3 (custom item types, generic items), P5 (one revision engine: library
histories as `item_revision`, release for every item), P6 and P7 (`docs/structure.md`; a working copy's
lines are `parent_rev -1`, saved versions start at 0), P8 (makers, customer numbers), P4 (attribute
index 0042, `/api/items` filters) and P9 (generic assembly, `docs/item-types.md`) built; P10 built as a first stage over the kept
records (`docs/board-items.md`, §4.4 "As built"). Not yet in
P5: revision summaries only in the snapshot, the `standing` mark in the UI. Base: `wf/plm-backbone-spec` on top of the explicit
release and derived revision labels (`isReleased`, `revisionLabels` in
`packages/model/src/versions.ts`; `docs/revisions.md`). Read `../SPEC.md`, `storage-seam.md` and
`postgres-backend.md` §3–§4 first; work packages in §9 name the files they touch.

Goal: turn the cable-shaped model into a generic engineering record without a rewrite. Every
existing record keeps its storage and its editor; what changes is that every record gets the same
envelope, type, lifecycle, revisions and structure, read through one set of functions. Cables stay
the best-supported item type.

Paths: `model/` = `packages/model/src/`, `server/` = `apps/studio/server/`, `pg/` = `server/pg/`,
`codec` = `packages/catalog/src/codec/index.ts`.

## 1. Principles

1. **Additive first**: optional fields, derived tables, read paths that understand both shapes. A
   hub that never runs a data migration keeps working.
2. **The pure model keeps its `Db`**: `findPcba(db, id)` and ~280 `instance.def` reads stay; items
   with revisions and variants are *expanded* into today's lists at load time (§4.4).
3. **No id is renamed**: every slug a design, depiction, model link, inventory lot or note names
   stays valid.
4. **Postgres first**: derived tables are Postgres-only; truth that travels (types, items,
   revisions) also has a file shape for packs, import, export and the git mirror (§6.5).
5. **Generic names** for generic concepts (`item`, `structure`, `variant`, `maker`); existing names
   are not renamed.

## 2. The item envelope

### 2.1 Type

`model/items.ts` (new). `ItemEnvelope` grows from `RecordMeta` (`model/provenance.ts`): every
field of `RecordMeta` stays, a few optional fields are added, and the fields each record type
already has under another name are read through accessors.

```ts
export type LifecycleState = 'draft' | 'released' | 'superseded' | 'obsolete';

export interface ItemEnvelope extends RecordMeta {
  id: string; label: string; src: string;   // unchanged
  type?: string;                    // item type id (§3); absent = the built-in type of its list
  partNumber?: string;
  lifecycle?: LifecycleState;       // absent = 'released' (as absent status = 'active' today)
  supersededBy?: ItemRef;           // lifecycle 'superseded': what replaces it (§5.1)
  attributes?: Record<string, AttributeValue>;   // by attribute key of the type schema (§3.1)
  files?: ItemFile[];               // datasheets, drawings, firmware images
  makers?: ApprovedMaker[];         // §5.5
  customerNumbers?: CustomerNumber[];            // §5.5
  tags?: string[]; mass?: RecordMass; extensions?: Record<string, unknown>;
}
export type AttributeValue = string | number | boolean | { value: number; unit: string } | ItemRef | null;
export interface ItemFile {
  asset: string;                    // sha256 hex in the asset store (as VendorDoc.asset)
  label: string;
  role: string;                     // 'datasheet' | 'drawing' | 'vendor-doc' | 'firmware' | … (kebab)
  revisionControlled?: boolean;     // default true: frozen with the revision; false = a photo
  src?: string;
}
```

`RecordMeta` gains `lifecycle`, `supersededBy`, `attributes`, `files`, `makers`, `customerNumbers`
as optional fields (so every record type has them without touching each interface);
`recordMetaIssues` checks their shape; `recordItemIssues(record, type)` checks attributes against
the type schema (§3.2).

### 2.2 Where today's fields go

| Today | Envelope | How |
| --- | --- | --- |
| `id`, `label`, `partNumber`, `src`, `mass`, `license`, `provenance`, `derivedFrom`, `cadSource`, `cost`, `route`, `suppliers`, `maker`, `extensions` | same | unchanged |
| `status: DesignStatus` on designs, PCBAs, products, product variants; `DeviceStatus` on devices | `lifecycle` | `lifecycleOf(r)` = `r.lifecycle ?? fromStatus(r.status)`: `development`→`draft`, `active`/absent→`released`, `legacy`→`superseded`, `retired`→`obsolete`. Writes set `lifecycle` and drop `status`. `designStatus()` stays as the inverse for code not yet moved. |
| `revision` (PCBA, mechanical) | revision's `sourceLabel` (§4.2) | before the board step (§9 P10) read as a single implicit revision |
| `build`, `unfitted` (PCBA) | variant of a revision (§4.4) | idem |
| `vendorDocs` (RecordMeta, `WireDefinition`) | `files` with `role: 'vendor-doc'` | `itemFiles(r)` = `files ∪ vendorDocs`; new writes use `files`; `vendorDocs` read forever |
| `manufacturer` + `mpn` (components), `manufacturer` (wires) | `makers[0]` with `status: 'preferred'` | `makersOf(r)` merges; editors write `makers` |
| `ComponentDefinition.suppliers` (`ComponentSupplierPart`) | `suppliers` (`PartSupplier`) | same three fields; `alternate` → `note` |
| `tags` (designs, products) | `tags` | unchanged |
| `DesignKind` (`cable`/`subassembly`) | `type` (`cable`, `subassembly`) | `itemTypeOf(design)` = `type ?? design.kind ?? 'cable'` |
| `MechanicalKind` (`shell`, `fastener` …) | stays a field; the type's numbering reads it (§3.3) | unchanged |

Nothing is rewritten in bulk. An optional owner step, **Normalise records** (`POST
/api/admin/normalise-items?dryRun=1`, one change set), rewrites `status`→`lifecycle` and
`vendorDocs`→`files` so the git mirror reads one shape; it is never required.

### 2.3 Summary

`itemSummary(type, record, revs)` → `{ type, id, label, partNumber?, lifecycle, released?: label,
changed: boolean }`: what the one list pattern, the lifecycle chip and search read.

## 3. Item types as data

### 3.1 The type definition

```ts
export interface ItemTypeDef {
  id: string;                       // kebab: 'connector', 'bracket', 'firmware-release'
  label: string; plural?: string;
  builtIn?: true;                   // code supplies it; an owner may change label, attributes, lifecycle
  list: ItemList;                   // where records live: a built-in list ('connectors' …) or 'items'
  numbering?: string;               // part-number kind (§3.3); absent = not numbered
  attributes: AttributeDef[];
  lifecycle?: LifecycleState[];     // allowed states; default all four
  editor: string;                   // a built-in editor id or 'generic' (attributes, files, structure)
  structure?: 'authored' | 'derived';
  uom?: Uom;                        // unit it is counted in as a child (§5.2); default 'ea'
  variants?: true;                  // a revision holds named variants (a board's builds, §4.4)
  pinned?: true;                    // placements pin a revision; others follow the working copy
}
export interface AttributeDef {
  key: string; label: string;       // key kebab, unique in the type
  kind: 'text' | 'number' | 'quantity' | 'boolean' | 'enum' | 'date' | 'item';
  quantity?: { dimension: Dimension; unit: string };   // shown unit: { dimension: 'length', unit: 'mm' }
  options?: { value: string; label: string }[];        // enum
  itemType?: string;                                    // item: the type it names
  required?: boolean;
  revisionControlled?: boolean;     // default true; false = editable on a released item
  help?: string;                    // tooltip
}
```

`Dimension` = `length | mass | volume | area | current | voltage | resistance | capacitance |
temperature | time`. Values are stored in the unit the person typed (`{ value: 3.2, unit: 'mm' }`)
and normalised to the SI base unit only in the index (§6.3). `model/units.ts` (new, small) holds
the conversion table; `packages/docs/src/units.ts` keeps its length formatting.

### 3.2 Built-in types

`model/item-types.ts` exports `BUILT_IN_TYPES` and `itemTypes(db)` = built-ins overlaid by
`db.itemTypes` (an owner's label/attribute/lifecycle changes to a built-in, and custom types):

| id | list | editor | numbering | structure | notes |
| --- | --- | --- | --- | --- | --- |
| `connector` | `connectors` | connector journey | `connector` | — | |
| `wire` (label **Stock**) | `wires` | wire editor | `wire` | — | `uom: 'm'` |
| `component` | `components` | component | `component` | — | |
| `pcba` (label **Board**) | `pcbas` | board | `pcba` | derived (placed parts) | `variants`, `pinned` |
| `mechanical` | `mechanicals` | mechanical | by `kind`: `shell`, `fastener`, `mechanical-other` | — | `pinned` when it carries `cadSource` |
| `body`, `interface` | `bodies`, `interfaces` | connector journey | — | — | not placed directly |
| `kit` | `kits` | kit | `kit` | derived (`contents`) | `sku` is its number |
| `cable`, `subassembly` | `designs` | design canvas | `design` | derived (`deriveBom`) | `DesignKind` |
| `device` | `devices` | device profile | — | derived (its `board`) | outside equipment |
| `product` | `products` | lineup | `design` | derived (variants → designs) | §6.2 |
| `assembly` | `items` | generic | `assembly` | authored | new, §5.6 |

Custom types (a bracket, a label, packaging, a document, a firmware release) are rows in
`data/item-types.json` with `list: 'items'` and `editor: 'generic'`. Two starter definitions are
seeded on a fresh hub and can be edited or deleted: `document` (attributes: document type,
issuing body; files role `drawing`) and `firmware` (attributes: target, version string; files role
`firmware`).

### 3.3 One registry instead of six lists

| Hard-coded today | Becomes |
| --- | --- |
| `REVISION_KINDS` (`model/record-revisions.ts:24`) | every type (all keep revisions); `isRevisionKind(k)` = `itemTypeByList(k) !== undefined` |
| `UsageKind` (`model/usage.ts`) | where-used over structure lines (§5.3); `UsageKind` stays as an alias of the built-in lists |
| `entity.kind` CHECK (`pg/migrations/0003_records.sql`) | storage kinds only, plus `item`, `item-type`, `product`; the item type is a column (§6.1) |
| `ImportResult.definitions` / `CatalogPack` lists (`packages/modules/src/index.ts:95`) | the built-in lists plus `items` and `itemTypes`; same `Partial<Pick<Db, …>>` shape |
| `LIBRARY_RULE_SUBJECTS` (`model/rules.ts:83`) | one subject `item` with `type` in scope (`{ eq: [{ path: 'type' }, 'bracket'] }`); `connector-def` … stay as aliases of `item` filtered by type |
| `PN_KINDS` (`model/part-numbers.ts:31`) | `numberingKinds(db)` = built-in kinds ∪ `numbering` of custom types; `parsePrefixSchemeConfig` and the declarative scheme accept any registry kind |
| `ADOPT_KINDS` (`model/revision-adopt.ts`) | types with `pinned` |
| inventory `item_kind` CHECK (`0028_inventory.sql`) | adds `items`, `kits` |

The constants stay exported (computed from `BUILT_IN_TYPES`) so existing imports compile.

## 4. One lifecycle, one revision engine

### 4.1 Lifecycle

One stored state per item (§2.2), set by a person, never by a save: **Draft** (in development, not
for production), **Released** (current), **Superseded** (still buildable while stock lasts;
`supersededBy` optional), **Obsolete** (not to be used; kept for reference). Allowed moves: any
state to any later state; back from Superseded/Obsolete to Released only by an owner. The API enforces the same moves on
every design and library-record save (`server/lifecycle-guard.ts`, 422 `lifecycle-backward`). The
validator adds two advisory findings, never errors: `lifecycle-no-release` (Released item with no
released revision — most designs today) and `lifecycle-uses-obsolete` (a Released item places an
Obsolete one).

A **revision's** state is derived, not stored: `working` (the editable copy), `saved` (frozen),
`target` (marked), `released` (`isReleased`), `superseded` (released and a later revision of the
same item is released). Item lifecycle and revision state are separate: a Superseded *revision*
is Rev 3 after Rev 4 was released; a Superseded *item* is one replaced by another item.

### 4.2 The engine

Today: design versions (`model/versions.ts`), library snapshots (`model/record-revisions.ts`),
boards as separate records with a free-text `revision` (`model/model.ts:653`), drawing
`meta.revision`. After: one engine, `model/item-revisions.ts`, extracted from `versions.ts`.

```ts
/** What every saved revision of every item has (design versions already do). */
export interface RevisionHeader {
  rev: number;                      // 1, 2, 3 … storage key and URL, never shown
  savedAt: string; savedBy: string; note: string;
  basedOnRev?: number;
  release?: VersionRelease;         // recorded release (label kept forever)
  target?: VersionTarget;
  approval?: VersionApproval;
  /** the source system's name for it (`Rev6`, KiCad/CAD/vendor) — used as the label (below) */
  sourceLabel?: string;
  history: VersionHistoryEntry[];   // append-only
  inputs?: EffectiveInputs;
  findings?: Issue[];
  legacy?: true;                    // saved before release was recorded (design formats 1–2)
  standing?: 'legacy' | 'obsolete'; // a person's mark on an old revision (still built / not built)
}

export interface ItemRevisionFile extends RevisionHeader {
  format: 'wirehub/item-revision@1';
  type: string; id: string;
  partNumber?: string;
  /** the envelope + type payload as saved (a connector with pins composed) */
  record: Record<string, unknown>;
  /** types with `variants`: each variant's complete record; `record` then holds the envelope only */
  variants?: { id: string; label: string; record: Record<string, unknown> }[];
  /** the structure lines at save, children resolved to revisions (§5.2) */
  structure?: StructureLine[];
  art?: RevisionArt;                       // as today's RecordRevision
  model?: { asset: string; mime?: string };
}
```

`DesignVersionFile` keeps its shape and format string; it *is* a `RevisionHeader` plus the design
payload. `isReleased`, `revisionLabels`, `nextReleaseLabel`, `releaseStepProblem`,
`releaseVersion`, `markTarget` move to `item-revisions.ts`, typed over `RevisionHeader`, and
`versions.ts` re-exports them. Two changes to `revisionLabels`:

1. `ReleaseFacts` gains `sourceLabel`. A revision with a `sourceLabel` is labelled with it (a
   release records it as `release.label`); a plain save after it counts from it (`Rev6` →
   `Rev7-dev.1` under the source's spelling).
2. `REV_LABEL` accepts `Rev6` and `Rev 6`; the next computed release keeps the spelling of the
   last counted label (a board family labelled `Rev7` releases `Rev8`, not `Rev 8`).

Rules every item type follows (they are the design rules today, minus unlock):

- **Save** freezes the working copy as revision N+1 (refused when nothing changed, unless forced).
- **Release** is an explicit step on a saved revision (`release` / approval), same refusals as
  designs: never behind a newer release, errors need an acknowledgement. Approvals, when on, apply
  to every type.
- **A released revision never changes**, not by unlock, not by an edit, not by the API. A saved,
  unreleased revision may gain only `release`, `target`, `approval` and history lines.
  The design-side unlock of a *released* version goes away (review defect 4); unlocking an
  unreleased saved version stays for designs only, recorded as today.
- **Import** of outside revisions appends (`POST …/revisions:import`), labels kept as
  `sourceLabel`; nothing replaces a history (`PUT /api/revisions/:kind/:id` is retired, defect 2).
- **The drawing's revision stays its own.** A drawing (`data/drawings/<id>.json`) is a document of
  its design, not an item; its `meta.revision` is typed by a person and frozen into the design
  version (`FrozenDrawing`), never written by a save. A later `document` item may hold a drawing of
  its own with its own revisions; nothing here depends on that.

### 4.3 What each existing semantics becomes

| Today | After | Data migration |
| --- | --- | --- |
| Design versions (`design_revision`) | design-type revisions on the engine | none: same rows, same format |
| Library snapshots (`data/revisions/<kind>/<id>.json`, one `catalog_doc` per record) | `item_revision` rows | P5: each `RecordRevision` → an `ItemRevisionFile` (`label` → `sourceLabel`, saved, not released) |
| Board/mechanical records sharing a part number with a `revision` string | one item, one revision per `revision`, variants per `build` | P10, §4.4 |
| Drawing `meta.revision` | unchanged, independent | none |

### 4.4 Boards as one item with revisions (the exact migration)

Today on the largest production hub: 122 `pcba` records, 39 part numbers, 79 part number + revision pairs; e.g.
`pca-00101-rev6-basic`, `-rev6-basic-470r`, `-rev6-basic-no-r203`, `-rev6-full`, `-rev7` … each a
whole `PcbaDefinition` with `partNumber: 'PCA-00101'`, `revision: 'Rev6'`, `build: 'CPL Basic, R203
removed'`, a `status`, and its own depiction, model link, pads, inventory lots. Designs place them
by slug (`PcbaInstance.def`), with `partStates` and `removedPins` keyed by the board's refdes.

**Placement keys.** A *placement key* is a string that names one variant of one revision (or of
the working copy) of a pinned item. Keys live in `studio.revision_key` (§6.1) and in
`data/revision-keys.json`:

```ts
export interface RevisionKey {
  key: string;            // 'pca-00101-rev6-basic' — the old record slug, kept
  item: string;           // 'pca-00101'
  rev?: number;           // absent = the working copy
  variant?: string;       // 'basic'
  /** a working-copy key that named a source revision: rebinds when that revision is saved */
  sourceLabel?: string;
}
```

The migration keeps **every existing slug as a key**, so nothing that names a board changes:
`PcbaInstance.def`, frozen `definitions.pcbas[].id` in saved versions, `depictions/<key>/`,
`models.json` record keys, `pcba-pads.json`, `builds/*.json` `defIds`, `board-parts.json`
(`board` + `revision` = part number + source label), inventory `item_id`, note item refs. **Design
pins are not rewritten**: their `def` already names one variant of one revision; after the
migration that key resolves through the table instead of being an entity of its own.

**Expansion (pure, `model/item-expand.ts`).** `expandPinned(items, revisions, keys)` returns the
`PcbaDefinition[]` the model has always read: one per key, `id` = key, `partNumber` = the item's,
`revision` = the revision's label, `build` = the variant label, `status` derived (working copy →
`development`; revision `standing` → `legacy`/`retired`; else `designStatus` of the item
lifecycle), the rest from the variant record (frozen or working). The catalog loader (`createCatalog`) runs it,
so validate, BOM, drawings, nets, adopt, 3D and the editor see byte-identical definitions.

**Grouping (pure, `model/board-regroup.ts`, also the read path for old packs).** For the `pcba`
list, and for `mechanical` records that carry a `revision`:

1. Group by `partNumber` (trimmed, case-folded). A record without part number or revision is an
   item of its own with one revision; nothing else happens to it.
2. Item slug: the part number slugified (`pca-00101`); when a record of the group already has
   that slug its entity row (uuid) is reused, a clash outside the group gives `<pn>-item`.
3. Revisions: the distinct `revision` strings, in `compareRevisions` order → rev 1, 2, 3 … with
   `sourceLabel` = the string (`Rev4` → 1 … `Rev7` → 4).
4. Variants: within a revision, one per record; variant id = the record slug minus the
   `<pn>-<revision>-` prefix (`basic-470r`), else `slugify(build)`, else `default`; label = `build`.
   Each variant's `record` is the whole old record minus `id`, `partNumber`, `revision`, `build`,
   `status` (exact bytes otherwise).
5. Release state, per revision, from the records' `status`: any `active`/absent/`legacy`/`retired`
   record → the revision is **released** (`release = { at: <migration time>, by: 'migration',
   label: sourceLabel }`); all `development` → **not released**.
6. The newest revision that is not released becomes the **working copy** (keys bind with `rev`
   absent and `sourceLabel` set); every other revision is a frozen `item_revision`. When the newest
   is released, the working copy is a copy of it (no keys bind to it).
7. Item lifecycle: `draft` if every record is `development`; `obsolete` if every one is
   `retired`; `superseded` if every one is `legacy`/`retired`; else `released`. A released
   revision whose records are all `legacy` or all `retired` gets `standing` `legacy`/`obsolete`
   (the only stored revision mark), so lists, adopt and the BOM read it as today.
8. Keys: one per old record slug → `(item, rev | working, variant)`.
9. Side files keyed by part number + revision (`board-parts.json`, `builds/*.json`) are unchanged;
   from P10 on, saving a board revision also freezes its placed parts and builds into the
   revision's `structure` and `variants`.

Entities: the item gets one `pcba` entity; the old per-record entities are removed in the same
change set and their uuids kept in `revision_key.former_entity`, so History unions the old
records' audit trail into the item's. `ref_edge` rows from designs point at the item entity.

**After the migration.** The board page shows one board: part number, lifecycle, a revision
selector (labels), variant tabs (builds) and Save revision / Release on the working copy. Editing
a released revision is not possible; corrections are a new revision (open question Q2). Saving the
working copy rebinds its `sourceLabel` keys to the new rev. A new variant on the working copy gets
key `<item>-<sourcelabel|wip>-<variant>`; placing the working copy of a board places that key.
**Adopt** works on keys: `revisionFamily` = the item's keys ordered by rev, so `adoptImpact` and the
per-design Adopt are unchanged. **CAD publish** (`server/cad-publish.ts`) of a new source revision
writes the item's working copy (with `sourceLabel` = `cadSource.revisionLabel`) instead of a new
record; publishing the same revision again changes nothing, as now.

**As built (P10, first stage, 2026-11-27).** The regroup writes the items to one catalog document
per list (`data/pinned-items/<list>.json`, a `catalog_doc` on Postgres) and leaves every record, its
entity and its revisions where they are: the variant bodies stay in the old records (the keys), so
expansion is the identity and no design, saved version, depiction, model link, pad, inventory lot or
document hash can move. This keeps the step reversible until an owner confirms it (removing the
document undoes it), which the spec's version cannot be: `item_revision` refuses deletes and the
old entities' revision rows `RESTRICT` their removal. Release comes from an owner's mapping (Q3), not
status; the item, revision steps (release, sent for fabrication, correction) and the in-use guard
read the document. Not yet: the one `pcba` entity per item, `revision_key` (needs a migration number of its
own), frozen board revisions in `item_revision`, adopt over keys and CAD publish writing the
working copy; those fold the records into the item after a confirmed regroup.

**Before the migration** a hub keeps separate records; the loader treats each as an item with one
revision (sourceLabel = `revision`), so every generic view works and nothing is pinned differently.

## 5. Structure

### 5.1 References

```ts
export interface ItemRef { type: string; id: string; rev?: number; variant?: string }
```

In a design placement of a pinned type the existing `def` (a placement key, §4.4) stands for
`{ id, rev, variant }`; elsewhere refs are explicit.

Shown as part number + label + revision label + variant label, never the id.

### 5.2 The structure line

```ts
export type Uom = 'ea' | 'mm' | 'm' | 'g' | 'kg' | 'ml' | 'l' | 'cm2' | 'set';
export interface StructureLine {
  key: string;            // stable in the parent: derived = fold key; authored = host-assigned id
  child: ItemRef;
  qty: number; uom: Uom;
  refs?: string[];        // reference designators / instance names (`R1`, `J1`, `c1`)
  alternates?: { child: ItemRef; note?: string }[];   // in preference order
  find?: string;          // find number on a drawing
  note?: string;
  from?: string[];        // derived: the instance ids it folds (the BOM's provenance)
}
```

`model/structure.ts`: `structureOf(type, record, db)` emits lines, one function per type:

- `cable`/`subassembly`: from the same fold as `deriveBom` (`packages/docs/src/bom.ts`) — moved
  into the model as `foldParts(design, db)` so docs and structure share it. A stock line is
  `qty` = total length, `uom: 'm'` (today `unit: 'ea'` with a separate length); a sub-assembly line
  names the design at its pinned `rev`; device-layout boards and enclosures appear as their lines.
- `kit`: `contents` (`KitLine.qty`, `uom` of the child type; `when` → `note`).
- `pcba`: its placed parts (`board-parts.json` for its part number + revision, the variant's
  `unfitted`/DNP removed), `refs` = refdes, child = the component.
- `device`: its `board`, qty 1.
- `product`: one line per variant → its design (alternates none).
- `assembly` and custom types with `structure: 'authored'`: the stored `structure` lines.

A frozen revision stores its lines with each child resolved to the revision it used (from the
design version's `inputs`, or the key a board placement names), so a released BOM never changes.

### 5.3 Where used

`studio.structure_line` (§6.1) is rebuilt by the commit for every written working copy and written
once for every saved revision. `GET …/where-used` = parents of the item (working copies, and saved
revisions with the rev they used), replacing the in-memory scan in `model/usage.ts:106` (defect
12); `definitionUsage` stays for the file backend and for `bodies`/`interfaces`, which are
reached through connectors.

### 5.4 Indented BOM and compare

`model/structure.ts`:

- `explode(root: ItemRef, resolve, { levels })` → rows `{ level, path, line, extended qty }`;
  children at a pinned rev resolve to that revision's lines, working children to their working
  lines; a cycle is reported, never followed.
- `compareStructure(a, b)` → per child item (+variant): `added`, `removed`, `qty` (old→new,
  normalised to the line's uom), `revision` (old→new), `refs` (added/removed designators),
  `alternates` changed. Lines match on child item + variant, then refs; not on `key`.

API and UI below (§7). CSV export of both through the existing exports path.

### 5.5 Approved makers and customer numbers

```ts
export interface ApprovedMaker {
  manufacturer: string;
  mpn: string;
  status: 'preferred' | 'approved' | 'alternate' | 'not-recommended' | 'obsolete';
  note?: string; src?: string;
}
export interface CustomerNumber { customer: string; number: string; revision?: string; note?: string }
```

On the envelope, not revision-controlled (an AML changes without a new revision of the part).
`customerNumbers` must be unique per customer across items (a commit-time check; §6.4).
The BOM gains an optional **Makers** column (preferred first). Supplier SKUs stay in `suppliers`.

### 5.6 The generic assembly

Built-in type `assembly` (`list: 'items'`, `editor: 'generic'`, `structure: 'authored'`,
numbering `assembly`): a parent with authored lines and any children — a cable, a label, a
bracket, packaging, a firmware release. It has the envelope, revisions, release and the BOM views;
it has no canvas, nets or drawings. A cable design stays the specialised assembly with derived
structure. A custom type may set `structure: 'authored'` to get the same editor section.

## 6. Storage

### 6.1 New tables (Postgres)

```sql
-- 0039_item_types: storage kinds + the type column
ALTER TABLE studio.entity DROP CONSTRAINT entity_kind_check;
ALTER TABLE studio.entity ADD CONSTRAINT entity_kind_check CHECK (kind IN (
  'design','connector','component','wire','pcba','body','interface','mechanical','kit',
  'wire-part','wire-recipe','vocab','build','depiction','item','item-type','product','device'));
ALTER TABLE studio.entity ADD COLUMN item_type text;   -- NULL = the list's built-in type
-- inv_lot / inv_movement item_kind CHECK: add 'items', 'kits'

-- 0040_item_revision: frozen revisions of every non-design item
CREATE TABLE studio.item_revision (
  id uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id uuid NOT NULL, item_id uuid NOT NULL, rev integer NOT NULL CHECK (rev >= 1),
  body json NOT NULL,                                  -- ItemRevisionFile
  doc jsonb GENERATED ALWAYS AS (body::jsonb) STORED,
  released boolean GENERATED ALWAYS AS ((body::jsonb -> 'release') IS NOT NULL
                                        OR body::jsonb #>> '{approval,state}' = 'approved') STORED,
  created_at timestamptz NOT NULL DEFAULT now(), created_by uuid REFERENCES studio.person,
  FOREIGN KEY (org_id, item_id) REFERENCES studio.entity (org_id, id) ON DELETE RESTRICT,
  UNIQUE (item_id, rev), UNIQUE (org_id, id)
);
-- guard: no DELETE; UPDATE only adds release / target / approval / standing and appends history,
-- and never once released (design_revision gets the same rule for released rows in 0040)

-- 0041_structure_line: derived, rebuilt by the commit
CREATE TABLE studio.structure_line (
  org_id uuid NOT NULL, parent uuid NOT NULL,
  parent_rev integer NOT NULL DEFAULT 0,              -- 0 = the working copy
  line_key text NOT NULL, child uuid NOT NULL, child_rev integer, child_variant text,
  qty numeric NOT NULL, uom text NOT NULL, refs text[],
  PRIMARY KEY (parent, parent_rev, line_key)
);
CREATE INDEX structure_line_child ON studio.structure_line (org_id, child, child_rev);

-- 0043_revision_key
CREATE TABLE studio.revision_key (
  org_id uuid NOT NULL, key text NOT NULL, item uuid NOT NULL,
  rev integer, variant text, source_label text, former_entity uuid,
  PRIMARY KEY (org_id, key),
  FOREIGN KEY (org_id, item) REFERENCES studio.entity (org_id, id) DEFERRABLE INITIALLY DEFERRED
);
```

`0042_item_attr` (§6.3), `0045_knowledge_doc` and `0046_record_version` (§6.6) complete the set.
Every new table gets the org RLS policy and grants of `0010_rls.sql` / `0011_grants.sql`.

### 6.2 Out of whole documents into rows

| Today (`catalog_doc` text) | After | Why |
| --- | --- | --- |
| `data/products.json`, one If-Match document for every family (defect 12) | list file → one `record` per family (entity kind `product`), envelope `catalog_doc` | per-family etags; ref edges to designs |
| `data/revisions/<kind>/<id>.json`, whole histories | `item_revision` rows | append-only, guarded; out of the snapshot |
| `data/item-types.json` (new) | list file → entity kind `item-type` | per-type etags |
| `data/items.json` (new, generic items, `type` per record) | list file → entity kind `item`, `item_type` set | |
| `data/devices.json` (one document) | list file → entity kind `device` | as products |
| knowledge (`data/knowledge/…`) | `studio.knowledge_doc` outside `catalog_head` (0045) | a note no longer bumps the catalog version (`server/knowledge.ts:54`) |
| processes, drawings, vocab | unchanged | not items; small |

The codec gets list entries for `products.json`, `items.json`, `item-types.json`,
`revision-keys.json` (`FILE_MAP` + `LIST_FILES`), and a per-revision path
`data/revisions/<list>/<item>/<rev>.json` → `item_revision` (as `_versions/<id>/<rev>.json` →
`design_revision`). The old whole-history path is still read on import and converted (§6.5).

### 6.3 Custom attributes: stored and indexed

Stored in the record body (`attributes`), so files, packs and the git mirror carry them with no
new format. Indexed in `studio.item_attr` (0042), derived by the commit like `ref_edge`:

```sql
CREATE TABLE studio.item_attr (
  org_id uuid NOT NULL, record uuid NOT NULL, key text NOT NULL,
  text_value text, num_value double precision,   -- quantity: in the SI base unit
  PRIMARY KEY (record, key),
  FOREIGN KEY (org_id, record) REFERENCES studio.record (org_id, id) ON DELETE CASCADE
);
CREATE INDEX item_attr_num ON studio.item_attr (org_id, key, num_value);
CREATE INDEX item_attr_text ON studio.item_attr USING gin (text_value gin_trgm_ops);
```

Equality on any field also works through the existing `record_doc_gin` (`@>`). A type's schema
change never rewrites records: a value that no longer fits is a finding on the record.

### 6.4 Part numbers

One board item instead of 4–8 records per number removes most legitimate duplicates. The
uniqueness check (defect 8) runs inside the commit, which already holds the org's `catalog_head`
lock, so it is race-free there; a body and connector sharing a number by design are reported, not
refused. A unique index waits until commits stop taking the org-wide lock (§6.6).

### 6.5 Files, packs, import, export, git mirror

- Export and the git mirror render rows to files through the codec; byte identity
  (`render(explode(files)) = files`) holds for the new paths too.
- A pack or an import in the old shape (per-revision board records, whole-history revision files,
  `status`, `vendorDocs`) is read through the compatible readers: `board-regroup` runs on import
  *proposals* only when the hub has run P10, else records import as today.
- The file backend gains the same read paths (expansion, types, items) but not the derived tables;
  it is not required to match new Postgres-only features (where-used and attribute search fall
  back to scans there).

### 6.6 Incremental commit and snapshot

No benchmark report exists yet; P0 measures first.
What this backbone does for it:

- Revisions (design and item) leave the snapshot: `pg/rows.ts:236` loads every
  `design_revision` body today; after P5 the snapshot loads summaries (`rev`, header fields) and
  bodies on demand, except the frozen board revisions keys resolve to (expansion needs them).
- Items are already one row each; the commit explodes only the paths the change set touched
  (`explodePaths(tree, touched)`), diffs those rows and rebuilds their derived rows (ref edges,
  structure lines, attributes). The whole-catalog `explode` stays as the parity check run by the
  backup job.
- `0046_record_version`: `record.changed_at_version bigint`; the snapshot reload reads rows with
  a version above the cached one (and deletions from `change`) and patches the file map; catalog
  loaders re-parse only changed files.
- The org-wide lock stays until the bench says otherwise; per-entity locking is a later step and
  needs nothing more from the item model than the entity ids it already has.

## 7. API and UI

### 7.1 API (all JSON, If-Match on writes, ETags on reads, `/api/items` paginated by cursor)

| Route | |
| --- | --- |
| `GET /api/item-types` · `POST` · `PUT /:id` · `DELETE /:id` | owner; built-ins: label, attributes, lifecycle only; a type in use cannot be deleted |
| `GET /api/items?type=&lifecycle=&q=&attr.<key>=<v>\|<min>..<max>&cursor=` | summaries (§2.3) across all types |
| `POST /api/items/:type` · `GET/PUT/DELETE /api/items/:type/:id` | the working copy; built-in types forward to `/api/definitions/:kind/:id` and `/api/designs/:id`, which remain |
| `PUT /api/items/:type/:id/lifecycle` | `{ state, supersededBy?, note }`, one change set, history line |
| `GET /api/items/:type/:id/revisions` | summaries with `label`, `released`, `state` |
| `POST …/revisions` · `GET …/revisions/:rev` | save; one revision |
| `POST …/revisions/:rev/release` · `…/target` | `{ comment?, acknowledge?, bump? }` |
| `POST …/revisions:import` | append outside revisions (`sourceLabel` required) |
| `GET …/structure?rev=&levels=1\|all` | indented rows |
| `GET …/structure/compare?a=<rev\|ref>&b=<rev\|ref>` | the diff of §5.4 |
| `GET …/where-used?rev=` | parents with the revision they use |
| `POST /api/admin/regroup-pinned?dryRun=1` | P10's grouping: dry run lists items, revisions, keys, variants and every design that places them; without `dryRun` applies it in one change set |

The old `/api/revisions/:kind/:id` routes become thin aliases (GET, POST); `PUT` answers 410 with a
pointer to `:import`. MCP gets `list_items`, `get_item`, `get_structure`, `compare_structure`,
`release_revision` through the existing MCP registry.

### 7.2 UI entry points

- **Library › All items** (one list pattern, Type filter, lifecycle chip, released label) and
  **New item…** there and in the command palette.
- The **record template** (roadmap step 1) gains **Structure** (indented, Compare…) and
  **Revisions** (Save, Release, Mark target, Compare with now) for every type; Overview shows
  attributes, makers, customer numbers, files; a **Lifecycle** menu on every record head.
- **Board page**: revision selector + variant tabs; Newer revision / Adopt as today.
- **Settings › Item types** (owner): label, numbering kind, attributes, lifecycle states.
  **Settings › Engineering**: the revision-label scheme now covers all items.

## 8. What change control will need (not designed here)

The backbone keeps these possible without designing change orders:

- **Stable revision identity**: every revision row has a uuid (`item_revision.id`,
  `design_revision.id`) a change order can list as "affected item, from rev → to rev".
- **Release as a recorded step with a room for a reason**: `VersionRelease` can gain
  `changeOrder?: string`; release already runs inside a change set, so one change order can
  release many items' revisions in one commit (the release function must not commit by itself).
- **The working copy is the pending change**; one working copy per item. A change order that holds
  several pending changes to one item would need draft branches (design drafts exist,
  `design_draft`); not needed now.
- **Impact analysis**: `adoptImpact` (designs over a newer board revision) and
  `compareStructure` + where-used give the affected parents of any change.
- **Supersession**: item `supersededBy`, revision `superseded` (derived) and `standing`.
- **Effectivity**: `StructureLine` and placements keep stable keys, so a later
  `effective?: { from?: date | serial | lot; to?: … }` can attach to a line or a placement without
  reshaping them. Serials and lots already exist in inventory.
- **Disposition** of stock on supersession (use up, rework, scrap) belongs to the change order and
  inventory; the lifecycle only says Superseded.

## 9. Staged work packages

Each package merges and deploys alone; hubs keep working between any two. Sizes: S ≈ a day,
M ≈ 2–4 days, L ≈ a week for one agent. Migration numbers are reserved here (the integrator may
renumber at merge).

| # | Package | Size | Depends | Migration | Parallel with |
| --- | --- | --- | --- | --- | --- |
| P0 | Bench at 10× the largest production catalog (commit, snapshot, where-used) | S | — | — | P1, P2 |
| P1 | Type registry (`item-types.ts`, built-ins, derived constants) | M | — | — | P0, P2 |
| P2 | Envelope + lifecycle read paths, lifecycle chip and menu | M | — | — | P0, P1 |
| P3 | Custom types and generic items (storage, codec, API, generic editor, Settings › Item types) | L | P1, P2 | 0039 | P5, P6 |
| P4 | Attribute index and `/api/items` filters | S | P3 | 0042 | P7, P8 |
| P5 | One revision engine (`item-revisions.ts`, `item_revision`, library snapshots migrated, release for all items, released-is-immutable on designs) | L | P1 | 0040 | P3, P6 |
| P6 | Structure lines (`structure.ts`, `foldParts` moved to model, `structure_line`, where-used) | M | P1 | 0041 | P3, P5 |
| P7 | Indented BOM + compare (API, Structure tab, CSV) | M | P6 (revision compare also P5) | — | P4, P8 |
| P8 | Approved makers + customer numbers | S | P2 | — | P4, P7 |
| P9 | Generic assembly type | M | P3, P6 | — | P10 |
| P10 | Boards (and published mechanicals) as one item with revisions | L | P5, P6 | 0043 | P9 |
| P11 | Products and devices as rows; knowledge out of the catalog version | M | P0 | 0045 | any |
| P12 | Incremental commit and snapshot | L | P0, P5 | 0046 | P7–P10 |

Per package (sections above hold the detail):

- **P1** §3: `model/item-types.ts`, `Db.itemTypes?`, the §3.3 constants computed from it. No
  behaviour change.
- **P2** §2, §4.1: `RecordMeta` fields, `lifecycleOf`, `itemFiles`, `makersOf`, `itemSummary`;
  every status chip reads `lifecycleOf`, editors write `lifecycle`; old `status` reads the same.
- **P3** §3, §6.1–6.2: 0039; codec list files; `Db.items?`; `/api/item-types`, `/api/items`; the
  generic editor; Settings › Item types; seed `document`, `firmware`; packs accept `items`, `itemTypes`.
- **P4** §6.3: 0042; commit derives `item_attr`; list filters and sort.
- **P5** §4.2–4.3: engine extracted from `versions.ts`; 0040 + guard (and the released-row rule on
  `design_revision`); old history files converted on first start (pure, idempotent, one change
  set); release for items; `PUT /api/revisions` retired; snapshot loads revision summaries only.
- **P6** §5.2–5.3: `foldParts` into `model/` (bom.ts keeps formatting); `structureOf`; 0041;
  `/where-used`.
- **P7** §5.4: `explode`, `compareStructure`, routes, Structure tab, CSV.
- **P8** §5.5: makers and customer numbers; BOM Makers column.
- **P9** §5.6: built-in `assembly`; authored-structure editor section.
- **P10** §4.4: 0043; `board-regroup.ts`, `item-expand.ts`, loader expansion on both backends;
  regroup dry run + apply; board page; adopt over keys; CAD publish writes the working copy.
- **P11** §6.2: products and devices as rows; `knowledge_doc` (0045), knowledge writes stop bumping the head.
- **P12** §6.6: `explodePaths`, `changed_at_version` (0046), patching reload, parity in backups.

### 9.1 The riskiest step: P10

It changes what a design's board placement resolves through, on live data with frozen versions,
depictions, models, inventory and notes keyed by the old slugs. Rehearse it on a copy of the largest production
hub, never on a live stack:

1. Restore the hub's newest pre-change dump into a throwaway
   `wf-plm-rehearsal-postgres` (`postgres:18.6-bookworm`), start a `wf-plm-rehearsal` app on a
   loopback port against it with the branch image, migrations through 0043.
2. Before applying, record per design: validation findings, `foldParts` lines, nets
   (`deriveNets`), each document's bytes hash (`/api/designs/:id/documents/*`), adopt families;
   per key: the expanded `PcbaDefinition` (canonical JSON). Script:
   `scripts/rehearse-regroup.mjs` (new, read-only API calls, writes a JSON report).
3. `POST /api/admin/regroup-pinned?dryRun=1`; check 39 items, 79 revisions, 122 keys and the
   release/working split by hand against the board list.
4. Apply; re-run step 2; the report must show **zero** differences except `status` on keys whose
   item lifecycle mapping changed (listed). Export to files and re-import into a second throwaway
   database; codec identity must hold.
5. Apply twice: the second run is a no-op. Time it. Restore the pre-apply dump to prove rollback.

On the live hub the apply runs only after the owner's go-ahead, inside the 02:00–05:00 window,
after a pre-change dump, as one change set (its history entry restores it).

### 9.2 Tests worth having

1. `board-regroup` + `item-expand` round trip: for a fixture with two revisions × three builds,
   one development revision and one retired, `expandPinned(regroup(records))` equals the records
   (canonical JSON) except the listed status mapping. Guards against silent data loss.
2. `item_revision` guard (SQL): a released row refuses UPDATE and DELETE; an unreleased row accepts
   only release/target/approval/history appends. Integrity boundary.
3. `revisionLabels` with `sourceLabel`: `Rev6`, `Rev7` (spelled without space) → next release
   `Rev8`; a target after it `Rev8-PT1`; legacy design versions unchanged (existing test extended).
4. `compareStructure` determinism: reordered lines and renamed line keys give the same diff.
5. Codec identity fixture for `items.json`, `item-types.json`, `revision-keys.json` and
   `data/revisions/<list>/<item>/<rev>.json` (the existing identity test gains the files).

Ideas beyond these go to the program's deferred-tests log.

## 10. Open questions for the owner

- **Q1. Builds: variants of one board revision, or their own part numbers?** Today `CPL Basic`
  and `CPL Full` share `PCA-00101` and differ only by `build`. *Recommendation:* variants of one
  revision (this spec), with an optional per-variant part number later if a CM or customer needs
  one.
- **Q2. Correcting a released board revision** (pads added to Rev6 on 2026-11-15 would no longer be
  an in-place edit). *Recommendation:* a correction is a new hub revision labelled with the source
  label plus a counter (`Rev6.1`), designs stay on `Rev6` until adopted; boards still in
  development stay editable in the working copy.
- **Q3. Which migrated board revisions count as released?** *Recommendation:* every revision with
  any record not marked `development` (step 5 of §4.4), released by "migration" with its source
  label; Rev7 boards stay unreleased working copies.
- **Q4. Lifecycle mapping of `legacy`.** *Recommendation:* item-level Superseded (buildable while
  stock lasts); a board revision whose records were all `legacy` is simply an older released
  revision (derived superseded), not a separate state.
- **Q5. Should custom item types be usable inside cable designs** (placing a label or a bracket on
  the canvas)? *Recommendation:* not now: they go in generic assemblies and kits; designs keep
  their five instance lists.
