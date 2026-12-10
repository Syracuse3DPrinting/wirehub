---
title: Concepts
summary: Items, the record page, lifecycle, revisions and releases, structure, part numbers, change control, and the cable designs at the heart of it.
---

# Concepts

WireHub is an engineering record for a small hardware shop: every part, cable, board and assembly the shop makes or buys is an **item** with a number, a lifecycle and a history of revisions, and a release is always a deliberate step. Cables are the best-supported kind of item. The step-by-step procedures are on the pages linked from each section.

## Items and item types

An **item** is one thing the shop numbers and keeps a record of: a connector, a resistor, a reel of cable, a board, a bracket, a cable design, a boxed kit. Every item has the same envelope: a name, a part number, a lifecycle state, its revisions, files, makers and other numbers.

An **item type** says what kind of item it is and which fields it records. The built-in types each have their own editor:

| Type | Where | What it is |
| --- | --- | --- |
| Connector, Component, Stock, Board, Hardware, Kit | Library tabs (Connectors, Components, Wire stocks, Boards, Shells & hardware, Kits) | parts placed in designs or shipped in kits |
| Body, Pinout | inside a connector | the physical shell and what each position carries |
| Cable, Sub-assembly | Designs | a design: an assembly drawn on the canvas, with derived nets, BOM and documents |
| Assembly | Library › Items | a parent whose lines a person writes: a box with a cable, a bracket and a manual |
| Product | Products | a family of variants that are sold |

A hub can add **its own item types** (a bracket, a label, packaging, a document, a firmware release) under **Settings › Item types**, with typed attributes, numbering and an allowed set of lifecycle states. Their records live in **Library › Items**. A fresh hub starts with two you may edit or delete: **Document** and **Firmware**. See [Define a custom item type](../library-and-items/#define-a-custom-item-type).

## The record page

Every library item opens on the same page. The head shows the part number, the name, the **lifecycle chip** (a menu, when you may change it), the revision picker (**Working**, or a revision's label) and the actions **Edit**, **Duplicate** (or **New variant** on a connector) and **Compare with…**. Below are fixed tabs, always in this order; a tab with nothing to show for a type is left out:

| Tab | What it holds |
| --- | --- |
| Overview | the key facts, the 3D view, **Makers**, **Other numbers**, notes, the reference |
| Definition | the editor for the type's own fields |
| Where used | the designs, kits and assemblies that use the item (its count is shown on the tab) |
| Structure | what the item is made of: kits, boards and assemblies |
| Revisions | the saved revisions, **Save a revision…**, **Release…**, **Mark target**, **Compare with now** |
| Files | attached files (custom items and assemblies) |
| Stock | lots on hand (parts kept in inventory) |
| History | every saved change with who made it, and the **Changes** section (change orders and deviations) |

A design is the exception: it opens in the canvas, and its versions and changes live in the **Versions and changes** drawer, opened from the revision chip in the top bar.

## Lifecycle

Every item is in one **lifecycle** state, set by a person from the lifecycle chip (a design's is on the inspector's **Notes** tab). A save never changes it.

| State | Means |
| --- | --- |
| Draft | in development, not for production yet |
| Released | current, for production |
| Superseded | replaced, still built while stock lasts |
| Obsolete | not to be used, kept for reference |

States move forward only: Draft → Released → Superseded → Obsolete, skipping is allowed. Only an owner can bring a Superseded or Obsolete item back to Released. Owners and editors move items forward; viewers cannot. The server refuses a backward move from anyone else (`lifecycle-backward`).

The item's lifecycle is not the same thing as a revision's state. *Rev 3 is superseded* means a later revision of the same item was released. *The item is superseded* means another item replaces it.

Every item a person creates in the app (a connector, a component, stock, hardware, a board, a kit, a custom item or an assembly) starts as **Draft**. A record with no stored lifecycle (saved before 0.9.0, or brought in by a pack, an import or the API) reads **Released**.

## Revisions, saves and releases

A **revision** is a saved, locked copy of an item with a note, who saved it and when. A design calls its revisions **versions**; a library record calls them revisions. Both work the same way:

- The **working copy** is what you edit. **Save** (Ctrl S) keeps your edits in the working copy; it does not make a revision.
- **Save version** (a design, in the Versions and changes drawer) or **Save a revision…** (a library record, on its Revisions tab) freezes the working copy as the next revision. Nothing changed since the last one: the save is refused.
- **Mark target** names a saved revision a **working target**: the state a sample batch was made from, before the next release.
- **Release…** makes a saved revision the released one. Release is always its own step, also when nothing else is configured. With release approvals on, approving a revision releases it instead (see [Approvals](../change-control/#approvals)).
- Releasing a revision makes every earlier released revision of the same item **superseded**.

The integer behind each revision is its storage key and appears in links (`?rev=3`); on screen a revision has a **label**.

### How labels are derived

Labels come from the hub's **revision label scheme** (Settings › Engineering › Revision labels). They are computed from the item's list of revisions, so the same list always reads the same:

| Saved revisions in order | Rev N (default) | Semver |
| --- | --- | --- |
| released | `Rev 1` | `1.0.0` |
| plain save | `Rev 2-dev.1` | `1.1.0-dev.1` |
| marked as a working target | `Rev 2-PT1` | `1.1.0-PT1` |
| plain save after it | `Rev 2-PT1.1` | `1.1.0-PT1.1` |
| marked as a working target | `Rev 2-PT2` | `1.1.0-PT2` |
| released | `Rev 2` | `1.1.0` (a release raises major, minor or patch) |

- Before the first release, saves read `Rev 1-dev.1`, `Rev 1-dev.2`, and a target `Rev 1-PT1`.
- A revision keeps the label it was released under. When the scheme changes later, released labels stay; unreleased ones are relabelled.
- When a revision is released, its label becomes the release label: `Rev 2-PT1`, released, reads `Rev 2` from then on.
- A revision that came from outside (a board's `Rev6`, a vendor's `Rev B`) keeps that **source label**, and what follows counts on from it in its spelling (`Rev7`).
- A drawing's own **Revision** field (the REV a vendor sheet carries) is typed by a person and kept on the drawing; saving a version never changes it. The title block's **REV** prints that revision when the drawing has one, and the version's label is printed beside it as *Version* (on the build sheet and BOM header too). A drawing without its own revision prints the version's label in REV (the working copy prints `—`). Versions released before 0.9.0 keep printing their label in REV.

### What released guarantees

- **A released revision never changes.** No edit, unlock or API call alters it; the database refuses it. A change is a new revision.
- **Its inputs are frozen.** A design version keeps a copy of every library record it used (the **Inputs** button on the version page), so a later library change does not alter what was released. An assembly revision pins each line to the child revision it used.
- **Its documents are reproducible.** The version's **Package** and the document manifest list every document with the SHA-256 of its bytes and one package hash, so a receiver can tell whether anything changed. Printed sheets of a released version say `RELEASED` with who released it and when; a saved, unreleased version prints `SAVED VERSION`; the working copy prints `UNRELEASED`.
- **It stays retrievable.** Revisions are never deleted; superseded and obsolete ones remain readable, comparable and printable.

## Structure, units and where used

**Structure** is what an item is made of, as one kind of line for every type: a child item, a quantity in a unit, reference designators, alternates and a note.

- A design's structure is derived from the canvas (the BOM fold): connectors, stock cut to length (in metres), contacts, components, boards, placed sub-assemblies.
- A kit lists its contents; a board lists the connectors it arrives with; an assembly lists the lines a person wrote.
- Units are `ea`, `set`, `mm`, `m`, `g`, `kg`, `ml`, `l` and `cm²`. A quantity converts within its dimension (1830 mm = 1.83 m), never across.

The **Structure** tab (or a design's **Structure** view) shows the indented BOM, **All levels** or **One level**, as CSV too. **Where used** answers the other way: every design, kit and assembly that uses an item, and which of their revisions froze it. See [Compare two revisions](../revisions-and-releases/#compare-two-revisions) and [Build an assembly](../structure-and-products/#build-an-assembly).

## Part numbers, makers and customer numbers

A shop's numbering is a convention, so WireHub treats it as data. A **numbering scheme** recognises a number, checks it, and proposes the next free one when you press **Suggest** beside a part-number field. The built-in scheme uses a prefix per kind and a counter (`CON-00001`); a declarative scheme can combine fields, ranges and a variant suffix (`1C-000012-00`). Saving a revision can give a part the **next variant number** of its own number. See [Part numbers](../reference/part-numbers/) and [Choose the revision label and numbering schemes](../revisions-and-releases/#choose-the-revision-label-and-numbering-schemes).

On any record's Overview:

- **Makers** (approved makers) lists who makes the part and their number, each marked Preferred, Approved, Alternate, Not for new use or Obsolete. It is not revision-controlled: it can change without a new revision.
- **Other numbers** lists customer part numbers: the customer, their number and their revision. A customer's number may belong to one item only.

Search finds items by any of these numbers.

## Change control

A **change order** collects the revisions that change together, with a reason, named reviewers and what happens to stock, and releases them all at once. A **deviation** permits building one released revision differently for a limited quantity, batches, serials or time. Both live under **History › Changes**. A hub may require a change order for every release. See [Change control](../change-control/).

## Home and the inbox

**Home** is a worklist, not a dashboard. Its groups appear only when they have rows:

- **Waiting for you**: change orders and deviations to review, and revisions submitted for release approval that you may approve.
- **Your open changes**: change orders and deviations you started that are not finished.
- **Designs with errors**, **Not saved as a version** (a design's working copy changed since its last version), **Saved, not released** (a design's newest version is saved but the release step is left).
- **First steps**, **Part numbers**, **Board setup**, **Short for open builds**, **Failed jobs** and **Changed by others**.

My account › **Notifications** can also send the inbox items to you by email or to a personal webhook.

## Designs

A design is the canonical definition of one cable assembly, stored as JSON: connectors placed with a pinout, wire segments, and the joints that tie conductors to pins. Nothing else is stored by hand. Nets, traces, the BOM, the build sheet, the continuity spec and the schematic are all computed from it, and the same design always produces byte-identical output. See [First design](../first-design/).

## The library

The library holds the parts a design is built from. Each kind is a tab: connectors, components, wire stocks, boards (PCBAs), shells and hardware, kits, and **Items** for assemblies and your own types.

- A **connector** is a physical body (DE-9 male, XLR3 female) composed with a pinout (RS-232, balanced audio), so one body serves many pinouts.
- A **wire stock** is a tree: cables hold pairs, coax and cores, which hold conductors, shields and insulation. Drains, bonded screens, pigtails and breakouts are modelled as built.
- A **board** is a black box with declared internal continuity, so a trace can run through it without modelling its electronics. Its revisions and builds can be grouped into one item ([Board revisions](../revisions-and-releases/#board-revisions)).

Records carry a source, so every value can be traced to where it came from. See [Add a library part](../library-and-items/#add-a-library-part).

## Packs and modules

A fresh hub has a small, generic starter catalog. Two mechanisms add more.

A **catalog pack** is a signed, versioned bundle of library records (connectors, stocks, parts, example designs) from the **catalog store**. Install, update or disable packs from the Library; a pack's records are read-only until you fork one to edit it. See [Catalog store](../reference/catalog-store/), and [Store hosting](../reference/store-hosting/) to publish your own.

A **module** adds behaviour: a domain vocabulary (video, audio, fieldbus), importers, rules or numbering that data cannot express. Some ship with the app; an owner can install more from a store or by signed upload, and the hub loads them without a rebuild. See [Modules](../reference/modules/).

Most customisation is configuration, not code: item types, part-number schemes, validation rules and webhooks are all set in the app.

## The resolver

The resolver, the **Find a design** page, takes two devices and the ports to join, and lists every way to connect them, ranked, with reasons, hazards and missing pieces. Choosing one derives a design, and the design remembers its recipe so a later library change can re-derive it. See [Resolver](../reference/resolver/).

## Products and rules

A **product** is a family of builds that differ in length, colour or an option, each documented by a design (or an assembly) with its own number; the **lineup** lists every variant ([Product families and variants](../structure-and-products/#product-families-and-variants)). **Validation rules** are checks written as data that run alongside the built-in ones ([Validation rules](../reference/validation-rules/)).
