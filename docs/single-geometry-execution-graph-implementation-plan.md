# Single-Geometry Execution Graph Implementation Plan

- **Status:** Workstreams A through H closed; projected compiler successor is self-hosting and ADR-0014 is closed
- **Date:** 2026-08-17
- **Scope:** `scenario-driven-architecture` and the adjacent `agentic-harness` repository
- **Decision requested:** Ratify one canonical execution topology in which every semantically meaningful transition is an addressable `Input -> Execution -> Outcome` cell, from authored scenario through mechanic and provider realization.

## Implementation status (2026-08-21)

**2026-09-21 concurrency qualification:** The historical completion record below
covers graph-v1 topology and its existing conformance. All five current schedulers
dispatch cells serially within an invocation; broadcast/join support does not
prove temporal overlap. The proposed [declaration-controlled concurrency design](declaration-controlled-concurrency-design-2026-09-21.md)
closes that separate gap through shared SEJ policy and five native bindings,
without silently changing v1 behavior.

The graph, projected-pilot, compiler-self-hosting, and aggregate gates are verified. The
harness conveyor pretest passes 6/6 and the main suite passes 250/250. The complete SDA
`test:all` gate passes, including 24/24 single-geometry graph cases and all runnable native
projection targets. The current capsule-first harness also verifies all 178 capabilities
with exact dependency bindings and passes its 23/23 projected bootstrap suite. Workstream H
and ADR-0014 are closed.

The projected tooling capability at
`capabilities/sda-tooling/projected-tools/compile-semantic-execution-graph` now owns compiler
composition. Its Node projection invokes the admitted native
`@sda/semantic-execution-graph-resolver` boundary. The self-hosting receipt reproduces the
former bootstrap compiler's canonical output over all 20 published plan-v3 corpus entries
with zero mismatches. `tools/src/execution-graph/` contains no files, and the architecture
gate rejects any attempt to reopen or expand that bootstrap surface. "Compiled" means
produced from admitted authority through this projected successor — never hand-written.

| Workstream | State | Evidence and remaining work |
| --- | --- | --- |
| **A — Contract and kernel law** | Complete | Eight graph schemas, `cell-execution-protocol.v1`, and the v2 contracts (`scenario-transition`, `consumer-execution-authorities`, `provider-profile`, `responsibility-provider-binding`, `orchestration-event`, `scenario-execution-observation`) are closed and admitted. `npm run test:execution-graph-schema`. |
| **B — Canonical graph compiler** | Complete; bootstrap retired | The projected `compile-semantic-execution-graph` tooling capability and admitted Node resolver package replace the bootstrap. Corpus self-hosting equivalence is 20/20 with zero mismatches, `tools/src/execution-graph/` is empty, ADR-0014 is `CLOSED`, and plan v3 is the sole plan for graph-native capabilities. |
| **C — Node reference scheduler** | Complete | Token scheduler, cell protocol, selection/broadcast/join/recurrence/return/failure/cancellation handlers, provider firewall, cell and edge testimony. `npm run test:execution-graph-node`. |
| **D — Mechanic and provider decomposition** | Complete | Both mechanic families are closed, digest-admitted catalogs. Every semantic-value mechanic declares its transformation authoring form; every platform-effect mechanic is an explicit terminal native floor. The former `node-native-mechanic-providers.mjs` monolith and both interim `node-graph-*` modules are deleted. Graph profiles resolve through the admitted transformation resolver and graph scheduler boundaries, pin their authority digests, reject undeclared mechanics, and require graph-issued effect context/testimony. |
| **E — Topology verification and cross-apply** | Complete for v1 graph law | Twenty-four graph-suite cases cover selection, broadcast, both join policies, nested return, input-bounded recurrence, plural continuation variants, route-cancelled recurrence, failure, cancellation, physical effects, undeclared variants/cycles, overlay mutation, resolver-boundary retirement, and cross-target observability. |
| **F — C# and Python projection** | Complete for graph-native applications | Both generated hosts load `projected-consumer-application-binding.v3`, execute the immutable v3 plan with their native graph scheduler, consume graph fixtures, and pass all three pilots. Their older scenario/transition loops remain only as explicit v1/v2 compatibility paths. |
| **G — Java and Go closure** | Complete | Java and Go schedulers pass against the shared fixture. C++ is explicitly `HELD` with a stated reason, and a gate test now fails if any admitted target's scheduler or test is missing, or if a held target omits its reason. |
| **H — Harness migration** | Closed | All three pilots are graph-native and projected for Node, C#, and Python. Focused fixtures pass on every target, and the migration aggregate passed 250/250 after a 6/6 conveyor pretest. The successor capsule-first estate verifies 178/178 capabilities with exact dependency bindings and its projected bootstrap suite passes 23/23. Pilot 1: 223 cells, 246 edges, 40 selection, 4 recurrence. Pilot 2: 2,035 cells, 2,242 edges, 432 selection. Pilot 3: 85 cells, 91 edges, 27 selection, 3 recurrence, 2 cancellation edges, 1 input-bounded recurrence authority. |

### How pilot 3 closed

The conveyor was the hard case: its lifecycle is a bounded recurrence with guarded
exception paths, but its authority declared only the eight happy-path transitions. Four
things were needed.

1. **Outcome variants became declarable.** A scenario cell had exactly one variant
   (`SUCCESS`/`TERMINAL`), so no route could select by result. `semantic-graph.authority.json`
   now carries `scenarioOutcomes`, and those variants flow through composition into the
   compiled cell. Graph admission rejects any route selecting a variant its source cell does
   not declare.
2. **Topology survived projection.** `SemanticTransitionGraphBuilder` was silently dropping
   `topologyKind`, `selectsVariant`, `edgeGroupId`, and `recurrenceAuthorityId`. Preserving
   them is what let a declared route reach the compiler at all.
3. **The conveyor was re-authored.** Scenario outcomes now declare their route variants;
   thirty-three transitions carry topology, including three recurrence and two cancellation
   edges. Thirteen edge groups and one bounded recurrence authority (max 256 iterations,
   request `attemptBudget` through `budgetValuePath`, plural continuation variants, and a
   declared `route-cancelled` boundary) describe the real lifecycle. Five scenarios that
   previously carried `@outcome-terminal`
   no longer do, because they now continue: curate feeds admission, switch and regenerate
   feed the recurrence, retained failure routes to switch or stop.
4. **The v2 plan stopped being fabricated.** A linear plan carries one transition per node,
   so `CONSUMER_EXECUTION_PLAN_AMBIGUOUS_TRANSITION` fired the moment a scenario had two
   routes. A capability declaring selection groups or recurrence is now graph-native: it
   emits plan v3 only and binds through `projected-consumer-application-binding.v3`, rather
   than a linear plan that would have to drop a branch. This is the per-capability cutover
   boundary the rollout policy describes.

The ordinary harness test command now invokes Pilot 3 as a pretest, so the graph-native
conveyor cannot disappear from the aggregate run. The post-change run records the conveyor
pretest at 6/6 and the main harness suite at 250/250. The former 31 failures were one stale
boundary family plus one registry-dispatch defect: two SideFX bindings still pinned the
deleted monolith and old authority/conformance digests, and canonical feature resolution
was invoked without its application binding URL. Re-pinning, reprojection, receipt renewal,
and the `url-context` registry correction close that inherited baseline instead of accepting it.

### ADR-0014 status

The bootstrap replacement obligation is `CLOSED`. The successor is an ordinary projected
tooling capability, its Node consumer is bound through the admitted native resolver port,
and `self-hosting-equivalence.evidence.json` records 20 equivalent corpus entries with zero
failures. The former bootstrap source and stale built copies are deleted. The architecture
boundary test requires the admitted closure evidence and rejects a reopened obligation,
undeclared bootstrap file, or replacement claim without complete deletion.

This closes the compiler circularity without creating a second graph authority: capability
authority determines composition, the native resolver implements the admitted mechanical
boundary, and the generated consumer remains sterile. Future compiler evolution must enter
through the projected capability and its conformance/equivalence gates; the retired
`tools/src/execution-graph/` surface may only remain empty.

### Hand-authoring debt closed in this pass

`tools/scripts/project-execution-graph-harness-pilots.mjs` and
`tools/scripts/generate-execution-graph-conformance-fixture.mjs` are deleted. The first
hand-wrote all three pilot graphs in JavaScript and stamped each cell with
`sourcePointers` naming a `semantic-execution-graph.authority.json` that the script itself
then wrote — circular provenance for topology that no authority declared. Pilot graphs now
come from the compiler. The cross-target fixture remains as an authored conformance vector,
which is an allowed artifact kind, and its digests are asserted by the Node suite.

The two interim Node graph-provider modules are also retired. Semantic-value cells now
resolve through the admitted transformation resolver from catalog-declared authoring forms,
and physical effects remain inside the graph scheduler's profile-bound execution context.
There is no fallback provider switch: a graph cell without admitted expression, port, fixture,
or decomposition authority fails with `UNDECLARED_EXECUTION_MECHANIC`.

## Executive decision

SDA should introduce `sda-semantic-execution-graph.v1` as the only authority that may determine executable topology. It will replace the current split between:

1. the fixed five-step Scenario Kernel execution vector; and
2. the per-capability scenario, operation, transition, and target-runtime execution paths.

The five kernel steps do not disappear. They become the universal cell-execution protocol applied at every non-terminal cell boundary:

```text
admit input
  -> resolve execution authority
  -> execute or descend into the declared child graph
  -> admit outcome
  -> resolve declared outgoing route
```

The scenario graph, execution-authority operation lists, semantic-transformation AST, provider bindings, and physical-provider descent will compile into one normalized graph. Target overlays may bind provider slots and add physical realization detail, but they may not invent, remove, reorder, or hide semantic or mechanic topology.

This is the governing law:

> Every semantically meaningful execution step must have an address in the canonical graph as an `Input -> Execution -> Outcome` cell. Every executable semantic transition must be a declared edge. Projected language bodies and native providers may realize declared cells; they may not create undeclared semantic control flow.

“Single graph” means one topology authority and one identity chain, not one undifferentiated file. The same graph can be viewed at different altitudes and can carry target-specific realization overlays without allowing those overlays to become competing behavioral authority.

## Outcomes this plan must deliver

When complete, SDA will be able to answer these questions from admitted data alone:

- What can execute from this root scenario?
- Which outcome enables which next input?
- Which branch authority selected a route?
- Which responsibilities fan out, and what must converge before continuation?
- Which recurrence authority permits another iteration, and what bounds it?
- Which mechanic and provider realize every event?
- Which physical primitive was ultimately invoked?
- Which target-language graph is semantically equivalent to the canonical graph?
- Did any observed semantic execution occur without a declared graph address?
- Can the execution diagram be regenerated from the plan without source analysis?

The completed design must support linear execution, guarded selection, fan-out, fan-in, nested scenario decomposition, bounded recurrence, failure and cancellation routing, provider delegation, and terminal physical effects.

## Terminology to freeze

| Term | Meaning |
| --- | --- |
| **Authored Scenario** | A business- or user-meaningful `Data -> Action -> Experience` promise. It remains Gherkin-addressable and is not reduced to a low-level implementation step. |
| **Execution Cell** | The universal primitive: one admitted input, one declared execution authority, and one admitted outcome. |
| **Scenario Cell** | An execution cell at semantic altitude whose identity is an authored Scenario. |
| **Mechanic Cell** | An execution cell for a target-neutral operation over admitted values or declared control, such as equality, binding, selection, projection, or reduction. It does not require its own Gherkin scenario. |
| **Provider Cell** | An execution cell that binds a required mechanic or responsibility to an admitted provider profile. |
| **Physical Cell** | A terminal provider cell whose native operation is fixed by an admitted primitive profile and cross-target conformance corpus. |
| **Junction Cell** | A mechanic cell whose outcome controls selection, broadcast, convergence, or recurrence. The routing result is data; it is not an inline runtime condition. |
| **Canonical Graph** | The target-neutral topology, contracts, decomposition, routing, and required provider slots. |
| **Realization Overlay** | A digest-bound target view that fills provider slots and may expand provider cells into declared physical cells. It cannot alter canonical semantic or mechanic topology. |
| **Execution Testimony** | Per-cell and per-edge observed evidence linked to graph, authority, provider, input, outcome, and parent execution identities. |

## Architectural laws

The implementation should ratify the following as kernel and governance laws.

### 1. Universal geometry

Every cell has exactly one input contract, one execution authority, and one outcome contract. Outcomes may be discriminated unions, collections, or product bundles, so one outcome can explicitly enable multiple downstream inputs without breaking the geometry.

### 2. Semantic altitude is explicit

Every cell declares one altitude: `scenario`, `mechanic`, `provider`, or `physical`. A low-level `sha256` or `equals` operation follows the same geometry as a Scenario but is not falsely promoted into a business scenario.

### 3. Decomposition is declared

If a cell’s execution opens into another fabric, the parent declares its child entry, child exits, and return binding. A runtime may not discover decomposition by inspecting source code or by following an untyped function call.

### 4. Routing comes from outcomes

A conditional route is selected only by an admitted outcome variant produced by a declared routing or predicate cell. Edges may match a typed route value; they may not embed a new expression, callback, or language-native `if`.

### 5. Fan-out and convergence are explicit

Broadcast groups declare all emitted legs. Join cells declare named input slots, cardinality, and completion policy. No runtime-local counter, `Promise.all`, loop, or list accumulation may carry semantic join meaning.

### 6. Recurrence is governed

Every cycle must name a recurrence authority, continuation outcome, stop outcome, maximum bound or admitted budget source, and cancellation policy. An undeclared cycle is invalid. The current unconditional cycle rejection becomes the compatibility default, not the permanent graph law.

### 7. Failure is an outcome path

Admission rejection, execution failure, cancellation, retry, fallback, compensation, and terminal failure are declared outcome variants and edges when they can change semantic behavior. A physical provider may perform only those internal transport mechanics admitted by its profile, and it must emit provider-level testimony for them.

### 8. Providers cannot add semantic topology

A provider may realize one declared cell or expand it into provider/physical child cells. It cannot select a business route, call another semantic capability, retry through another provider, or skip a declared cell unless that topology already exists in the canonical graph.

### 9. Authority expands; evidence contracts

Forward traversal expands root meaning through scenario, mechanic, provider, and physical cells. Reverse traversal from a physical effect must resolve through provider testimony, mechanic testimony, scenario outcome, obligation, promised experience, and root capability.

### 10. Cross-apply compares topology, not only final values

Cross-target conformance requires canonical graph identity, equivalent selected canonical paths for the same fixture, attributable provider realization, and equivalent canonical outcomes. Final-value equality alone is insufficient.

## Evidence from the current repositories

The following are implementation facts, not reasons to reduce the goal.

### Scenario-driven-architecture

| Current fact | Evidence | Required change |
| --- | --- | --- |
| A Scenario is already exactly one Input, Event, and Outcome. | [`kernel/schemas/scenario.schema.json`](../kernel/schemas/scenario.schema.json), especially lines 5–8. | Preserve this as the semantic-scale cell law. |
| The kernel vector is a fixed sequence of five steps. | [`kernel/contracts/execution/scenario-kernel-execution-vector.json`](../kernel/contracts/execution/scenario-kernel-execution-vector.json). | Recast it as the reusable cell-execution protocol instead of the whole capability graph. |
| The execution-vector schema states that cross-step linkage is descriptive rather than schema-enforced. | [`kernel/schemas/scenario-kernel-execution-vector.schema.json`](../kernel/schemas/scenario-kernel-execution-vector.schema.json), line 5. | Move linkage into enforceable cells, ports, and edges with graph-level admission. |
| The tooling “canonical execution graph” hard-codes the same five step IDs and copies them to target graphs. | [`tools/src/projection/ir/execution-graph-builder.ts`](../tools/src/projection/ir/execution-graph-builder.ts), lines 26–33 and 69–70. | Replace it with a compiler over capability, scenario, operation, transformation, provider, and kernel-protocol authority. |
| Published execution-graph evidence contracts are open `type: object` shells. | [`capabilities/sda-tooling/execution-vector-projection/contracts/canonical-execution-graph-evidence.schema.json`](../capabilities/sda-tooling/execution-vector-projection/contracts/canonical-execution-graph-evidence.schema.json) and sibling contracts. | Replace them with closed schemas and cross-document semantic validation. |
| Scenario transitions describe one outcome-to-input edge, while the compiler rejects more than one outgoing transition. | [`kernel/schemas/scenario-transition.schema.json`](../kernel/schemas/scenario-transition.schema.json) and [`tools/src/consumer-projection/application/consumer-execution-embodiment-compiler.ts`](../tools/src/consumer-projection/application/consumer-execution-embodiment-compiler.ts), line 300. | Introduce typed edge groups for selection, broadcast, join, recurrence, and return. |
| The transition schema admits `narrowing` and `termination`, while current worktree candidates author `monotonic`. | The transition schema at lines 35–37 and [`capabilities/sda-platform/kernel-decomposition/candidates/realize-sda-execution-plan-mechanics/semantic-graph.authority.json`](../capabilities/sda-platform/kernel-decomposition/candidates/realize-sda-execution-plan-mechanics/semantic-graph.authority.json). | Separate topology kind from semantic-progress classification and validate one vocabulary everywhere. |
| Consumer plan v2 adds typed `invoke-scenario` operations but still models one nullable transition per node and a serial operation array. | [`capabilities/sda-platform/consumer-execution-embodiment/contracts/consumer-execution-embodiment-plan.v2.schema.json`](../capabilities/sda-platform/consumer-execution-embodiment/contracts/consumer-execution-embodiment-plan.v2.schema.json). | Replace operation ordering and one-transition continuation with graph cells and edges. |
| The Node runtime is a `while (nodeId)` interpreter with a `for` loop over operations and a single `node.transition`. | [`languages/typescript/runtimes/node/admitted-consumer-platform.mjs`](../languages/typescript/runtimes/node/admitted-consumer-platform.mjs), lines 128–240. | Replace it with a graph-token scheduler whose only routing authority is graph data. |
| C# and Python interpret authority graphs through their own scenario/transition loops rather than applying the same immutable plan as Node. | [`languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs`](../languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs), lines 127–161, and [`languages/python/src/scenario_kernel/platform/consumer.py`](../languages/python/src/scenario_kernel/platform/consumer.py), lines 328–386. | Project one graph-plan protocol and one scheduler law across Node, C#, and Python. |
| Semantic transformations contain target-neutral operators but are executed by three handwritten interpreters with native `switch`/`if`/iteration control. | [`kernel/schemas/semantic-transformation-authority.schema.json`](../kernel/schemas/semantic-transformation-authority.schema.json), [`languages/typescript/runtimes/node/node-native-mechanic-providers.mjs`](../languages/typescript/runtimes/node/node-native-mechanic-providers.mjs), [`languages/csharp/src/ScenarioKernel.Adapters/Consumer/SemanticTransformationEngine.cs`](../languages/csharp/src/ScenarioKernel.Adapters/Consumer/SemanticTransformationEngine.cs), and [`languages/python/src/scenario_kernel/adapters/core.py`](../languages/python/src/scenario_kernel/adapters/core.py). | Compile control-bearing AST operators into cells and edges; retain native bodies only for admitted physical primitives. |
| Mechanical sterility proves projected seams, not the semantic sterility of the shared platform runtime. | [`tools/src/consumer-projection/proof/mechanical-sterility-evaluator.ts`](../tools/src/consumer-projection/proof/mechanical-sterility-evaluator.ts). | Add graph-to-observation closure and provider-boundary enforcement in addition to source-shape checks. |
| The current kernel-decomposition work correctly separates semantic-value mechanics and platform-effect mechanics, but still proposes a native transformation evaluator floor and a long linear scenario chain. | [`capabilities/sda-platform/kernel-decomposition/kernel-decomposition-inventory.v1.json`](../capabilities/sda-platform/kernel-decomposition/kernel-decomposition-inventory.v1.json) and its two mechanic authorities. | Use this work as the mechanic catalog seed, revise control operators into graph expansions, and keep only genuine physical primitives at the native floor. |

### Agentic-harness

| Current fact | Evidence | Required change |
| --- | --- | --- |
| Authoring disposition is one large semantic-transformation expression with nested decisions for reuse, composition, profile, new identity, and held. | [`capabilities/determine-sidefx-capability-authoring-disposition/semantic-transformation.authority.json`](../../agentic-harness/capabilities/determine-sidefx-capability-authoring-disposition/semantic-transformation.authority.json), especially lines 147–260. | Compile the policy into predicate cells, a declared priority-selection network, and typed terminal disposition paths. |
| The authoring conveyor root lists a port and eighteen supporting scenarios serially, including success, rejection, retry, switch, resume, and stop alternatives. | [`capabilities/author-capability-scenario-conveyor/execution-authorities.authority.json`](../../agentic-harness/capabilities/author-capability-scenario-conveyor/execution-authorities.authority.json), lines 7–83. | Re-author it as an explicit bounded recurrence graph with guarded exception paths and closure convergence. |
| The same conveyor has only eight linear semantic transitions for one happy-path chain. | [`capabilities/author-capability-scenario-conveyor/semantic-graph.authority.json`](../../agentic-harness/capabilities/author-capability-scenario-conveyor/semantic-graph.authority.json). | Make every legal route part of the graph; remove the split between root operation ordering and partial transition topology. |
| Model-provider protocol projection lists sixteen scenario alternatives as ordered invocations. | [`capabilities/project-model-provider-protocol/execution-authorities.authority.json`](../../agentic-harness/capabilities/project-model-provider-protocol/execution-authorities.authority.json), lines 7–70. | Route by provider, interaction mode, response category, and failure testimony through declared selection cells. |
| Harness tests call the adjacent SDA full gate, so it is a useful cross-repository migration canary. | [`agentic-harness/package.json`](../../agentic-harness/package.json), `test:all`. | Use selected harness capabilities as pilots before estate-wide reprojection. |

## Target architecture

```mermaid
flowchart LR
    R["Root scenario cell"] --> S["Supporting scenario cells"]
    S --> M["Mechanic cells"]
    M --> J["Selection / fan-out / join / recurrence cells"]
    J --> P["Provider cells"]
    P --> X["Physical primitive cells"]

    X -. "testimony and lineage" .-> P
    P -. "testimony and lineage" .-> M
    M -. "testimony and lineage" .-> S
    S -. "testimony and lineage" .-> R
```

The canonical graph is the union of four related structures under one graph identity:

1. **Cells** define geometry and altitude.
2. **Edges** define data movement and execution eligibility.
3. **Decomposition links** explain how a parent event opens into child cells and returns.
4. **Binding overlays** resolve mechanic requirements to providers and physical primitives without changing canonical routes.

There is no separate “scenario execution graph” and “mechanic execution graph.” Those are filtered views over the same addressed graph.

## Proposed graph contract

The exact schema should be authored in Phase 0, but the following shape is sufficiently concrete to guide implementation.

```json
{
  "graphType": "sda-semantic-execution-graph.v1",
  "graphId": "graph:determine-authoring-disposition",
  "graphVersion": "1.0.0",
  "rootCellId": "cell:scenario:determine-authoring-disposition",
  "authority": {
    "capabilityId": "determine-sidefx-capability-authoring-disposition",
    "authorityDigest": "sha256:...",
    "sourceRefs": ["capability.feature", "capability.authority.json"]
  },
  "cells": [
    {
      "cellId": "cell:mechanic:evaluate-reuse",
      "altitude": "mechanic",
      "parentCellId": "cell:scenario:determine-authoring-disposition",
      "input": {
        "portId": "input:reuse-evaluation",
        "contractId": "authoring-request.v1"
      },
      "execution": {
        "kind": "mechanic",
        "authorityId": "mechanic:reuse-availability.v1",
        "protocolRef": "cell-execution-protocol.v1"
      },
      "outcome": {
        "portId": "outcome:reuse-state",
        "contractId": "reuse-state.v1",
        "variants": ["REUSE_AVAILABLE", "REUSE_NOT_AVAILABLE"]
      },
      "sourcePointers": ["semantic-transformation.authority.json#/transformations/0/expression"]
    }
  ],
  "edges": [
    {
      "edgeId": "edge:reuse-found",
      "kind": "selection",
      "from": {"cellId": "cell:mechanic:evaluate-reuse", "portId": "outcome:reuse-state"},
      "to": {"cellId": "cell:mechanic:produce-reuse", "portId": "input:reuse-result"},
      "selectsVariant": "REUSE_AVAILABLE",
      "bindingAuthorityId": "binding:reuse-state-to-result.v1",
      "edgeContractId": "reuse-state-to-result.v1"
    }
  ],
  "decompositions": [
    {
      "parentCellId": "cell:scenario:determine-authoring-disposition",
      "entryCellIds": ["cell:mechanic:verify-input-bindings"],
      "exitCellIds": ["cell:mechanic:produce-disposition"],
      "returnBindingAuthorityId": "binding:disposition-return.v1"
    }
  ],
  "requiredProviderSlots": [
    {
      "slotId": "slot:semantic-value-equals",
      "cellId": "cell:mechanic:compare-policy-digest",
      "mechanicId": "equals",
      "profileConstraints": ["deterministic", "target-neutral"]
    }
  ]
}
```

### Cell requirements

Every cell must contain:

- stable `cellId` and semantic address;
- altitude;
- optional parent cell for reverse lineage;
- closed input port and contract reference;
- execution kind, authority reference, and cell protocol reference;
- closed outcome port and contract reference;
- declared outcome variants when routing differs by result;
- source pointers and source-authority digests;
- optional obligation and evidence references;
- optional provider slot or terminal primitive profile.

Cell IDs are content-stable semantic identities, not array positions or generated-language symbols. Renaming a target function must not rename the cell.

### Edge requirements

Every edge must contain:

- stable `edgeId`;
- `from` outcome port and `to` input port;
- one edge kind: `sequence`, `selection`, `broadcast`, `join-input`, `recurrence`, `return`, `failure`, or `cancellation`;
- binding authority for any non-identical contract transfer;
- optional selected outcome variant;
- explicit cardinality and join-group identity where relevant;
- semantic-progress classification independent of topology kind;
- source pointers and authority digest.

An edge is both a data edge and an execution-eligibility edge. SDA must not maintain a separate hidden control graph.

### Decomposition requirements

A decomposed parent cell declares:

- one or more entry cells;
- one or more admitted exit cells;
- the input binding from parent to child graph;
- the result binding from child graph to parent outcome;
- the expected child topology digest or graph fragment digest;
- lineage mode and failure propagation policy.

This replaces implicit `invoke-scenario` recursion and untyped nested calls.

### Target realization overlay

The overlay should use a shape such as:

```json
{
  "overlayType": "sda-execution-graph-realization-overlay.v1",
  "graphId": "graph:determine-authoring-disposition",
  "canonicalGraphDigest": "sha256:...",
  "target": "node",
  "providerBindings": [
    {
      "slotId": "slot:semantic-value-equals",
      "providerProfileId": "node-semantic-equals.v1",
      "providerProfileDigest": "sha256:...",
      "entryPhysicalCellId": "cell:physical:node-strict-equality"
    }
  ],
  "physicalCells": [],
  "physicalEdges": [],
  "realizedGraphDigest": "sha256:..."
}
```

Overlay admission must prove that canonical cells and edges are unchanged. If target realization needs a new semantic branch or mechanic, the canonical graph must be revised and re-admitted.

## How control constructs compile into geometry

The existing semantic-value mechanic authority is a useful inventory, but control-bearing operators must not remain opaque target-runtime interpreter cases.

| Authored construct | Graph expansion |
| --- | --- |
| `if` | Predicate cells -> typed route outcome -> exclusive selection edges -> branch cells -> explicit convergence cell when a value must return. |
| `let` | One cell per binding in dependency order; each binding outcome satisfies later binding/body input slots. |
| `object` / `array` | Child value cells fan out; a construction join cell waits for all declared fields/items and produces the object/array. |
| `merge` | Ordered value cells plus a declared left-to-right reduction cell. |
| `map` / `flat-map` | Collection-expansion junction -> per-item child cell keyed by stable item occurrence -> ordered collection join. |
| `filter` | Per-item predicate cells -> selection edges for retain/drop -> ordered retained-item join. |
| `find` | Ordered recurrence with first-match and exhausted outcomes; short-circuit is declared topology. |
| `some` / `every` | Ordered or parallel predicate cells plus an admitted short-circuit/reduction policy. |
| `includes` / `intersects` | Primitive comparison/reduction cells or a terminal admitted collection primitive, depending on the selected mechanic profile. |
| `equals`, `length`, `greater-than`, `path`, `sha256`, parsing, encoding | Mechanic cells that may terminate in one admitted physical primitive profile. |
| provider fallback | Provider-selection cell -> explicit provider branches -> convergence or terminal failure. |
| retry | Failure outcome -> recurrence junction with attempt count and bound -> provider cell; exhausted outcome -> declared failure/fallback edge. |

The compiler may optimize adjacent pure cells, but optimization must preserve a source-to-optimized-cell mapping and canonical topology digest. The unoptimized graph remains the semantic oracle.

## Branch, fan-out, join, and recurrence semantics

### Conditional selection

Selection must be exhaustive and exclusive unless the branch authority explicitly declares another policy.

- A predicate or decision cell produces a closed outcome variant.
- Outgoing `selection` edges reference variants by identity.
- Graph admission proves no duplicate variant, no undeclared variant, and a declared default/held route when the outcome contract allows unknown states.
- The scheduler compares an admitted variant; it does not evaluate business predicates.

### Fan-out

Fan-out is declared by a broadcast group. Each broadcast leg receives a token derived from the same admitted outcome through a named binding. The group declares whether legs are independent, ordered, or mutually cancelling.

### Convergence

A join is an execution cell, not a runtime-local wait. Its input contract declares named slots and one policy:

- `all-required`;
- `quorum` with a declared threshold;
- `first-admitted`;
- `collect-until-closed`; or
- another admitted join profile.

The join outcome records which inputs satisfied the join and why continuation was admitted.

### Recurrence

A cycle is legal only through a `recurrence` edge linked to a recurrence junction. The recurrence outcome includes at least `CONTINUE` and `STOP`; failure and cancellation variants are added when applicable. Admission requires:

- maximum iterations or a digest-bound budget source;
- progress key and stable iteration identity;
- cancellation policy;
- repeated-input binding;
- terminal/exhausted outcome;
- proof that all other cycles are absent.

This directly models the authoring conveyor’s select/author/inspect/admit/integrate loop and its retry, switch, held, resume, and stop paths.

## The universal cell-execution protocol

The current five-step vector should move from “the complete execution graph” to “the protocol for executing one cell.” The canonical protocol remains target-neutral and is referenced by every scenario, mechanic, and provider cell.

```text
Cell input token
  -> admit-cell-input
  -> resolve-cell-authority
  -> execute-cell-authority
       -> terminal primitive, or
       -> declared child graph
  -> admit-cell-outcome
  -> resolve-declared-route
  -> emit edge token(s)
```

The kernel protocol itself is projectable and testable. A fully expanded diagnostic view may materialize its microcells for every cell. A compact execution plan may reference the protocol once and record the protocol step in per-cell testimony. Both views normalize to the same semantic graph identity.

The current unresolved-authority failure gap must be closed during this change: authority resolution must produce an admitted failure outcome or a named hard-propagation law, rather than remaining an accidental unprotected language behavior.

## Runtime architecture

### One scheduler law

Node, C#, Python, Java, and Go should project or embody the same scheduler protocol:

1. Admit the graph and realization overlay and reproduce both digests.
2. Create the root input token.
3. Determine ready cells only from satisfied declared input slots and selected edges.
4. Execute each ready cell through the universal cell protocol.
5. Record cell testimony before emitting outgoing edge tokens.
6. Apply declared bindings and admit downstream inputs.
7. Schedule declared broadcast legs, joins, returns, or recurrence edges.
8. Terminate only when the root outcome is admitted and every required branch has reached an admitted terminal, cancelled, or failure state.

The scheduler may contain generic queue, token, cancellation, and concurrency mechanics. It may not contain capability IDs, domain outcomes, provider selection rules, transformation operators, branch predicates, or capability-specific fallback behavior.

### Native floor

The irreducible native floor is smaller than the current kernel-decomposition candidate proposes. It consists of:

- the language projector/lowering backend;
- the generic graph scheduler and cell protocol embodiment;
- schema engines selected by admitted schema profiles;
- cryptographic and encoding primitives;
- filesystem, HTTP, process, clock, random, and other physical primitives;
- target runtime integration needed to invoke those primitives.

Native implementations may use language control flow internally, but only to implement one admitted generic scheduler law or one terminal physical primitive profile. Their control flow cannot carry capability meaning. For example, a SHA-256 implementation may iterate internally; an authoring-disposition provider may not hide reuse/composition/profile routing in a native `if`.

### Provider firewall

All provider calls must pass through a graph-issued execution context containing `graphId`, `cellId`, `cellExecutionId`, provider-profile digest, input digest, and permitted child-cell IDs. A provider cannot invoke another semantic capability or physical effect without a permitted child cell. The runtime should reject effect calls without this context as `UNDECLARED_EXECUTION_MECHANIC` or `UNDECLARED_PHYSICAL_EFFECT`.

Dependency governance should reinforce the runtime firewall:

- semantic capability modules cannot import physical-effect libraries;
- mechanic providers cannot invoke capability bindings directly;
- only physical-provider modules may import effectful native APIs;
- only the scheduler may create child execution contexts;
- generated target seams remain mechanically sterile.

## Compilation pipeline

The compiler should be one deterministic pipeline rather than several independent graph builders.

```mermaid
flowchart TD
    A["Admitted feature, capability, scenarios, contracts"] --> B["Scenario cells"]
    T["Semantic transitions"] --> B
    E["Execution authorities"] --> C["Operation cells"]
    X["Transformation authority"] --> D["Mechanic cells and junctions"]
    B --> G["Canonical graph assembly"]
    C --> G
    D --> G
    G --> V["Graph semantic admission"]
    V --> R["Provider-slot resolution"]
    R --> O["Target realization overlay"]
    O --> P["Immutable execution plan v3"]
```

### Compiler stages

1. **Admit sources.** Validate feature, capability, scenario contracts, semantic graph, execution authorities, projection authorities, interfaces, fixtures, provider catalogs, and source digests.
2. **Create scenario cells.** Preserve authored scenario identity and exact Input/Event/Outcome contracts.
3. **Expand event authority.** Convert each operation into a child mechanic/scenario/provider requirement cell; preserve source order only where the authority declares an ordering dependency.
4. **Compile transformations.** Convert the semantic-transformation AST into mechanic cells, selection/broadcast/join/recurrence junctions, and binding edges.
5. **Compose transitions.** Convert outcome-to-input authority into graph edges; allow multiple outgoing routes only through admitted edge-group policy.
6. **Attach the cell protocol.** Reference the universal five-step cell protocol at each executable cell.
7. **Validate topology.** Run graph-level invariants before provider resolution.
8. **Resolve provider slots.** Apply target and policy facts without changing canonical topology.
9. **Expand provider descent.** Add provider and physical child cells declared by provider profiles.
10. **Normalize and digest.** Produce canonical, target-realized, and source-map digests.
11. **Render plan v3.** Emit the same closed plan shape for every target.

### Graph admission invariants

Graph admission must reject any graph that violates one of these conditions:

- duplicate or unstable graph, cell, port, edge, group, or binding identity;
- missing root, unreachable cell, orphan edge, or missing return path;
- edge endpoints that do not exist;
- outcome-to-input contract mismatch without an admitted binding authority;
- missing cell protocol or execution authority;
- an execution authority operation that has no compiled child cell;
- a transformation AST node that has no compiled mechanic cell or junction;
- non-exhaustive or non-exclusive selection without an admitted selection policy;
- fan-out without declared broadcast group;
- join input not produced or cardinality not provable;
- cycle without recurrence authority and bound;
- terminal cell with an outgoing non-return/non-testimony edge;
- provider slot without exactly one admitted resolution for the target;
- target overlay that changes a canonical cell or edge;
- physical effect reachable without a provider/physical cell and profile;
- missing source pointer or authority digest;
- graph normalization that is not deterministic.

## Plan v3

`consumer-execution-embodiment-plan.v3` should be a closed compiler-to-runtime envelope containing or referencing:

- canonical graph and digest;
- target realization overlay and digest;
- source map;
- required provider profiles and their digests;
- contract catalog and binding authorities;
- cell protocol version;
- conformance closures;
- expected canonical topology per fixture;
- execution and effect policies.

Plan v3 replaces v1/v2 `nodes[].operations[]` and `node.transition`. There should be no second runtime interpretation of capability/query authority after the plan is produced.

During migration, a legacy-plan lifter may translate v1/v2 linear plans into v3 graphs. It must:

- preserve every source pointer and digest;
- create an explicit cell for every operation;
- create sequence edges for the current single transition;
- reject ambiguous, conditional, cyclic, or provider-internal behavior that cannot be represented honestly;
- be removed after the estate is reprojected.

The lifter is a temporary compatibility tool, not a long-lived alternate graph authority.

## Testimony and conformance

### Cell testimony

Every cell execution should emit at least:

```text
graphId
canonicalGraphDigest
realizedGraphDigest
cellId
cellAltitude
cellExecutionId
rootExecutionId
parentCellExecutionId
iterationId / occurrenceId
inputContractId + inputDigest
executionAuthorityId + authorityDigest
providerProfileId + providerProfileDigest (when bound)
outcomeContractId + outcomeDigest
outcomeVariant
disposition
selectedEdgeIds
startedAt / completedAt or deterministic logical order
```

### Edge testimony

Every emitted edge token should record:

- source cell execution and outcome digest;
- edge and edge-authority digest;
- binding authority and binding result digest;
- destination cell and input slot;
- route, broadcast, join, recurrence, or return group identity;
- admission disposition at the destination input.

### Normalized digests

Produce three distinct but linked digests:

1. **Canonical graph digest** — target-neutral cells, edges, decomposition, contracts, and required provider slots.
2. **Realized graph digest** — canonical digest plus target provider bindings and physical expansion.
3. **Observed path digest** — normalized executed cell occurrences, selected edges, recurrence identities, and provider testimony for one fixture/run.

Cross-apply compares canonical graph digests directly. For the same fixture it also compares the canonical projection of observed path digests. Provider/physical subgraphs may differ only where the canonical graph declares an equivalence class or target-specific mechanic profile.

### Required findings

The verifier should emit stable findings including:

- `UNDECLARED_EXECUTION_MECHANIC`;
- `UNDECLARED_PHYSICAL_EFFECT`;
- `DECLARED_CELL_NOT_EXECUTED`;
- `UNEXPECTED_CELL_EXECUTED`;
- `UNEXPECTED_EDGE_TRAVERSED`;
- `EDGE_CONTRACT_MISMATCH`;
- `BRANCH_AUTHORITY_MISMATCH`;
- `NON_EXHAUSTIVE_BRANCH_AUTHORITY`;
- `JOIN_INPUT_UNSATISFIED`;
- `UNDECLARED_RECURRENCE`;
- `RECURRENCE_BOUND_EXCEEDED`;
- `PROVIDER_BINDING_DIVERGENCE`;
- `PROVIDER_TESTIMONY_GAP`;
- `CANONICAL_TOPOLOGY_DIVERGENCE`;
- `OBSERVED_TOPOLOGY_DIVERGENCE`;
- `CROSS_APPLY_INCOMPLETE`;
- `LANGUAGE_MECHANIC_PARITY_FAILURE`.

The existing `verify-sda-execution-plan-realization` candidate is the correct capability home for these checks, but its input and outcome contracts must be expanded from sequence/outcome verification to graph, edge, branch, join, recurrence, and provider testimony.

## Implementation workstreams

### Workstream A — Contract and kernel law

Create:

- `kernel/schemas/execution-cell.schema.json`;
- `kernel/schemas/execution-edge.schema.json`;
- `kernel/schemas/semantic-execution-graph.schema.json`;
- `kernel/schemas/execution-graph-realization-overlay.schema.json`;
- `kernel/schemas/cell-execution-testimony.schema.json`;
- `kernel/schemas/edge-execution-testimony.schema.json`;
- `kernel/schemas/execution-topology-conformance.schema.json`;
- `kernel/contracts/execution/cell-execution-protocol.v1.json`;
- an ADR ratifying the single-topology law and compatibility policy.

Update:

- `scenario-transition` with a v2 contract that separates topology kind from semantic progress;
- `consumer-execution-authorities` so operations compile to addressed child cells rather than remaining a runtime instruction list;
- provider-profile and responsibility-provider-binding contracts with graph cell/profile lineage;
- orchestration and observation schemas with cell/edge identities.

**Exit:** Closed schemas validate representative linear, branch, fan-out/join, nested, recurrence, failure, cancellation, and provider-descent fixtures; invalid variants fail with stable findings.

### Workstream B — Canonical graph compiler

Create a new compiler package under `tools/src/execution-graph/` with modules for:

- source admission and identity assignment;
- scenario-cell projection;
- execution-authority expansion;
- semantic-transformation-to-cell compilation;
- transition/edge-group compilation;
- decomposition assembly;
- provider-slot projection;
- graph validation;
- graph normalization and digesting;
- source-map generation.

Retire or redirect:

- `tools/src/projection/ir/execution-graph-builder.ts`;
- `tools/src/consumer-projection/authority/semantic-transition-graph-builder.ts`;
- the topology-producing portions of `ConsumerExecutionEmbodimentCompiler`.

The existing `execution-vector-projection` capability should be evolved into four graph-native responsibilities:

1. derive the canonical semantic execution graph;
2. resolve a target realization overlay;
3. reproduce plan v3;
4. prove observed topology and canonical behavior.

**Exit:** One deterministic compiler produces the entire graph for the generic capability fixture and selected harness pilots. No consumer compiler path independently invents topology.

### Workstream C — Node reference scheduler

Implement the first graph scheduler in the Node platform, initially beside `admitted-consumer-platform.mjs`.

Required components:

- admitted graph/overlay loader and digest verification;
- token store and ready-cell resolver;
- cell protocol executor;
- selection, broadcast, join, recurrence, return, failure, and cancellation handlers;
- provider firewall and execution context;
- cell and edge testimony sink;
- nested graph decomposition and return binding;
- deterministic logical ordering for conformance;
- physical-effect wrappers.

The current linear plan runtime should dual-run in tests only. Public fixture outcomes remain on the current path until graph outcome, cell testimony, edge testimony, and path digest all close.

**Exit:** Node passes graph fixtures and reproduces all current generic consumer outcomes. For every observed operation, the verifier can point to one cell and edge path.

### Workstream D — Mechanic and provider decomposition

Continue the current kernel-decomposition work, with these changes:

- retain `semantic-value-mechanics.v1` and `platform-effect-mechanics.v1` as catalog seeds;
- add typed input/output contracts, determinism/effect classification, source profiles, and conformance references to every mechanic;
- compile `if`, `let`, collection operations, construction, and reduction into graph fragments rather than leaving them as opaque evaluator cases;
- limit native evaluator profiles to true terminal primitives;
- split shared registry binding so each provider profile pins its own module and authority digest;
- require provider/physical cell testimony for every effect;
- project mechanic registries from admitted catalog and target profile authority.

The long candidate chain in `realize-sda-execution-plan-mechanics` should become a catalog of independently addressable provider/mechanic cells and graph fragments, not an assertion that schema admission, artifact writing, repository observation, HTTP, model invocation, filesystem shaping, target execution, and tooling migration always execute in one sequence.

**Exit:** `node-native-mechanic-providers.mjs` contains no capability meaning or semantic routing. Remaining native modules are admitted scheduler/primitive providers with profile-bound conformance.

### Workstream E — Topology verification and cross-apply

Extend conformance tooling to:

- validate graph-level invariants;
- compare planned and observed cells/edges;
- compare canonical topology across targets;
- compare selected canonical paths for fixtures;
- compare provider-slot coverage and admitted equivalence classes;
- detect effects without graph-issued execution contexts;
- produce diagram/data projections directly from graph authority;
- preserve reverse lineage from physical effect to root experience.

Add corpus cases for:

- linear success;
- input rejection;
- authority-resolution failure;
- event failure;
- outcome rejection;
- two-way selection;
- priority selection with held/default path;
- broadcast to three legs;
- all-required join;
- first-admitted join;
- nested scenario return;
- bounded recurrence success, exhausted, cancelled, and failed;
- retry then success;
- provider fallback;
- undeclared branch/effect injection;
- target overlay semantic mutation;
- target topology and outcome parity.

**Exit:** The reference gate rejects an injected Node-only branch, loop, fallback, provider call, or effect that lacks a graph address, and equivalent Node/C#/Python runs produce the same canonical path digest.

### Workstream F — C# and Python projection

Project the same plan v3 and scheduler protocol into C# and Python. Remove their direct authority-graph interpretation after shadow equivalence closes.

The target implementations may differ physically, but they must:

- load the identical canonical graph bytes/digest;
- load a target overlay bound to that digest;
- apply the same ready-cell, route, join, recurrence, and return laws;
- emit the same testimony shape;
- produce the same canonical path digest for each deterministic fixture;
- retain target-specific provider testimony.

**Exit:** The held v2 composed-scenario boundary is superseded by an admitted v3 graph boundary across Node, C#, and Python. Current direct graph loops are retired.

### Workstream G — Java and Go closure

After Node/C#/Python establish the protocol, project the scheduler, primitive profiles, and conformance corpus to Java and Go. Do not block the core contract design on these targets, but do not declare universal cross-apply complete until their required universal mechanics are present.

**Exit:** All admitted kernel languages either conform to graph v1 or carry an explicit non-admitted/held status; no silent waiver.

### Workstream H — Harness migration

Reproject the adjacent harness only after the graph compiler and Node scheduler pass the core corpus. Use three pilots in increasing complexity.

#### Pilot 1: determine authoring disposition

Compile the current expression into:

1. input-binding verification cells;
2. reuse predicate and `REUSE_EXISTING` branch;
3. composition predicate and `COMPOSE_EXISTING` branch;
4. pattern/profile predicate and `AUTHOR_PROFILE` branch;
5. new-identity justification predicates and `AUTHOR_NEW` branch;
6. explicit `HELD` branches for incomplete justification and unbound inputs;
7. one outcome-construction join and digest cell.

Acceptance requires all existing fixtures to preserve public outcomes and reasons while the graph shows the selected branch and skipped alternatives.

#### Pilot 2: project model provider protocol

Replace the sixteen ordered supporting-scenario invocations with selection junctions for provider, interaction mode, response class, schema support, and conformance proof. Only the selected protocol path executes.

#### Pilot 3: author capability scenario conveyor

Model the real lifecycle:

```text
initialize
  -> select eligible scenario
  -> construct bounded request
  -> obtain testimony
  -> inspect
      -> curate/retry/switch/hold/stop
      -> admit
          -> reject conflict/order issue
          -> integrate
              -> recur when work remains
              -> converge on closure
  -> assemble
  -> hand off
```

Budget, cancellation, retry, model switch, stale testimony, scope expansion, conflict, and premature closure become explicit outcomes and routes. The recurrence edge carries iteration and budget identity.

**Exit:** The three pilots have no capability-specific branch or loop behavior in shared runtime/provider code. The harness `npm test` and the adjacent SDA `test:all` gate pass with graph evidence.

## Milestone sequence and critical path

This table retains the ratified delivery sequence. M0 through M7 and M9 have
landed for the configured/admitted targets, including the projected compiler
self-hosting closure. M8 remains the bounded estate-migration program; it is not
a prerequisite for the current Semantic Brain functional gate.

| Milestone | Deliverable | Depends on | Exit decision |
| --- | --- | --- | --- |
| **M0 — Ratify geometry** | ADR, terminology, graph examples, native-floor boundary, compatibility policy | None | Team agrees there is one topology authority. |
| **M1 — Admit graph contracts** | Closed schemas, cell protocol, invalid-graph corpus | M0 | Schema and semantic admission are deterministic. |
| **M2 — Compile the current linear estate** | Canonical compiler, source map, legacy-plan lifter | M1 | Existing linear plans lift without lost identity or behavior. |
| **M3 — Add complete topology** | Selection, broadcast, join, nested return, recurrence, failure/cancellation compilation | M2 | Graph corpus covers all required shapes. |
| **M4 — Execute in Node** | Reference scheduler, provider firewall, testimony, dual-run verifier | M2; M3 for non-linear cases | Node planned/observed topology closes. |
| **M5 — Descend to providers** | Mechanic compilation, provider profiles, physical cells, split registry | M1, M4 | No semantic routing remains in Node-native provider bodies. |
| **M6 — Cross-apply** | C# and Python schedulers, canonical path digest parity | M4, M5 | One plan protocol runs across three targets. |
| **M7 — Prove on harness pilots** | Three re-authored/reprojected capabilities | M3–M6 | Real branch/loop workloads close with existing outcomes. |
| **M8 — Migrate and retire** | Estate reprojection, v1/v2 reader removal, old builders/runners deleted | M7 | No executable path bypasses graph v1. |
| **M9 — Complete language estate** | Java and Go scheduler/provider parity | M5 | Universal mechanic parity is either satisfied or explicitly held. |

M1–M3 are the semantic critical path. Provider catalog strengthening and testimony schema work can proceed in parallel after M0. C# and Python should not start their scheduler implementations until the Node scheduler protocol and corpus stop changing structurally.

## Detailed migration map

| Current artifact | Target disposition |
| --- | --- |
| `scenario-kernel-execution-vector.v1` | Retain as source for `cell-execution-protocol.v1`; deprecate as a claim of complete topology. |
| `scenario-transition.v1` | Retain for legacy linear lifting; introduce v2 edge/edge-group authority. |
| `execution-authorities.v1.operations[]` | Treat as authoring input; compile each operation to an addressed child cell and dependency edge. |
| `semantic-transformation-authority.v1` | Retain as authoring IR; compile every AST node into graph cells/fragments. It is no longer directly executable by consumer runtimes. |
| `canonical-consumer-scenario-graph-evidence.v1` | Fold into `sda-semantic-execution-graph.v1` as the semantic-altitude view. |
| `canonical-execution-graph-evidence.v1` open shell | Replace with closed graph schema and generated evidence. |
| `target-execution-graph.v1` | Replace with realization overlay bound to the canonical graph digest. |
| consumer execution plan v1/v2 | Lift temporarily; replace with plan v3. |
| Node `while (nodeId)` runner | Replace with graph-token scheduler. |
| C#/Python direct authority-graph runners | Replace with plan-v3 scheduler embodiments. |
| Node/C#/Python transformation interpreters | Replace control-bearing evaluation with compiled graph fragments; retain only admitted terminal primitive implementations. |
| shared Node mechanic registry | Project from catalog; bind provider modules independently. |
| mechanical-sterility source scan | Retain for generated seams; add graph/effect closure as the stronger semantic proof. |
| expected five-step telemetry | Nest under per-cell testimony; add edge and provider testimony. |
| outcome-only cross-apply | Extend to canonical graph, observed path, provider coverage, and final outcome parity. |

## Rollout and compatibility policy

### Shadow evidence first

Existing admitted receipts and wave-readiness artifacts should remain byte-identical during the first migration stages. Emit graph, overlay, and topology testimony as sidecar artifacts. Once equivalence closes, version the receipt contract deliberately rather than mutating existing receipts in place.

### Dual run is temporary

For a bounded migration window, tests may run the legacy runner and graph scheduler against the same fixture. The legacy outcome is the frozen oracle; the graph run must match public outcome, disposition, and existing telemetry while adding graph testimony. Production/public execution continues through the legacy path until the relevant capability closes.

### Cutover is per capability, retirement is global

A capability cuts over when:

- its graph is admitted;
- every source operation/transformation/transition has a cell or edge;
- required providers resolve;
- planned-to-observed topology closes;
- existing fixtures and obligations close;
- supported target projections conform.

The old graph builders and runtime paths are removed only after the configured estate has cut over. No indefinite “v1 or v3” runtime choice remains.

## Verification commands and gate integration

Add focused commands before folding them into the full gate:

```text
npm run test:execution-graph-schema
npm run test:execution-graph-compiler
npm run test:execution-graph-node
npm run test:execution-graph-cross-apply
npm run test:execution-topology-closure
```

Then add them to the existing SDA `test:all` reference gate and keep the pinned-toolchain policy. Harness acceptance remains:

```text
cd ../agentic-harness
npm test
npm run test:all
```

The full gate must fail when an admitted target is unobservable; it must not convert missing topology or a missing language scheduler into a pass.

## Risks and controls

| Risk | Control |
| --- | --- |
| Graph explosion from compiling every AST node | Preserve semantic/mechanic altitude, allow digest-preserving optimization views, and render filtered diagrams. Do not omit canonical cells. |
| Infinite regress when cells decompose into cells | Stop at admitted physical primitive profiles; the terminal profile and corpus fix semantics. |
| Scheduler becomes a new semantic monolith | Keep only generic token/cell protocol law in the scheduler; forbid capability IDs and domain vocabulary; prove with corpus and dependency rules. |
| Provider overlay becomes a second graph authority | Require canonical digest binding and prove that semantic/mechanic cells and routes are unchanged. |
| Existing harness capabilities encode alternatives as ordered lists | Use the three pilots to re-author real branch/recurrence authority before estate-wide reprojection. |
| Current receipts cannot absorb new fields without digest drift | Emit sidecar graph evidence, then introduce an explicit receipt version at cutover. |
| Cross-target implementations drift | Share schemas/corpus, compare canonical and observed path digests, and retain target-specific testimony separately. |
| Non-deterministic effects make graph comparison unstable | Digest topology and canonical data separately from time/random/provider testimony; bind nondeterministic values to provider cell evidence. |
| Optimization hides source cells | Require a complete source-to-optimized-cell map and compare against the unoptimized canonical graph. |
| The graph admits unreachable or never-selected authority | Enforce reachability statically and fixture/path coverage separately; both are required. |

## Definition of done

The single-geometry execution graph is complete only when all of the following are true:

- one closed graph contract represents scenario, mechanic, provider, and physical cells;
- every executable semantic transition is a declared edge;
- branch, fan-out, join, recurrence, failure, cancellation, retry, and fallback authority are data;
- the five kernel steps execute every cell rather than standing in for the whole graph;
- plan v3 is the only compiler-to-runtime executable topology;
- Node, C#, and Python consume the same canonical graph and emit the same testimony shape;
- Java and Go are conformant or explicitly held, never silently treated as equivalent;
- semantic transformation control operators compile to graph fragments;
- physical provider calls require graph-issued cell context;
- planned and observed canonical topology close for every admitted fixture;
- cross-apply compares canonical graph, observed path, provider coverage, and outcome;
- the three harness pilots express their real alternative and recurrent paths without runtime-specific control authority;
- old linear graph builders, v1/v2 runtime interpreters, and capability-specific native routing are removed;
- a diagram of any execution is a deterministic projection of the graph and its testimony;
- any physical effect can be traced backward to the root capability and promised experience.

## Original first implementation slice (completed)

The first slice was deliberately small but exercised the complete contract:

1. Ratify M0 and author the closed graph, cell, edge, overlay, and testimony schemas.
2. Compile a three-path authoring-disposition miniature: `REUSE`, `AUTHOR_NEW`, and `HELD`.
3. Include one predicate mechanic, one exclusive selection junction, one binding edge, one outcome-construction join, one provider slot, and one physical primitive cell.
4. Execute it in the Node graph scheduler.
5. Emit canonical graph, realized graph, cell testimony, edge testimony, and observed path digests.
6. Inject one undeclared native branch and one direct physical effect and prove the gate rejects both.
7. Project the same slice to C# and Python and compare canonical path digests.
8. Only then migrate the full authoring-disposition capability and proceed to the conveyor recurrence pilot.

This slice proved the architecture’s hardest claims—one geometry, declared routing, provider descent, observed topology, undeclared-mechanic detection, and cross-target equivalence—before estate-wide conversion.
