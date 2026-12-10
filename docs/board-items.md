# Boards as one item with revisions

A hub usually keeps one record per board revision and build: `PCA-00001 Rev2 CPL Basic`,
`PCA-00001 Rev2 Full`, `PCA-00001 Rev3` … each a whole board record with the same part number.
**Regrouping** reads them as one **item** per part number (`specs/item-backbone.md` §4.4):

- its **revisions** in revision order (`Rev2` < `Rev3` < `Rev10`; `Rev6.1` between `Rev6` and `Rev7`);
- per revision, one **variant** per build (the record's `build`), with an optional assembly-level
  number of its own (`partNumber` on the variant; no workflow around it);
- whether each revision is **released**, **sent for fabrication**, or otherwise in use.

Mechanical parts that carry a `revision` group the same way. Records with no part number or no
revision are left as they are.

Nothing a design names changes. Every old record slug is a **placement key** naming one variant of
one revision, and the record itself stays where it was, byte for byte: designs, saved versions
(their frozen definitions and document hashes), board art, model links, pads and stock keep
resolving through it.

## Which revisions are released

Never inferred silently. An owner supplies a **release mapping**:

```json
{
  "format": "wirehub/release-mapping@1",
  "source": "board folder READMEs",
  "items": [
    { "partNumber": "PCA-00001", "released": ["Rev3"], "src": "PCA-00001/README.md" },
    { "partNumber": "PCA-00002", "released": [] }
  ]
}
```

Every revision the mapping does not name is an unreleased working revision. Labels match without
case or spaces (`Rev 3` = `rev3`). A hub without such a list asks for a **proposal** instead: every
revision with a record not in development is proposed as released; the dry run marks each one
`proposal`, and applying it is the owner's confirmation (recorded on each revision).

## Regroup: dry run, apply, undo, confirm

Owners only; each is one change set.

| Route | |
| --- | --- |
| `POST /api/admin/regroup-pinned?dryRun=1` | `{ lists?: ["pcbas", "mechanicals"], mapping }` or `{ …, proposal: true }`: per part number what it becomes (revisions, builds, keys, released and how, standing) and the problems: mapping part numbers or labels the hub does not have, part numbers the mapping leaves out, a released revision whose records are all retired |
| `POST /api/admin/regroup-pinned` | the same body: writes `data/pinned-items/<list>.json`. Re-runnable: the same input again changes nothing; records added since are grouped, and what people marked (releases on the hub, fabrication marks, corrections, variant numbers) is kept |
| `POST /api/admin/regroup-pinned/undo` | removes the items again; the records were never touched. Refused once confirmed |
| `POST /api/admin/regroup-pinned/confirm` | keeps the regroup for good |

```sh
curl -X POST "$HUB/api/admin/regroup-pinned?dryRun=1" -H 'content-type: application/json' \
  -d "{\"lists\":[\"pcbas\"],\"mapping\":$(cat mapping.json)}"
```

`apps/studio/scripts/rehearse-regroup.ts` captures, through read-only API calls, what a rehearsal
compares before and after: per design the issues, the nets and each placed board's record, art and
model; where used of every board and mechanical record; the package hash of every released design
version (`--diff before.json after.json`).

## In use, and corrections

A revision is **in use** when it is released, marked **sent for fabrication**, frozen by a released
design version, or has stock (lots, batches or stock history of one of its keys). Its records are
not changed in place: a save or delete answers 409 `revision-in-use` with the reasons (its lifecycle
marks and tags still change). A revision never used may simply be fixed in place, or bumped.

**Correction** makes a new revision labelled with the source label and a counter (`Rev6` → `Rev6.1`,
then `Rev6.2`), its variants copied from the corrected one under new keys
(`<part number>-rev6-1-<variant>`), in Draft. Designs stay on `Rev6` until they adopt the correction
(Adopt, `docs/revisions.md`). Each copy starts as the corrected revision: its record (with its
builds), its board art and its 3D model link, so only the corrected facts need editing.

| Route | |
| --- | --- |
| `GET /api/pinned/:list` | the list's items, or `regrouped: false` |
| `GET /api/pinned/:list/:key` | the item a key (or the item id) belongs to: each revision with its variants, `use`, `locked` and `lockReasons` |
| `POST /api/pinned/:list/:item/revisions/:rev/release` | `{ comment? }`: approvals off and change orders not required |
| `POST /api/pinned/:list/:item/revisions/:rev/submit` | `{ comment }`: approvals on; then `approve` (releases it) or `reject`, both `{ comment }` |
| `POST /api/pinned/:list/:item/revisions/:rev/fabricated` | `{ note? }`: sent for fabrication (locks it) |
| `POST /api/pinned/:list/:item/revisions/:rev/correction` | `{ note? }`: the next correction, copied from it |

## Releasing a revision

A board revision follows the hub's release rule, the same as designs and library records
(Settings › Engineering, Releases):

- **Approvals off, change orders not required:** **Release** releases it.
- **Approvals on:** **Submit…** with a comment; an approver **Approve…** (releases it) or
  **Reject…**. The approver roles and self-approval setting apply.
- **Change orders required:** Release is refused. Add one of the revision's board records (its
  saved revision) to a change order; releasing the order releases the board revision too, and the
  release names the order.

## Records added after the regroup

Once the regroup is **confirmed**, a board (or mechanical) record that is added, or saved with a
part number and revision for the first time, joins its item at once: a part number the hub has
gains it as a build of the revision it names, or as a new working revision after the others; a new
part number starts a new item in Draft. Nothing is released by joining. Before confirming, re-run
Apply to group records added since.

## In the app

**Settings › Engineering › Boards as items** (owners) runs the regroup: releases **From status** (the
proposal) or a **Release mapping** pasted or loaded from a file, **Dry run** (per part number: its
records, its revisions with the released ones marked, the problems), **Apply** (of the input just dry
run), **Undo** and **Confirm**.

A board's (or mechanical part's) **Revisions** tab shows the item: part number, lifecycle, each
revision with Released / Working, Sent for fabrication, the lock when it is in use (the reasons on
hover), its builds as chips (click one to open it), and **Release** (or **Submit…**, **Approve…**, **Reject…** with
approvals on; **Release by change order** when change orders are required), **Sent for
fabrication** and, on a revision in use, **Correction**.

## What is not done yet

This first stage leaves the records as the variants' truth. Later: one board entity per item with
frozen board revisions on the revision engine (`item_revision`), adopt ordered by the item's
revisions, and CAD publish writing a new source revision into the item.
