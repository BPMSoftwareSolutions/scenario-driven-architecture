# Handoff — Cross-target semantic-execution-graph host gaps (Python and C#)

Date: 2026-09-14
Owner: SDA contributors (languages/python, languages/csharp)
Scope: record the verified gaps between the Node reference consumer host and the
Python/C# consumer hosts for a graph-native (`consumer-execution-embodiment-plan.v3`)
plan, and the exact in-repo changes required to close them.

Guarantee scope: the cross-target guarantee is per-target and test-proven, never
assumed uniform. Node is the reference host; Python and C# currently lack the
admission hook and the effect-dispatch wiring (G1-G5 below).

This document is the single source of truth for this work. It replaces the
informal change-request summary; where that summary and this document disagree,
this document is correct.

Related: `docs/handoff/semantic-execution-graph-compilation-python-csharp.md`
(that handoff covers compilation; this one covers execution-host wiring).

## Evidence: what was observed, and what is reproducible here

An estate run of one binding + plan (an equity market-price capability) through
each projected consumer host reported:

| target | reported result | reported terminal |
| --- | --- | --- |
| node | resolves | `EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`, `observedPrice 361.99` |
| python | runs, not resolved | `PROVIDER_EXCHANGE_NOT_COMPLETED` |
| csharp | runs, not resolved | `PROVIDER_EXCHANGE_NOT_COMPLETED` |

The equity capability, its contracts (`live-equity-price-request.v1`,
`equity-market-price-evidence.v1`), and the terminal `PROVIDER_EXCHANGE_NOT_COMPLETED`
do not exist anywhere in this repository. The table is estate testimony and is
**not reproducible here**. Everything under "Verified in this repo" below was
confirmed by reading the checked-in source.

The corrected premise from that run is also confirmed: the v3 plan schema
requires `contractCatalog`, and the compiler populates it from
`authorityGraph.contractAuthorities`, so a valid plan is not catalog-empty.
The real gaps are in host wiring, described below.

## Verified in this repo

- **Node enforces contract admission on the graph path.**
  `languages/typescript/runtimes/node/admitted-consumer-platform.mjs`
  `executeGraphPlan` builds `createSynchronousSchemaAdmission(application.plan.contractCatalog)`
  and passes `admitContract` to the scheduler (`:486-493`).
- **Node dispatches effect ports on the graph path.**
  `graphProviders` resolves a cell's declared mechanic and, for an `invoke-port`
  binding, calls the platform-effect mechanic or looks the capability up in
  `mechanics.eventPorts` (`:388-421`). Node declares both effect ports as event
  ports with `invocation: "effects"` in
  `kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`
  (`:195-207`).
- **Python does neither on the graph path.**
  `languages/python/src/scenario_kernel/platform/consumer.py`
  `_graph_providers` handles fixture outcomes and transformation expressions,
  then returns the input unchanged; it never dispatches an effect port
  (`:121-208`). `_execute_graph` builds the scheduler with providers and
  `project_binding` only; it passes no admission callback (`:211-269`).
  `_contract_validator` exists but is used only by the linear `_execute` path
  (`:291-310`, `:563`).
- **C# does neither on the graph path.**
  `languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs`
  the local `Provider` handles fixture outcomes and transformation `op`
  expressions, then returns pass-through input (`:202-268`).
  `ExecuteGraphApplicationAsync` builds the scheduler with no admission
  (`:185-313`). `CreateSchemaRegistry` exists but is called only by the linear
  path (`:125`, `:344`).
- **The effect factories exist in all three languages but are wired only in
  tests.**
  - node: `languages/typescript/runtimes/node/semantic-execution-graph-effect-provider.mjs`
    (`:1-37`) with a hard-coded `PLATFORM_EFFECT_PORTS` map (`:11-14`).
  - python: `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_effect_provider.py`
    (`:15-39`); requires host-supplied `effects` or `invokePlatformEffect`.
  - csharp: `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphEffectProvider.cs`
    (`:12-26`); requires a non-null `dispatch`, otherwise throws.
  Tests: `tools/tests/semantic-execution-graph.test.js:989`,
  `languages/python/tests/conformance/test_semantic_execution_graph_execution.py:106`,
  `languages/csharp/tests/ScenarioKernel.ConformanceTests/SemanticExecutionGraphExecutionProviderTests.cs:207`.
- **The compiler maps contract authorities into the plan.**
  `tools/src/consumer-projection/application/consumer-execution-embodiment-compiler.ts:293`
  passes `authorityGraph.contractAuthorities` into `createPlanV3`;
  `consumer-execution-embodiment-plan.v3.schema.json` requires `contractCatalog`
  (`:8`, `:19`).
- **The in-repo source of `contractAuthorities` is workspace files.**
  `tools/src/adapters/consumer-projection/node-consumer-workspace-repository.ts:142-161`
  reads `contracts/contract-catalog.json` and resolves each `contracts/*.schema.json`.
  `tools/src/consumer-projection/providers/common/consumer-query-projector.ts:50`
  passes the result into the query's `authorityGraph`.

## Gaps

### G1 — Python projected-consumer graph host: no effect dispatch — ADDRESSED

`_graph_providers` treats an `invoke-port` binding as a transformation or
pass-through, so effect mechanics never execute.

### G2 — Python projected-consumer graph host: no input-contract admission — ADDRESSED

`_execute_graph` never admits against `plan.contractCatalog`. Note this is not a
C#-only gap: Python's graph path is equally unguarded.

### G3 — C# projected-consumer graph host: no effect dispatch — ADDRESSED

`Provider` has no branch for effect mechanics; `SemanticExecutionGraphEffectProvider`
is never invoked from the host (its `dispatch` overload is test-only).

### G4 — C# projected-consumer graph host: no input-contract admission — ADDRESSED

`ExecuteGraphApplicationAsync` never admits against `plan.contractCatalog`.

### G5 — Python/C# schedulers have no admission hook — ADDRESSED

`SemanticExecutionGraphScheduler` in both languages accepts only
`(plan, providers, projectBinding)` and exposes no `admitContract` equivalent.
Node's scheduler has `admit(contractId, value, direction, cellId)`
(`scheduler.js:235`) fed from `this.#options.admitContract`. Adding host-side
admission therefore requires extending the Python and C# schedulers, not just
the hosts.

### G6 — Python/C# effect factories require host injection; no built-in port map — PARTIAL

Node's effect factory ships a built-in `PLATFORM_EFFECT_PORTS` map. Python's
factory requires an injected `effects` map or `invokePlatformEffect` dispatcher;
C#'s requires an injected `dispatch` delegate. As written, the carrier path
(`execute_semantic_execution_graph` / `ExecuteSemanticExecutionGraph`) would
raise `MISSING_SDA_PLATFORM_CAPABILITY` for both effect ports.

### G7 — Python/C# mechanic registries omit the effect ports — OPEN

`kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json`
and `...csharp-mechanic-registry.authority.v1.json` declare
`contractAdmissions: []` and no `sda-external-credential-reference-binding-port.v1`
or `sda-governed-http-exchange-port.v1` event ports. Only Node declares them.
Also note Python and C# have **no mechanic-registry loader at all** (only
`node-mechanic-registry-loader.mjs` exists); the Python/C# hosts are hard-coded,
so their registry authorities are not currently consumed by the runtime.

### G8 — Regeneration data: `contractAuthorities` may be absent from the graph source (estate boundary) — OPEN

The compiler reads `query.authorityGraph.contractAuthorities`. The reported
estate regeneration source (`analysis.v_capability_graph_source`, assembled by
`assemble-capability-graph-source.sql`) does not expose it, which would yield
`contractCatalog: {}` on regenerated plans. Neither the SQL nor the view exists
in this repository, so this item is **unverified here** and is classified as
data (Lane B/E), not kernel.

Caveat: the in-repo reader reads only `contract-catalog.json` plus
`contracts/*.schema.json`; it does not read `fixtures.authority.json`. Treat
that part of the original summary as unconfirmed.

## Implementation status (2026-09-14)

The Python and C# projected-consumer graph hosts now close G1-G5, plus a
contract-admission parity defect that surfaced while implementing them:

- Python `_graph_providers` dispatches the two governed effect ports through
  `create_platform_effect_provider` and `platform/governed_effect_ports.py`
  (G1).
- Python `SemanticExecutionGraphScheduler` accepts `admit_contract` and admits
  at Node's points: recurrence budget contract, decomposition entry input, cell
  input, cell outcome, and fold collection/element. `_execute_graph` builds the
  admission from `plan.contractCatalog` (G2, G5).
- C# `AdmittedConsumerPlatform.Provider` dispatches the effect ports;
  `SemanticExecutionGraphScheduler` admits at the same points;
  `SemanticContractCatalogAdmission` validates `plan.contractCatalog` (G3, G4,
  G5).
- **Contract-admission parity defect (fixed).** The new admission initially
  rejected contracts Node admits, because the hand-rolled Python/C# validators
  did not implement local `$ref`/`$defs`, `uniqueItems`, `contains`, or `not`
  (and Python lacked `allOf`/`oneOf`/`if`), and rejected annotation keywords
  Ajv ignores. `languages/python/src/scenario_kernel/adapters/core.py` and
  `languages/csharp/src/ScenarioKernel.Adapters/Schema/JsonSchemaContractValidator.cs`
  now implement these constructs, so Node, Python, and C# admit the same
  checked-in ref-bearing catalog identically. A circular import in
  `consumer.py` introduced with the same change was also fixed.
- **Cross-document `$ref` (fixed).** A contract schema may reference a sibling
  document (`common.schema.json#/$defs/digest`), as the sidefx provider
  resolution contract does. Both graph admissions now resolve the document by
  `schemaRef`/`schemaId`/`$id`/basename and apply the JSON Pointer, including
  nested local refs inside the referenced document. C# uses
  `KernelSchemaRegistry.TryResolveDocument` and `SemanticContractCatalogAdmission`
  alias registration; Python builds the same document index in
  `_plan_contract_admission`. This matches how Node registers every catalog
  contract with ajv by `$id ?? schemaRef`.

Residuals, none required by the checked-in corpus:

- G6: the carrier entry points still require host-injected `effects`/`dispatch`;
  only the projected-consumer host path is wired.
- G7: Python/C# mechanic registries still omit the effect ports.
- G8: estate regeneration data.
- The linear (v1/v2) schema resolvers in both languages
  (`_resolve_schema_references`, `AdmittedConsumerPlatform.ResolveSchemaReferences`)
  still inline only whole cross-contract file refs, not a `document#/pointer`
  fragment. No checked-in v1/v2 plan uses one.
- The hand-rolled validators cover the contract vocabulary in use, not the full
  JSON Schema 2020-12 keyword set. There is no shared cross-language admission
  conformance corpus yet; adding one is the durable way to catch future
  vocabulary drift.

## Required changes (in-repo)

| # | target | file | change |
| --- | --- | --- | --- |
| 1 | python | `languages/python/src/scenario_kernel/platform/consumer.py` | In `_graph_providers`, dispatch a cell's declared mechanic (`binding.platformCapabilityId` / `configuration.operationKind`) to an effect provider instead of returning pass-through input. |
| 2 | python | `languages/python/src/scenario_kernel/platform/execution_graph.py` | Add an `admitContract`-style hook to `SemanticExecutionGraphScheduler`, mirroring node's `admit` (`scheduler.js:235`). |
| 3 | python | `languages/python/src/scenario_kernel/platform/consumer.py` | In `_execute_graph`, build an admission function from `plan.contractCatalog` (reuse `_resolve_schema_references` / `JsonSchemaContractValidator`) and pass it to the scheduler. |
| 4 | python | `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_effect_provider.py` | Give the factory a built-in effect-port map (node parity) or define how the host must inject `effects`; make the carrier path work without host injection. |
| 5 | python | `kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json` | If the registry path is adopted, declare the two effect ports and contract admissions. |
| 6 | csharp | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs` | In `Provider`, dispatch effect mechanics via `SemanticExecutionGraphEffectProvider` (with a real `dispatch` or built-in map). |
| 7 | csharp | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphScheduler.cs` | Add an admission callback to the constructor/`ExecuteAsync`. |
| 8 | csharp | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs` | In `ExecuteGraphApplicationAsync`, build a validator from `plan.contractCatalog` (reuse `CreateSchemaRegistry` / `JsonSchemaContractValidator`) and pass it to the scheduler. |
| 9 | csharp | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphEffectProvider.cs` | Give the factory a built-in effect-port map (node parity) or define the injected dispatcher contract. |
| 10 | csharp | `kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json` | If the registry path is adopted, declare the two effect ports and contract admissions. |
| 11 | data (estate) | `assemble-capability-graph-source.sql` / `analysis.v_capability_graph_source` | Expose `contractAuthorities` resolved from the declared contract catalog and schemas. Not an in-repo change; tracked here for boundary clarity. |

## Seam decision (resolved: Runtime A)

The fix targets Runtime A (the projected consumer host) and adds the scheduler
admission hook to both languages; Runtime B (the carrier execution port) remains
on the injected-factory contract and is tracked under G6.

Two distinct runtimes exist, and the two node implementations wire effects
differently. Pick the one that produced the reference result before defining the
fix; do not mix them.

- **Runtime A — projected consumer host (CLI entry).**
  node `admitted-consumer-platform.mjs` (`bind` -> `executeGraphPlan` ->
  `graphProviders`); python `consumer.py` (`_run` -> `_execute_graph` ->
  `_graph_providers`); csharp `AdmittedConsumerPlatform.cs` (`RunAsync` ->
  `ExecuteGraphApplicationAsync` -> `Provider`).
  Here node dispatches through the **mechanic registry** `mechanics.eventPorts`,
  not through `createPlatformEffectProvider`.
- **Runtime B — carrier-callable execution port.**
  node `semantic-execution-graph-execution-provider.mjs`; python
  `semantic_execution_graph_execution_provider.py`; csharp
  `SemanticExecutionGraphExecutionProvider.cs`.
  Here each plan provider binding is resolved to a provider factory; node's
  `createPlatformEffectProvider(context)` supplies the built-in effect map.

The reported failure mode (a resolved terminal, `PROVIDER_EXCHANGE_NOT_COMPLETED`,
rather than a `MISSING_SDA_PLATFORM_CAPABILITY` exception) is consistent with
Runtime A, where the Python/C# pass-through silently skips the effect. Confirm
this before choosing registry rows (G7) versus factory-injected maps (G6).

## Verification

- Extend the existing factory conformance tests to assert host wiring, not just
  the factory in isolation:
  `tools/tests/semantic-execution-graph.test.js:989`,
  `languages/python/tests/conformance/test_semantic_execution_graph_execution.py:106`,
  `languages/csharp/tests/ScenarioKernel.ConformanceTests/SemanticExecutionGraphExecutionProviderTests.cs:207`.
- Add a graph-native conformance fixture whose plan carries a non-empty
  `contractCatalog` and an effect port, and assert: (a) a wrong input contract is
  rejected, (b) the effect port is dispatched, (c) all three targets reach the
  same terminal. The existing `conformance/execution-graph/fixtures/`
  (`for-each-parity.plan.v3.json`, `cross-target-selection.plan.v3.json`) are the
  pattern to follow.
- Re-run the estate equity binding through all three targets once the live gap
  is closed.

## Non-goals

- Do not change the Node reference host or the Node compiler.
- Do not change graph compilation (see the separate handoff).
- Do not reclassify the Python/C# gaps as estate/data problems; only G8 is data.
- Do not add graph compilation to cpp/go/java/kotlin/swift in this pass.

## Open questions

1. Which runtime produced the reference run — projected consumer host (A) or
   carrier execution port (B)? This determines the seam for G1/G3/G6.
2. Should Python/C# gain a mechanic-registry loader (node parity), or keep the
   host hard-coded and resolve effects from a factory-local map?
3. Is `fixtures.authority.json` actually a source of contract references in the
   estate, or was that part of the summary inaccurate?
