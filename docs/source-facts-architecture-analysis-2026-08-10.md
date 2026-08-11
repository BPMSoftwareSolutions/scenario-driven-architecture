# Source Facts architecture analysis

**Repository:** `scenario-driven-architecture`  
**Baseline:** `d4642086526cbc4669f60ee8267187b16d7b4959` (`main`)  
**Analysis date:** 2026-08-10  
**Method:** Source Facts projections and relational queries, followed by targeted source and evidence inspection

## Executive assessment

Scenario-Driven Architecture has a strong semantic center and a credible separation between canonical meaning, target projection, atomic execution, consumer assurance, and outer enterprise orchestration. The five-step Scenario Kernel remains small. Infrastructure mechanics are concentrated mainly in adapters and projection code, while the shared `ports/` and `model/` areas contain no observed executable mechanics. The repository's two explicit architecture tests pass, and the current checked-in conformance results admit all five language embodiments against the shared five-fixture corpus.

The architecture is not yet safe to describe as a production-grade enterprise execution control plane. Two bundle-integrity breaks should be fixed before relying on provider or observation lineage:

1. The data plane reads the bundle's declared `providerId`, but resolves the executable provider by `responsibilityId`; it can therefore execute one provider while recording another provider's identity.
2. The bundle's `observationBindings` are content-addressed but never consulted during execution; the evaluator is resolved only by `obligationId`.

Release evidence is also not bound to the bundle it admits, and orchestration record changes and event testimony are not atomic. These are control-plane/data-plane correctness issues, not reasons to enlarge the kernel. The kernel should remain small while the outer ports become stricter.

## Scope and evidence boundaries

Source Facts currently provides its deepest executable analysis for JavaScript and TypeScript. The projections used here were intentionally scoped to tracked source areas:

| Projection | Files | Symbols | Relationships | Body mechanics | Unknown syntax ratio | Scan ID |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `tools/src` | 265 | 3,583 | 12,747 | 2,576 | 67.46% | `29e9804c...c124293` |
| `languages/typescript/src` | 71 | 160 | 223 | 56 | 72.61% | `8fbd3741...da0503a` |
| `tools/tests` | 23 | 622 | 2,702 | 401 | 61.49% | `22f971a9...12b452` |
| `tools/cli` | 1 | 73 | 322 | 82 | 59.04% | `f719d114...55ffe` |

Across the production tooling, Node runtime, and tooling tests, the fact graph contains 4,365 symbols, 15,672 relationships, and 3,033 executable-mechanic observations.

The `unknown syntax ratio` is a limitation of the current fact taxonomy, not a failure rate for the code. Symbol, import, invocation, and recognized-mechanic conclusions are useful; absence of a mechanic is not proof that no unclassified behavior exists.

The first unrestricted root projection was rejected because it traversed `node_modules` and produced a dependency-distorted partial index. None of its results were used. The repository contains 89 Python, 78 C#, 47 Java, and 35 Go tracked files, but Source Facts did not semantically analyze those languages in this review. Polyglot conclusions below are therefore based on canonical artifacts and checked-in conformance evidence, not a deep source scan of those implementations.

## Architectural map

```mermaid
flowchart TB
    authority["Canonical kernel authority\nspecification, schemas, fixtures"]
    capability["Capability and scenario authority"]
    projection["Canonical IR and target projection"]
    languages["C#, Node, Python, Java, Go embodiments"]
    consumer["Consumer capability compiler and assurance"]
    bundle["Content-addressed capability bundle"]
    policy["Release and invocation policy"]
    orchestrator["Durable outer orchestrator"]
    host["Tool Capability Host"]
    kernel["Five-step Scenario Kernel"]
    ports["Admission, authority, execution, disposition, observation ports"]
    evidence["Conformance and execution testimony"]

    authority --> projection --> languages
    authority --> capability
    capability --> consumer
    capability --> bundle
    bundle --> policy --> orchestrator
    orchestrator --> host --> kernel --> ports
    languages --> evidence
    consumer --> evidence
    orchestrator --> evidence
```

The important design choice is that durable retries, tenancy, policy, idempotency, quarantine, and provider selection sit outside the five-step kernel. The Source Facts call graph confirms that separation:

- `ScenarioKernel.execute` calls contract admission twice, authority resolution once, semantic execution once, disposition resolution once, and the observer eight times.
- `DurableExecutionOrchestrator.processNext` claims work, resolves the bundle/provider/evaluator, calls `ToolCapabilityHost.executeScenario` once, and owns retry or quarantine decisions.
- `ConsumerCapabilityCompiler.compile` closes six capability scenarios through `host.executeScenario`; projection is treated as a sequence of governed scenario closures rather than direct file generation.
- `ConformanceService.admit` drives the capability host repeatedly and then makes one final implementation-admission decision from the evidence set.

## What is working well

### 1. The semantic kernel is small and port-driven

The handwritten Node kernel has 25 symbols. Its executable center is one `ScenarioKernel.execute` method, and its external decisions are delegated through contract admission, authority resolution, semantic execution, disposition, and observation interfaces. This is consistent with the intended `Input + Event + Outcome` law and leaves enterprise concerns outside the canonical execution vector.

The Node source projection observed only 56 mechanics across the entire `languages/typescript/src` tree. Those mechanics are almost entirely concentrated in the handwritten and generated kernel embodiments; contract modules are predominantly declarative.

### 2. Infrastructure behavior is concentrated at boundaries

Source Facts grouped production mechanics as follows:

| Area | Symbols | Mechanics | Branches | Throws |
| --- | ---: | ---: | ---: | ---: |
| `adapters` | 918 | 678 | 172 | 41 |
| `projection` | 586 | 491 | 122 | 42 |
| `capabilities` | 865 | 409 | 53 | 0 |
| `interfaces` | 340 | 375 | 44 | 19 |
| `consumer-projection` | 471 | 339 | 50 | 28 |
| `enterprise` | 167 | 149 | 30 | 16 |
| `conformance` | 145 | 118 | 19 | 5 |
| `ports` | 64 | 0 | 0 | 0 |
| `model` | 16 | 0 | 0 | 0 |

This is a healthy broad shape: I/O and target policy are implemented in adapters and interfaces, while stable model and port declarations are mechanically sterile.

The repository's architecture gate also passed both tests on this baseline:

- capability/scenario modules do not import Node infrastructure;
- superseded tooling trees and legacy entrypoints have not returned.

### 3. Projection is target-neutral before rendering

The central path is a canonical graph followed by target-specific providers and toolchains. The fact graph identifies `projection/model/projection-profile.ts` as a shared dependency and `TargetProjectionGraphBuilder.build` as a bounded orchestration method over definition, derivation, and emission order.

The highest projection complexity is visible rather than hidden:

| Module | Observed mechanics |
| --- | ---: |
| `projection/ir/target-projection-graph-builder.ts` | 111 |
| `projection/ir/json-schema-type-graph-builder.ts` | 85 |
| `adapters/projection/transactional-projection-materializer.ts` | 64 |
| `adapters/projection/node-target-toolchain.ts` | 56 |
| `interfaces/execution-vector-projection/run.ts` | 54 |

These are appropriate places for complexity, and existing tests cover determinism, source lineage, output isolation, and target observation. They should remain the primary focus for regression protection.

### 4. Current conformance evidence is strong within its declared boundary

The checked-in conformance artifacts generated on 2026-08-10 report:

- C#, Go, Java, Node, and Python: `evaluationDisposition = COMPLETE`;
- all five: `admissionDisposition = ADMITTED`;
- zero blocking and zero not-ready obligations for each language;
- cross-language equivalence: 5 of 5 shared execution fixtures pass in all five languages.

This demonstrates semantic equivalence for the admitted fixture set. It does not demonstrate production throughput, durable recovery, multi-region behavior, or operational SLOs.

## Priority findings

### P1 — Bundle-declared provider identity is not enforced at execution

The capability bundle includes `responsibilityId`, `providerId`, `implementationRef`, and requirements in its content-addressed provider bindings. During execution, the orchestrator finds that binding but calls:

```text
resolveProvider(scenario.event.responsibility.responsibilityId)
```

The registry is keyed only by responsibility. The orchestrator then records `providerBinding.providerId` in events and records, regardless of which provider object was returned.

**Impact:** a registry/configuration error or malicious substitution can execute a provider different from the bundle-declared provider while testimony attributes the work to the declared provider. The bundle digest remains valid, but its provider-selection meaning is not enforced.

**Evidence:**

- `tools/src/enterprise/control-plane/capability-bundle.ts`, provider binding definition;
- `tools/src/enterprise/data-plane/durable-execution-orchestrator.ts:99-117`;
- `tools/src/enterprise/data-plane/ports.ts:28`;
- `tools/src/enterprise/adapters/in-memory-provider-registry.ts`.

**Recommendation:** resolve by `providerId` and verify the returned provider's declared responsibility, implementation/profile identity, and requirements against the binding before dispatch. Reject mismatches before `ATTEMPT_STARTED`.

**Acceptance tests:**

1. Register two providers for one responsibility and prove the bundle-pinned `providerId` is selected.
2. Return a provider whose identity or responsibility differs from the binding and prove dispatch is denied with explicit evidence.
3. Prove every `providerId` written to orchestration testimony is derived from the provider actually invoked.

### P1 — Observation bindings are signed but not executable authority

`observationBindings` participate in the bundle digest, but Source Facts and targeted search found no data-plane read of them. `processNext` resolves an evaluator by `scenario.outcome.obligation.obligationId` and passes it to the host. The declared `evaluatorId`, condition binding, evidence contract, and optional configuration are ignored.

**Impact:** execution can claim obligation and experience closure using an evaluator other than the one declared by the bundle. A bundle change to observation authority has no runtime effect.

**Recommendation:** compile the scenario's condition bindings into an evaluator plan, resolve exact `evaluatorId` values, verify evidence-contract compatibility, and require complete binding coverage before dispatch. If one obligation spans several conditions/evaluators, introduce a bundle-bound composite evaluator rather than an ambient obligation lookup.

**Acceptance tests:**

1. Missing binding for one observable condition prevents execution closure.
2. Mismatched evaluator identity is rejected.
3. Changing only `observationBindings` changes actual evaluation behavior and the resulting testimony.

### P1 — Release evidence is not bound to the bundle being admitted

`GateEvidence` contains gate, disposition, reference, and digest, but no subject/bundle digest, authority issuer, or freshness information. `evaluateReleaseAdmission` admits when every required gate has a `SATISFIED` row; it does not prove those rows concern `options.bundleDigest`.

**Impact:** evidence for bundle A can be supplied while admitting bundle B. The resulting release record contains B's digest but does not prove that its gate evidence evaluated B.

**Evidence:** `tools/src/enterprise/control-plane/release-admission.ts:3-35`.

**Recommendation:** require every gate observation to carry a subject digest equal to the candidate bundle digest, evidence type/version, issuer or signer identity, observation time, and policy-defined freshness. Reject duplicate gate identities instead of accepting Map overwrite behavior.

### P1 — Orchestration state and testimony lack an atomic persistence boundary

The `ExecutionRepository` exposes independent `claimNext`, `save`, `appendEvent`, and `events` operations. Event ordinal is computed as `events(...).length + 1`. Completion, retry, and quarantine each save a record and append an event in separate calls.

**Impact:** concurrent workers can generate duplicate ordinals; crashes can leave state without its event or an event without its corresponding state; retry claims have no visible lease/fencing contract at the port boundary.

**Evidence:**

- `tools/src/enterprise/data-plane/durable-execution-orchestrator.ts:38, 93, 137-138, 183-184, 199-200`;
- `tools/src/enterprise/data-plane/ports.ts:17-24`.

**Recommendation:** replace the independent mutations with a repository command that uses compare-and-swap versioning or a transaction to atomically persist state plus ordered events. Make claim leases, fencing tokens, retry availability time, and idempotent completion part of the port contract. A transactional outbox can publish external telemetry after the durable commit.

### P2 — Compile-time boundaries are bidirectional even where runtime isolation is good

The architecture test prevents Node infrastructure inside capability modules, but it does not enforce an acyclic dependency direction. Source Facts dependency edges show these bidirectional compile-time relationships:

| Direction | Imports |
| --- | ---: |
| `capabilities` → `conformance` | 20 |
| `conformance` → `capabilities` | 33 |
| `capabilities` → `consumer-projection` | 40 |
| `consumer-projection` → `capabilities` | 36 |
| `capabilities` → `ports` | 91 |
| `ports` → `capabilities` | 9 |
| `adapters` → `consumer-projection` | 11 |
| `consumer-projection` → `adapters` | 18 |

Many of these are type-only dependencies and do not necessarily create runtime initialization cycles. They still create change coupling and make the intended inward direction difficult to explain or enforce.

**Recommendation:** define allowed dependency directions for semantic authority, scenario contracts, application orchestration, ports, and adapters. Move cross-cutting evidence/value contracts into stable model packages; keep application composition roots as the only modules that import both capability definitions and concrete adapters. Add a fact-backed architecture test for forbidden layer edges.

### P2 — Three orchestration components carry disproportionate dependency and review load

The most imported internal modules are `ports/capability-ports.ts` (88 imports) and `model/semantic-model.ts` (87). The modules with the most internal imports are:

| Module | Internal imports | Symbols | Mechanics |
| --- | ---: | ---: | ---: |
| `conformance/application/conformance-service.ts` | 50 | 81 | 80 |
| `consumer-projection/application/consumer-capability-compiler.ts` | 36 | 44 | 67 |
| `consumer-projection/application/consumer-assurance-service.ts` | 36 | 85 | 70 |

Two files are also unusually dense:

- `conformance-service.ts`: 92 physical lines, 23 lines over 200 characters, maximum line length 1,085;
- `adapters/conformance/language-toolchains.cts`: 58 physical lines, 27 lines over 200 characters, 123 symbols, and 94 mechanics.

The service responsibilities are coherent, but dependency assembly, scenario catalog lookup, execution, evidence extraction, and report publication are compressed into the same review units.

**Recommendation:** preserve the current scenario boundaries while extracting composition roots and language-toolchain adapters by responsibility. Format methods normally so diffs expose control flow. Do not introduce generic helper layers; split by named scenario or port ownership.

### P2 — Handwritten and generated Node kernels can drift in unobserved details

Both `kernel/scenario-kernel.ts` and `generated-execution/scenario-kernel-execution.ts` embody the five-step vector. They have different hashes and slightly different mechanic profiles. The generated-kernel tests reuse the shared fixtures, but assert disposition and the existence of observations rather than full normalized equivalence of result and observation stream.

**Recommendation:** add a differential test that runs both implementations over every canonical fixture and compares the complete normalized `ScenarioExecution` plus ordered observations. Keep the handwritten kernel as the runtime export and the generated implementation as a separate proof plane unless promotion authority explicitly changes that choice.

### P2 — Kernel testimony embeds ambient wall-clock time

The Node kernel constructs `observedAt` using `new Date().toISOString()` at `languages/typescript/src/kernel/scenario-kernel.ts:74`; the generated kernel does the same. This makes otherwise identical executions produce different testimony and leaves time-source behavior outside the port model.

**Recommendation:** inject a canonical clock or move timestamping into an observation port that records both event meaning and time-source lineage. Apply the same rule across language embodiments and normalize only explicitly volatile fields in equivalence proofs.

### P3 — Documentation status is drifting faster than implementation

The repository changes quickly enough that manual status prose is already inconsistent:

- the root README lists a top-level `projections/` directory that does not exist;
- `docs/architecture-at-scale-and-enterprise-evolution.md` says there are 40 schemas, while the current tracked and admitted schema family contains 59;
- that document says `kernel/README.md` still declares draft-07 and the Node README says `DECLARED`; both files now state JSON Schema 2020-12 and `IMPLEMENTING` respectively.

**Recommendation:** generate volatile inventory/status sections from repository facts and current conformance artifacts. Keep architectural intent prose manual, but make counts, language dispositions, schema dialect, supported projectors, and directory inventory reproducible views.

## Recommended sequence

### Now: protect identity and evidence integrity

1. Enforce exact provider bindings at dispatch.
2. Execute exact observation bindings and require complete condition coverage.
3. Bind release-gate evidence to the candidate bundle digest.
4. Add negative tests for substitution, stale/mismatched evidence, and missing bindings.

### Next: make durable execution actually durable

1. Replace independent repository mutations with atomic state-plus-event commits.
2. Add claim leases/fencing, retry scheduling, and crash-recovery tests.
3. Keep the five-step kernel unchanged; implement durability entirely in outer ports and adapters.

### Then: reduce change blast radius

1. Ratify and test a one-way compile-time dependency policy.
2. Split the conformance service and language toolchains by scenario/adapter ownership.
3. Add full differential proof between handwritten and generated kernels.
4. Generate volatile architecture-status documentation.

## Verification performed

- Source Facts projections completed successfully for `tools/src`, `languages/typescript/src`, `tools/tests`, and `tools/cli`.
- Relational queries covered symbol kinds, relationship kinds, mechanic totals, file hotspots, import edges, central dependencies, and key invocation graphs.
- `node --test tools/tests/architecture-boundaries.test.js` passed 2 of 2 tests on the stated baseline.
- Checked-in conformance and cross-language artifacts were inspected for current dispositions and fixture results.

The full `npm run test:all` gate was not re-run because it rebuilds and republishes projection/conformance artifacts; this review remained non-mutating except for this report. The checked-in artifacts are evidence snapshots, not a substitute for a fresh pinned-CI run at release time.

## Reproducing the Source Facts analysis

From `C:\lab\repos\source-facts-semantic-search-engine`:

```powershell
node src/cli.js project `
  --workspace C:\lab\repos\scenario-driven-architecture\tools\src `
  --workspace-id tools-src `
  --output .tmp\sda-tools-src.index.json `
  --summary

node src/cli.js project `
  --workspace C:\lab\repos\scenario-driven-architecture\languages\typescript\src `
  --workspace-id node-runtime `
  --output .tmp\sda-node-runtime.index.json `
  --summary
```

Representative queries:

```sql
SELECT modulePath, COUNT(*) AS mechanicCount
FROM bodyMechanics
GROUP BY modulePath
ORDER BY mechanicCount DESC
LIMIT 25;

SELECT modulePath, mechanic, COUNT(*) AS count
FROM bodyMechanics
GROUP BY modulePath, mechanic
ORDER BY count DESC
LIMIT 50;

SELECT relationshipKind, COUNT(*) AS count
FROM relationships
GROUP BY relationshipKind
ORDER BY count DESC;

SELECT toSymbolCandidate, COUNT(*) AS count
FROM relationships
WHERE fromSymbolId = 'kernel/scenario-kernel.ts#method:class:ScenarioKernel/execute'
  AND relationshipKind = 'invocation'
GROUP BY toSymbolCandidate
ORDER BY count DESC;
```

## Bottom line

SDA's core architectural bet is sound: canonical scenario meaning, a deliberately small kernel, proof-oriented projection, and a durable outer platform boundary. The next increment should not add kernel features. It should make the enterprise boundary honor the exact provider, evaluator, gate evidence, and atomic testimony identities already represented by the model. Once those controls are executable rather than descriptive, the architecture will have a much stronger claim to trustworthy enterprise orchestration.
