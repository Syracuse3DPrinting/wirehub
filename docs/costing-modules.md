# FX, supplier and operation-time costing

The `suppliers`, `fx-rates` and `standard-work` modules are built into the
default image (`apps/studio/modules.config.ts`). They do nothing until
configured: suppliers makes no request until an owner enables a provider and
enters its credentials, FX rates fetches only when a person asks, and standard
work only reads the operation table a person records. An owner can switch each
one off (and on) in **Extensions › Installed › Built-in modules**; the choice
is kept in `data/settings/code-modules.json` beside the runtime modules', so a
hub that ran one of them as an uploaded module keeps its on/off choice. Its
uploaded copy is not loaded any more (Extensions lists it as refused, built in);
remove that pack at leisure. Their saved settings live in the cable design's
extensions, so revisions retain the rates and timings selected for them.

Costs everywhere follow one price model (`docs/interop.md`, "Costing"): the
newest dated supplier offer, then the record's `cost`. The base holds no
exchange rates and does not read these modules' data: `fx-rates` converts the
build view's per-currency totals through the module API's cost conversion
(`costing`, API 1.8, `docs/modules.md`).

## FX reference rates

In the cable inspector, retrieve the current ECB reference-rate snapshot, select
the report currency and build quantity, and save the snapshot. Retrieval is manual; opening a design
or generating a document never fetches rates. The selected snapshot shows its
observation date, retrieval time and source. A failed retrieval keeps the previous
snapshot available.

Download an FX costing CSV from the panel, or export using the saved snapshot in
Documents. The report retains original amounts and currencies alongside converted
amounts. It applies quantity breaks at the chosen build quantity and includes
priced subassembly details without counting their roll-ups twice. Missing prices,
rates and currencies stay explicitly excluded; the reported sum is labelled a
subtotal. Reference rates describe an estimate; settlement fees and transaction
rates are outside this report. Catalog prices are preserved.

The rate table expresses currency units per euro. Conversion from currency A to B
uses `amount / rate[A] * rate[B]`, with the euro rate equal to one. A known amount
already in the target currency needs no conversion. The underlying BOM continues
using the base's conservative, offline cost rules.

## Standard work

Add named operations with explicit minutes, quantity, timing basis and source.
Use per-cable rows for repeated assembly work and per-batch rows for setup. New
rows start with an unknown time; there are no invented factory measurements.

For N cables, the estimate is:

```
run minutes = N * per-cable minutes + batch minutes
allocated minutes per cable = per-cable minutes + batch minutes / N
```

Saving the operation table records settings without changing the design's existing
`labourMinutes`. Choose **Adopt labour estimate** to write the allocated minutes
to the working design explicitly, then save normally. Adoption records the chosen
build count and minutes in the extension. Re-adopt when timings or batch quantity
change; subsequent edits do not silently update the adopted total.

The labour CSV separates operations, setup and the batch total. It uses the
engineering settings' explicit hourly rate and currency when both are present;
otherwise labour remains unpriced. A valid explicit zero is supported, but an
empty table or missing measurement cannot be adopted as free labour.

## Editing and revisions

Both panels use the editor's normal draft, validation, undo and save path. Locked
designs and saved revisions expose no edit callback. A stale callback cannot
replace a newer draft or another cable. Document exports read saved module settings;
panel downloads can report the selected draft settings before they are saved.

See the module READMEs for settings and provider details:
[FX rates](../modules/fx-rates/README.md) and
[standard work](../modules/standard-work/README.md).
