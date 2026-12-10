---
title: Revision and release procedures
summary: Save, target and release designs and library records, change what is released, board revisions, compare, retire, and the label and numbering schemes.
---

# Revision and release procedures

How a design or a library record moves from a working copy to a released revision, and what happens when it has to change again. The words **working copy**, **revision** (a design's **version**), **working target**, **release** and **lifecycle** are defined in [Concepts](../concepts/#revisions-saves-and-releases).

## Create, save and release a design {#create-save-and-release-a-design}

Make a design, freeze it as a version, mark the version a sample batch is built from, and release it.

**When to use it.** A cable (or sub-assembly) is ready to be built: for a sample (mark a target) or for production (release).

**Steps**

1. Create the design: **Designs › New design** and the wizard, or **Find a design** ([First design](../first-design/)). Edit it on the canvas; **Save** (Ctrl S) keeps your edits in the working copy.
2. Open **Versions and changes**: the revision chip in the top bar (it reads **unreleased** until a version is released, then the released label). The drawer has two tabs, **Versions** and **Changes**.
3. Under **Working copy** type an optional note and choose **Save version**. The version gets the next label (`Rev 1-dev.1` before any release, `Rev 2-dev.1` after `Rev 1`). The working copy now reads *= Rev 1-dev.1*.
4. Open the version read-only: the eye, **Open Rev 1-dev.1 read-only**. The bar under the top bar shows its date, author and note, **Inputs**, **Package**, **Working**, **New version from this**, **Release…**, **Mark target** and **Unlock…**.
5. For a sample batch, choose **Mark target**: the version becomes a working target, labelled `Rev 1-PT1` (the next one `-PT2`). It needs no comment.
6. To release it, choose **Release…**, type an optional comment and choose **Release**. With the semver scheme, **Release raises** chooses major, minor or patch. The version takes the release label (`Rev 1`); a target released keeps no PT in its label.
7. If the version was saved with unresolved errors, or places parts that are still **Draft** in the library (*… is still Draft*), the bar lists them; **Acknowledge and release** releases anyway and keeps the acknowledgement with the release.

**What the system checks**

- **Save version** is refused while the working copy has unsaved edits, and when nothing changed since the last version.
- A release or target never goes behind a newer release: once `Rev 2` is released, `Rev 1-dev.3` cannot be released or marked.
- With release approvals on, **Release…** is replaced by **Submit for approval…** ([Approvals](../change-control/#approvals)). With *Require a change order to release* on, a direct release is refused ([Run a change order](../change-control/#run-a-change-order)).
- An unreleased saved version can be corrected with **Unlock…** (a reason is required) and **Save & lock**; the edit is in its history. A released version has no Unlock.
- Parts still **Draft** never block a save or a release: they are a warning to acknowledge at release.
- Owners and editors save, mark and release; viewers cannot.

**What happens after release**

- The version never changes again; a change is a new version ([Change something already released](#change-something-already-released)).
- Its documents print `RELEASED` with who and when (a saved, unreleased version prints `SAVED VERSION`, the working copy `UNRELEASED`), and its **Package** lists every document with its hash.
- The title block's **REV** prints the drawing's own **Revision** when the drawing has one, with the version label (`Rev 1`) beside it as the sheet's *Version*; a drawing without its own revision prints the version label in REV. Versions released before 0.9.0 keep printing their version label in REV, byte for byte.
- The design's lineup row shows the released label; products cost the released content.
- Earlier released versions of the design are superseded.
- A design that places this design as a sub-assembly and follows its working copy is pinned to this released version the next time that design saves a version.
- A `version.released` webhook event is sent.
- The design's lifecycle (**Notes** tab) is not changed by a release; set it there if needed.

**Related.** [Concepts: labels](../concepts/#how-labels-are-derived), [Revisions reference](../reference/revisions/#design-versions-release-and-labels), [Exports](../reference/exports/).

## Change something already released {#change-something-already-released}

Make the next revision of a released design or library record, release it, and move the parents that use the old one.

**When to use it.** A released design or part needs a correction or an improvement.

**Steps**

1. Edit the working copy as usual: the canvas for a design, **Edit** on a library record's head (or its **Definition** tab), then **Save**. The working copy now reads *unreleased* (design) or *Changed since Rev 1* (Revisions tab).
2. Save the next revision: **Save version** in the Versions and changes drawer, or **Save a revision…** on the record's **Revisions** tab with a **Note**. For a library part you may tick **give it the next variant number** (the scheme's next variant of its number, for example `CMP-00005` → `CMP-00005-01`); each revision keeps the number it had. **Source label (optional)** records an outside system's name for it.
3. Optionally **Mark target** while samples are made (`Rev 2-PT1`, then `Rev 2-PT2` for the next batch of changes).
4. Release it with **Release…** (or through a change order, or by approval).
5. Move the parents:
   - **Boards and revised hardware**: the newest revision's page shows **Newer revision** with every design still on an older one, a one-line summary of what moving changes, and **Adopt** per design or **Adopt … in all**. In a design, the inspector's **Issues** and **Part** tabs show **Newer revision** for each placed part; Adopt there is an ordinary edit (Undo takes it back).
   - **Placed designs (sub-assemblies)**: a placement pinned to a version keeps it until the parent is changed; a placement that follows the working copy pins the released version when the parent saves its next version.
   - **Assemblies**: open the assembly and save a new revision; each line without a pinned revision pins the child's newest released revision.
   - **Connectors, components, stock and other records** need no adopt: working copies always use the record as it is now; saved versions keep the copy they froze.

**What the system checks**

- A released revision is never edited in place. Saving a library revision with no change is refused (*… has not changed since Rev 1.*); **Save anyway** beside the message saves the same state again on purpose.
- Adopt lists beforehand what it changes (terminals renamed or removed, landings lost); it is refused for a design someone holds an edit lock on, or one a pack owns.

**What happens to other records.** The earlier release is **superseded** (it stays readable). Designs keep the revision they placed until they adopt; their saved versions are untouched. A change order, if used, records its number on the release (*Rev 1 superseded by CO-00001*).

**Related.** [Run a change order](../change-control/#run-a-change-order), [Compare two revisions](#compare-two-revisions), [Revisions reference: adopt](../reference/revisions/#adopt-a-newer-revision).

## Board revisions {#board-revisions}

Keep a board's revisions and builds as one item, mark what went to fabrication, release, and correct a revision that is already in use.

**When to use it.** A board gets a new revision or a new population (build), goes to fabrication, or a released board revision turns out wrong.

**Before regrouping** a hub keeps one board record per revision and build, all with the same part number:

1. Open **Library › Boards**, open the board, choose **Duplicate**.
2. Set **Revision** (`Rev2`) and **Build** (for example `CPL Basic`, `Full`), and **Not fitted** for the parts a build leaves off. Save.
3. Designs on the older record see **Newer revision** and adopt as above.

**Regroup the records into items (owner, once):**

1. Open **Settings › Engineering › Boards as items**.
2. Choose which revisions are released (the regroup covers boards and the mechanicals under **Shells & hardware**, each by part number): **From status** (every revision with a record not in development is proposed as released) or **Release mapping** (paste or load a JSON list of released revisions per part number).
3. Choose **Dry run**. The table lists per part number its records, revisions (released ones marked) and lifecycle; problems are listed under it.
4. Choose **Apply** (it applies exactly the input just dry run). **Undo** removes the items again, the records untouched; **Confirm** keeps the regroup for good, after which Undo is refused.

**After regrouping**, the board's **Revisions** tab shows the item: *PCA-00001 revisions*, each revision with **Released** or **Working**, **Sent for fabrication**, a lock when it is in use (the reasons on hover) and its builds as chips (click one to open it).

1. **Release** a working revision: choose **Release** on its row. The hub's one release rule applies, as for designs: with release approvals on the row offers **Submit…**, then **Approve…** (which releases it) or **Reject…**, each with a comment ([Approvals](../change-control/#approvals)); with *Require a change order to release* on it shows **Release by change order**: add one of the revision's board records to a change order, and releasing the order releases the board revision too ([Run a change order](../change-control/#run-a-change-order)).
2. **Sent for fabrication**: choose it when boards are ordered; it locks the revision.
3. **Fix an unused revision**: a revision that is not released, not sent for fabrication, not frozen by a released design version and has no stock is edited in place, like any record.
4. **Add a revision or build later**: once the regroup is confirmed, a board record added (for example with **Duplicate**) or first saved with a part number and revision joins its item at once: as a build of the revision it names, or as a new working revision after the others. A new part number starts a new item in **Draft**. Joining never releases anything. Before **Confirm**, re-run **Apply** to group records added since.
5. **Correct a revision in use**: choose **Correction** on its row (*PCA-00001 Rev1.1 made from Rev1*). The hub makes the next correction revision (`Rev6` → `Rev6.1`, then `Rev6.2`), copies every build with its art and 3D model link as new Draft records, and lists it after the revision it corrects. Edit the copies, then release the correction. Designs stay on `Rev6` until they adopt `Rev6.1`.

**What the system checks**

- Only owners run Dry run, Apply, Undo and Confirm. Applying the same input again changes nothing; marks people made on the hub are kept.
- A revision in use refuses saves and deletes of its records (*PCA-00001 Rev1 is in use (released), so it is not changed in place*), with the next correction label as the hint.
- **Release** follows the hub's release rule: refused (409) with approvals on or change orders required. Approver roles and the self-approval setting apply to **Approve…**, which is disabled, with the reason on hover, for the submitter when self-approval is off.
- Release (with approvals off), Sent for fabrication and Correction act at once, without a comment or a confirmation, and cannot be undone in the app.

**What happens to other records.** Nothing a design names changes: every old record stays where it was and is a key of one build of one revision, so designs, saved versions, art, models, pads and stock keep resolving. A board release sends a `version.released` event (naming the change order when one released it).

**Related.** [Boards as items reference](../reference/board-items/), [Change something already released](#change-something-already-released).

## Compare two revisions {#compare-two-revisions}

See what changed between two revisions of a record (fields, 2D art, 3D model), or between two versions of a design's or an assembly's structure.

**When to use it.** Before releasing, before adopting, or to answer "what changed in Rev 2?".

**Steps**

1. **A library record**: on its **Revisions** tab, either choose **Compare with now** on a revision, or pick two sides in **Compare** (a revision or **Working copy** on each side) and choose **Compare**. **Compare with…** on the record head puts it beside another part instead; on a Library list, **Compare** lets you tick two parts.
2. The compare view has up to three tabs:
   - **Fields**: the changed fields; **show unchanged fields** adds the rest.
   - **2D**: each side's drawn art as saved, side by side, or **lay over each other** in difference blending, where only what differs stays bright.
   - **3D** (when both sides have a model): side by side, or laid over each other in two colours with a fade between A and B.
3. **A design**: in **Versions and changes**, pick **Compare from** and **Compare with** (a version or **Working**). For its parts list, open the **Structure** view in the top bar: **All levels** or **One level**, **CSV**, and **Compare** with **From** and **To**.
4. **A kit, board or assembly**: its **Structure** tab has the same Compare once it has a saved revision. Each row says the change: added, removed, quantity, a child moved to another revision, designators or alternates. **CSV** downloads it.

**What the system checks.** Nothing is written. A revision whose stored model was deleted shows it as missing.

**What happens to other records.** Nothing.

**Related.** [Concepts: structure](../concepts/#structure-units-and-where-used), [Structure reference](../reference/structure/), [Revisions reference: compare](../reference/revisions/#compare).

## Retire an item {#retire-an-item}

Mark an item replaced or no longer to be used, and know what stays retrievable.

**When to use it.** A part is replaced by another, a design is no longer sold, a pinout is wrong and must not be used again.

**Steps**

1. Open the item. On a library record, choose its lifecycle chip on the head (*Lifecycle: Released. Change…*); on a design, the inspector's **Notes** tab › **Lifecycle**.
2. Choose **Mark Superseded** (still built while stock lasts) or **Mark Obsolete** (not to be used). **Mark Superseded** on a library record opens a box with an optional **Superseded by** search (name or part number); choose **Mark Superseded** there. The record head then reads *Superseded by <part number> <name>*. **Mark Obsolete** is saved at once, without a confirmation.
3. Move its users: adopt a replacement in the designs that place it ([Change something already released](#change-something-already-released)), or start a change order that names the replacement ([Run a change order](../change-control/#run-a-change-order)).
4. For a product variant, set its **Lifecycle** in **Edit product…**; the lineup leaves Obsolete variants out unless **Include retired** is ticked.

**What the system checks**

- Forward only, for owners and editors. Only an owner sees **Mark Released** on a Superseded or Obsolete item.
- A custom type may not allow every state (Settings › Item types).

**What happens in pickers and designs.** The parts palette, **Add part**, an assembly's line search and kit lines hide **Obsolete** items unless **Show obsolete** is ticked (one setting for every picker, remembered in the browser); Superseded items are shown with their chip and successor. A design or assembly whose working copy still uses an Obsolete item gets a `uses-obsolete` warning; saved versions keep what they froze.

**What stays retrievable.** Everything: the record, every revision (released, superseded or not), their documents and packages, its history and its change orders. Superseded revisions (*Rev 1 superseded by CO-00001*) are revision states, separate from the item's lifecycle.

**Related.** [Concepts: lifecycle](../concepts/#lifecycle).

## Choose the revision label and numbering schemes {#choose-the-revision-label-and-numbering-schemes}

Decide what revisions are called and how parts are numbered, and change either later.

**When to use it.** Setting up a hub, or the shop's convention changes.

**Steps**

1. **Revision labels**: open **Settings › Engineering**, section **Revision labels**, pick **Scheme**: **Rev N, working targets PT1 …** (the default) or **Semver (1.2.0)**. Choose **Save engineering settings**.
2. **Numbering**: open **Settings › Part numbering**. *In force* names the scheme the hub uses. A declarative scheme has a form for its segments, values, counters and variant suffix; the default prefix scheme is edited in **Advanced scheme JSON**. **Insert the generic example** loads a declarative example to start from.
3. Type a few numbers in **Sample numbers to check** and choose **Check**: it says how each sample reads, what a new connector, wire or cable would get, and how many numbers in use do not fit.
4. Choose **Save scheme**. **Back to the default** removes your definition. A pack can offer a scheme: **Review…** under *Offered by installed packs*, which an owner confirms.

**What the system checks**

- A definition with problems is refused, every problem named, nothing saved.
- Numbers already in use are never renumbered; those that do not fit are reported on the Part numbers page.
- A scheme set by a module in code wins over this definition, and the page says so.

**What happens to other records.** Changing the label scheme relabels every unreleased revision at once; released revisions keep the label they were released under. Changing the numbering scheme changes only future proposals.

**Related.** [Concepts: labels](../concepts/#how-labels-are-derived), [Part numbers reference](../reference/part-numbers/).
