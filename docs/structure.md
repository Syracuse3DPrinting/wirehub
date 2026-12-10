# Structure, the indented BOM and compare

What an item is made of, as one kind of line for every item type (`packages/model/src/structure.ts`,
`specs/item-backbone.md` §5).

## The structure line

| Field | |
| --- | --- |
| `key` | stable in the parent: a design's fold key (`connector|de9-male|source plug`) |
| `child` | the item: `{ type, id, rev?, variant? }`; a placed design names the version it pins |
| `qty`, `uom` | the quantity in a unit: `ea`, `set`, `mm`, `m`, `g`, `kg`, `ml`, `l`, `cm2` |
| `refs` | reference designators / instance names (`j1`, `w2`, `j2:1` for a cavity) |
| `alternates`, `find`, `note` | in preference order; a find number; a short note |
| `within` | delivered inside the parent's line with this key: not bought on its own |

Who emits lines:

- **designs** — the fold the BOM prints (`foldParts`): connectors by definition and role, stock
  by definition, role and cut (a length in metres), contacts, seals and plugs per cavity,
  components by location, hardware, boards, board connectors fitted separately, placed designs.
  A supplied end's contents and a connector that is a board's own are `within` lines.
- **kits** — their contents; **boards** — the connectors they arrive with fitted;
  **device profiles** — their adapter board.
- **assemblies** (and custom types with lines) — the lines a person wrote (`docs/item-types.md`,
  Assemblies), each child pinned to a revision: a saved revision as it froze them, the working
  copy as its next save would pin them.

Quantities convert within a dimension (`convertQty(1830, 'mm', 'm')` = 1.83), never across one.
The printed BOM still counts pieces with the length beside it (`BomLine.unit` is `ea`), so a
released document renders the same bytes.

## Storage and where used (Postgres)

`studio.structure_line` (migration 0041) is derived, never edited. The commit rewrites the lines of
every parent it writes and of every design that reaches a written record through the reference
edges; a saved design version's lines are written once, against its frozen library
(`parent_rev` = the version; the working copy is `-1`). `studio.structure_state` names the catalog
version the lines are current at; the first start after the migration builds them all, and a reader
that finds them behind answers from the model. **Where used** (`GET /api/definitions/:kind/:id/usage`)
reads the designs from the lines (a body or pinout through the connectors on it and the boards they
are soldered to), so it no longer reads every design; the answer is the model's
(`pnpm --filter studio pg:gate` checks `structure-vs-usage`). The file backend asks the model.

## API

| Route | |
| --- | --- |
| `GET /api/structure/:type/:id?rev=&levels=1\|all&format=csv` | the indented BOM: rows `{ level, path, parent, line, extended, cycle?, name }` |
| `GET /api/structure/:type/:id/compare?a=<rev\|working>&b=<rev\|working>&format=csv` | per child: `added`, `removed` or `changed` (quantity in the old line's unit, pinned revision with `revisionLabels`, designators added/removed, alternates) |
| `GET /api/structure/:type/:id/where-used` | `{ assemblies }`: the assemblies whose lines name the item, the quantity, the revision the line pins and the assembly revisions that froze it |
| `GET /api/structure/:type/:id/rollup?rev=` | an assembly's cost and mass for one (`rollUpStructure`): `cost`, `currency`, `g`, `massBound`, and the lines `unpriced`, `foreign`, `unweighed` |
| `GET /api/structure/:type/:id/bom?rev=&format=md` | an assembly's BOM document (HTML, or markdown) |

`:type` is `cable`, `subassembly`, `kit`, `pcba`, `assembly` or a custom type with lines. A design compares its saved versions; a kit or a
board compares its saved revisions (their snapshots, `docs/revisions.md`), each side a revision
number or `working`. Rows name items by label and part number (`name`); the ids stay in `child`.

## In the app

- A design's **Structure** view (top bar): the indented BOM (All levels / One level, CSV) and
  Compare (a saved version or the working copy on each side, CSV).
- A kit's or board's **Structure** tab on its record page, with Compare once it has a saved revision.
- An assembly's **Structure** tab adds the Roll-up and the BOM document; every record's Where used
  tab lists the assemblies that use it.

Postgres keeps an assembly's working-copy lines in `structure_line` too (entity kind `item`; a
child of a custom type is entity kind `item`). Revision rows are not projected: an assembly's saved
lines are read from its revision (`ItemRevisionFile.structure`).
