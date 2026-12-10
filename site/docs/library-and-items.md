---
title: Library and item procedures
summary: Add and number a library part, define your own item types, and find anything again.
---

# Library and item procedures

The **Library** in the left rail holds every part and item the hub knows: **Connectors**, **Components**, **Wire stocks**, **Boards**, **Shells & hardware**, **Kits** and **Items** (assemblies and your own types). Terms used here are defined in [Concepts](../concepts/); the glossary (press `?`) has the rest.

## Add a library part {#add-a-library-part}

Record a connector, a component, a wire stock or a piece of hardware so designs, kits and assemblies can use it, and give it a part number.

**When to use it.** A design needs a part the library does not have yet, or a part arrived that the shop now stocks.

**Steps**

1. Open **Library** and the tab for the kind: **Connectors**, **Components**, **Wire stocks** or **Shells & hardware**.
2. Choose **+ New connector**, **+ New component**, **+ New wire stock** or **+ New part** (hardware). The form opens beside the list.
3. Fill what the part is:
   - **Connector**: under **1 · Body** pick the physical body (or **+ New body**), under **2 · Pinout** pick or make what each position carries, then under **3 · Connector** its **Name**, **Part number** and **Construction**. A connector with the same body and pinout as an existing one is flagged as a duplicate; **Add duplicate anyway** overrides it.
   - **Component**: **Name**, **Kind**, **Value**, the terminals, optional cost, mass and sourcing.
   - **Wire stock**: **Name**, **Part number**, the cores (**New part…**), shield, drain and jacket. The builder lists what is still missing (**Give the stock a name.**, **Add at least one core.**).
   - **Hardware**: **Name**, **Kind** (Shell / housing, Fastener, Strain-relief boot, Crimp contact, Wire / cavity seal, Cavity plug, Crimp tool / applicator, Other), optional **Revision**.
4. Number it: press **Suggest** beside **Part number** (every kind's form has it, New connector and the wire stock builder included). The panel shows the proposal, the rule it followed and existing numbers that may already be this part; choose **Use** to fill it. You may also type any number.
5. Choose **Add this connector**, **Add this component**, **Create stock** or **Add this part**. The record page opens.
6. To start its revision history, open the **Revisions** tab and choose **Save a revision…** (see [Release a design](../revisions-and-releases/#create-save-and-release-a-design); a library record works the same way).

**What the system checks**

- A number already on another record is shown under the field (*already on … — saving will be refused*) and the save is refused.
- The numbering scheme reports a number that does not fit it; the save still works (the Part numbers page lists it).
- A suggestion marked **fallback** means the scheme has no pattern for this kind: it is only the next free number with the kind's prefix.
- Owners and editors add parts; viewers read. A pack's record is read-only: **Fork to edit** copies it under your own id.

**What happens to other records.** Nothing else changes. The part starts as **Draft** (lifecycle) with no saved revision; move it to **Released** from its lifecycle chip when it is approved for use. Designs may place a Draft part; releasing a design version that uses one asks you to acknowledge it. Records with no stored lifecycle (saved before 0.9.0) and records that come in through packs, imports, CSV or the API read **Released**. It appears in pickers, search and Quick open at once, and the change is a line in **History**.

**Related.** [Concepts: part numbers](../concepts/#part-numbers-makers-and-customer-numbers), [Part numbers reference](../reference/part-numbers/), [Choose the numbering scheme](../revisions-and-releases/#choose-the-revision-label-and-numbering-schemes).

## Define a custom item type {#define-a-custom-item-type}

Add a kind of item the built-in types do not cover (a bracket, a label, packaging, a document, a firmware release) and create a record of it.

**When to use it.** The shop numbers and tracks something that is not a connector, component, stock, board, hardware or kit, or wants an assembly-like parent of its own.

**Steps**

1. As an owner, open **Settings › Item types** and choose **New item type**.
2. Fill **Name** (and **Plural** if the default is wrong). In **Numbered as** pick **Not numbered**, a built-in kind (for example `mechanical-other`), or the type's own id (`bracket (its own)`).
3. Tick **Has lines** if its records list what they are made of, as an assembly does. Set **File role** (the role a newly attached file gets: `drawing`, `datasheet`, `firmware`). Untick any **Lifecycle** state the type should not use.
4. **Add attribute** for each typed field: a name, a **Kind** (**Text**, **Number**, **Quantity** with a dimension and the unit shown first, **Yes / no**, **Choice** with options, **Date**, **Item**), **Required** and a tooltip. Order them with the arrows.
5. Choose **Save type**. It is listed under **Your types** with its record count.
6. If it is numbered as its own kind, give that kind a prefix: **Settings › Part numbering** › **Advanced scheme JSON**, add `"bracket": "BRK"` to `prefixes` (the prefix scheme) or list the kind on a choice value (a declarative scheme), **Check**, then **Save scheme**.
7. Open **Library › Items**, choose **+ New item**, pick the **Type**, fill **Name**, press **Suggest** for the part number, fill the attributes and choose **Add this item**.

**What the system checks**

- Only owners create, change, reset or remove types. A custom type can be removed only while no record is of it; a built-in type's name, attributes and lifecycle can be changed and **Reset**.
- Changing a type never rewrites records. A value that no longer fits (a removed choice, a unit of another dimension, a missing required value) is a warning on the record; saving always works.
- Without a prefix for its kind, Suggest answers *No suggestion: the scheme has no class for this kind.*

**What happens to other records.** The new item starts as **Draft**; its lifecycle menu moves it on. It can save revisions, carry files (**Files** tab), makers and other numbers, and be a line of a kit or an assembly. Custom items are not placed in cable designs. The **Items** list gets a filter chip per attribute (a value checklist, or a from/to range in the attribute's unit).

**Related.** [Item types reference](../reference/item-types/), [Build an assembly](../structure-and-products/#build-an-assembly).

## Find things {#find-things}

Find an item, a change, who changed something and where it is used.

**When to use it.** Any time you know a name, a number or a fragment of one, or need to know what depends on a part before you change it.

**Steps**

1. **Quick open**: press **Ctrl K** (or **Search** in the top bar) and type a name, a part number, a maker's number, a customer number, an alias or a tag. Results are grouped (designs, library, projects, notes, docs, actions); **Enter** opens, **Ctrl Enter** opens in a new tab. Type `>` first for commands only.
2. **Lists**: every Library tab, **Designs**, **Products**, **Projects**, **History** and **Changes** has a search box and filter chips (for example **Family**, **Kind**, **Type**, and one chip per attribute on **Items**). **Columns** chooses the columns.
3. **Where used**: open the record's **Where used** tab. It lists the designs that place the item, the kits that contain it and the assemblies whose lines name it, with the revisions that froze it. The **Revisions** tab says per revision which design versions were built with it.
4. **History and who changed this**: the record's **History** tab lists every change with who and when. **History** in the rail lists every change set of the hub, filtered by **Who**, **When** (presets or a date range) and **Kind**; a row shows what changed, and a record can be restored from it.
5. **Changes**: **History › Changes** lists change orders and deviations, filtered by **Kind** and **Status**; a record's **History** tab shows those about it.

**What the system checks.** Viewers see everything except owner-only settings. Search by maker, customer number or attribute needs a Postgres hub; the file backend searches names and numbers.

**What happens to other records.** Nothing: finding never changes data.

**Related.** [Compare two revisions](../revisions-and-releases/#compare-two-revisions), [Concepts: structure and where used](../concepts/#structure-units-and-where-used), [Structure reference](../reference/structure/).
