# Review — dynamic execution-graph trace plan (2026-09-23)

**Subject:** `docs/dynamic-execution-graph-trace-plan-2026-09-22.md` (untracked when reviewed).
**Audience:** the engineering team, and the plan's author for its revision.
**Status:** Review record. Read-only. No source, estate or platform change was made. One live estate query was run inside a transaction ending in `ROLLBACK`.
**Method:** About 30 of the plan's code, schema, document and data citations were checked against source:

- `scenario-driven-architecture` at HEAD `a1e8f23`
- `sfx-platform` at HEAD `5678d16` plus its working tree (see C8)
- `sfx-embody`
- `content-creation-mission`

One estate query was run against the current model (34), and the recorded testimony was scanned for size. Section 7 has everything needed to reproduce this.

---

## 1. Verdict

The diagnosis stands. The platform pre-renders because publication resolves authored bundles. The composed graph is composed, held and consumed inside the process, and never published for a run. The live mapping has no graph to bind to. The principle (the composed execution graph is the sole source of truth for the trace) is correct, and so are the non-goals.

Four findings (R1–R4) change the target design before Phase 1 can be built. Nine corrections (C1–C9) fix claims or citations. Of the five open questions, two are answered by this review (Q2, Q3), two are narrowed (Q1, Q4), and one stays open (Q5).

---

## 2. Findings that change the design

### R1 — The event-payload bound deletes the join keys, not only the heavy detail

| | |
| --- | --- |
| Evidence | Any event whose serialized payload exceeds `payloadByteBound` gets `payload = null`, plus `truncated`, `byteLength` and `evidenceRef` (`services/sda-api/src/buffer.ts:65-70`). The declared doctrine requires this: "an oversized payload is replaced by an evidence reference" (`interfaces/sda-api/sda-api-v1.authority.json:37`). The bound is 4,096 bytes (`sda-api-v1.authority.json:30`; `services/sda-api/src/config.ts:33`). The kernel's own declared per-event budget defaults to 64 KB, with 512 KB per invocation (`languages/csharp/src/ScenarioKernel/bootstrap/KernelObservation.cs:155-156`). |
| Impact | An oversized cell testimony reaches the lane with no `cellId`, `cellExecutionId`, `selectedEdgeIds`, `disposition` or `outcomeVariant`. Binding rules 2–5 (§4.2) fail on exactly the provider cells whose shapes and `providerEvidence` make them large. §4.2 rule 5 says `selectedEdgeIds` rebuilds the taken path when events are filtered or truncated. For truncation, that is false. |
| Measured so far | The recorded testimony predates attached shapes: 16,217 cell-testimony objects in the `sfx-embody/evidence` runs of 2026-09-19 peak at 2,111 bytes (p50 1,503; 0 over 4,096). Input and outcome shapes were attached to C# testimony on 2026-09-21 (`3d6d32e`). No sample taken since then has been sized. The risk is real and not yet measured (M1, §9). |
| Required change | Declare a set of **key fields that survives truncation**: `testimonyType`, `cellId`/`edgeId`, `cellExecutionId`, `sourceCellExecutionId`, `destinationCellId`, `cellAltitude`, `disposition`/`admissionDisposition`, `outcomeVariant`, `selectedEdgeIds`, `logicalOrder`, `iterationId`, and graph identity. Only the heavy members (`inputShape`, `outcomeShape`, `providerEvidence`) move behind the evidence reference. Reconcile the two declared budgets (64 KB in the kernel against 4 KB in the API) so one of them governs. Add both to B10. |

### R2 — The captured plan cannot be published as it stands

| | |
| --- | --- |
| Evidence | The C# compiler deep-clones each port binding into the cell's `execution.configuration.binding` (`languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphCompiler.cs:170-190`, assignment at `:181`). Before compiling, the boot expands credential `storeLocator` references (for example `%LOCALAPPDATA%\sfx\vault`) into absolute paths on the host, including those under `credentialAuthorities` (`languages/csharp/src/ScenarioKernel/bootstrap/CredentialRealization.cs:143-162, 184-210`, called at `InvocationBoot.cs:127`). The captured compile state also carries the invocation `input` (`SemanticExecutionGraphCompilationProvider.cs:56`), and `captured["plan"]` is that whole state (`InvocationBoot.cs:158`). |
| Impact | §4.1 serves "cells[] … overlay" taken from `captured["plan"]` to a browser on the Azure staging site. That would publish expanded credential-store paths on the host, credential authority references, full operation and transformation declarations, provider binding detail, and the user's input. This goes against the plan's own lean-payload doctrine (`sda-api-v1.authority.json:35-41`). |
| Required change | The run graph document is a **declared public projection** of the plan, never the plan itself. At minimum, cells carry `{cellId, parentCellId, altitude, execution.kind, semanticAddress, input.portId, outcome.portId, contractIds, outcome variants, terminal}`, and edges carry `{edgeId, kind, from, to, selectsVariant, groupId, joinSlotId, recurrenceAuthorityId}`, plus `edgeGroups`, `decompositions` (ids only), and `graphId`/`canonicalGraphDigest`. No `configuration`, no `sourcePointers`, no overlay bindings. Declare it as a contract (K3) so every language host emits the same projection. |

### R3 — The declared circuit view is already installed and proven live

| | |
| --- | --- |
| Evidence | The embody circuit-view plan cited by B13 records `read-capability-circuit` as **landed and installed** (`sfx-embody/docs/implementation-plan-circuit-view.md:102`). It was re-declared with `plannedCells`/`plannedEdges` input and an `attestation` output (`:108`). `read-circuit-presentation` is installed (`:103`). The circuit format is **done end to end and real-time**: it streams box by box in execution order (`:106`), reachable as `sfx capability observe <any-capability> --format circuit` (`:9`). The flywheel records a generic renderer lighting two capabilities with zero per-capability code (`sfx-embody/docs/circuit-view-flywheel.md:112`). In SDA, `CommandCarrier` captures the plan when the operation declares formats (`CommandCarrier.cs:274-278`) and places the served view as `observation.circuitView` (`:341`). The live query (§7.1) confirms all three reads are installed in **model 34**. |
| Impact | Q2 is answered: yes. Most of what §4.3 proposes to build in the platform (join the plan with testimony, derive node states, draw planned-unobserved nodes unlit) already exists as declared authority, proven on the CLI. |
| Required change | Q4 defaults to the declared view model. The platform consumes `circuit-view.v1` fed by the run graph projection (R2) plus the lane testimony, and any client layout works only on the view's nodes and edges. Only the parts that are still pending stay on the plan: CV-B fragments (`:104`) and per-run exposure through the API. |

### R4 — Laying out every raw cell does not scale to the demo capability

| | |
| --- | --- |
| Evidence | Structural attestation counts (`sfx-embody/docs/circuit-view-flywheel.md:112`), in planned cells / observed cells: **equity 242 / 180** (the v1 demo capability, `docs/sda-api-live-platform-integration-2026-09-22.md` §3.2), compose 244 / 182, model lane 654 / 451, agent lane 985 / 703. The declared view collapses equity to 19 nodes and 18 edges using the nearest-enclosing-cell rule (`implementation-plan-circuit-view.md:102`). The presentation policy declares `granularity.detailCellLimit 30` (`:103`). |
| Impact | §4.3 lays out every cell in altitude layers (`scenario → mechanic → provider → physical`). For equity that is 242 boxes on the demo, which does not read as a circuit. |
| Required change | The plan needs a granularity rule, and the declared view model already has one: render the collapsed view by default and drill down within the declared detail limit. The plan must also say how several executions of one cell (recurrence, `iterationId`) show on one node (see C4). |

---

## 3. Corrections

| # | Plan location | Plan says | Finding | Evidence |
| --- | --- | --- | --- | --- |
| C1 | B1, B11, §2.2 | The graph is "not published"; graph identity goes into `evidence.graph` "and nothing else"; B11 timing is medium. | An `onPlan` callback already exists. It fires when the compile step's state enters the carrier: `OnState` runs after each carrier operation, and compile precedes execute. So it fires before the scheduler dispatches and before any testimony. `CommandCarrier` already uses it. This is the ready place to emit the graph ahead of events, and B11 drops to **low**. | `InvocationBoot.cs:29, 154-162, 226`; `DeclaredOperationCarrier.cs:104`; `SemanticExecutionGraphCompilationProvider.cs:47-56` ("read -> compile -> execute"); `CommandCarrier.cs:278, 415` |
| C2 | §4.1 | Build `{…realizedGraphDigest, overlayId, targetId, overlay…}` from `captured["plan"]`, "no recompilation". | At capture time `captured["plan"]` is the compile state: graph, `canonicalGraph`, `canonicalGraphDigest`, `input`. It holds no overlay. `realizedGraphDigest` is rebuilt **after the run** from the execute step's `overlayBindings` configuration. A document sent before execution can carry only canonical identity; realized identity is a completion-time fact. | `InvocationBoot.cs:181-183, 369-372, 600-626`; `SemanticExecutionGraphCompilationProvider.cs:54-56` |
| C3 | B2, Q3 | C# omits graph identity (cell) and port/digest fields (edge). | Understated. C# testimony fails its declared schema in **both directions**. The cell record omits eight required members: `graphId`, `canonicalGraphDigest`, `realizedGraphDigest`, `inputContractId`, `inputDigest`, `executionAuthorityId`, `authorityDigest`, `outcomeDigest`. It emits `inputShape`/`outcomeShape`, which the schema does not declare under `additionalProperties: false`. The edge record can emit `groupId: null`, where the schema requires a string. This is a conformance defect, and it **answers Q3**: fix it at the scheduler. The input and outcome digests need values only the scheduler holds, so a lane projection cannot produce them. | `SemanticExecutionGraphScheduler.cs:419-438, 487-496, 1048-1068, 1362`; `kernel/schemas/cell-execution-testimony.schema.json:6-7`; `kernel/schemas/edge-execution-testimony.schema.json:6-7` |
| C4 | §4.2 rule 2 | "`cellId` + `occurrenceId` bind cell testimony to a plan cell." | `occurrenceId` is a run-scoped value: in C# it equals `cellExecutionId`. Only `cellId` binds to the plan. `cellExecutionId`, `occurrenceId` and `iterationId` tell repeat executions apart, and the plan has no rule for aggregating them onto one node. | `SemanticExecutionGraphScheduler.cs:427` |
| C5 | §2.1 Compile row | Cites `languages/typescript/runtimes/node/semantic-execution-graph/compiler.js`. | The live delivery (C#) compiles with `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphCompiler.cs`, and `compiler.js` is the Node twin. The shapes match, but the run graph document will come from the C# compiler, and R2's configuration exposure was confirmed there. | `SemanticExecutionGraphCompiler.cs:155-190` |
| C6 | B3, §2.4 diagram | "Six fixed node ids." | **Four**: `input`, `event`, `responsibility`, `outcome`, joined by three edges. `live-trace.ts` maps onto those four. | `sfx-platform/scripts/publish-estate.mjs:341-376`; `sfx-platform/lib/live-trace.ts:43-55, 68-76` |
| C7 | B2 | Java: `semantic/.../SemanticExecutionGraphScheduler.java:656`. | The path is `languages/java/src/main/java/scenario/kernel/platform/SemanticExecutionGraphScheduler.java`. The claim itself holds (`destinationPortId` at `:656`). | — |
| C8 | Evidence columns throughout | Line citations into `sfx-platform`. | Seven `sfx-platform` files are modified and uncommitted, and `scripts/sql/publish-estate-topology.sql` is untracked. All were edited 2026-09-23 09:10–09:14, after HEAD `5678d16` (08:49). The plan cites line numbers in `publish-estate.mjs`, `capability-circuit-panel.tsx`, `contracts/estate.ts`, `generated/estate-publication.json` and the untracked SQL from that working tree. Commit the working tree or pin the citations to a commit, or the line numbers will drift. | `git status` in `sfx-platform` (§7.3) |
| C9 | Title, filename | 2026-09-22. | The file was written 2026-09-23 11:56. | file timestamp |

---

## 4. Open questions — disposition

| Q | Question | Disposition |
| --- | --- | --- |
| Q1 | Where the run graph document lives. | **Narrowed.** The host owns no database handle (`sda-api-v1.authority.json:39`), so it cannot compile the graph; the CLI child has to send it. The plan names where the graph is served but not how it reaches the host. Recommendation: at `onPlan` time (C1) the kernel emits the declared public projection (R2) as a distinct observation record. The host holds it per run **outside** `RunBuffer`, serves it at a declared `GET /v1/runs/{runId}/graph`, and appends only a small `graph.captured` marker `{graphId, canonicalGraphDigest}` to the lane. Realized identity follows at completion (C2). |
| Q2 | Does generation 34 carry `read-capability-circuit`? | **Answered: yes.** `read-capability-circuit`, `read-circuit-presentation` and `read-observation-projection` are all in current model 34 (§7.1). |
| Q3 | Enrich C# testimony at the scheduler, or in a lane projection? | **Answered: at the scheduler** (C3). |
| Q4 | Generic client layout, or the declared view model? | **Narrowed: the declared view model** (R3, R4). A client layout works only on `circuit-view.v1` nodes and edges. |
| Q5 | Who owns the `altitude/kind → primitive → material` mapping? | **Open.** The plan's preference (estate declaration) is the one consistent with ADR-0015: capabilities and their data are change documents installed into the estate. |

---

## 5. Claims verified

| Plan claim | Verified against |
| --- | --- |
| Principle: a declared route is never presented as observed execution; three honest states. | `sfx-platform/components/circuit/circuit-viewer.tsx:28`; `sfx-embody/docs/circuit-view-flywheel.md:76-82` |
| Compiler cell, edge, decomposition and slot shapes (Node) | `compiler.js:100-130, 182-199, 240-301, 380-434` |
| JS testimony carries graph identity and edge port/digests. | `scheduler.js:401-411, 560-573` |
| C# cell and edge testimony field lists | `SemanticExecutionGraphScheduler.cs:419-438, 487-521, 1048-1068` |
| The stderr `SFX_OBSERVATION` emitter and the altitude-filtering sink | `KernelEntry.cs:637-645`; `KernelObservation.cs:206-241` |
| `--trace` selects every observation altitude (sda-api passes it). | `KernelEntry.cs:88, 369-385`; `services/sda-api/src/estate.ts:58-62`; `supervisor.ts:119` (`SIDEFX_OBSERVE=1`) |
| The API parses `SFX_OBSERVATION` lines; event kind is `observationType`; no graph resource. | `services/sda-api/src/observation.ts:9-24`; `interfaces/sda-api/sda-api-v1.authority.json` |
| The server-side plan+testimony join (`read-observation-projection`) is consumed in-process. | `InvocationBoot.cs:233-300` |
| The live delivery is the C# host. | `sfx-embody/sfx.config.json:5-14` (`KernelEntry.exe`) |
| Generation 34: 67 blueprints, 1,886 cells, 0 edges; 112 of 329 capabilities without a bundle | `sfx-platform/generated/estate-publication.json:9, 17-35`. The blueprint counts and `BLUEPRINT_EDGES_ABSENT` are also at HEAD. The 112-of-329 figure (`capabilitiesWithoutAuthoredCircuit`) and `CIRCUIT_TOPOLOGY_ABSENT` exist **only in the uncommitted working tree** (C8). |
| `model.blueprint_edge` is empty across the estate; routing is declared on the capability envelope. | `sfx-embody/sql/migrations/emit-declared-routing.sql:17-31` |
| `live-trace.ts` hardcodes step, phase and altitude vocabularies and consults no `cellId`, `edgeId` or `semanticAddress`. | `sfx-platform/lib/live-trace.ts:32-76` |
| Boundary lens: fixed nodes and three fixed edges; `graphDigest` digests that object. | `sfx-platform/scripts/publish-estate.mjs:330-395` (count corrected in C6) |
| The content lab holds 15 primitive material folders. | `content-creation-mission/outputs/component-enhancements/` (15 primitive folders plus `guides/`) |

## 6. Not verified in this review

These were not re-checked, so their citations remain the plan's:

- `overlay-resolver.js:3-31`
- `server.ts` routes and the evidence stub
- `CommandCarrier.cs:396-420` (beyond the `onPlan` use)
- `command-carrier.mjs`
- `sfx-platform` `capability-circuit-panel.tsx`, `circuit-frame.tsx`, `geometry.js`, `layout.ts`, `scl-theme.ts`, `contracts/estate.ts`, `publish-estate-topology.sql`, `docs/visual-integration-audit.md`
- `sfx-embody/docs/authoring-altitude-model-stubs-2026-09-21/tables_columns.csv`

---

## 7. Inspection evidence

### 7.1 Estate query: are the circuit reads installed? (validated live, ROLLBACK)

Run from `C:\lab\repos\sfx-embody` with `node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <file>`. It printed `MIGRATION ROLLBACK COMPLETE`, and nothing was written.

```sql
BEGIN TRANSACTION;
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT 'r1_current_model' AS result_set, @model AS estate_model_pk;
SELECT 'r2_presence' AS result_set, v.capability_id, n.namespace_id,
       CASE WHEN ec.capability_pk IS NULL THEN 0 ELSE 1 END AS in_current_model,
       ec.capability_version_pk,
       'sha256:' + LOWER(CONVERT(varchar(64), sod.definition_digest, 2)) AS definition_digest,
       co.byte_length
FROM (VALUES (N'read-capability-circuit'), (N'read-circuit-presentation'), (N'read-observation-projection'),
             (N'resolve-equity-market-price-evidence')) v(capability_id)
LEFT JOIN model.capability c ON c.capability_id = v.capability_id
LEFT JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk
LEFT JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
LEFT JOIN model.semantic_object_definition sod ON sod.semantic_object_definition_pk = ec.semantic_object_definition_pk
LEFT JOIN source.content_object co ON co.content_object_pk = sod.canonical_content_pk
ORDER BY v.capability_id;
ROLLBACK TRANSACTION;
```

Result (2026-09-23): current model **34**.

| capability_id | namespace | in model 34 | capability_version_pk | definition_digest (prefix) |
| --- | --- | --- | --- | --- |
| `read-capability-circuit` | `sidefx:capabilities` | 1 | 910974 | `sha256:e47bcfac12b0…` |
| `read-circuit-presentation` | `sidefx:capabilities` | 1 | 640913 | `sha256:b64e9e2fbdc1…` |
| `read-observation-projection` | `sidefx:capabilities` | 1 | 910965 | `sha256:ddd356061087…` |
| `resolve-equity-market-price-evidence` | `sidefx:capabilities` | 1 | 200783 | `sha256:d7962ce110ec…` |

### 7.2 Testimony size scan (recorded evidence)

A Python walk over `sfx-embody/evidence/capability-wiring-audit-20260919/*.run.json` and `sfx-embody/evidence/architecture-review-20260919/*.json` collected every object whose `testimonyType` is `cell-execution-testimony.v1` and measured its compact JSON length:

- 16,217 objects, counting the same object again where it is nested in more than one place
- max 2,111 bytes, p50 1,503 bytes, 0 over 4,096
- `inputShape` occurs 0 times in that evidence

C# shape attachment dates from `3d6d32e` (2026-09-21), so this sample predates shapes. It bounds testimony without shapes only. M1 (§9) has to size a current run.

### 7.3 Working-tree state behind the plan's `sfx-platform` citations

`git status` in `sfx-platform` (HEAD `5678d16`, committed 2026-09-23 08:49):

- Modified: `components/estate/capability-circuit-panel.tsx`, `contracts/estate.ts`, `generated/circuit-projections.json`, `generated/estate-publication.json`, `generated/publication-manifest.json`, `lib/publication-validation.ts`, `scripts/publish-estate.mjs` (605 insertions, 259 deletions)
- Untracked: `scripts/sql/publish-estate-topology.sql`
- Modified between 09:10 and 09:14. The plan file was written at 11:56.
- At HEAD, `generated/estate-publication.json` has no `capabilitiesWithoutAuthoredCircuit` count and no `CIRCUIT_TOPOLOGY_ABSENT` finding. The plan's B4/B5 figure "112 of 329" and its `:84284-84295` citation exist only in the working tree.

---

## 8. Change backlog implied by the findings

Classified under ADR-0013 and ADR-0015. Resolver code is limited to the C# kernel bodies. Everything else is a declaration, except the sda-api host, which the integration plan treats as an execution detail (`docs/sda-api-live-platform-integration-2026-09-22.md` §3).

| # | Change | Home | Kind | Phase | From |
| --- | --- | --- | --- | --- | --- |
| K1 | Declare the key fields that survive truncation; the host keeps them when a payload exceeds the bound and moves only heavy members behind the reference. | `interfaces/sda-api/sda-api-v1.authority.json` payload doctrine; `services/sda-api/src/buffer.ts` | interface authority + host | 1a | R1 |
| K2 | Reconcile the kernel event budget (64 KB) with the API bound (4 KB); declare which governs. | kernel observation authority `eventByteBudget`; `sda-api-v1.authority.json` limits | declaration | 0 → 1a | R1 |
| K3 | Declare the public run-graph projection contract (fields per R2; no configuration, pointers or bindings). | `kernel/schemas/` (or an estate contract row) | contract | 1a | R2 |
| K4 | Emit the K3 projection at `onPlan` as a distinct observation record; declare the record kind. | C# kernel boot (`InvocationBoot.cs` / `KernelEntry.cs`); observation schema | resolver + schema | 1a | C1, Q1 |
| K5 | Declare `GET /v1/runs/{runId}/graph`; the host keeps the projection per run outside `RunBuffer`; the lane carries a `graph.captured` marker. | `sda-api-v1.authority.json`; `services/sda-api` | interface authority + host | 1a | Q1 |
| K6 | C# testimony conformance: add the eight required cell members and the edge members (`graphId`, `canonicalGraphDigest`, `edgeAuthorityDigest`, `sourceOutcomeDigest`, `destinationPortId`); declare or remove `inputShape`/`outcomeShape`; omit rather than null `groupId`. | `SemanticExecutionGraphScheduler.cs`; testimony schemas | resolver + schema | 2 (graph identity scalars can land in 1a) | C3 |
| K7 | Add a declared rule for aggregating repeat executions of one cell (recurrence, iteration) into one node state. | `read-capability-circuit` (estate) | declaration | 1b | C4, R4 |
| K8 | The platform binds by id through `circuit-view.v1` (collapsed by default) and retires the step/phase/altitude mapping in `live-trace.ts`. | `sfx-platform` | platform | 1b | R3, R4 |
| K9 | Declare the `altitude/kind → primitive → material` mapping. | estate (per Q5) | declaration | 3 | B7 |
| K10 | Bind media by primitive key. | estate media registry | declaration | 3 | B6 |
| K11 | Commit or pin the `sfx-platform` working tree the plan cites. | `sfx-platform` | repository hygiene | before 0 | C8 |

---

## 9. Revised phase ladder

| Phase | Change from the plan |
| --- | --- |
| **0 — Pin the join** | Add three measurements. **M1:** largest cell and edge testimony on a current `--trace` run of equity, with shapes attached, compared with 4,096 bytes. **M2:** byte size of the K3 projection for equity (242 cells). **M3:** view presence in model 34 (done in §7.1, installed). Do K11 first. |
| **1a — SDA: graph and lane** | K1, K2, K3, K4, K5. Acceptance: a run's projection is served before the first cell testimony, carries no configuration, and every lane event keeps its key fields whatever its size. |
| **1b — Platform: bind by id** | K7, K8. Acceptance as in the plan's Phase 1 (one capability lights its actual cells in order, works without an authored bundle, no per-capability code), rendered through the collapsed declared view. |
| **2 — Edge and branch identity** | K6 (C# conformance), then as the plan describes. |
| **3, 4** | Unchanged: K9, K10, blueprint comparison. |

---

## 10. Correction status (re-check 2026-09-23, plan as saved 12:16)

The plan now carries "corrected 2026-09-23". All four design findings were adopted in substance. What remains is mostly consistency: the edits changed the sections the findings named, but other sections that repeat the same claims were not updated. One new factual error was introduced (the pin commit).

| Item | Status | Remaining |
| --- | --- | --- |
| R1 truncation | **Partly fixed.** §4.2 rule 5 rewritten, Phase 0 measures testimony against 4 KB, Phase 1a preserves key fields. | B10 still describes only the graph exceeding the bound. The kernel-versus-API budget reconciliation (K2, 64 KB vs 4 KB) appears nowhere. The "Not exposed" bullet in §3 still says the keys exist on the lane and only the graph is missing, which is false for oversized events. |
| R2 public projection | **Partly fixed.** §4.1 bullet 1 requires a declared projection and never the raw plan. | B1's resolution still reads "Emit the captured plan as a run artifact (canonicalGraph + overlay + digests)". |
| R3 declared view | **Fixed.** B13 rewritten; Q2–Q4 marked resolved. | Q2 still says "remaining check is one query", but that query was run (§7.1: installed in model 34). Phase 0 risk (a) "may not be installed" and §4.3 "provided it is installed" are stale. |
| R4 granularity | **Fixed** in §4.3 Layout. | §4.3 Input and B8's resolution still describe laying out every raw cell from the run graph document. |
| C1 `onPlan` | **Fixed** in B11 (now low). | §2.2 still says graph identity reaches `evidence.graph` "and nothing else" and does not name `onPlan`. |
| C2 canonical-only | **Partly fixed.** §4.1 bullet 2 states it. | **New contradiction:** §4.1 bullet 3's `graph.captured` marker carries `realizedGraphDigest`, which does not exist at `onPlan` time. |
| C3 C# conformance | **Fixed** in B2 and Q3. | §4.2 rule 6, Phase 0 risk (b) and Phase 2 scope still list only graph identity and edge fields. They omit the five other required cell members, the shapes decision and the `groupId: null` fix. |
| C4 `occurrenceId` | **Partly fixed.** A recurrence note was added. | Rule 2 still states "`cellId` + `occurrenceId` bind cell testimony to a plan cell"; only `cellId` binds. |
| C5 C# compiler | **Fixed** (§2.1 Compile row). | — |
| C6 four node ids | **Fixed** in §2.3 item 3 and the §2.4 diagram. | B3 still says "six fixed node ids". |
| C7 Java path | **Resolved by removal** (B2 no longer cites Java). | — |
| C8 uncommitted citations | **Fixed in substance, pinned wrong.** The sfx-platform working tree was committed as `fff898c` (2026-09-23 12:16:33). | The research index says the citations are "pinned to commit `5678d16`". They are not: `5678d16` has no `scripts/sql/publish-estate-topology.sql` and no `CIRCUIT_TOPOLOGY_ABSENT`. The citations match `fff898c`. The instruction to "commit the current working tree (7 modified + 1 untracked)" is stale. |
| C9 date | **Fixed** (title). | — |
| Q1 | **Not updated.** | §4.1 now implies the answer (emit from `onPlan`, serve per run). Q1 should record the transport: the child sends the projection as a distinct observation record, and the host holds it outside `RunBuffer`. |

---

## Resolution (2026-09-23; plan commits `6cd77d1`, `703aed6`)

All findings above are closed in `docs/dynamic-execution-graph-trace-plan-2026-09-22.md`; "Still open" cells record the state at review time and are superseded:

- **R1 / B10 / K2 (truncation):** B10 states payload nulling, key loss, 64 KB vs 4 KB, the unsized risk, the key-field set, and shapes/`providerEvidence` behind the evidence reference; §3 qualified for oversized events; Phase 0 measures; C1 backlog.
- **R2 / B1:** declared public projection (never the raw plan) with exact cell/edge fields, emitted from `onPlan`.
- **R3 / Q2 / Q4:** view installed and present in generation 34; no install-conditional text remains; Q4 defaults to the declared view model.
- **R4 / B8:** collapsed view (`detailCellLimit` 30) in §4.3 input, B8 resolution, and Phase 1b.
- **C1–C9 / K1–K4 / Q1:** B11 low with `onPlan`; canonical identity only, marker `{graphId, canonicalGraphDigest}`, held outside `RunBuffer`; rule 2 cellId-only; rule 6 / Phase 0(b) / Phase 2 full conformance scope; C# compile citation; four ids; Java path listed; citations pinned `fff898c`; date marked; Q1 transport resolved.
- **Process:** template substance present (analysis, validated inspection SQL in Phase 0, CRUD backlog C1–C6); the plan keeps its own structure.

---

## 11. Verification of the resolution record (re-check 2026-09-23, plan at `703aed6`)

Every design finding (R1–R4) and correction (C1–C9) was re-checked against the plan text; all are closed. The B2 schema line citations were checked: cell schema `:7, 20-23, 39` and edge schema `:7, 20` point to the members they claim. The pin to `fff898c` resolves. Deferring the recurrence rule to Phase 2 is safe for the Phase 1 capability: the recorded equity run has 180 cell testimonies over 180 distinct `cellId`s, none with an `iterationId`.

Three claims in the resolution record go further than the plan:

| Claim | What the plan contains | Needed |
| --- | --- | --- |
| "Validated inspection SQL in Phase 0" (also commit `caa7cee`'s message) | No SQL. §5 has one sentence saying Phase 0 *will* record it. Two of the three measurements cannot be SQL anyway: testimony size needs a live `--trace` run, and projection size needs the projection. | Point the presence measurement at review §7.1, where it is done. Record M1 and M2 as run measurements with their commands once they are taken. |
| "K2 closed" | B10 states the 64 KB vs 4 KB mismatch but decides nothing. | A backlog row deciding which budget governs. |
| CRUD backlog complete (C1–C6) | It lacks four declarations the design depends on: the **public projection contract** (R2's safety rests on it; C2 is only the operation), the **observation record kind** the kernel emits at `onPlan`, the **budget decision** above, and the **shapes declare-or-drop** schema decision (B2). | Add the four rows. |

Housekeeping:
- The plan's backlog labels (C1–C6) collide with this review's correction labels (C1–C9), and the plan cites them bare ("(C1)" in §3, "(C6)" in rule 2). Rename the backlog, for example to D1–D6.
- Stale phrases remain:
  - B13 still says "Q2 reduces to one generation-34 presence query", but it is answered.
  - Phase 0 scope still lists verifying the view's installation as a task.
  - The B11 blocker text still says the plan is "captured during execution".
  - The status line still says "no commits".

---

## 12. Final pass: the kernel observation filter, and the declared view (2026-09-23)

Every citation listed as "not verified" in §6 was checked and holds. The platform files (`capability-circuit-panel.tsx`, `circuit-frame.tsx`, `geometry.js`, `layout.ts`, `scl-theme.ts`, `contracts/estate.ts`, `publish-estate.mjs`, `publish-estate-topology.sql`, `visual-integration-audit.md:81`) were checked at `fff898c`. Also checked: `emit-declared-routing.sql`, `tables_columns.csv`, `overlay-resolver.js`, `command-carrier.mjs`, `CommandCarrier.cs:396-420`, the scheduler ranges, and `server.ts`.

The final pass found a seam that both this review and the plan missed. It changes R1 and the graph transport.

### F1 — Every live observation passes a declared allowlist filter before stderr

- With `SIDEFX_OBSERVE=1`, the observation sink is wrapped by `KernelObservation.CreateObservationFilter`, configured from the declared read `read-observation-telemetry-authority` (`KernelEntry.cs:528-552`; `KernelObservation.cs:130-204`).
- The filter emits only the declared `observationFields`, and only **scalar** members: `ScalarMember` rejects arrays, objects and booleans.
- It then applies the declared per-event budget, dropping shapes first and `providerEvidence` second. The declared scalar fields are always kept.

Live values in model 34 (query below, run with `ROLLBACK`): `eventByteBudget` 65536, `invocationByteBudget` 524288, `payloadByteBound` 4096 (per shape member), and 44 `observationFields`.

| Field | On the allowlist |
| --- | --- |
| `cellId`, `cellExecutionId`, `edgeId`, `destinationCellId`, `disposition`, `outcomeVariant`, `logicalOrder`, `semanticAddress` | yes |
| `selectedEdgeIds`, `groupId`, `graphId`, `canonicalGraphDigest`, `realizedGraphDigest`, `destinationPortId` | **no** |

Consequences:

1. **`selectedEdgeIds` never reaches the live lane.** It is not on the allowlist, and the filter drops arrays anyway. The plan's §3 key list and §4.2 rule 5 are wrong for the C# lane, and so is this review's R1 key-field list, which included `selectedEdgeIds`. On the live lane the taken path comes from edge testimony: `edgeId` + `admissionDisposition`, both declared. With `--trace` every edge passes, because every altitude is selected.
2. **The C# identity fields in Phase 2 would be stripped.** Adding `graphId`, the digests and `destinationPortId` to C# testimony is not enough: the declared `observationFields` must be extended too. That is an estate migration.
3. **The R1 fix is mostly a declaration.** The kernel already keeps the declared keys and sheds heavy material under its budget; the problem is only that the declared budget (64 KB) is 16× the host bound (4 KB). Setting the declared `eventByteBudget` to at most the host bound makes the host's null-out unreachable for testimony, keeps small shapes, and adds no second key-field list. The plan's backlog row "truncation key-field set" duplicates `observationFields` and should be replaced by this budget declaration. The alternative is raising the host bound to 64 KB, which keeps every shape but loosens the lean-lane doctrine. Either way, one budget must govern.
4. **The graph projection cannot travel as an `SFX_OBSERVATION` record.** The filter would reduce it to its scalar members and drop `cells`/`edges`. It needs its own declared record. `SFX_TIMING` (`services/sda-api/src/observation.ts:2`) is the precedent for a second stderr prefix.
5. **`onPlan` is not reachable from the emitter today.** `CommandCarrier.ExecuteDatabaseCommandAsync` has no plan parameter (`CommandCarrier.cs:246-257`). It creates `onPlan` only when the operation declares formats (`:274-278`) and keeps it internal. Phase 1a must pass a plan observer from `KernelEntry` into `InvokeDeclaredCapabilityInSessionAsync`.
6. **The field selection should be declared, not coded.** Following the telemetry-authority idiom ("no field name of the execution testimony lives here", `KernelObservation.cs:14-19`), the projection's field lists should be declared authority applied by a generic seam, not field names written into C#.

### F2 — The declared view cannot draw the planned skeleton before execution

- `read-capability-circuit` reads "one invocation's circuit from its declared testimony", and its outcome is "one node per component … and one edge per observed admission" (`sfx-embody/sql/migrations/declare-read-capability-circuit.sql:236`).
- The later `plannedCells`/`plannedEdges` inputs feed only the `attestation` (`extend-circuit-attestation.sql:8-14`).
- `circuit-view.v1` carries no map from a raw cell to the collapsed node that encloses it.

So "planned nodes and edges drawn unlit before the first event" and "both branches drawn" cannot come from the view as declared. Nor can binding a live raw-cell event (for example a provider cell) to its collapsed node, unless the client re-implements `nearest-enclosing-cell.v1`. Q4 ("resolved: declared view model") needs one of two decisions:

- (a) Extend the declared view to emit the planned skeleton and a declared `cellId → node` membership, computable from the plan alone.
- (b) Take the skeleton and parent chain from the public projection, and declare the collapse rule as data the client applies. The client must not hard-code the rule.

### F3 — The API scope pattern

Each sub-resource has its own scope: `sda.runs.events.read`, `sda.runs.output.read`, `sda.runs.evidence.read` (`sda-api-v1.authority.json:17-25`). The plan puts `/graph` under `sda.runs.read`. Following the pattern, `/graph` gets `sda.runs.graph.read`, declared in both the operation and the `auth.requiredScopes` map. The host's route table (`server.ts:55-98`) mirrors the authority and needs the matching entry.

### Inspection SQL (validated live, ROLLBACK)

Run from `C:\lab\repos\sfx-embody` with `run-migration.mjs`. It printed `MIGRATION ROLLBACK COMPLETE`.

```sql
BEGIN TRANSACTION;
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @stmt nvarchar(max)=(SELECT JSON_VALUE(CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8),'$.semantics.configuration.statement')
 FROM analysis.v_selected_semantic_definition d
 JOIN model.semantic_object_definition sod ON sod.semantic_object_definition_pk=d.semantic_object_definition_pk
 JOIN source.content_object co ON co.content_object_pk=sod.canonical_content_pk
 WHERE d.estate_model_pk=@estate AND d.object_kind='PORT'
  AND d.namespace_id=N'sidefx:capability:read-observation-telemetry-authority' AND d.declared_id=N'read-observation-telemetry-authority-port');
DECLARE @authority TABLE (value nvarchar(max));
INSERT @authority EXEC sp_executesql @stmt;
SELECT 't1_budgets' AS result_set, @estate AS estate_model_pk,
 JSON_VALUE(value,'$.objectFields.eventByteBudget') AS event_byte_budget,
 JSON_VALUE(value,'$.objectFields.invocationByteBudget') AS invocation_byte_budget,
 JSON_VALUE(value,'$.objectFields.payloadByteBound') AS payload_byte_bound,
 (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value,'$.observationFields'))) AS observation_fields
FROM @authority;
SELECT 't2_join_keys' AS result_set, k.field,
 CASE WHEN EXISTS (SELECT 1 FROM @authority a CROSS APPLY OPENJSON(JSON_QUERY(a.value,'$.observationFields')) f WHERE f.value = k.field) THEN 1 ELSE 0 END AS declared
FROM (VALUES (N'cellId'),(N'cellExecutionId'),(N'edgeId'),(N'destinationCellId'),(N'disposition'),(N'outcomeVariant'),(N'logicalOrder'),
             (N'semanticAddress'),(N'selectedEdgeIds'),(N'groupId'),(N'graphId'),(N'canonicalGraphDigest'),(N'realizedGraphDigest'),(N'destinationPortId')) k(field);
ROLLBACK TRANSACTION;
```

---

## 13. Grounding against the rubric, the target architecture and the transistor model (2026-09-23)

§§1–12 were derived from the code, ADR-0013/0015, the SDA API integration plan and the embody circuit-view documents. They were **not** checked against the governing estate documents: `sfx-embody/docs/sidefx-architecture-decision-rubric.md` (the rubric), `target-architecture.md` (the target) and `transistor-model.md` (the transistor; a copy is in SDA `docs/`). This section applies those three to the plan and to this review's own recommendations. Where it conflicts with §§8–12, it supersedes them.

### Revisions to this review's own recommendations

| Earlier recommendation | Revision | Rule |
| --- | --- | --- |
| K3/K4, §12 F1.6: a separate public raw-cell projection with declared field lists, emitted by the C# boot | Superseded. Keep **one** derived view: the declared `read-capability-circuit`, extended to compute the collapsed planned skeleton and a `cellId → node` membership from the plan alone, with a closed contract. A separate projection is a second derived model of the same graph. | Rubric §6 ("prefer a derived view of the existing definition"); target: reader/projection operations are declared capabilities |
| K4, §12 F1.5: emit at `onPlan` in C# (`InvocationBoot` / `KernelEntry`) | C#-only is not admissible for a new kernel emission. Emission is resolver work: it lands in Node, Python and C# together, with one shared conformance vector. The hooks exist in all three: C# `onPlan` (`InvocationBoot.cs:159-162`), Python `on_plan` (`invocation_boot.py:161, 271-273`), Node's captured plan (`command-carrier.mjs:376-386`). Also consider the smaller alternative in G1 first. | Transistor §1 (three-language minimum); target: a unit lands together and is proven by invocation |
| §12 F1.3 (default): lower the kernel `eventByteBudget` | Make it conditional. Measure M1 first. If no current event exceeds 4 KB, **defer** with the trigger "any lane event marked `truncated: true`". If one does, lower the declared budget. The authority is the locked lean-lane doctrine (`docs/sda-api-live-platform-integration-2026-09-22.md` §1.3, §3.1). Weigh the effect on transistor CR7's `providerEvidence` pass-through. | Rubric §4 (necessity test), §5 (unknowns stay unknown) |
| §12 F1.2, K6: extend `observationFields` with graph identity; refuse a mismatched digest per event | **Defer.** In v1 the graph and the events come from one child process, so a version mismatch cannot occur within a run. Trigger: events or graph served from a source other than the run's own process (persistence, replay, multiple hosts). C# testimony conformance stays owed under transistor CR8, not as a trace-plan dependency. | Rubric §4 |
| §12 F3: add the matching route entry to `server.ts` | Do not add another literal. See G3. | Transistor §3.2 |

### New findings

- **G1 — The smaller alternative was never evaluated.**
  - The planned skeleton does not depend on the run. `graphId = graph:<capabilityId>`, and the plan itself calls the document digest-addressed and immutable (§4.1).
  - `run-declared-graph` is a declared capability read from the estate (`DeclaredOperationCarrier.cs:46-69`), and compile is a platform mechanic. So a declared compile-only capability that runs read → compile → the extended view could serve the skeleton per capability version **with no kernel change**. It is rows only, and the three kernels already interpret it.
  - The lane already carries `cellId`, `edgeId` and the dispositions needed to light nodes.
  - The rubric requires evaluating the smallest feasible alternative that delivers the same experience (§5). The plan must evaluate this one before committing to a new three-language kernel emission.
- **G2 — The canonical graph identity varies by host.**
  - Declared bindings carry `"storeLocator": "%LOCALAPPDATA%\\sfx\\vault"` (for example `sfx-embody/sql/migrations/declare-altitude-provider-blueprint.sql`).
  - The boot expands it before compiling (`InvocationBoot.cs:127`); the compiler copies the binding into cell configuration (`SemanticExecutionGraphCompiler.cs:170-181`); and the canonical digest covers that configuration, because normalization sorts pointers and does not strip configuration (`:1188`).
  - So `canonicalGraphDigest` differs between user profiles and hosts for any capability that has such a binding.
  - This breaks the transistor's "one canonical semantic authority identity". It is an SDA defect beyond this plan. The plan must not assume cross-host digest stability until it is fixed.
- **G3 — The API host restates declared meaning in code.**
  - `services/sda-api` never reads `sda-api-v1.authority.json`. Routes and scopes are literals in `server.ts:55-98`, and limits are literal defaults in `config.ts:28-37`.
  - That is declared meaning (1) duplicated in code: the transistor §3.2 defect, "command mapping … is declared authority".
  - Adding `/graph` as another literal grows the defect. Add it by reading routes and scopes from the authority. If that is disproportionate for 1a, record the duplication as a defect with the trigger "next operation added".
  - The scope follows the authority's pattern: `sda.runs.graph.read`.
- **G4 — The platform lights a node on process exit.**
  - `settleTrace` marks `outcome` active and then done on `run.exited`, without any testimony for that node (`sfx-platform/lib/live-trace.ts:127-149`).
  - The rubric: "An animation's completion cannot stand in for execution success"; never imply execution succeeded without evidence.
  - Under the plan, node states change only on testimony for the node's member cells. Run completion settles the run's status, not node states.
- **G5 — New layout rules are presentation meaning.**
  - §4.3 and B8 put altitude layers, branch rails and join/fan-out grouping into platform code (`geometry.js`) in Phase 1b. That contradicts the plan's own non-goal ("presentation mapping is declared data") and its Phase 3 ("layout … as declared presentation data").
  - The target puts presentation in a declared capability interpreted by a platform presentation mechanic. The home is `read-circuit-presentation`.
  - Branch rails are not needed now: equity has no semantic-level selection edges (`sfx-embody/docs/implementation-plan-circuit-view.md:106`). Defer them, with the trigger "first Phase 1 capability with a selection edge".
- **G6 — The plan lacks the rubric's scaffolding.**
  - The plan has no scope anchor. It needs one: the Input → Event → Outcome demo in the integration plan §3.2, on equity.
  - It has no §1 observations: time to first live trace, successful authorized runs out of attempts, and effort for the second capability.
  - It has no §7 decision table: decision and location, authority and scope, what fails if omitted, benefit and burden, disposition and revisit trigger.
  - The principle and the demotion of blueprints to "comparison candidates" name no authority source. The rubric treats unsourced commitments as agent proposals.
- **G8 — Evidence rides the experience channel (builder principle, 2026-09-23).** Sidney's direction: *"evidence/receipts (huge overhead) should not come through the same interface/port as the outcomes/experience of the capability."*
  - The outcome port already complies. With `--json`, stdout carries only the declared scenario output: "No evidence, testimony, timing or digest reaches a CLI stream" (`KernelEntry.cs:707-722`). Envelope mode mixes evidence into the outcome (`InvocationBoot.cs:374-380`), so the API must never use it.
  - The **observation lane does not comply**. It is the live trace's experience channel, and it also carries evidence: the declared `objectFields.providerEvidence` and the shapes (`inputShape`, `outcomeShape`, `responseShape`, `modelResponse`) in `read-observation-telemetry-authority`.
  - That mix is the root cause of R1. Evidence members make events large, and truncation then takes the experience keys with them.
  - The fix is separation, not a budget or a key-field set. The lane carries experience facts only (ids, status and disposition, variant, timing, the display entry). Evidence moves to its own declared port, surfaced only as references through `/evidence`, as the integration plan requires ("V1 emits references only").
  - The 4 KB bound and the oversized-to-reference fallback stay as a guard.
  - This **supersedes** R1's key-field set, §12 F1.3's budget change and the conditional deferral above.
  - It also conflicts with transistor CR7 / display-projection unit U4, which route `providerEvidence` through the observation allowlist; those need updating.
  - In the graph document, `graphId` and the canonical digest may stay as its version key. Proof digests (`realizedGraphDigest`, `observedPathDigest`) are evidence.
- **G7 — The transistor's CR8 status is wrong.** `transistor-model.md` §10 CR8 records C# full-testimony conformance as **landed** (SDA `6aa2434`, `171d96f`). Those commits materialized provider and physical cells. C# cell testimony has never emitted `graphId` or the required digests: no commit in the scheduler's history adds them. The CR8 status in the estate document needs correcting (sfx-embody doc; not edited here).
- **G9 — Diagnostics and telemetry also ride the experience lane.**
  - The host appends every stderr line that is neither an observation nor timing to the run's lane as `run.stderr {line}` (`services/sda-api/src/supervisor.ts:170-176`). That is raw kernel diagnostics, possibly with paths or stack traces, sent to the browser.
  - The kernel's `delivery-phase` records (phase, status, duration; `InvocationBoot.cs:38-49`) are operational telemetry.
  - Neither is the capability's experience (G8). Failures reach the experience through declared failure testimony (`failureCode` and `failureMessage` are on the allowlist). Run lifecycle events (`run.admitted`, `run.started`, `run.exited`) stay on the lane.
- **G10 — The plan's §4 diagrams still show the superseded design.** They show capture → run graph document, `selectedEdgeIds → taken path`, and `graphId/digest → version check (mismatch: refuse)`.
- **G11 — B12 now conflicts with the evidence rule and the deferral.** It proposes carrying `canonicalGraphDigest` and `realizedGraphDigest` on projections and events. That conflicts with G8 and with the per-event identity deferral. B12 should be reduced to renaming the platform's boundary-lens `graphDigest`.
- **G12 — Phase 0's join keys are not the lane's keys.** Phase 0 lists `graphId` and `canonicalGraphDigest` as join keys, but neither is on the lane (§12). The keys actually on the lane are `cellId`, `cellExecutionId`, `edgeId`, `destinationCellId`, `semanticAddress`, `disposition` and `admissionDisposition`.
- **G13 — The comparison panel is not needed now.**
  - Rendering authored bundles beside the trace in Phase 1 fails the rubric necessity test: omitting it breaks nothing in the demo. Defer it, with the trigger "a named reviewer needs side-by-side comparison", and leave the bundles untouched.
  - The platform shows disposition and `outcomeVariant` verbatim. A provider cell that completes is not the capability's outcome (rubric §8, provider seams).
- **G14 — `services/sda-api` has no home under the transistor.**
  - It is hand-authored executable code outside `languages/` and `kernel/`, added after ADR-0015 declared those two trees to be the repository.
  - It is neither a declared resolver body nor declared authority. The transistor calls that a defect.
  - The plan grows it (new endpoint, per-run stores). It should record the classification defect and grow the host no further than the declared endpoint requires.
- **G15 — The cost of the compile-only circuit is unmeasured.** G1's circuit read costs an extra CLI child process per page load. Measure its latency and bytes in Phase 0. Cache by version only if the measured cost warrants it.

---

## 14. Consolidated fix list for the plan (authoritative; supersedes every relay given in conversation)

This list comes from a line-by-line pass of the plan at `703aed6` against §§11–13. Every section of the plan maps to at least one item below.

**Governing sources:**
- `sfx-embody/docs/sidefx-architecture-decision-rubric.md`
- `target-architecture.md`
- `transistor-model.md`
- the builder rule (2026-09-23): *evidence/receipts must not travel through the same interface/port as the capability's outcome/experience.*

Record resolutions in the plan only; do not add closure claims to this review. Items marked **[default]** are reviewer proposals; the builder may override them.

### Scope and accounting (rubric)

1. **Scope anchor.** Open the plan with its scope anchor: the Input → Event → Outcome demo in `docs/sda-api-live-platform-integration-2026-09-22.md` §3.2, on `resolve-equity-market-price-evidence`. Add the rubric §1 observations to Phase 1: time to first live trace; successful authorized runs out of attempts (not test clicks); effort for the second capability.
2. **Decision table.** Replace the backlog with the rubric §7 table: decision and location | authority and scope | what fails if omitted | benefit and burden | disposition and revisit trigger | home.
   - Estate declarations live in `sfx-embody/sql/migrations` (target: all migrations and read SQL live there).
   - Name the authority for the principle and for demoting blueprints.
   - Label anything unsourced, including this review's recommendations, as an agent proposal.
   - Use D-numbers.
3. **Pointers.** The research index lists the three governing documents. The review pointer (plan line 6) says that §§13–14 supersede §§8–12.

### Evidence is not experience (builder rule; §13 G8, G9)

4. **Experience facts only on the lane.** Take off the lane:
   - `providerEvidence` and the shapes (`inputShape`, `outcomeShape`, `responseShape`, `modelResponse`): remove them from the lane's `objectFields` in `read-observation-telemetry-authority`
   - `run.stderr` lines (`services/sda-api/src/supervisor.ts:170-176`)
   - `delivery-phase` telemetry (`InvocationBoot.cs:38-49`)

   Failures reach the experience through declared failure testimony. Run lifecycle events stay. This replaces the truncation key-field row and any budget change; the host bound and the reference fallback remain as a guard. Rewrite B10 to match.
5. **[default] An evidence port.** Evidence gets its own declared port, surfaced only as references at `/evidence`. It is a three-language kernel change, sequenced with the evidence-provider decision. Until it lands, state plainly that API-driven runs keep no evidence content. Note the conflict with transistor CR7 / display-projection unit U4.
6. **Keep the outcome clean.** stdout under `--json` carries only the scenario output (`KernelEntry.cs:707-722`); the API never uses envelope mode (`InvocationBoot.cs:374-380`). Proof digests (`realizedGraphDigest`, `observedPathDigest`) and the view's `attestation` are evidence and stay out of the circuit document.

### The planned circuit (rubric smallest path; target; transistor)

7. **[default] A declared compile-only circuit.** Serve the circuit from a declared compile-only capability (read → compile → extended `read-capability-circuit`), per capability version, fetched when the capability page loads. This needs no kernel change: `run-declared-graph` is itself declared (`DeclaredOperationCarrier.cs:46-69`) and compile is a platform mechanic.
   - Rewrite §4.1, B1, B9, B11 and Q1 to this design.
   - Keep plan-time emission at `onPlan` only as the documented fallback. If used, it lands in Node, Python and C# together with a shared conformance vector, on its own record, because the `SFX_OBSERVATION` filter drops arrays. The hooks: C# `InvocationBoot.cs:159-162`, not reachable from `KernelEntry` (`CommandCarrier.cs:246-257, 274-278`); Python `invocation_boot.py:161, 271-273`; Node `command-carrier.mjs:376-386`.
8. **Restate the principle (§1).** The source of truth is the compiled graph of the capability version the run executes, from the same declaration and the same compiler. It need not be captured inside the run's own process. Otherwise item 7 reads as contradicting the plan's principle.
9. **What the extended view returns.** Collapsed planned nodes and edges; a declared membership for **cells** (`cellId → node`) **and edges** (`edgeId → view edge`, or internal to a node); a closed contract; no configuration, no invocation input, no attestation. Raw edge testimony (for example `edge:descent:*`) cannot light a collapsed view without edge membership.
10. **Binding rules (§4.2).**
    - Rule 1: version identity is deferred (item 12).
    - Rules 2 and 3: `cellId` and `edgeId` bind through the membership.
    - Rule 4: the `semanticAddress` fallback join has no failing case under id binding; remove or defer it.
    - Rule 5: the taken path comes from edge testimony (`edgeId` + `admissionDisposition`); `selectedEdgeIds` never reaches the lane.
    - Rule 6: moves to transistor CR8 (item 14).
11. **The allowlist filter in §2.1.** Add the declared telemetry allowlist filter (`KernelEntry.cs:528-552`; `KernelObservation.cs:130-204`) to the §2.1 Stream row. It decides what reaches the lane, and missing it is how the `selectedEdgeIds` error arose.
12. **Version identity.** Under item 7 the circuit and the run come from separate processes, so the estate model can change between page load and Observe.
    - This review's earlier "one process, no mismatch" argument no longer holds.
    - Guard now: testimony whose `cellId` or `edgeId` has no membership entry is shown as **unmatched**; it is never dropped and never lit.
    - Defer a full version check (a declared scalar version key on the lane) and refuse-on-mismatch. Triggers: an estate model is published during a live session, or unmatched testimony is observed.
13. **Host-dependent digest.** `canonicalGraphDigest` varies by host (§13 G2). The plan must not rely on it being stable across hosts; raise it as an SDA defect.
14. **C# conformance and Phase 2.** C# testimony conformance is owed under transistor CR8, not by this plan, and CR8's "landed" status is wrong (§13 G7). Rewrite Phase 2's scope and acceptance: remove the C# enrichment and the digest refusal; keep selection and recurrence rendering (taken path, buffered joins, unselected branches) and the recurrence display rule.
15. **B12.** Reduce B12 to renaming the platform's boundary-lens `graphDigest`.

### API host (transistor)

16. **The circuit endpoint.** Declare it (for example `GET /v1/capabilities/{capabilityId}/circuit`) with its own scope, following the authority's per-resource pattern (`sda-api-v1.authority.json:17-25`). The host never reads the authority: routes, scopes and limits are literals (`server.ts:55-98`, `config.ts:28-37`). Add the endpoint by reading from the authority, or record the duplication as a defect with the trigger "next operation added".
17. **Record the host's classification defect.** `services/sda-api` lies outside `languages/` and `kernel/` (added after ADR-0015). Grow it no further than the endpoint requires.

### Platform (rubric truthfulness; target presentation rule)

18. **Light nodes only from testimony.** Retire `settleTrace`'s lighting on process exit (`sfx-platform/lib/live-trace.ts:127-149`). Node states change only on testimony for their member cells. Show disposition and `outcomeVariant` verbatim: a provider cell that completes is not the capability's outcome.
19. **Layout is declared data.** New layout rules (altitude layers, branch rails, grouping) are declared presentation data in `read-circuit-presentation`, not code in `geometry.js`. Fix §4.3, B4 and B8. Defer branch rails, because equity has no semantic-level selection edges (`implementation-plan-circuit-view.md:106`), with the trigger "first in-scope capability with a selection edge".
20. **No code fallback for primitives (§4.3).** The plan keeps the platform's code tables (`scl-theme.ts:20-70`) as a "fallback" for the declared mapping. That is meaning kept in code, and fallback is a forbidden mechanic outside a resolver (ADR-0013 §1). Use the declared table only; an unmapped kind renders as the existing `UNRESOLVED` primitive (`scl-theme.ts:56`), which is a visible finding.
21. **Defer the comparison panel; redraw the diagrams.** Defer the authored-bundle comparison panel on the rubric necessity test, with the trigger "a named reviewer needs side-by-side comparison", and leave the bundles untouched. Redraw the §4 diagrams: capture flow, `selectedEdgeIds`, digest refusal, the comparison panel.

### Phases

22. **Phase 0.**
    - The join keys are the keys actually on the lane: `cellId`, `cellExecutionId`, `edgeId`, `destinationCellId`, `semanticAddress`, `disposition`, `admissionDisposition`.
    - Measure the largest lane event after item 4, and the circuit read's latency and bytes (one extra CLI child process per page load); cache by version only if warranted.
    - View presence is done (§7.1), and so is the allowlist (§12).
23. **Phase 1.**
    - 1a (estate and SDA): items 4, 7, 9 and 16.
    - 1b (platform): circuit at page load, membership binding, the unmatched guard, item 18.
    - Acceptance: the circuit is drawn before Observe; nodes light only from testimony; no lane event carries evidence members or is truncated in the equity run; unmatched testimony is visible.
    - Proof by invocation: the compile-only capability through `sfx capability invoke`, then `capability observe <equity> --trace`.
    - Remove B10 from the non-blocking risks.

### Accuracy and stale text

24. **The SQL claim.** The "validated inspection SQL in Phase 0" claim (commit `caa7cee`, §5 note) is untrue. Point to §7.1 and §12, both validated live.
25. **Stale phrases.**
    - B13 still says "Q2 reduces to one presence query" (answered).
    - Phase 0 scope still lists verifying the view's installation (done).
    - B11 says "captured during execution" (moot under item 7).
    - The status line says "no commits"; "no code or estate changes" is what is meant.

---

## 15. Implementation review: lanes A–C (2026-09-23, uncommitted working trees)

**Scope.** This section reviews the uncommitted changes, checked against §14, the governing documents and the builder rule:
- SDA: `services/sda-api`, the C# kernel, the authority, `kernel/schemas/execution-graph-captured.v1.schema.json`
- `sfx-platform`: `lib/live-trace.ts`, `lib/run-graph.ts`, `components/estate/*`
- `sfx-embody`: `sfx.config.json`

**Verdict:** do not release. Items 1–4 block release, and item 3 needs a builder decision.

### What holds

- `settleTrace`'s lighting on process exit is gone.
- Unmatched testimony is recorded and shown (`capability-circuit-panel.tsx:159-169`).
- Unmapped altitudes render as `UNRESOLVED`.
- No new layout code (`geometry.js` unchanged).
- C# testimony documents now carry the schema-required members, a CR8 remainder; `groupId` is omitted rather than null.
- The projection schema is closed (`additionalProperties: false` at the top level and for cells).
- The projection is emitted after compile and before execution.
- The equity run failed honestly on the provider's HTTP 429.

### Blocking

1. **Evidence still rides the experience lane (builder rule; §14 items 4–5).**
   - Lane B removes the shapes from the testimony document, but `ObserveTestimony` re-attaches them to the copy sent to the lane ("sink keeps them"), and `AttachProviderEvidence` is unchanged.
   - Lane A moves evidence behind a reference only when an event exceeds 4 KB (`buffer.ts`, `preserveKeyFields`), so every event under 4 KB carries evidence inline. The new authority doctrine ("evidence belongs behind the reference") is enforced only on oversize.
   - `run.stderr` (`supervisor.ts:176`) and `delivery-phase` telemetry are still on the lane.
   - Fix:
     - remove `providerEvidence` and the shapes from the lane's `objectFields` in `read-observation-telemetry-authority` (an `sfx-embody` migration)
     - stop re-attaching shapes in `ObserveTestimony`
     - take `run.stderr` and `delivery-phase` off the lane

     Keep the oversize decomposition as a guard only.
2. **Internal edges are reported as unmatched (platform bug).**
   - `buildRunGraphView` gives an edge no membership entry when both its ends collapse into the same drawn node (`run-graph.ts:215`).
   - When that edge's testimony arrives, `live-trace.ts:222` lists it under "Unmatched testimony — no node in this run graph", although the edge is in the graph.
   - With equity at 873 cells drawn as 15 nodes, most edges are internal. The "unmatched runtime sub-cell ids" the report defers cannot be diagnosed until this is fixed.
   - Fix: internal edges bind to their enclosing node; "unmatched" is reserved for ids absent from the graph.
3. **The projection is C#-only, hand-coded, and bypasses the declared filter (transistor §1; §14 item 7). Builder decision needed.**
   - `PublicProjection` hard-codes its field selection in C#.
   - `KernelObservation` passes the record through unfiltered on a hard-coded `observationType` check. That is a record-kind rule written into code inside the declared-allowlist seam. It also skips the per-event and per-invocation budgets.
   - There is no Node or Python counterpart and no shared conformance vector.
   - §14 item 7's [default] (a declared compile-only capability, rows only) was neither taken nor recorded as overridden.
   - Either:
     - (a) keep run-time emission: then Node and Python emitters, a shared conformance vector, and a declared record kind in the telemetry authority are owed; or
     - (b) take the default: then the C# emitter and the bypass are removed, and item 4 is resolved by the view's declared membership.
4. **The collapse and the mapping are client code labelled "declared" (§14 items 9 and 20; transistor; rubric §2).**
   - `run-graph.ts:140-200` implements its own promotion algorithm, and its comment calls it "the declared granularity rule".
   - `DETAIL_CELL_LIMIT = 30` is a literal; the declared value lives in `read-circuit-presentation`.
   - `ALTITUDE_PRIMITIVE` is a code table, and `familyForEdge` parses kind strings (`includes('product')`).
   - Nothing checks this collapse against the declared view's output for the same plan.
   - Fix: take membership from a declared source (item 3b), or declare the rule as data. Until then, record it as a known defect and remove the "declared" wording.

### Fix before commit

5. **Declared meaning is duplicated in host code (§14 item 16).**
   - The key-field list is declared in the authority and also hard-coded in `config.ts` (`EVENT_KEY_PRESERVED_FIELDS`).
   - The new route and scope are literals in `server.ts` and `auth.ts` (`DECLARED_SCOPES`).
   - `kernelEventByteBudget: 65536` copies into the API authority a value whose home is the estate's telemetry authority.
   - Fix: read these from the authority, and reference the estate value rather than copying it; or record the defect with a trigger.
6. **Some declared keys and the new identity fields cannot reach the lane.**
   - `selectedEdgeIds`, `graphId` and `canonicalGraphDigest` are in `eventKeyPreservation`, but the kernel's declared allowlist strips them, and the filter drops arrays (§12).
   - Lane B's new graph-identity and digest members are stripped the same way. "Schema-conformant" is true of the returned testimony document, not of the lane.
   - Fix: remove those fields from the list, and state the lane's actual keys. §14 item 12 defers identity on the lane.
7. **The host serves the projection without validating it.** `parseGraphProjection` checks two strings and spreads the rest of the record. The closed schema is not enforced where the document leaves for the browser, so the no-leakage guarantee rests on C# code alone. Fix: validate against `execution-graph-captured.v1` at ingestion, and reject violations.
8. **The proofs ran on a build no commit reproduces.**
   - `sfx-embody/sfx.config.json` already re-points the live delivery to kernel `e5775747…`, built 2026-09-23 13:11. It contains the new emitter (`ScenarioKernel.dll` and `ScenarioKernel.Adapters.dll` carry `execution-graph-captured.v1`), and it was built from uncommitted SDA source.
   - "Install the rebuilt kernel" is therefore already done locally, but from an unreproducible build.
   - Rubric §8: record exactly what ran. Fix: commit the SDA source, rebuild and install from the commit, record the kernel hash against the commit, then re-run the proofs.
9. **The plan was not updated.** It still describes the pre-§14 design: code landed ahead of the design record. Apply §14 to the plan first, including which [default]s were overridden and on whose authority.

### Minor

10. **The comparison panel was built.** §14 item 21 deferred it on the necessity test. Record the disposition or remove it.
11. **Phase 0 measurements are missing.** Not taken: the largest lane event after item 1, and the projection size. Equity's projection is now one stderr line for 873 cells, 3.6× the 242 recorded on 2026-09-17; that growth is unexplained. The host retains up to 200 runs' projections in memory.

### Order

1. Builder decision on item 3.
2. Items 1, 2 and 4.
3. Items 5–7.
4. Update the plan (item 9).
5. Commit and rebuild from the commit (item 8).
6. End-to-end verification, including the equity 429 and the unmatched ids.
7. Staging deploy.

---

## 16. Resolution pass (2026-09-23, working trees, uncommitted)

| Item | Status | Change and evidence |
| --- | --- | --- |
| A/B null-ref | **Fixed** | See the root-cause detail below. Regression test `A_null_provider_outcome_digests_as_canonical_null_instead_of_failing_the_run`. |
| §15.1 Evidence on the lane | **Fixed at the API lane; kernel split still owed** | See the evidence-lane detail below. |
| §15.2 Internal edges reported as unmatched | **Fixed** | `run-graph.ts` gains `internalEdgeNode` (a route collapsed inside one drawn node is bound to it, not drawn); `live-trace.ts` reports unmatched only for ids absent from the graph. Replay of the release lane's real equity run: 873 cells, 920 edges → 15 nodes, 28 drawn edges, 892 internal edges bound; **unmatched 37 → 0**. This was the "37 unbound dependency ids": no expand-on-demand is needed to fix it. |
| §15.3 C#-only projection | **Open: builder decision** | Unchanged. |
| §15.4 Client collapse labelled "declared" | **Labelled honestly; still a defect** | The "declared" wording is removed, and a KNOWN DEFECT block names the declared homes (`read-capability-circuit` membership, `read-circuit-presentation` `detailCellLimit`) and the revisit triggers. The resolution depends on §15.3. |
| §15.5 Declared meaning restated in host code | **Partly fixed** | See the host-code detail below. |
| §15.6 Keys that cannot reach the lane | **Fixed** | `selectedEdgeIds`, `graphId` and `canonicalGraphDigest` are removed from `eventKeyPreservation.fields`; the rule text says why. |
| §15.7 Projection not validated at ingestion | **Fixed** | See the ingestion detail below. |
| §15.8–9 Reproducible build; plan update | **Open** | Needs a commit, a rebuild from it and a plan update. |

**Null-ref root cause.** `Digest(null)` threw a NullReferenceException. `Canonical(null)` returns `JsonValue.Create((string?)null)`, which is null. The new digest members hash a null provider outcome, which happens after a failed exchange such as the equity 429. The null digest is now the canonical text `null`, `sha256:74234e98…`, byte-identical to Node's `canonical-json` `sha256(null)`.

**Evidence on the lane (§15.1).**
- The authority declares `laneEvidenceSeparation`:
  - `evidenceMembers`: `providerEvidence` and the five declared shapes
  - `evidenceRecordKinds`: `provider-exchange-shape.v1` and `model-response-shape.v1`
- The host removes those members from every event and reduces those record kinds to their key fields, at any size. The full record becomes an evidence reference listed at `/evidence`.
- The CLI's declared `--json` error record becomes the run's failure (run state and `run.exited`). Other stderr lines go to the host log, not the lane, matching the authority's own "native diagnostics are not events".
- The CLI observability sink still receives evidence by design, because it is an evidence consumer. The kernel-level experience/evidence channel split remains owed (§14 item 5).
- `delivery-phase` stays on the lane. It is small lifecycle telemetry, not evidence or receipts; §13 G9 over-reached on this point.

**Host code (§15.5).**
- The host now reads the lane bound, the key-preserved fields, the evidence lists and the projection contract from the authority (`src/authority.ts`) instead of literals.
- The copied `kernelEventByteBudget` is removed; the doctrine now points to its one home, the estate telemetry authority.
- Route and scope literals remain in `server.ts` and `auth.ts`. They are recorded as a defect, with the trigger "next operation added".

**Ingestion check (§15.7).** The host checks every captured projection against the contract the authority names (`schemas.runGraphProjection.contract`). A generic walk over the schema's `properties`, `items`, local `$ref` and `oneOf` rejects any member the contract does not admit, and no field name is written in host code. A projection outside the contract is recorded as `observation.malformed` and is never served. A real C# projection sample passes the check. A cell carrying `configuration`, a port carrying `binding`, or a top-level `input` is rejected.

**Tests.**
- C#: 134/139. The five failing tests are `WindowsLauncherDeveloperTests`, which also fail on `08e8469`.
- sda-api host: 20/20.
- sfx-platform: 107/107; typecheck clean.

---

## 17. Kernel regression fix: A/B gate and rebuild proof (2026-09-23, HEAD 551c538)

**Failure point.** Run 844d1204 (AAPL, new kernel 1061332f built from 00aeddf): cursor 79
`provider-exchange-shape.v1` disposition `retained-non-success` (HTTP 429, monthly quota), cursors
80-91 cell/edge testimony for the retained outcome, cursor 92 `delivery-phase`
`executeDeclaredGraph` failed, cursor 93 `execution-failure-testimony.v1` `SIDEFX_FAILURE`
"Object reference not set to an instance of an object.", cursor 97 `run.exited` `RUN_FAILED`.

**Stack.** Native repro against the 00aeddf source (test copied into a 00aeddf worktree):
`System.NullReferenceException` at `SemanticExecutionGraphScheduler.Digest(JsonNode value)`
(00aeddf line 1847) called from `ExecuteSerialV1Async` line 432
(`["outcomeDigest"] = Digest(outcome.OutcomeValue)`), digesting a null outcome after the retained
429. Capture: `repro-nre-00aeddf.out`.

**Fix.** `Digest(null)` hashes the canonical text `null` (`sha256:74234e98...`, byte-identical to
Node `canonical-json` `sha256(null)`); committed in 012a400 with regression test
`A_null_provider_outcome_digests_as_canonical_null_instead_of_failing_the_run`, which fails on
00aeddf at the line above and passes at HEAD. The other suspects were re-checked and are guarded:
the sink path (`ObserveTestimony` / `ObservedShape` tolerate a null payload), `TryEmitExecutionGraphCaptured`
returns false when the state has no capture and is wrapped by the caller, `groupId` is emitted only
when declared, and `RealizedGraphDigest` receives a non-null overlay.

**Build.** Installed from commit 551c538: artifact `sha256:9f18268f96f15110dbb5952877b0955579a21ce0ff20eecdf999c53b6ce455b1`,
manifest `sha256:19eb14b8737dce8c802018ed37dd36c74a028b20685830db04e9a86ba4cfe190`, VERIFIED.
Estate switched to it; rollbacks retained: 1061332f, e5775747, feb893ae. C# suite: 139/139.

**A/B gate (same host build at HEAD, same estate and input; kernel only differs).**
- fixed 9f18268f: run 2351b9e7, terminal `completed`, 1079 events; 429s retained at cursors 79 and
  342; later route `completed` at cursor 606.
- old feb893ae: run f4c24026, terminal `completed`, 1078 events; 429s retained at cursors 78 and
  341; later route `completed` at cursor 1046. The release capture of the old kernel had its 200 at
  cursor 605 (`ab-old-baseline.json`).
- Success is a real resolution, not a masked 429: run b559b2b9 output
  `equity-market-price-evidence.v1` AAPL 336.945, Nasdaq Real Time Price via
  `rapidapi-yahoo-finance15-stock-quotes.v1`. The 429 stays visible as `retained-non-success` with
  its full exchange record behind `event.evidenceRef` (not masked).

**E2E re-proof.**
- GET /v1/runs/{id}/graph 200 before testimony: attempt 19 at 2.9 s, 1,215,664 B, 873 cells /
  920 edges, etag and `x-sda-graph-digest` present; lane had seen 8 events and no testimony then.
- `graph.captured` cursor 8 precedes first testimony cursor 9 (`cell-execution-testimony.v1`).
- Oversized input (symbol 3000 B, run bcbce1e7): 206 events carry an event-level `evidenceRef`,
  0 lane events carry a shape inline; e.g. cursor 9 reference size 4514 B with the declared key
  fields inline; `/v1/runs/{id}/evidence` lists 170 references (200); the resolver returns 501
  `EVIDENCE_PROVIDER_NOT_CONFIGURED` (references only).
- No `SIDEFX_FAILURE` or null-ref event in either proof run. Captures: `equity-graph-proof.json`,
  `oversized-separation-proof.json`, `ab-new-fixed.json`, `ab-old-recheck.json`.

**Still open.** 15.3 (C#-only projection, builder decision), 15.4 (client collapse defect),
15.5 (route/scope literals), 15.9 (plan update). 15.8 (reproducible build and re-run) is closed by
this section.
