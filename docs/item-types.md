# Item types and generic items

WireHub's built-in records (connectors, stock, boards, hardware, kits, designs …) are item types
with their own editors. A hub can add its **own item types** — a bracket, a label, packaging, a
document, a firmware release — without code, and keep their records in the Library beside the
built-in ones. Design: `specs/item-backbone.md` §3, §6.1–6.2, §7.

## Defining a type (Settings › Item types, owner)

| Field | |
| --- | --- |
| Name, plural | what lists and forms call it |
| Numbered as | the part-number kind Suggest numbers it as: a built-in kind (`mechanical-other` → `MEC-…` in the default scheme) or the type's own id, which the scheme numbers once Settings › Part numbering gives it a prefix (`"prefixes": { "bracket": "BRK" }`); "Not numbered" leaves the part number free text |
| File role | the role a newly attached file gets (`drawing`, `datasheet`, `firmware`) |
| Has lines | its records list what they are made of, as an assembly does (below) |
| Lifecycle | the states its records may be in (all four by default) |
| Attributes | typed fields: **Text**, **Number**, **Quantity** (a dimension — length, mass, volume, area, current, voltage, resistance, capacitance, temperature, time — and the unit shown first), **Yes / no**, **Choice** (options), **Date**, **Item** (a reference to another custom item, optionally of one type); each may be required and carry a tooltip |

A built-in type can be renamed and given attributes and allowed states too; **Reset** drops the
hub's changes. A custom type can be removed only while no record is of it.

Changing a type never rewrites records. A value that no longer fits (a unit of another dimension,
a choice that was removed), a required value that is missing, a value the type no longer declares
or a record of an unknown type is a **warning** on the record — saving always works.

A fresh hub starts with two types it may edit or delete: **Document** (document type, issuing
body; files are drawings) and **Firmware** (target, version; files are firmware images). Hubs set
up before keep their types list empty until an owner adds one.

## Records (Library › Items)

One list for every custom type, with a Type filter, a Lifecycle column and the attribute columns
of the types listed. **New item** (also "New item: <type>" in the command palette) opens the
generic editor in the shared record page: name, type, part number (Suggest asks the numbering
scheme), the type's attributes, reference. A new item starts as **Draft**; the lifecycle menu on
the record head moves it on. **Files** attaches a file (PDF, image, ZIP or any binary up to the
attachment limit; photos are stored without their metadata) and removes one; the stored file
stays. An item saves revisions and is released on its **Revisions** tab like any library record
(`docs/revisions.md`), and has the **Makers** and **Other numbers** panels. A kit may ship an item
(kit line kind **Item**): the kit's Structure tab lists it by name and part number, and the item's
Where used tab lists the kit.

Custom items are not placed in cable designs: they go in kits and in assemblies.

The list's toolbar has a filter chip for every attribute of the type listed (pick one type with the
Type chip): a checklist of the values a text, choice, date, yes/no or item attribute holds, and a
from/to range for a number or quantity, in the attribute's shown unit (a quantity typed in another
unit is compared converted).

## Assemblies

**Assembly** is a built-in type kept in `items.json` (`structure: 'authored'`, numbered as
`assembly`): a parent whose lines a person writes — "a box with a cable, a board, a label and a
manual". A custom type with **Has lines** gets the same. The Definition tab has a **Lines** table:
one dense row per line (the child by name and part number, quantity, unit, reference designators,
alternates, note), and an add box that searches every item the way Quick open does (a cable or
sub-assembly design, a board, a kit, stock, a custom item, another assembly). Enter adds the line
and puts the caret in its quantity; Alt+Up / Alt+Down move the focused line. A line is a
`StructureLine` (`docs/structure.md`) with a host-assigned key (`l1`, `l2` …) stored on the record
as `structure`.

- **Revisions and release** run on the revision engine like any item. Saving a revision freezes its
  lines with every child pinned to the revision it uses: a line that names none takes the child's
  newest released revision, else its newest saved one (`ItemRevisionFile.structure`). A released
  assembly therefore never changes when a child does. A release is refused while a line's child
  keeps revisions but has none saved (it would follow a working copy); the refusal names the
  children (`acknowledge: true` releases it anyway, over the API). A revision whose lines would pin
  newer children can be saved even when the record itself did not change.
- **Structure** tab: the indented BOM (children's own structure below them, at the pinned
  revision), CSV, **BOM** (the printable bill of materials: `GET /api/structure/:type/:id/bom?rev=`,
  the BOM sheet's renderer, deterministic; `format=md` for markdown), the **Roll-up** (cost and
  mass for one, from each child's own: a library record's price at the line quantity and its
  recorded mass, a design's BOM cost and derived mass at the pinned version, a nested assembly's
  roll-up; lines without a figure are counted, never zero; prices in another currency are left
  out), and **Compare** of two revisions or a revision and the working copy (the working copy is
  read pinned as its next save would pin it, so only real changes show: added, removed, quantity,
  a child moved to another revision, designators, alternates).
- **Where used**: every record's Where used tab lists the assemblies whose lines name it, with the
  quantity and the assembly revisions that froze it; the Library's Used count includes them.
- A **product variant** may name an assembly instead of a design (Products › Edit product…,
  Design picker; `ProductVariant.assembly`).

## Storage

| | Files (packs, import, export, git mirror) | Postgres |
| --- | --- | --- |
| Types | `data/item-types.json` (one row per hub type or built-in overlay) | entity kind `item-type` |
| Items | `data/items.json` (each record names its `type`) | entity kind `item`, `entity.item_type` kept by a trigger (migration 0039) |

A record is the envelope (`id`, `label`, `type`, `partNumber`, `lifecycle`, `files`, `src` …) plus
`attributes` keyed by attribute key; a quantity is stored as typed, `{ "value": 2.5, "unit": "mm" }`.
Packs ship both files as record files (merged by id). Migration 0039 also lets inventory rows name
`items` and `kits` (stock of custom items is not wired up yet).

## API

| Route | |
| --- | --- |
| `GET /api/item-types` | every type (built-ins overlaid, then the hub's) with `own`, `records`, `etag`; the attribute kinds, units and numbering kinds |
| `POST /api/item-types` `{ type }` · `PUT /api/item-types/:id` · `DELETE /api/item-types/:id` | owner; `If-Match` with the row's `etag` on PUT and DELETE |
| `GET /api/items?type=&lifecycle=&q=&attr.<key>=…&sort=&limit=&cursor=` | summaries of every item of every type (`itemSummary`), filtered, sorted, paged by `cursor`. `attr.<key>=red,blue` (any of; an item by `type/id` or `id`), `attr.<key>=10..20` or `10mm..2cm` (a range, either side open; a bare number reads in the attribute's shown unit); several `attr.` filters all apply. `sort=label`, `partNumber`, `type`, `lifecycle` or `attr.<key>`, `-` for descending; a record without the value sorts last |
| `POST /api/items/:type` · `GET/PUT/DELETE /api/items/:type/:id` | the record; a built-in type forwards to `/api/definitions/:kind/…` or `/api/designs/…`, which remain; a custom type's records are definition kind `items` |
| `PUT /api/items/:type/:id/lifecycle` `{ state, supersededBy? }` | `If-Match`; forward-only moves as on every save |
| `POST /api/items/:type/:id/files` `{ name, data, label?, role? }` · `DELETE …/files/:asset` | attach (base64) or detach a file; `If-Match` |
| `POST /api/item-files` `{ name, data, role? }` | store a file for a form that saves the record itself |

### The attribute index (Postgres)

`studio.item_attr` (migration 0042) holds one row per attribute of every record: text and/or a
number, a quantity in its dimension's SI base unit (`attributeIndexEntries`, `@wirehub/model`
`attribute-index.ts`). The commit rewrites the rows of every record it writes;
`studio.item_attr_state` names the catalog version they are current at, the first start after the
migration (or an import) builds them all, and until then — and on the file backend, and in a batch
that has staged changes — the filter reads the records with the same function. Records saved before
the migration need nothing: their rows are built from their stored `attributes`.

Assembly routes (`docs/structure.md`): `GET /api/structure/:type/:id[/compare|/where-used|/rollup|/bom]`.
