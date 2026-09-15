# SDA change request — provider and physical altitude cells and testimony

## Primitive

The compiler materializes `provider` and `physical` altitude cells in the canonical graph with their Input → Execution → Outcome geometry, and each language resolver (node, python, csharp) emits that cell's bounded, redacted execution evidence as testimony when it executes.

- `SemanticExecutionGraphCompiler` emits cells at `altitude: "scenario"` and `altitude: "mechanic"` only.
- `kernel/schemas/execution-cell.schema.json` already admits `provider` and `physical`; the compiler never materializes them.
- The runtime effect providers compute the provider evidence (`reachedStage`, `exchangeCount`, `transportDisposition`, `redactionVerified`) and return it in the outcome, but the scheduler records no provider-altitude cell or testimony for it.

## Why kernel

Semantic altitudes are kernel law (the `execution-cell` schema enum). The compiler and the per-language runtimes are resolvers (0). There is no estate half: the estate declares the port bindings; the kernel materializes the cells and emits the testimony. Extending the estate's observation filter or drilldown to carry transport fields would grow a known defect (boot-resident declared logic) rather than fix the kernel.

## Affected languages

node, python, csharp. (java/go/cpp follow when the mechanism generalizes.)

## Data that binds it

The equity capability's declared port bindings — `bind-equity-price-provider-credential` (`sda-external-credential-reference-binding-port.v1`) and `observe-equity-price-exchange` (`sda-governed-http-exchange-port.v1`) — plus the compiled equity graph (149 cells, 137 slots) and fixture `equity-qqq-evidence-resolves`.

## Evidence

- On-demand altitude runs: `--observation-altitude provider` and `--observation-altitude physical` each produced only the six delivery-phase telemetry lines and zero cells. Nothing was filtered out — there are no cells at those altitudes to stream.
- Compiler: `languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:70` (`altitude: "scenario"`), `:143` (`altitude: "mechanic"`); no provider/physical emission.
- Schema: `kernel/schemas/execution-cell.schema.json:12` — enum `["scenario","mechanic","provider","physical"]`.
- Runtime: the governed HTTP effect provider computes `reachedStage`/`exchangeCount`/`transportDisposition`/`redactionVerified` but emits no provider-altitude testimony.

## Not needed

No new execution primitives — the effect ports, schema admission and schedulers exist in all three languages. Materializing the cells and emitting the testimony is the whole change.

## Consequence

Scenario-only remains the default; `--observation-altitude provider|physical` streams the provider call and its evidence on demand; `--trace` streams everything. The observation plumbing already carries the fields; the kernel must produce the cells and testimony it selects.
