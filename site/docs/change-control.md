---
title: Change control procedures
summary: Run a change order end to end, record a deviation, and turn on release approvals.
---

# Change control procedures

Light change control for a small shop. A **change order** says what changes, why, who agreed and what happens to the stock, and releasing it releases every revision it names together. A **deviation** permits building one released revision differently for a limited scope. Both are under **History › Changes**. Everything here is optional: with nothing turned on, a person releases a revision with **Release…**.

## Run a change order {#run-a-change-order}

Start a change, add the affected items, judge the impact, have it reviewed, release it and move the parents.

**When to use it.** Several records change together (a connector and the designs that use it), the change needs a recorded reason and someone else's agreement, or the hub requires a change order for every release.

**Steps**

1. **Start.** On the record that changes, open its **History** tab (a design: **Versions and changes › Changes**) and choose **Start change**; or open **History › Changes** and choose **New change…**. Pick **Change order**, give a **Title** (left empty, it comes from the record) and choose **Create draft**. Started from a record, the draft already lists it, from its released revision to its newest saved one.
2. **Add items.** In **Items**, type in **Add a design or library record…** (designs, library records, assemblies and custom items). Per row set **From** (the released revision it replaces; none for a new item) and **To** (a saved revision; it reads **working copy** until you pick one). Save the to-revisions first (**Save version** or **Save a revision…** on each item), then pick each under **To**: a version saved after the row was added is not picked for you.
3. **Impact and disposition.** Each row shows **Where used** (released parents that pin the from-revision, saved design versions built with it, working copies that place it, assemblies) and **Stock** (lots on hand and reserved, open builds, batches). Choose a **Disposition**: **Use as is**, **Rework**, **Scrap** or **No stock affected**.
4. **Summary.** **Edit** sets the **Title**, the **Reason** and the **Reviewers** (**Add a reviewer…** picks hub members; empty means any approver); **Save** keeps them.
5. **Review.** Choose **Submit for review**. Reviewers are notified. Each reviewer writes in **Review comment** and chooses **Approve** or **Reject** (a reject needs a comment). **Withdraw** takes it back to Draft (approvals so far no longer count); **Reopen** takes a rejected order back to Draft; **Cancel change** ends it.
6. **Release.** Once approved, choose **Release N revisions**. Every to-revision is released in one step: library records first, then designs (a placed design before the design that places it), then assemblies and custom items (a child before its parent). If a design version was saved with unresolved errors, **Release with open items?** lists them and **Release anyway** proceeds.
7. **Adopt.** After release the order's **Adopt** section lists designs still placing an older revision of a board, a hardware part or a placed design, with **Adopt** per design and **Adopt in all**. Assemblies that pin the old revision get a new revision of their own ([Change something already released](../revisions-and-releases/#change-something-already-released)).

**Require a change order to release.** An owner ticks **Settings › Engineering › Release approvals and change control › Require a change order to release** and saves. From then on **Release…** and **Approve…** on a design version, a library revision or a board revision are refused (*This hub releases through change orders.*) and the hint points here. A board revision is released by putting one of its board records' saved revisions on the order: releasing the order releases the board revision too.

**What the system checks**

- Submit needs every item to have a saved to-revision after its from-revision; what each holds is recorded.
- Who reviews: the approver roles of Settings › Engineering (owners; editors too when **Editors may approve** is on). The person who submitted does not approve their own unless **Whoever submits may also approve** is on, or the hub runs without sign-in. With named reviewers, every one must approve and one reject rejects; with none, one approval is enough.
- Release is all or nothing: if any revision's own release is refused, none is released. A to-revision changed since submit is refused (withdraw and submit again).
- With release approvals on, an approved order stands for each revision's own approval.

**What happens to other records.** Each release records the order's number and the comment `CO-00001: <title>`; History shows one entry, *Release CO-00001: <title>*. Earlier released revisions are superseded, and each record's **Changes** section says *Rev 1 superseded by CO-00001*. Nothing happens to stock: the disposition is a recorded instruction. Webhook events `change.submitted`, `change.approved`, `change.rejected` and `change.released` are sent; reviewers and the person who started the order are notified (Home, and My account › **Notifications**).

**Related.** [Change orders reference](../reference/change-orders/), [Approvals](#approvals).

## Record a deviation {#record-a-deviation}

Permit building or shipping something that differs from a released revision, for a limited scope.

**When to use it.** A substitute part, a different finish or a known defect is accepted for one batch, a quantity, some serials or a period, without changing the released revision.

**Steps**

1. On the record, open its **History** tab and choose **New deviation** (or **History › Changes › New change…** and pick **Deviation**). Fill **What deviates** (the deviation's title, for example *Glow-wire grade housing*) and choose **Create draft**.
2. In **Item**, check the **revision** it deviates from (one item, one revision).
3. Choose **Edit** in **Summary**: **What deviates** (the title), **Reason** (why it is accepted), the scope (**Quantity**, **Until**, **Batches** by id or code, **Serials**) and **Expires**. Pick the **Approver** (none: any approver). **Save**.
4. Choose **Submit for review**. The approver writes a **Review comment** and chooses **Approve** or **Reject**.
5. Approved, it reads **Active** until its expiry or its **Until** date, then **Expired**.

**What the system checks.** The same reviewer rules as a change order. A deviation never changes a revision.

**What happens to other records.** It is listed in the record's **Changes** section and shown as a chip on the inventory batches it covers. `deviation.approved` is sent.

**Related.** [Change orders reference: deviation](../reference/change-orders/#a-deviation).

## Approvals {#approvals}

Require that a second person approves every release.

**When to use it.** The shop wants four eyes on what goes to production.

**Steps**

1. As an owner, open **Settings › Engineering**, unfold **Release approvals and change control (optional)** and tick **Require approval for releases**. Optionally tick **Editors may approve (owners always can)** and **Whoever submits may also approve**. Choose **Save engineering settings**.
2. **Submit**: on a saved design version choose **Submit for approval…**, or **Submit…** on a library revision or a board revision; type what the reviewer should look at in the box that opens and choose **Submit**.
3. **Approve or reject**: the approver opens it (Home › **Waiting for you** lists it) and chooses **Approve…** or **Reject…**, types the comment (it is printed with the approval) and confirms with **Approve** or **Reject**. Approving releases the revision; the documents print *RELEASED · approved by …*. A rejected revision can be submitted again.

**What the system checks**

- A comment is required for every step.
- Only an owner changes these settings: an editor sees them disabled, marked *Owner only*, and the server refuses a change from anyone else (403).
- Only the approver roles approve. Whoever submitted a revision may not approve it, unless **Whoever submits may also approve** is on or the hub runs without sign-in (one local person). For the submitter (and for a role that does not approve) **Approve…** is disabled, the reason on hover; the server refuses it too (*<name> submitted Rev 1-dev.1, so someone else approves it.*).
- An approval names the content the approver loaded: a revision changed after they looked is refused.
- Direct **Release…** is not offered while approvals are on.

**What happens to other records.** Printed sheets of a submitted revision read *UNAPPROVED · awaiting approval*, of a rejected one *UNAPPROVED · rejected*. Release approvals apply to every item type, and an approved change order stands for each revision's approval.

**Related.** [Run a change order](#run-a-change-order), [Revisions reference: release](../reference/revisions/#release).
