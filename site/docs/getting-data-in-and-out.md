---
title: Getting data in and out
summary: Import a library from CSV or XLSX, move designs through WireViz, publish from CAD, and manage catalog packs and built-in modules.
---

# Getting data in and out

Every import goes through a review: nothing is written to the library until you choose **Publish**, and one publish is one change set you can find and restore in **History**.

## Import and export data {#import-and-export-data}

Bring parts or a harness in from files, send a design out, or let a CAD tool publish its reviewed output.

**When to use it.** Moving a parts list from a spreadsheet, exchanging a harness with a WireViz user, or connecting a CAD project.

**Steps: a library from CSV or XLSX**

1. In the **Library** choose **Import › Bulk CSV…** and pick a `.csv`, or the first sheet of an `.xlsx`. The dialog *Bulk import from <file>* opens. **These rows are** names the kind (connectors, wire stocks, components, mechanicals, boards, kits), read from a `type` column or the headers; you can change it. **Templates:** gives each kind's template with a worked example row.
2. **Map columns.** Each **Field** has a drop-down under **Column in your file**, pre-filled by header name, and a box **Or the same value for every row** (a currency, say). Fields marked `*` are required. **Reference for rows without one** fills the source of rows that have none.
3. Read the **dry run** under the table: per line, **new**, **already in the library** (left as it is, never overwritten, with the differing fields shown) or **invalid** with every reason. Turn on **Update existing records** to turn the second case into an update that shows each field before and after. **Download mapped file** saves the file as mapped.
4. Choose **Review N new records**. The import runs as a job and its plan opens on the Library page: choose **Publish N records**, or **Close (publish later from Jobs)** and publish it later from **Workshop › Jobs**, **Review…**. Invalid rows are not part of it.

**Steps: a design from a connection list.** **Library › Import › Connections CSV…**: a two-column from/to file, each end written `part.pin`. Map each part to a library connector, pick **Direct pin to pin** or a wire stock, read the dry run, send for review and **Publish**.

**Steps: WireViz.** **Library › Import › From a file…** (when more than one import can read the file, a box *Import <file> as* asks which) takes a WireViz `.yml` or `.yaml` harness and proposes a design and any connector and wire records it needs; **Publish** commits them. For export, open the design's **Documents** tab, **Tools**, **WireViz (YAML)**; `?style=flow` in the API writes the compact style.

**Steps: publish from CAD.** The CAD tool sends the manifest of a saved, reviewed revision to `POST /api/imports/cad` (add `?dryRun=1` to see the answer with nothing written). In the hub a person makes a token for it: **API tokens** in the Account menu, tick **CAD publish**. See [CAD publish](../reference/cad-publish/).

**What the system checks**

- Every record needs a source (`src`). Records that already exist are never overwritten unless update mode is on, and an update is made against the version the import read: if the record moved since, the publish fails and nothing is written.
- WireViz: a connector or cable is matched to the library only by an identity the file names (`pn`, `mpn` or `type` equal to a part number, id, alias or label); otherwise a new record is proposed and marked INFERRED, never forced onto a lookalike. What WireViz can say and the model cannot is listed as `Not carried over:` notes, and a pin or wire that does not exist is skipped, not guessed.
- CAD publish **never releases, deletes or buys anything.** It creates or updates working records (a new board is Draft) and keeps the files. A record that someone is editing, or that an installed pack owns, is refused for that item; the other items still go in. The same revision with the same files again is reported `unchanged`.
- A CAD token reaches only that route and the read routes.

**What happens to other records.** A board update replaces its terminals, links and netlist from the file; the name, part number, status and each kept terminal's role and label stay. The answer lists terminals added and removed and the designs that place the board. A person saves revisions and releases them in the hub as for any other record ([Board revisions](../revisions-and-releases/#board-revisions)). A published record's page says **Published from** the source system and revision.

**Related.** [Catalog packs and modules](#catalog-packs-and-modules), [Native tools and jobs](../workshop/#native-tools-and-jobs). Reference: [Interop and costing](../reference/interop/).

## Catalog packs and modules {#catalog-packs-and-modules}

Add parts and behaviour in bundles, and keep or take over what they brought.

**When to use it.** Starting a hub, adding a domain's parts, or updating them.

**Steps: install and update**

1. Open **Extensions** (left rail), tab **Browse**. Choose **Install…** on a pack (or **Update to…** on an installed one).
2. Read the review (*Install <pack> <version>*) before anything is applied: **What this pack adds** by category with its example designs, the counts added, changed, removed and unchanged, **Changes by category** for an update (use **Show all records** for names and before/after values), conflicts, requirements, affected designs, validation findings, the licence and whether the publisher's signature was verified. A signed code module also needs your explicit consent to its permissions. **Cancel** changes nothing.
3. Choose **Install**. The confirmation offers **View**; later, **Extensions › Installed › Catalog packs** has **View contents** to see the pack's records in the Library.

**Steps: release a pack's records to the hub.** Under **Extensions › Installed › Catalog packs** choose **Release to this hub…** (owners only), read the plan and confirm. Every record keeps its id and content and becomes the hub's own, editable in place. Until then a pack's records are read-only; to change one on its own you fork it in the Library (a local copy with a new id).

**Steps: built-in modules.** **Extensions › Installed › Built-in modules** lists what ships in the image. **Suppliers** (live price lookups), **FX reference rates** and **Standard work** (operation times) can be switched **On** or **Off** by an owner. They do nothing until used: Suppliers makes no request until a provider is enabled under **Enabled providers** and its credentials are **Set**, right there or under **Settings › Module settings**; FX rates fetch only when someone clicks; standard work only reads the table a person fills in.

**What the system checks**

- Installing writes one change set and records the pack. A pack never overwrites the hub's own records of the same id.
- After a release, the pack cannot be updated or disabled any more, and a second release is refused; a pack that carries a code module cannot be released. To receive a newer pack version later, ship it under another pack id.
- Module credentials are write-only: shown as "configured", never again as a value, kept encrypted with the hub's settings key.
- A server environment variable that sets a value wins and shows the field locked.

**What happens to other records.** Installing a pack adds parts to the Library, and its example designs appear under Designs; it does not renumber existing designs. A release raises a `pack.installed` webhook event with action `released`.

**Related.** [Import and export data](#import-and-export-data), [First-run setup](../administration/#first-run-setup). Reference: [Catalog store](../reference/catalog-store/), [Modules](../reference/modules/).
