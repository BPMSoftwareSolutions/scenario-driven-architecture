# Dynamic execution-graph trace plan (2026-09-22; corrected 2026-09-23)

**Status:** Research plan. Read-only research; no commits; no raw captures retained in this document.
**Repos:** `scenario-driven-architecture` (SDA: kernel, scheduler, sda-api), `sfx-platform` (viewer, publication), `sfx-embody` (estate docs/migrations, delivery config), `content-creation-mission` (SCL materials, referenced only).
**Estate baseline:** generation `estate_model_pk = 34` (`sfx-platform/generated/estate-publication.json:9`).
**Review:** `docs/dynamic-execution-graph-trace-plan-review-2026-09-23.md`: four design findings (R1–R4), nine corrections, and Q2/Q3 answered; read it before building Phase 1.

---

## 1. Principle

**The composed execution graph — the capability's actual composition of cells, ports, edges and groups as compiled for the invocation — is the sole source of truth for the circuit trace.**

- Blueprint bundles and their pre-rendered projections are **comparison candidates only**. They may be rendered beside the trace, labelled by provenance, and never used as the graph the trace binds to.
- Observed state binds to graph identity (`graphId`, `canonicalGraphDigest`, `cellId`, `edgeId`). A declared route is never presented as observed execution (the platform already states this in `sfx-platform/components/circuit/circuit-viewer.tsx:20-30`).
- The trace must be generatable for any capability with no per-capability authored work (the circuit-view flywheel states the same goal: `sfx-embody/docs/circuit-view-flywheel.md:10-82`).

---

## 2. Current pipeline and why it pre-renders

### 2.1 The runtime composition pipeline (SDA)

| Stage | What exists | Evidence |
| --- | --- | --- |
| Declaration in estate | Scenarios, operations, ports, contracts, and routes. Routes live on the capability envelope at `$.semantics.routing`, expanded by `analysis.capability_declared_transitions`, and emitted into `semantic-graph.authority.json`. | `sfx-embody/sql/migrations/emit-declared-routing.sql:80-147, 427-435`; graph source assembly at `:503-607`; route form `{transitionId, fromScenario, variant, toScenario, topologyKind, groupId}` at `:25-31` |
| Compile | Declaration -> `sda-semantic-execution-graph.v1/v2`: `graphId = graph:<capabilityId>`, `rootCellId`, `cells[]`, `edges[]`, `decompositions`, `edgeGroups`, `recurrenceAuthorities`, `requiredProviderSlots`. Cells carry `cellId`, `semanticAddress`, `altitude` (`scenario`/`mechanic`/`provider`/`physical`), `parentCellId`, input/outcome `portId`+`contractId`, `execution.authorityId`/`authorityDigest`, `sourcePointers`. Edges carry `edgeId`, `kind` (`sequence`/`selection`/`recurrence`/`return`), `from`/`to` `{cellId, portId}`, `edgeContractId`, `authorityDigest`, `selectsVariant`, `bindingAuthorityId`, `groupId`, `joinSlotId`, `recurrenceAuthorityId`. | `languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:106-130, 182-199, 244-301, 386-430`; **live delivery compiles in C#** `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphCompiler.cs:170-199` via `SemanticExecutionGraphCompilationProvider.cs:49` |
| Realize | `resolveRealizationOverlay` binds required provider slots to profiles per target, producing overlay `{overlayId, graphId, canonicalGraphDigest, targetId, providerBindings, physicalCells, physicalEdges}`. The plan is `canonicalGraph` + `realizationOverlay` + digests. | `languages/typescript/runtimes/node/semantic-execution-graph/overlay-resolver.js:3-31` |
| Schedule | The scheduler admits the plan (digest check `CANONICAL_TOPOLOGY_DIVERGENCE`), then holds the composed graph **privately in memory**: `graph`, `cells`, `outgoing`, `bindings`, `groups`, `recurrences`, `decompositions`. `ExecuteAsync` dispatches graph-v1 serial or graph-v2 concurrent. The only plan-derived public member is `DispatchAdmission`. | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphScheduler.cs:151-170, 186-236, 268-274, 175` |
| Testify | Cell testimony per executed cell; edge testimony per selected edge (including `buffered`/`cancelled` admissions). C# cell carries `cellId`, `cellAltitude`, `cellExecutionId`, `rootExecutionId`, `parentCellExecutionId`, `occurrenceId`, `outcomeVariant`, `outcomeContractId`, `disposition`, `selectedEdgeIds`, `logicalOrder`, optional `providerProfileId`/`iterationId`/`outcomeClassification`, `semanticAddress`, `display`, `providerEvidence`, `inputShape`/`outcomeShape`, timing. C# edge carries `edgeId`, `sourceCellExecutionId`, `destinationCellId`, `groupId`, `admissionDisposition`, `logicalOrder`, optional `iterationId`, `semanticAddress`, `display`, timing. | C# cell `SemanticExecutionGraphScheduler.cs:419-442, 1048-1069`; C# edge `:487-521, 1347-1385`; JS cell adds `graphId`, `canonicalGraphDigest`, `realizedGraphDigest`, `inputContractId`, `inputDigest`, `executionAuthorityId`, `authorityDigest`, `providerProfileDigest`, `outcomeDigest` (`scheduler.js:560-573`); JS edge adds graph identity plus `edgeAuthorityDigest`, `sourceOutcomeDigest`, `destinationPortId`, binding digests (`scheduler.js:401-411`) |
| Stream | The kernel writes one `SFX_OBSERVATION <json>` line per event to stderr; the sink filters by selected altitude and stamps `observedAt`. | `languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs:641-644`; `KernelObservation.cs:206-241`; JS counterpart `languages/typescript/src/kernel/bootstrap/command-carrier.mjs:495-505` |
| Transport | sda-api spawns the estate CLI child (`capability observe <subject> --input JSON --input-type json --json --trace`), parses `SFX_OBSERVATION` lines into run events, bounds payloads at 4096 bytes, and serves paged/SSE event lanes plus run state, scenario output and evidence refs. There is no graph resource. | `services/sda-api/src/estate.ts:58-62`; `observation.ts:9-24`; `buffer.ts:60-78`; `server.ts:55-98, 181-227`; declared operations `interfaces/sda-api/sda-api-v1.authority.json:150-290` |

The estate's declared `database-memory` delivery is the C# host (`sfx-embody/sfx.config.json:5-14`). Every observation event on the live lane therefore comes from the C# scheduler's partial testimony shape.

### 2.2 Whether the composed graph is exposed at runtime

- The composed plan is captured mid-invocation (`CanonicalGraph` observed through `onState`) and kept in `captured["plan"]`; `planAltitudeByCellId` is derived from it solely to filter testimony by altitude. | `languages/csharp/src/ScenarioKernel/bootstrap/InvocationBoot.cs:153-184, 103, 166-177`
- Graph identity (`graphId`, `canonicalGraphDigest`, `realizedGraphDigest`) is written into the **output envelope's evidence** (`evidence.graph`) and nothing else; the emission point for a public projection is the `onPlan` callback (`InvocationBoot.cs:159-162`), which fires after compile and before execution. | `InvocationBoot.cs:369-372, 600-626`
- The captured graph is passed as input to declared readers for presentations (`read-observation-projection`, named circuit presentations). This is a server-side join of plan + testimony on `semanticAddress`; it is materialized only when the output experience asks for it and is placed in the output document as `overlay`/`story`, not on the event lane. | `command-carrier.mjs:539-567`; `InvocationBoot.cs:235-298, 384-388`; `CommandCarrier.cs:271-343, 396-420`
- **Conclusion: the composed graph is composed, held, and consumed in-process; it is not published for a run.**

### 2.3 Why the platform pre-renders

1. **Publication resolves authored bundles, not runtime graphs.** For each scenario face the publisher resolves an authored circuit bundle by scenario -> capability -> blueprint -> edition precedence, and when one exists the projection records `renderer.kind = AUTHORED_CIRCUIT` with an iframe URL. Only when none exists does it fall back to a fixed 4-node boundary lens (`INPUT -> EVENT -> RESPONSIBILITY -> OUTCOME`) with three fixed edges. `graphDigest` in the projection digests that 4-node boundary object, not the execution graph. | `sfx-platform/scripts/publish-estate.mjs:299-425`; node/edge lists `:337-376`; `graphDigest` `:379-380, 393`; `contracts/estate.ts:112-148`
2. **The live path renders the authored bundle as an iframe.** When an authored URL exists the panel renders `CircuitFrame` (HTML bundle in a sandboxed iframe); the dynamic `CircuitViewer` with live overlay is only the boundary fallback (and appears inside a collapsed detail even then). | `sfx-platform/components/estate/capability-circuit-panel.tsx:67-128, 138-146`; `circuit-frame.tsx:12`
3. **The live mapping has no graph to bind to.** `lib/live-trace.ts` hardcodes five `stepId`s and three `phase`s to the four fixed node ids (`input`, `event`, `responsibility`, `outcome`), and maps cell testimony by `cellAltitude` alone (`scenario` -> `outcome`, everything else -> `responsibility`). No `cellId`, `edgeId` or `semanticAddress` is consulted. | `sfx-platform/lib/live-trace.ts:43-76`; event facts `:32-41`; applied in `components/estate/live-run.tsx:101-137`
4. **The normalized blueprint edge set is empty.** Generation 34 publishes 67 blueprints with 1,886 normalized cells and **0 normalized edges**; the platform records `BLUEPRINT_EDGES_ABSENT` and `CIRCUIT_TOPOLOGY_ABSENT` (112 of 329 capabilities have no authored bundle). The migration header independently states `model.blueprint_edge` is empty estate-wide and that routing is declared on the capability envelope instead. | `sfx-platform/generated/estate-publication.json:27-28, 84284-84295`; `sfx-embody/sql/migrations/emit-declared-routing.sql:19-23`
5. **Even if blueprint edges existed, no channel carries them.** The live-topology read returns blueprint nodes (`topology_cells`) but no edge rows; it only counts edges in the summary. Blueprint `edge_count` in the publication comes from the external inventory query, not the topology read. | `sfx-platform/scripts/sql/publish-estate-topology.sql:32-41, 89-100`; `publish-estate.mjs:38, 513, 715-724`

### 2.4 Current flow (ASCII)

```
CURRENT — trace surface is pre-rendered

  estate DB                          publication build                     browser
  +---------------------+    +-------------------------------+    +---------------------------+
  | scenario/capability |    | publish-estate.mjs            |    | capability page           |
  | blueprint / edition |===>|  resolve bundle by subject    |===>|  authored bundle?         |
  | media CIRCUIT_BUNDLE|    |  else 4-node boundary lens    |    |   yes -> iframe (static)  |
  +---------------------+    |  write circuit-projections    |    |   no  -> boundary viewer  |
                             +-------------------------------+    |          (4 fixed ids)    |
                                                                  +-------------^-------------+
                                                                                |
  run events (cellId/edgeId exist) ---------> live-trace.ts (stepId/phase) -----+
                                              hardcoded altitude mapping
```

---

## 3. Blocker inventory

Classes: **data** / **identity** / **transport** / **layout** / **asset-mapping**. State: **missing** (no producer), **unpublished** (exists but not delivered), **not exposed** (delivered nowhere / held privately).

| # | Blocker | Evidence | Class | State | Severity | Resolution |
| --- | --- | --- | --- | --- | --- | --- |
| B1 | Run-scoped composed graph is never published. Held in scheduler fields and `captured["plan"]`; only `evidence.graph` identity reaches output. | `SemanticExecutionGraphScheduler.cs:151-170`; `InvocationBoot.cs:156-163, 369-372` | transport | not exposed | critical | Emit a declared public graph projection (never the raw plan — §4.1) from `onPlan` and serve it for the run (new declared API operation; evidence reference once a provider exists). |
| B2 | C# testimony (the live delivery) is **non-conformant with its declared schema in both directions**: omits required `inputContractId`, `inputDigest`, `executionAuthorityId`, `authorityDigest`, `outcomeDigest` (plus `graphId`/digests and `destinationPortId`); emits undeclared `inputShape`/`outcomeShape` under `additionalProperties:false`; edge `groupId: null` violates a declared string. | cell schema `kernel/schemas/cell-execution-testimony.schema.json:7,20-23,39`; scheduler `SemanticExecutionGraphScheduler.cs:419-433, 1048-1061, 1316-1317`; edge `:493`; `edge-execution-testimony.schema.json:7,20`; JS `scheduler.js:401-411, 560-573` | identity / conformance | missing (C#) / present cross-target | critical | Fix in the scheduler — it holds the values the digests are computed from: emit required fields, declare or drop shapes, omit null `groupId`. |
| B3 | Platform live mapping is a hardcoded step/phase/altitude vocabulary over the four fixed node ids; no graph binding. | `sfx-platform/lib/live-trace.ts:43-76` | identity | missing (platform) | high | Replace with `(graphId, cellId) -> node`, `edgeId -> edge` lookup against the declared view output. |
| B4 | Platform projections are pre-rendered boundary/AUTHORED objects; the authored iframe bypasses the dynamic viewer. | `publish-estate.mjs:330-425`; `capability-circuit-panel.tsx:67-128` | asset-mapping | unpublished (dynamic path exists but is not the published one) | critical | Runtime graph payload + generic layout for the live surface; bundles rendered only as comparison editions. |
| B5 | Normalized blueprint edges are absent (`blueprint_edge` = 0 rows; 1,886 cells exist). | `estate-publication.json:27-28, 84284`; `emit-declared-routing.sql:19-23`; schema `tables_columns.csv:197-212, 233-244` | data | missing (comparison candidate only) | medium for this plan / high for any blueprint-driven trace | Do not use blueprint tables as trace source; the compiled graph already carries edges. Backfill only for the comparison candidate. |
| B6 | Media assets are whole authored bundles keyed by subject definition, not by primitive. | `publish-estate-topology.sql:50-86`; `publish-estate.mjs:292-297`; `capability-circuit-panel.tsx:101-111` | asset-mapping | missing (primitive-keyed binding) | high | Bind media by primitive/shape token (content-lab materials already exist per primitive) and let the viewer compose; keep bundles as editions. |
| B7 | Primitive/route vocabulary mismatch: platform carries 6 node primitives and 3 route families; the content lab carries 15 primitives and 7 route families. | `sfx-platform/contracts/estate.ts:90-107`; `scl-theme.ts:20-70`; `sfx-platform/docs/visual-integration-audit.md:81`; content materials `content-creation-mission/outputs/component-enhancements/{input,event,provider,provider-port,decision,branch,convergence,fan-out,rejection,termination,evidence,authority,validation,human-approval,outcome}` | layout / asset-mapping | missing (mapping table) | medium | Derive a declared mapping `altitude/kind -> primitive -> shape/material`; code only interprets it. |
| B8 | Layout is already deterministic and generic for the 4-node lens, but the authored path uses the bundle's own layout/player, so no dynamic layout exists for arbitrary cell graphs. | `geometry.js:52-87`; `layout.ts:45-47`; `circuit-view-flywheel.md:64-82` | layout | missing (altitude-aware layout) | medium | Extend the pure layout to altitude layers over the **collapsed** view's nodes/edges (nearest-enclosing cell, `detailCellLimit` 30); keep the same purity/determinism contract. |
| B9 | `sda-api` has no graph resource; its authority declares only run/events/output/evidence operations. | `sda-api-v1.authority.json:150-290`; routes `server.ts:55-98` | transport | missing (interface decision) | high | Declare `GET /v1/runs/{runId}/graph` (or an evidence-ref variant once a provider exists) under the same auth/cursor discipline. |
| B10 | Truncation drops the join keys, not just bulk: an event over the host budget gets `payload = null` (only digest/size kept), so `cellId`/`selectedEdgeIds`/`disposition` vanish exactly on the largest cells. Budgets differ 16×: kernel 64 KB/event vs host 4 KB, and nothing has been sized since shapes were attached (09-19 peak 2.1 KB; shapes added 09-21). | `buffer.ts:62-70`; `config.ts:33`; `KernelObservation.cs:155`; `sfx-embody` evidence scan | transport | missing (truncation rule) | critical | Declare the key-field set that survives truncation (ids, disposition, variant, altitude, logicalOrder, graph identity); move only shapes/`providerEvidence` behind the evidence reference; keep the graph out of bounded events. |
| B11 | Graph availability timing: the plan is captured during execution, while the viewer needs planned nodes before/at the first event. | `InvocationBoot.cs:159-162` — `onPlan` fires after compile and before execution, so the graph can be emitted ahead of testimony | transport | not exposed (timing) | low | Emit the public graph projection from `onPlan`; realized identity and overlay attach at completion (`InvocationBoot.cs:600-626`). |
| B12 | `graphDigest` naming collision: the platform's `graphDigest` is a digest of the 4-node boundary object, so it cannot identify the execution graph. | `publish-estate.mjs:379-380, 393` | identity | missing (identity semantics) | low (but misleading) | Name the runtime identity `canonicalGraphDigest`/`realizedGraphDigest` and carry it on projections and events. |
| B13 | The declared circuit view already exists and works: `read-capability-circuit` is landed/installed (`plannedCells`/`plannedEdges` inputs, `attestation` output, box-by-box streaming in execution order) and `CommandCarrier` sets `observation.circuitView` per run. | `sfx-embody/docs/implementation-plan-circuit-view.md:102-108`; `CommandCarrier.cs:341`; `circuit-view-flywheel.md:112` | transport | installed (unused by the platform) | — (opportunity) | Consume the declared view per run (Q4 default); Q2 reduces to one generation-34 presence query; do not reimplement the join. |

**Missing vs unpublished vs not exposed, explicitly:**

- *Genuinely missing data:* normalized blueprint edges (B5); C# testimony identity fields (B2, missing relative to the declared schema and sibling targets); primitive-keyed media bindings (B6); the graph delivery channel and API operation (B1/B9/B10).
- *Merely unpublished:* the runtime graph itself (complete and admitted by the compiler: `compiler.js:431-434`); the server-side plan+testimony projection and circuit view (B13); the layout/primitive mapping (B7/B8).
- *Not exposed:* composed graph and plan identity beyond `evidence.graph` (B1); event keys do exist on the lane today (`cellId`, `cellExecutionId`, `rootExecutionId`, `parentCellExecutionId`, `edgeId`, `destinationCellId`, `semanticAddress`, `selectedEdgeIds`) — the missing piece is the graph the keys refer to, not the keys themselves. **Qualification:** when an event exceeds the host payload bound the payload is nulled (B10) and those keys never reach the lane; key-preserving truncation (C1) is what makes this statement true.

---

## 4. Target design

```
TARGET — trace surface is the composed execution graph

  estate DB            SDA kernel (in-process)           sda-api                  browser
  +-------------+  compile +---------------------+  capture +----------------+  +---------------------+
  | routing     |========>| composed plan       |=========>| run graph doc  |  | fetch graph at run  |
  | ports       |         |  cells[] edges[]    |          | GET /runs/{id}/|=>| generic layout:     |
  | contracts   |         |  graphId + digests  |          |      graph     |  | planned cells unlit |
  +-------------+         +----------+----------+          +----------------+  +----------+----------+
                                     | testify                                          | bind by id
                                     v                                                  v
                              SFX_OBSERVATION --stderr--> events lane (<=4KB) --> cellId -> node
                              cellId / edgeId                                  edgeId -> edge
                                                                               digest mismatch -> refuse

  authored bundle ---> comparison side panel (provenance-labelled, never the trace)
```

```
EVENT BINDING — ids over parsing

  cell testimony --+-- cellId ----------> plan cell  -> light node
                   +-- selectedEdgeIds --> taken path
                   +-- graphId/digest ---> version check (mismatch: refuse)
                   +-- semanticAddress --> declared fallback join
  edge testimony --+-- edgeId ----------> plan edge  -> light edge
                   +-- sourceCellExecutionId -> which execution routed it

  planned-unobserved = plan cells with no testimony (drawn, unlit)
  observed           = cell testimony present
  failed             = failure testimony / disposition
```

```
PHASE LADDER
  0 pin join keys --> 1 one capability dynamic trace --> 2 edge/branch identity
    --> 3 primitive-keyed media --> 4 blueprint as labelled comparison
```

### 4.1 API exposes the composed graph for a run

- Produce a **run graph document as a declared public projection — never the raw captured plan**: `captured["plan"]` carries port `execution.configuration.binding` with credential-locator paths already expanded to host-absolute paths (`SemanticExecutionGraphCompiler.cs:170-182`, `CredentialRealization.cs:150-162`) plus the invocation input; serving it raw would leak host configuration and user data. The projection carries only cells `{cellId, altitude, kind, parentCellId, semanticAddress, ports}`, edges `{edgeId, kind, from, to, selectsVariant, groupId}`, `graphId` and `canonicalGraphDigest`.
- **Emit from `onPlan`** (after compile, before execution — `InvocationBoot.cs:159-162`), so planned cells/edges exist before any testimony. That document carries **canonical identity only**; the overlay and `realizedGraphDigest` are rebuilt after the run (`InvocationBoot.cs:600-626`) and attach at completion.
- Serve it as a run-scoped resource, declared in the interface authority: `GET /v1/runs/{runId}/graph` under `sda.runs.read`, digest-addressed by `canonicalGraphDigest` and immutable once emitted. The kernel sends the projection at `onPlan` as a distinct observation record; the host holds it per run **outside `RunBuffer`** and serves it there. The bounded lane carries only the marker `{graphId, canonicalGraphDigest}` — never `realizedGraphDigest` (it does not exist until completion) and never the document inline (B10). When an evidence provider lands, the document can move behind an evidence reference without changing the binding rule.
- One graph per run. The full plan bytes stay out of the lean scenario-output endpoint (existing payload doctrine: `sda-api-v1.authority.json:35-41`).

### 4.2 Events bind to graph identity

Binding rule (ids over parsing; `cellExecutionId` is never parsed):

1. `graphId` + `canonicalGraphDigest` from the run graph document identify the plan version; events that carry them (JS/Java/Go/C++ shapes) can be checked against it.
2. `cellId` binds cell testimony to a plan cell (only `cellId` binds; `cellExecutionId`, `occurrenceId` and `iterationId` are run-scoped and disambiguate repeat executions — in C# `occurrenceId` equals `cellExecutionId`, `:427, :1056`). Planned-unobserved nodes are every graph cell with no matching testimony; recurrence needs a display/aggregation rule for multiple executions of one cell (C6).
3. `edgeId` on edge testimony binds to a plan edge; `sourceCellExecutionId` binds it to the observation that routed it.
4. `semanticAddress` is the declared fallback join for events without a matching id (already the join key of the server-side projection).
5. `selectedEdgeIds` reconstructs the taken path **only when the event survives truncation**. Today the host nulls an entire oversized payload (`buffer.ts:62-70`), so binding rules 2–5 fail on exactly the largest cells; first the truncation rule must preserve key fields (ids, disposition, variant, altitude, logicalOrder, graph identity), then this rule holds. `admissionDisposition` distinguishes `buffered`/`cancelled` from `admitted`.
6. C# additions required for this rule (B2): on cell testimony `graphId`, `canonicalGraphDigest`, `realizedGraphDigest`, `inputContractId`, `inputDigest`, `executionAuthorityId`, `authorityDigest`, `outcomeDigest`; on edge testimony `destinationPortId` and edge/source digests; plus the shapes decision (declare or drop `inputShape`/`outcomeShape`) and no `groupId: null`. Until then, the platform can bind by `cellId`/`edgeId` alone but cannot verify the graph version.

### 4.3 Viewer renders layout and primitive assets dynamically

- **Input:** the declared view (`circuit-view.v1`, collapsed to the nearest enclosing cell) fed by the run graph projection plus live node states keyed by `cellId`/`edgeId` — never every raw cell by default. The authored bundle is rendered, if at all, as a **comparison candidate** in a labelled side panel — never as the trace surface.
- **Layout:** keep the deterministic pure-function contract (`geometry.js:52-87`) but replace single-column stacking with altitude layers (`scenario -> mechanic -> provider -> physical`), branch rails for selection edges, and join/fan-out grouping from `edgeGroups`. Planned nodes render unlit first; observed cells light; failures mark; both branches are drawn with unselected edges as no-path (the flywheel's three honest states, `circuit-view-flywheel.md:76-82`). **Granularity belongs to the view model, not ad hoc layout:** equity is 242 planned/180 observed cells and the agent lane 985/703 (`circuit-view-flywheel.md:112`); the declared view collapses to the nearest enclosing cell and presentations cap detail (`detailCellLimit` 30). Lay out the collapsed view by default; expand on demand.
- **Primitives:** a declared mapping from `altitude`/`kind` to primitive token and material; the platform's current code tables (`scl-theme.ts:20-70`) become the fallback for the declared table (B7). Accessibility text (outline, inspector) is generated from the same payload rather than the fixed projection.
- **Server-side view model:** the declared `read-capability-circuit` view (`circuit-view.v1`: nodes `{cellId, kind, altitude, label, parentId, status, durationMilliseconds}`, edges `{edgeId, kind, from, to, selected, selectsVariant}`) is the ready-made canonical view; the platform can consume it instead of reimplementing the join, provided it is installed in the pinned generation and exposed per run.

### 4.4 Media assets map by primitive rather than by bundle

- Replace `subject definition -> whole bundle -> iframe` as the live-path asset model with `primitive/shape token -> material asset`, referenced by the declared mapping. The content lab already stores materials per primitive (`authority`, `branch`, `convergence`, `decision`, `event`, `evidence`, `fan-out`, `human-approval`, `input`, `outcome`, `provider`, `provider-port`, `rejection`, `termination`, `validation`) and the platform audit records the vocabulary gap.
- Media registry stays the durable store (`media.asset`, `media.asset_revision`, `media.bundle_member`; schema `tables_columns.csv:66-100`): primitive assets are revisions bound to a primitive key, and bundles remain editions for comparison/teaching. The viewer composes base shapes + materials; nothing is per capability.
- Bundle URL resolution (`publish-estate-topology.sql:50-86`) remains for the comparison candidate only.

---

## 5. Phased path (smallest first)

| Phase | Scope | Acceptance | Non-blocking risks |
| --- | --- | --- | --- |
| **0 — Pin the join (read-only)** | Record the join keys (`graphId`, `canonicalGraphDigest`, `cellId`, `edgeId`, `semanticAddress`) and verify what the pinned generation carries: is `read-capability-circuit` installed (estate rows), and does the C# lane emit `cellId`/`edgeId` (it does). No producer/consumer change. | A run's event payloads are listed with join keys; generation-34 presence of the declared view is recorded; the largest current testimony is measured against the 4 KB host budget; equity's public projection size is measured. | (a) None on view availability — `read-capability-circuit` is present in generation 34 (review §7.1). (b) The C# target fails its testimony schema in both directions: omitted required members (`graphId`, digests, `inputContractId`, `inputDigest`, `executionAuthorityId`, `authorityDigest`, `outcomeDigest`, `destinationPortId`), undeclared `inputShape`/`outcomeShape`, and `groupId: null` (B2). |
| **1a (SDA) / 1b (platform) — Smallest dynamic trace** | 1a: truncation preserves the key fields and a declared public graph projection (never the raw plan) is emitted from `onPlan` and served for the run. 1b: platform binds by id through the declared view model, collapsed by default. Authored bundle remains a comparison candidate. | On staging, observing **one** declared capability lights its actual cells in execution order with planned-unobserved/observed/failed distinguishable; the same view works for a capability with no authored bundle; no per-capability code. | Graph delivery timing (B11); interface-authority change (B9); payload channel (B10). |
| **2 — Edge and branch identity** | Enrich C# testimony to full schema conformance (eight required cell members, the shapes decision, `groupId` non-null) and edge port/digest fields (schemas `cell-execution-testimony.schema.json`, `edge-execution-testimony.schema.json`); platform renders edges, admission dispositions and both branches; run graph identity is verified per event. | A run with selection and recurrence shows the taken path, buffered joins, and unselected branches; event-to-graph identity is validated; a mismatched graph digest is refused, not rendered. | Schema conformance across targets; lane payload size unchanged (identity fields are scalars). |
| **3 — Layout and assets by primitive** | Altitude-layered layout as declared presentation data; primitive-keyed media mapping replaces bundle-by-subject on the live path; accessibility outline generated from the payload. | A capability renders with declared primitive materials at every altitude with zero per-capability assets; bundle editions render beside it and are labelled comparison. | Media registry migration; mapping table governance. |
| **4 — Blueprint comparison** | Render blueprint cells/edges (when they exist) as an explicitly labelled comparison candidate next to the runtime graph; keep `BLUEPRINT_EDGES_ABSENT`/`CIRCUIT_TOPOLOGY_ABSENT` visible as findings. | Comparison is side-by-side, provenance-labelled, and never the trace source; absence of blueprint edges is shown as a finding, not substituted. | Blueprint edge backfill is not required and not a gate. |

Phase 0 records the validated inspection SQL for its three measurements (declared-view presence in generation 34; largest current testimony event size; equity public projection size) alongside the evidence, so the counts are reproducible rather than asserted.

### Non-goals

- No blueprint tables as a trace source; no prerequisite backfill of `model.blueprint_edge`.
- No per-capability authored layout, glyphs or geometry in code; presentation mapping is declared data (see the agent guard in `sfx-embody/docs/implementation-plan-circuit-view.md:132-146`).
- No inline graph in the bounded observation payload; no resurrection of demo UX, launcher correlation, or legacy `sidefx-cli` wiring.
- No change to execution semantics, scheduler ordering, testimony content for non-identity fields, or the lean scenario-output doctrine.
- No attempt to make the authored bundle the dynamic renderer; bundles stay comparison/teaching editions.

### Open questions

1. **Resolved (transport):** the kernel emits the public projection at `onPlan` as a distinct observation record; the host holds it per run outside `RunBuffer` and serves `GET /v1/runs/{runId}/graph`; the bounded lane carries only the `graph.captured` marker `{graphId, canonicalGraphDigest}`. An evidence reference can replace the host store once a provider lands (stubbed today: `server.ts:267-274`).
2. **Resolved:** the view is landed/installed and present in generation 34 (B13; presence query run — review §7.1).
3. **Resolved:** fix in the scheduler — only it holds the values the digests are computed from (B2).
4. **Resolved:** default to the declared view model; client layout operates only on that view's output.
5. Who owns the `altitude/kind -> primitive -> material` mapping: estate declaration (preferred) or platform publication?

---

### CRUD backlog (declared changes implied)

| # | Declaration | Kind | Phase |
| --- | --- | --- | --- |
| C1 | Truncation key-field set for observation events (ids, disposition, variant, altitude, logicalOrder, graph identity) | declared observation rule | 1a |
| C2 | `GET /v1/runs/{runId}/graph` — public projection, digest-addressed | declared sda-api operation | 1a |
| C3 | `graph.captured` marker event `{graphId, canonicalGraphDigest}` | declared lane field | 1a |
| C4 | `altitude/kind -> primitive -> material` mapping | declared presentation data | 3 |
| C5 | Primitive-keyed media bindings in the registry | media rows | 3 |
| C6 | Recurrence display rule (multiple executions per cell) | declared view rule | 2 |

## 6. Research index

- SDA graph and testimony: `compiler.js`, `overlay-resolver.js`, `scheduler.js`, `SemanticExecutionGraphScheduler.cs`, `KernelObservation.cs`, `InvocationBoot.cs`, `CommandCarrier.cs`, `KernelEntry.cs`, `command-carrier.mjs`, schemas `kernel/schemas/cell-execution-testimony.schema.json`, `kernel/schemas/edge-execution-testimony.schema.json`.
- Java lane: `languages/java/src/main/java/scenario/kernel/platform/SemanticExecutionGraphScheduler.java` (testimony-shape reference alongside the C# scheduler).
- Estate truth: `sfx-embody/sql/migrations/emit-declared-routing.sql`, `sfx-embody/docs/authoring-altitude-model-stubs-2026-09-21/tables_columns.csv`.
- Transport: `services/sda-api/src/{estate,observation,buffer,supervisor,server,config}.ts`, `interfaces/sda-api/sda-api-v1.authority.json`.
- Platform: `sfx-platform/{components/circuit/*, lib/live-trace.ts, components/estate/*, scripts/publish-estate.mjs, scripts/sql/publish-estate-topology.sql, generated/estate-publication.json, contracts/estate.ts, docs/visual-integration-audit.md}`.
- Citation pinning: sfx-platform references resolve at commit `fff898c` (working tree committed 2026-09-23); pin further citations to that commit.
- View-model prior art: `sfx-embody/docs/{circuit-view-flywheel,implementation-plan-circuit-view}.md`; SDA plan `docs/sda-api-live-platform-integration-2026-09-22.md`.
