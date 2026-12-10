# Spec — Light change control: change orders and deviations

Status: built (2026-11-26). For a shop of 2–20 people. Builds on the revision engine and the
explicit release (`item-backbone.md` §4, §8; `../docs/revisions.md`). User guide: `../docs/change-orders.md`.

## 1. Records

One family, two kinds, kept as Postgres rows (migration 0043), not catalog documents: a change
order is about catalog records, it is not one. No change set, export or git mirror reads them
(the file backend keeps them in `<data>/.changes/state.json`, the same shape).

| Field | Change order | Deviation |
| --- | --- | --- |
| `number` | `CO-00001`: the numbering scheme's proposal for kind `change-order` (or `deviation`, `DEV-00001`); a scheme that does not number the kind falls back to that prefix form | |
| `title`, `reason` | text | `title` = what deviates, `reason` = why |
| `items` | affected items: `{ record, fromRev?, toRev?, disposition?, note? }` | exactly one: the item revision it deviates from |
| `reviewers` | named people `{ name, email? }`; none = any approver | the approver (one) |
| `scope` | — | `{ qty?, batches?, serials?, until? }` and `expires` |
| `status` | `draft → review → approved → released`, or `rejected`, `cancelled` | `draft → review → approved`, or `rejected`, `cancelled`; an approved one past `expires` reads `expired` (derived) |
| `events` | append-only thread: `created`, `submitted`, `approved`, `rejected`, `withdrawn`, `released`, `cancelled`, `reopened`, `comment`, each with who, when, comment | same |

`record` is the record key notes and history already use (`design:<id>`,
`definition:<kind>:<id>`). `fromRev`/`toRev` are the engine's integer revisions (design versions
for designs, item revisions for library records); on screen their labels. `toRev` absent = the
working copy, to be saved before release. One record appears once per order.

`effective` is not modelled (out of scope); the item row has room for it later.

## 2. Lifecycle and rules

- **Draft**: title, reason, items and reviewers are editable (If-Match on the row's `version`).
  *Start change* on a record opens a new draft with that item: `fromRev` = its released revision,
  `toRev` = its newest saved revision after that, else none.
- **Submit** (owner, editor; a comment optional): every item needs a saved `toRev` after its
  `fromRev`; the content hash of each `toRev` is recorded. Reviewers are notified.
- **Approve / Reject** (comment required on reject): the hub's release-approval rules
  (`approvalPolicy`): the person's role must be an approver role; the submitter does not approve
  their own unless `selfApproval` (or a hub without sign-in). Named reviewers: each must approve;
  one reject rejects. No reviewers named: one approval suffices. **Withdraw** takes it back to Draft
  (approvals so far are void); **Reopen** takes a rejected one back to Draft.
- **Release** (owner, editor; approved orders): one unit of work runs the existing release step of
  each `toRev` (`POST /api/revisions/:kind/:id/:rev/release`, `POST /api/designs/:id/versions/:rev/release`)
  in order (library records first, then designs children-first, then assemblies and custom items
  children-first), and commits once: all or none.
  A release step's 409 `needsAcknowledgement` comes back per item; the person resends with
  `acknowledge: true`. Each release records `release.changeOrder` (the number) and the comment
  `<number>: <title>`. A `toRev` whose content changed since submit is refused (withdraw, resubmit).
  With release approvals on, the order's approval stands for each revision's: the release steps
  accept a release that comes from an approved order. A `toRev` already released by this order
  (a retry after a failed status write) is skipped.
- **Supersession** is derived, as today: releasing `toRev` makes every earlier released revision
  `superseded`. The order lists which from-revisions it superseded; the record's Changes section
  says "superseded by CO-00001".
- **Hub setting** Settings › Engineering › *Require a change order to release* (default off):
  when on, a direct release or approval-release is refused (409) with a hint to start a change.
- **Deviation**: submit → approve by the named approver (or any approver) → active until
  `expires` or `scope.until`. It never changes a revision. It is shown on the affected record and
  on the inventory batches it covers (`scope.batches` ids or `scope.serials`).

## 3. Impact (read-only, per item)

`GET /api/changes/:id/impact` reuses what exists:

- **Where used**: designs — released parents pinning `fromRev` (`releasedParents`) and working
  copies placing it (structure where-used / `definitionUsage`); library records — the design
  versions built with `fromRev` (`revisionsWhereUsed`) and working copies; for every item, the
  assemblies whose structure lines name it (`authoredWhereUsed`): saved revisions that froze
  `fromRev` and working copies whose line uses it.
- **Stock**: `inventory` lots of the item on hand and reserved; open reservations whose lines use
  it (a design: reservations of `fromRev`); batches built of `fromRev`. Library lots are per item,
  not per revision, and are labelled so.
- **Disposition** per item: `use-as-is`, `rework`, `scrap`, `none` (no stock affected).
- **Adopt** (after release): for boards and hardware, `GET /api/adopt/:kind/:id`; for a design,
  `GET /api/adopt/designs/:id` (parents pinned to an older version). The page offers *Adopt in
  all*, which posts the existing adopt route.

## 4. Inbox and notifications

`GET /api/changes/inbox`: **waiting** — orders and deviations in review where the person is a
named reviewer who has not acted (or none is named and the person may approve and did not
submit); saved versions and item revisions submitted for release approval that the person may
approve. **open** — the person's own orders and deviations not released, rejected or cancelled.
Home shows both as its first two groups.

Per person, in their preferences (`/api/me/prefs`): `changes.notify.email` (true: mail through
the hub's SMTP when configured), `changes.notify.url` and `changes.notify.format` (`json`, `ntfy`,
`slack`: the monitoring notifier's sender, `notify.ts`, with the webhook target guard). Sent on
submit (to reviewers), and on approve, reject, release (to the submitter). Never fails a request.

Webhook events: `change.submitted`, `change.approved`, `change.rejected`, `change.released`
(subject kind `change`, summary: number, title, items with labels), `deviation.approved`.

## 5. API

| Route | |
| --- | --- |
| `GET /api/changes?kind=&status=&record=` | summaries |
| `POST /api/changes` | `{ kind, title, reason?, items?, reviewers?, scope?, expires? }` → a draft |
| `GET /api/changes/inbox` | above |
| `GET /api/changes/:number` · `PUT` (draft fields, If-Match) | one record with labels and events |
| `POST /api/changes/:number/{submit,approve,reject,withdraw,reopen,cancel,comment,release}` | `{ comment?, acknowledge? }`, If-Match |
| `GET /api/changes/:number/impact` | §3 |

Viewers read. Not dry-runnable (own store).

## 6. UI

- **History › Changes** (`/changes`, a sub-page beside History): the shared list (search, Kind,
  Status chips) and **New change**. `/changes/:number`: the record page — head (number, title,
  status, actions), Items (from → to labels, where used, stock, disposition), Review (reviewers and
  their state), Thread (events + comment box), Adopt (after release).
- **A record's History tab** (Library) and a design's *Versions and changes › Changes*: a
  **Changes** section listing the orders and deviations that name the record, *Start change* and
  *New deviation*; superseded revisions name their order.
- **Home**: Waiting for you, Your open changes.
- **My account**: Notifications (email on/off, personal URL and format).
- **Inventory batches**: an active deviation covering a batch shows as a chip.
