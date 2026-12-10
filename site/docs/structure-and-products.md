---
title: Assembly and product procedures
summary: Build an assembly from items, designs and boards, release it, and sell it as a product variant in the lineup.
---

# Assembly and product procedures

An **assembly** is an item whose lines a person writes: a box with a cable, a board, a bracket and a manual. A **product** is a family of variants that are sold, each documented by a design or an assembly. Terms: [Concepts](../concepts/#structure-units-and-where-used).

## Build an assembly {#build-an-assembly}

Write what a delivered unit is made of, release it, and point a product variant at it.

**When to use it.** What the shop ships is more than one cable: a kit in a box, a cable with a bracket and a label, a board with its firmware and manual.

**Steps**

1. Open **Library › Items**, choose **+ New item** and pick the **Item type** **Assembly** (or a custom type with **Has lines**). Fill **Name** and **Part number** (**Suggest**).
2. Under **Lines**, type in **Add a line: name or part number…**: it searches every item the way Quick open does (a cable or sub-assembly design, a board, a kit, stock, a component, hardware, a custom item, another assembly). **Enter** adds the line and puts the caret in its quantity.
3. Per line set **Qty**, **Unit** (`ea`, `set`, `mm`, `m`, `g`, `kg`, `ml`, `l`, `cm²`), **Refs** (designators or instance names), **Alt** (alternates in preference order) and **Note**. **Alt+Up** / **Alt+Down** move the focused line.
4. Choose **Add this item** (later edits: **Edit** and **Save**). The record page opens, in **Draft**.
5. Check it on the **Structure** tab: the indented BOM with each child's own structure below it (**Levels**: **All levels** / **One level**), **CSV**, **BOM** (the printable bill of materials) and, under the table, the **Roll-up** (cost and mass for one; lines without a price or a mass are counted, never taken as zero).
6. Save the children's revisions first where they have none (a custom item or a part never saved as a revision). Then on the assembly's **Revisions** tab choose **Save a revision…**, optionally a note, and **Save revision**: each line is pinned to the child revision it uses (the line's own revision, else the child's newest released one, else its newest saved one).
7. Choose **Release…** on that revision (**Submit…** when release approvals are on), or put it on a change order. Move its lifecycle to **Released** from the head chip.
8. Point a product variant at it: **Products**, open the family, **Edit product…**, and in the variant's **Design** pick the entry marked *(assembly)*. Save.

**What the system checks**

- Release is refused while a line follows a working copy: *… has a line following a working copy: <item>. Save a revision of each, then save this one again so its lines pin them.*
- A revision can be saved when only the pins would change, even if the assembly itself did not.
- A cycle (an assembly inside itself) is shown, never followed.
- Owners and editors write; viewers read.

**What happens to other records.** A released assembly never changes when a child does: its lines stay pinned. Each child's **Where used** lists the assembly with its quantity and the assembly revisions that froze it. The lineup shows the assembly's released revision for that variant.

**Related.** [Item types reference: assemblies](../reference/item-types/#assemblies), [Compare two revisions](../revisions-and-releases/#compare-two-revisions), [Run a change order](../change-control/#run-a-change-order).

## Product families and variants {#product-families-and-variants}

Group the builds the shop sells into families, number them, and read the lineup.

**When to use it.** The same cable is sold in several lengths, colours or options, or the shop needs one table of everything it sells.

**Steps**

1. Open **Products** in the rail and choose **New product…**. Fill **Product name**, **Product number** (one number, or a family pattern such as `CBL-00090-XX` whose `X`s the variants fill), **Description**, **Also known as** (old numbers, other names), **Tags** and **Lifecycle**.
2. Under **Options** add the axes builds differ on besides length (**Add option**, then **Add value**), for example Colour: Black, Red.
3. Add variants: **Add variant** in the form, or later on the family's page **Add a variant…**: pick the **Design**, a **Variant name**, a **Number** (**Suggest** asks the scheme for the next variant of the family's number), **Length, mm** (the design's trunk length otherwise) and its option values. Save.
4. A variant documented by an assembly is set in **Edit product…** (its Design list includes assemblies, marked *(assembly)*); **Add a variant…** offers designs only.
5. **Merge other products into this one** moves families sold separately into one (their names and numbers become aliases); **Split variants off into a new product** does the reverse.
6. The **Lineup** tab lists every variant of every family: number, design, lifecycle, route, length, options, the **Released** revision and the cost. **Include retired** adds obsolete variants. JSON and CSV downloads are there; the CSV's `item_type` (`design` or `assembly`) and `item` columns say what builds each variant.

**What the system checks**

- A save is refused only for ambiguous ids. Everything else is saved and shown as a problem on the family: a variant naming a missing design, an option the family does not declare, a number outside the family's pattern, a number the scheme objects to, two variants that are the same build, and a sold variant whose design has no released revision.
- Product and variant numbers count as taken for every suggestion; a number used twice is listed on the Part numbers page.

**What happens to other records.** Designs are not changed; the Designs list and the design's header show its families. The cost of a variant is that of its released revision (a design without one is costed from its working copy and shown faint). Every change raises the `product.changed` webhook event.

**Related.** [Products reference](../reference/products/), [Build an assembly](#build-an-assembly).
