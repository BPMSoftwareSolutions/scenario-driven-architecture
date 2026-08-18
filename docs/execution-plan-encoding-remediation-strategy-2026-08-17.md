# Execution-plan encoding remediation strategy

**Status:** Proposed for team review  
**Date:** 2026-08-17  
**Repositories in scope:** `scenario-driven-architecture`, `agentic-harness`

## Decision summary

Keep the single-geometry semantic decomposition. Remediate how it is encoded and transported.

The recommended approach has two tracks:

1. Apply an immediate, low-risk v3 serialization fix: compact only execution-plan JSON, while regenerating every byte-level digest from the exact compact bytes.
2. Introduce `consumer-execution-embodiment-plan.v4` as a deterministic wire encoding that materializes the existing `sda-semantic-execution-graph.v1` before validation and execution.

Both tracks are governed by a first-class visualizability constraint:

> Optimize the representation of graph addressing, never the semantic observability of the graph.

The compact representation is for storage, transport, loading, and runtime addressing. Human inspection must operate on a fully materialized semantic graph or a deterministic visualization projection derived from it. Plan optimization must not make the execution circuit harder to navigate, explain, diff, drill into, or animate.

Do not change graph-v1 cell identities to integers, delete required graph-v1 fields in place, or normalize provider-slot identities while also claiming v3/v4 digest parity. Those are semantic protocol changes and belong in a later graph version.

The compatibility law for plan v4 should be:

```text
decode(encode(graph-v1, overlay-v1))
    = graph-v1, overlay-v1

canonicalGraphDigest(decoded v4)
    = canonicalGraphDigest(v3)

realizedGraphDigest(decoded v4)
    = realizedGraphDigest(v3)

projectSemanticView(decoded v4)
    = projectSemanticView(v3)
```

## Why remediation is justified

### Current tracked inventory

The following measurements were taken from the current `HEAD` of both repositories. The inventory includes git-tracked execution-plan files whose parsed plan type is `consumer-execution-embodiment-plan.v3`.

| Repository | v3 plans | Working-tree bytes | Lines | Compact JSON bytes | Current Git object bytes on disk |
| --- | ---: | ---: | ---: | ---: | ---: |
| `scenario-driven-architecture` | 3 | 1,295,137 | 25,307 | 1,003,176 | 92,074 |
| `agentic-harness` | 32 | 51,273,645 | 907,428 | 39,702,782 | 3,011,016 |
| **Total** | **35** | **52,568,782** | **932,735** | **40,705,958** | **3,103,090** |

The distinction between working-tree size and Git object size matters. These plans are highly compressible, so Git storage is not the primary emergency. The material costs are:

- checkout and workspace size;
- JSON read/parse and scanning costs in CI and developer tooling;
- generated diffs with hundreds of thousands of lines;
- editor, search, code-review, and agent-context overhead;
- repeated target-specific copies of the same canonical graph.

Compact JSON alone removes 11,862,824 bytes, or 22.6% of the current v3 working-tree footprint. Individually gzipping the current plans produces about 1.99 MB in total, which confirms that repetition dominates. Compression is not the first recommendation because Git already compresses objects and compressed artifacts would be opaque to ordinary inspection and tooling.

### Representative case: `obtain-governed-model-response`

The [v3 plan](../../agentic-harness/capabilities/obtain-governed-model-response/projected/execution-plans/consumer-execution-plan.node.v3.json) is 3,209,710 bytes and 49,076 lines. Its [v1 sibling](../../agentic-harness/capabilities/obtain-governed-model-response/projected/execution-plans/consumer-execution-plan.node.json) is 91,433 bytes, a 35.1x size difference.

The current v3 specimen contains:

| Measure | Result |
| --- | ---: |
| Cells | 475 |
| Expression-fragment cells | 462 |
| Edges | 518 |
| Required provider slots | 443 |
| Compact transformation configuration | 196,864 B |
| Pretty-print overhead | 842,790 B |
| `cell:` and `slot:` string-value occurrences | 7,792 |
| Distinct `cell:` and `slot:` strings | 2,366 |
| Bytes in those string values | 1,327,840 B |
| SHA-256 string occurrences | 1,955 |
| Bytes in SHA-256 string values | 138,805 B |
| Compact `expectedCanonicalTopology` cost | 179,134 B |

The median declared cell ID is 192 bytes and the longest is 305 bytes. Across distinct `cell:` and `slot:` identifiers, the median is 193 bytes and the longest is 313 bytes.

All tested structural repetitions are mechanical:

- all 950 cell input/outcome `portId` values equal `cellId + :input|:outcome`;
- all 1,036 edge endpoint `portId` values are derivable from endpoint cell identity and edge kind;
- all expected topology IDs already exist in `canonicalGraph`;
- provider slots follow exactly three rules: 12 use `slot:` plus the full cell ID, 400 remove the `cell:` prefix, and 31 use the prefix-removed form plus `:result`.

This supports the root-cause diagnosis: expression decomposition creates many governed cells, but repeated textual addressing—not repeated configuration—is the dominant encoding cost.

### Systemic case: `project-model-provider-protocol`

The Node, Python, and C# v3 plans in [`agentic-harness`](../../agentic-harness/capabilities/project-model-provider-protocol/projected/execution-plans/) total 30,159,152 bytes and 523,680 lines. Each contains 2,035 cells, 2,242 edges, and 1,810 provider slots.

All three plans have the same `canonicalGraphDigest`. The compact canonical graph is approximately 6.35 MB and is repeated in each target plan; the target-specific realization overlay is approximately 0.91 MB per plan. This makes target-neutral graph sharing a valid later optimization, after the v4 codec and integrity model are stable.

## What the repository currently guarantees

### Plan bytes and semantic graph digests are different integrity domains

The projection builder serializes JSON through a shared pretty-printing helper in [`consumer-projection-plan-builder.ts`](../tools/src/consumer-projection/application/consumer-projection-plan-builder.ts). It computes `executionPlanDigest` from those exact serialized bytes. The artifact store separately computes projection-manifest hashes from the written file bytes in [`node-consumer-projection-artifact-store.ts`](../tools/src/adapters/consumer-projection/node-consumer-projection-artifact-store.ts).

The Node application loader verifies `executionPlanDigest` before parsing the plan in [`admitted-consumer-platform.mjs`](../languages/typescript/runtimes/node/admitted-consumer-platform.mjs). The current Python and C# application loaders read v3 plans through their bindings but do not verify the binding's raw-byte plan digest.

By contrast, `canonicalGraphDigest` and `realizedGraphDigest` are semantic hashes. Node normalizes graph collections and key ordering in [`normalizer.js`](../languages/typescript/runtimes/node/semantic-execution-graph/normalizer.js). Python, C#, Java, and Go canonicalize object keys and presently rely on emitted graph arrays already being in canonical order.

Therefore a whitespace-only plan change has the following effects:

| Integrity value | Changes after compact serialization? |
| --- | --- |
| `executionPlanDigest` | Yes |
| projection-manifest file digest | Yes |
| `canonicalGraphDigest` | No |
| `realizedGraphDigest` | No |
| observed execution path | No |

The v4 decoder must explicitly emit canonical collection ordering. Otherwise Node may normalize to the expected digest while another runtime hashes a differently ordered materialized array and rejects the same plan.

### The redundant fields are required by current schemas

`expectedCanonicalTopology` is constructed by sorting IDs already present in the graph in [`plan-v3.js`](../languages/typescript/runtimes/node/semantic-execution-graph/plan-v3.js). No non-generated reader was found in either repository. However, it is required by the [plan-v3 schema](../capabilities/sda-platform/consumer-execution-embodiment/contracts/consumer-execution-embodiment-plan.v3.schema.json).

Similarly, graph-v1 requires:

- cell input and outcome port IDs in [`execution-cell.schema.json`](../kernel/schemas/execution-cell.schema.json);
- edge endpoint port IDs in [`execution-edge.schema.json`](../kernel/schemas/execution-edge.schema.json);
- provider slot IDs in [`semantic-execution-graph.schema.json`](../kernel/schemas/semantic-execution-graph.schema.json) and [`execution-graph-realization-overlay.schema.json`](../kernel/schemas/execution-graph-realization-overlay.schema.json).

Deleting these fields from plan v3 would break schema conformance. Omitting them from a v4 wire representation is safe only if the v4 decoder reconstructs the exact graph-v1 and overlay-v1 fields before graph-v1 schema admission.

### The runtime blast radius is five admitted languages

The current [cross-target conformance record](../conformance/execution-graph/language-graph-v1-conformance.json) admits Node, C#, Python, Java, and Go. Each runtime indexes cells, edges, and provider bindings by full string identity:

- [Node scheduler](../languages/typescript/runtimes/node/semantic-execution-graph/scheduler.js)
- [C# scheduler](../languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphScheduler.cs)
- [Python scheduler](../languages/python/src/scenario_kernel/platform/execution_graph.py)
- [Java scheduler](../languages/java/src/main/java/scenario/kernel/platform/SemanticExecutionGraphScheduler.java)
- [Go scheduler](../languages/go/platform/execution_graph.go)

The schedulers should continue to receive full graph-v1 identities. Interning belongs before them, at a plan decode/materialization boundary.

## Target architecture

```mermaid
flowchart TD
    A["Application binding v4"] --> B["Verify executionPlanDigest over raw plan bytes"]
    B --> C["Parse and admit plan-v4 wire schema"]
    C --> D["Decode identifier tables and derived fields"]
    D --> E["Materialize graph-v1 and overlay-v1 in canonical order"]
    E --> F["Verify canonicalGraphDigest and realizedGraphDigest"]
    F --> G["Existing graph-v1 validator"]
    G --> H["Existing language scheduler"]
    E --> I["Semantic graph-view projector"]
    J["Execution testimony and topology conformance"] --> I
    I --> K["Interactive graph, semantic diff, and planned/observed overlays"]
```

Plan v4 should be an encoding envelope, not a new scheduler geometry. A representative shape is:

```json
{
  "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v4",
  "wireEncodingType": "sda-execution-graph-wire.v1",
  "materializedGraphType": "sda-semantic-execution-graph.v1",
  "target": "node",
  "capabilityId": "example-capability",
  "identifierTables": {
    "cellIds": ["cell:..."],
    "edgeIds": ["edge:..."]
  },
  "encodedGraph": {
    "rootCell": 0,
    "cells": [
      {
        "cell": 0,
        "parent": null,
        "input": { "contractId": "request.v1" },
        "outcome": { "contractId": "evidence.v1" }
      }
    ],
    "edges": [
      { "edge": 0, "kind": "sequence", "from": 0, "to": 1 }
    ]
  },
  "canonicalGraphDigest": "sha256:...",
  "encodedOverlay": {},
  "realizedGraphDigest": "sha256:..."
}
```

The final schema names may differ, but the following laws should not:

1. Cell and edge tables are sorted by full canonical identity. Index assignment never depends on traversal, object insertion, or target emission order.
2. Every reference is bounds-checked and type-checked before materialization.
3. A cell input port materializes as `${cellId}:input`; its outcome port materializes as `${cellId}:outcome`.
4. An edge source always materializes to the source cell outcome. A non-return destination materializes to the destination input; a return destination materializes to the destination outcome.
5. `expectedCanonicalTopology` is not serialized. Tools derive it from the materialized canonical graph when needed.
6. Source maps keyed by cell identity are encoded as reference-bearing records rather than retaining long IDs as JSON object keys.
7. Unknown encoding versions, duplicate table entries, non-canonical table order, invalid references, reconstructed identity collisions, and unsupported slot forms are rejected before graph admission.

### Provider-slot compatibility rule

Provider slots need special treatment. Normalizing the three current naming rules changes graph-v1 and overlay-v1 content, and therefore changes both semantic digests. That cannot happen in the same compatibility step that promises v3/v4 digest equality.

For plan v4, encode a small slot-form discriminator and reconstruct the existing value exactly. For example:

```text
FULL_CELL_ID
CELL_ID_WITHOUT_PREFIX
CELL_ID_WITHOUT_PREFIX_AND_RESULT_SUFFIX
```

One form can be the default, so only exceptions need an explicit discriminator. A later `sda-semantic-execution-graph.v2` may establish one provider-slot identity law or remove independent slot identity entirely. That later change should publish new semantic digests and its own migration evidence.

## Semantic visualizability constraint

Plan v4 separates three concerns that plan v3 partially conflates:

```text
canonical semantic graph
    what execution means and what authority declares

wire/storage encoding
    how the graph is stored, transported, and addressed cheaply

semantic visualization projection
    how a human sees and interrogates the circuit
```

The visualization path must consume the materialized canonical graph, never the raw v4 wire representation. Integer cell and edge references are graph-local addresses. They are not semantic identities and must not escape into bookmarks, testimony, queries, diffs, or external evidence.

### Visualization invariants

Every plan optimization must preserve deterministic reconstruction of the following:

1. **Stable semantic identity.** Every displayed node and edge resolves to its canonical `cellId` or `edgeId`. Every cell retains its `semanticAddress`. Canonical IDs remain the identities used by evidence, queries, bookmarks, testimony, and graph diff.
2. **Semantic altitude.** The view can group, filter, collapse, and expand the declared scenario, mechanic, provider, and physical altitudes. A display layer may introduce a capability-level container, but it must not misrepresent it as a graph-v1 cell altitude.
3. **Parent and decomposition geometry.** `parentCellId`, decomposition entries/exits, and return relationships remain available so the same graph can be viewed as nested/fractal execution geometry.
4. **Typed topology.** Sequence, selection, broadcast, join, recurrence, return, failure, cancellation, and testimony edges remain distinguishable. The view must not reduce them to anonymous arrows.
5. **Authority, provider, and source lineage.** Cell and edge inspection can answer why an element exists by resolving execution authority, authority digest, provider binding, source pointer, parentage, scenario, and capability without consulting projected source code.
6. **Planned-versus-observed execution.** Canonical topology can be overlaid with cell testimony, edge testimony, effects, and topology findings to distinguish traversed, not-traversed, unexpected, divergent, failed, and cancelled paths.

The sixth invariant is supported by the existing [`topology-verifier.js`](../languages/typescript/runtimes/node/semantic-execution-graph/topology-verifier.js), [`execution-topology-conformance.schema.json`](../kernel/schemas/execution-topology-conformance.schema.json), [`cell-execution-testimony.schema.json`](../kernel/schemas/cell-execution-testimony.schema.json), and [`edge-execution-testimony.schema.json`](../kernel/schemas/edge-execution-testimony.schema.json). Plan v4 must preserve every identity needed to join these observations back to canonical graph elements.

### Proposed derived visualization contract

Add a language-neutral `semantic-execution-graph-view.v1` as a deterministic projection of graph authority, not as a new authority source. It should be generated on demand or cached by digest rather than added as another large tracked artifact.

A representative shape is:

```json
{
  "viewType": "semantic-execution-graph-view.v1",
  "graphId": "graph:...",
  "canonicalGraphDigest": "sha256:...",
  "nodes": [
    {
      "semanticId": "cell:mechanic:...",
      "displayRef": 187,
      "semanticAddress": "capability/scenario/...",
      "label": "Resolve provider fallback",
      "altitude": "mechanic",
      "parentSemanticId": "cell:scenario:...",
      "authorityId": "mechanic:if.v1",
      "inputContractId": "semantic-value.v1",
      "outcomeContractId": "semantic-value.v1",
      "sourcePointers": ["semantic-transformation.authority.json#/..."]
    }
  ],
  "edges": [
    {
      "semanticId": "edge:...",
      "fromDisplayRef": 187,
      "toDisplayRef": 214,
      "kind": "selection",
      "variant": "TRUE"
    }
  ]
}
```

`displayRef` is an efficient view-local address. `semanticId` remains the durable identity. Adding a cell may renumber display references, so no external evidence or saved navigation state may depend on them.

The default `label` must be deterministically derived from materialized semantic fields such as `semanticAddress` and `authorityId`. A UI may apply presentation-only wording, but labels and layout coordinates are not authority and do not participate in semantic equivalence.

The projector should support three deterministic products from the same contract:

- a hierarchical semantic view with altitude/decomposition collapse and expansion;
- a semantic diff keyed by canonical identity, reporting added, removed, and changed cells, edges, authorities, contracts, and lineage;
- a planned/observed overlay that joins canonical nodes and edges with testimony and topology findings.

Long semantic identifiers belong in search, breadcrumbs, tooltips, inspector panels, and copyable evidence—not repeated as primary labels on every rendered edge.

### Independent visualization-equivalence gate

Execution equivalence is necessary but not sufficient. Plan admission must also prove:

```text
V3 canonical graph
    -> semantic view A

V4 compact plan
    -> materialized canonical graph
    -> semantic view B

canonicalize(view A)
    == canonicalize(view B)
```

The comparison covers semantic identities, hierarchy, typed topology, contracts, authority and source lineage, provider relationships, and planned/observed joins. A view implementation may choose different layout coordinates, styling, animation, or labels, but the semantic view contract must remain equivalent.

## Size forecast

The following is a deterministic simulation over all 35 current tracked v3 plans. It is not a final v4 schema measurement; it excludes codec-envelope overhead and the small provider-slot form discriminator.

| Cumulative transformation | Total bytes | Reduction from current |
| --- | ---: | ---: |
| Current pretty v3 | 52,568,782 | — |
| Compact JSON | 40,705,958 | 22.6% |
| Omit expected topology | 37,813,277 | 28.1% |
| Derive ports and provider-slot strings | 27,459,371 | 47.8% |
| Intern cell and edge identities | 21,211,325 | 59.7% |

Representative estimates are:

| Plan | Current | Compact v3 | Simple v4 simulation |
| --- | ---: | ---: | ---: |
| `obtain-governed-model-response` Node | 3,209,710 B | 2,366,920 B | 1,171,000 B |
| `project-model-provider-protocol` Node | 10,050,588 B | 7,839,128 B | 3,997,861 B |

Set the first v4 admission budget at no more than 45% of the corresponding pretty v3 plan size. This leaves implementation margin while requiring a material improvement. Tighten the budget after the real codec replaces the simulation.

## Delivery plan

### Phase 0 — make the byte budget a governed signal

Add a deterministic plan-size audit to `scenario-driven-architecture` that reports, per plan and in aggregate:

- encoded bytes and lines;
- cell, edge, decomposition, and provider-slot counts;
- bytes per cell and bytes per edge;
- compact-to-pretty ratio;
- identifier-table and expected-topology share;
- the largest capability and largest target fan-out.

Define the six visualization invariants and a minimal semantic-view fixture in the same phase. This prevents byte reduction from being admitted before the inspection obligations are executable.

Run it against SDA fixtures in the SDA repository and against all projected v3/v4 plans in `agentic-harness`. Fail only on explicit budgets, not on harmless byte drift below those budgets.

Exit criteria:

- the measurements in this document are reproducible in CI;
- the audit distinguishes working-tree bytes from Git object storage;
- a size regression identifies the capability and contributing structure;
- the semantic-view fixture proves stable identity, hierarchy, typed topology, and lineage projection.

### Phase 1 — compact only execution-plan serialization

In the projection builder, introduce a dedicated execution-plan serializer rather than changing the global `json()` helper. Compute each target plan's serialized content once, then reuse the exact string for:

- the execution-plan file;
- `executionPlanDigest` in the target application binding;
- the file digest consumed by publication;
- the projection-manifest digest generated from written bytes.

Keep ordinary generated capability, query, fixture, telemetry, and binding documents pretty-printed. Preserve a trailing newline on compact plan files unless a documented consumer forbids it.

Because compact JSON creates very long lines, mark execution plans as generated in repository review tooling and provide a semantic pretty-print/decode command for local inspection. Do not use raw plan line diffs as an approval surface.

Exit criteria:

- all v3 semantic digests remain unchanged;
- Node raw-byte digest admission passes with regenerated bindings;
- projection manifests match the compact plan bytes;
- the 35-plan baseline is at or below 40,705,958 bytes, allowing only documented envelope differences;
- deterministic regeneration produces byte-identical output.

### Phase 2 — define and prove the plan-v4 reference codec

Implement the v4 schema, encoder, and decoder in the Node reference runtime. Keep plan v3 readable. Add a `projected-consumer-application-binding.v4` rather than silently making binding v3 admit a different plan contract.

Implement the reference `semantic-execution-graph-view.v1` projector against materialized graph-v1 in this phase. The projector must accept v3 graph-v1 directly and decoded v4 graph-v1 through the same code path.

The reference proof must cover:

- deterministic identifier-table ordering;
- exact reconstruction of ports and all three legacy provider-slot forms;
- omission and derivation of expected topology;
- exact source-map reconstruction;
- malformed, duplicate, out-of-range, and non-canonical reference rejection;
- v3 encode/decode property tests over small and production-scale graphs;
- byte-identical materialized graph-v1 and overlay-v1 values, not merely equivalent execution outcomes;
- semantic-view equality for v3 and materialized v4;
- a graph-diff fixture that reports an inserted cell and its edge/authority changes without relying on raw JSON line diffs;
- a planned/observed fixture that marks traversed, untraversed, unexpected, and divergent elements from existing testimony contracts.

Optional after the base codec is stable: intern repeated SHA-256 values. The representative plan has 1,955 digest occurrences but only 217 distinct digest values after the proposed structural reductions.

Exit criteria:

- materialized v4 graph and overlay deep-equal the v3 graph and overlay;
- canonical and realized graph digests match v3;
- the v4 reference plan is at most 45% of its pretty v3 size;
- no scheduler code depends on integer references or wire tables;
- no visualization code consumes raw v4 tables or exposes graph-local references as stable identity.

### Phase 3 — add dual-read materializers to every admitted runtime

Port the decoder/materializer to Node, C#, Python, Java, and Go. Refactor plan admission so each scheduler receives a materialized graph-v1/overlay-v1 pair. Update the Python and C# application-binding loaders as well as the Node loader; Java and Go must participate through their admitted cross-apply path even if they do not yet host projected applications through bindings.

Use one language-neutral v4 conformance fixture and expected digest set. The conformance test should compare both v3 and v4 executions for:

- terminal outcome and disposition;
- cell and edge testimony;
- `observedPathDigest`;
- recurrence, selection, return, failure, and cancellation behavior;
- provider binding resolution;
- semantic-view projection and planned/observed joins.

Exit criteria:

- all five admitted languages accept v3 and v4;
- all five reject the same malformed v4 fixtures;
- cross-target canonical and observed-path digests remain identical;
- all five materialized graphs produce the same language-neutral semantic view;
- C++ remains explicitly held or is admitted through the same evidence, never silently omitted.

### Phase 4 — shadow, pilot, and cut over `agentic-harness`

Use `agentic-harness` as the production-scale proof corpus.

1. Generate v4 in an untracked CI staging directory alongside v3 and compare materialized values and behavior.
2. Pilot `obtain-governed-model-response`; it exercises deep expression decomposition and all three provider-slot forms.
3. Pilot all three `project-model-provider-protocol` targets; they exercise scale and cross-target canonical-graph parity.
4. Regenerate all graph-native harness capabilities and their application bindings/manifests.
5. Make v4 the default writer only after all cross-repository gates pass.

For the two pilots, also render or snapshot the derived semantic view at scenario and mechanic altitude, exercise canonical-ID drill-down, and compare planned versus observed paths. The purpose is semantic inspection conformance, not pixel-level UI conformance.

Keep v3 read support for an agreed compatibility window. Avoid permanently tracking both full v3 and v4 corpora; generate the non-default format transiently in CI for equivalence proof.

Exit criteria:

- the full `agentic-harness` projected test suite passes unchanged in meaning;
- SDA execution-graph, consumer-projection, and full conformance gates pass;
- the full tracked v4 corpus is no more than 45% of the former pretty v3 corpus;
- application bindings and projection manifests verify exact v4 bytes;
- SideFX-facing semantic view and graph-diff fixtures retain canonical identity, hierarchy, topology, lineage, and testimony joins;
- rollback consists of selecting the v3 writer, not reverting semantic authority.

### Phase 5 — consider semantic graph-v2 simplification separately

Only after v4 is stable, decide whether graph-v2 should:

- remove first-class `portId` where the Input → Execution → Outcome geometry makes it derivable;
- make provider binding a direct relation to cell identity and remove independent slot identity;
- normalize testimony fields that currently repeat derivable endpoint identifiers;
- store one content-addressed target-neutral graph with separate target overlays.

These changes alter the semantic graph contract and potentially its digests. They require a graph-version migration, not a plan-encoding patch.

## Required release gates

Every cutover candidate should prove all of the following:

```text
materialize(v4.encodedGraph)
    deep-equals v3.canonicalGraph

materialize(v4.encodedOverlay)
    deep-equals v3.realizationOverlay

v4 materialized canonicalGraphDigest
    == v3 canonicalGraphDigest

v4 materialized realizedGraphDigest
    == v3 realizedGraphDigest

Node / C# / Python / Java / Go observedPathDigest
    == existing admitted value

fixture outcomes and execution testimony
    == existing semantic results

canonicalize(projectSemanticView(v4 materialized graph))
    == canonicalize(projectSemanticView(v3 graph))

planned/observed semantic joins
    == across v3 and v4

application-binding executionPlanDigest
    == SHA-256(exact emitted plan bytes)

projection-manifest file digest
    == SHA-256(exact emitted plan bytes)
```

Also require:

- v3 and v4 deterministic regeneration tests;
- v4 schema admission and negative decoder fixtures;
- budget tests for largest plan and aggregate corpus;
- a semantic plan-inspection command that decodes v4 to readable graph-v1 and projects the semantic view;
- semantic view, graph diff, and planned/observed overlay fixtures;
- a generated-artifact review policy so compact files do not become manual review surfaces.

## Risks and mitigations

| Risk | Consequence | Mitigation |
| --- | --- | --- |
| Changing the global JSON helper | Large unrelated generated diff | Add a plan-only serializer. |
| Computing the plan content more than once | Binding/file digest drift if serializers diverge | Serialize once per target and reuse the exact string. |
| Assigning indexes by emission order | Nondeterministic plans and cross-target drift | Sort identity tables by canonical full ID. |
| Decoding directly inside each scheduler | Five divergent wire-protocol implementations mixed with execution | Isolate a decoder/materializer before the graph-v1 scheduler boundary. |
| Omitting fields without materializing them | Graph-v1 schema and digest failures | Reconstruct exact graph-v1 before admission. |
| Normalizing slot IDs during v4 introduction | Canonical and realized digest changes | Preserve legacy forms with a compact discriminator; defer normalization to graph-v2. |
| Compact plans becoming one very long line | Poor editor/GitHub diff behavior or line-length tool failures | Mark generated, suppress raw diffs, provide semantic decode/diff tooling, and test repository tooling. |
| Treating compression as the main fix | Opaque artifacts with little Git-storage benefit | Prefer a transparent codec; consider content-addressed compression only for distribution later. |
| Tracking v3 and v4 indefinitely | Temporary migration doubles the artifact footprint | Shadow one format in CI and define a v3 retirement window. |
| Sharing a target-neutral graph too early | More complex loading and integrity boundaries | Stabilize the inline v4 codec first; externalize by digest as a separate step. |
| A visualizer consumes raw v4 references | Display behavior becomes coupled to a disposable encoding | Require all visualization through materialized graph-v1 and the derived view contract. |
| Graph-local references escape as identity | Broken bookmarks, diffs, testimony joins, and evidence after re-encoding | Expose canonical semantic IDs externally; keep display references view-local. |
| The visualization projection becomes new authority | Divergent meaning between execution and inspection | Make the view deterministic, digest-bound, and regenerable solely from canonical graph and testimony. |

## Repository ownership

| Concern | Owning repository |
| --- | --- |
| Plan-v4 and binding-v4 contracts | `scenario-driven-architecture` |
| Reference encoder/decoder and plan-only serializer | `scenario-driven-architecture` |
| Node, C#, Python, Java, and Go materializers | `scenario-driven-architecture` |
| Cross-language v3/v4 equivalence fixtures | `scenario-driven-architecture` |
| Semantic graph-view contract, projector, and visualization-equivalence fixtures | `scenario-driven-architecture` |
| Production-scale projected corpus and application behavior | `agentic-harness` |
| SideFX-facing semantic inspection, graph diff, and planned/observed pilot evidence | `agentic-harness` |
| Corpus-wide byte budgets and regeneration evidence | Shared: defined in SDA, exercised in `agentic-harness` |

## Review decisions requested

1. Approve plan v4 as a wire encoding that materializes graph-v1, rather than changing graph-v1 in place.
2. Approve the plan-only compact serializer as an independent first delivery.
3. Choose the v3 dual-read compatibility window and retirement condition.
4. Confirm that provider-slot normalization is deferred to graph-v2 unless the team explicitly accepts a semantic-digest migration before v4.
5. Decide whether target-neutral graph sharing is part of initial v4 or a follow-up. The recommendation is a follow-up after inline v4 is admitted across all five runtimes.
6. Approve `semantic-execution-graph-view.v1` as a derived, non-authoritative contract and visualization equivalence as a mandatory v4 admission gate.

## Research method and evidence boundaries

Measurements were made from parsed current files rather than inferred from samples. Counts and byte totals include only git-tracked v3 execution plans at current `HEAD`. Compact and simulated v4 sizes use UTF-8 byte counts. The v4 simulation:

1. compacted JSON;
2. removed `expectedCanonicalTopology`;
3. removed derivable cell/edge port strings and provider-slot strings;
4. replaced cell and edge identity value occurrences with sorted integer references;
5. retained one full identity declaration in a table.

It did not define a final schema, account for all envelope fields, add the provider-slot discriminator, externalize target-neutral graphs, add a tracked visualization artifact, or change transformation configuration. Accordingly, use the forecast to set an admission range, not as a promised exact artifact size.

No external sources were needed for the conclusions. The relevant behavior is defined by the checked-in schemas, projector, loaders, schedulers, conformance fixtures, and generated plans in the two repositories.
