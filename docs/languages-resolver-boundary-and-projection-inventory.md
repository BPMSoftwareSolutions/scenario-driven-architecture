# Languages Resolver Boundary & Projection Inventory

**Status:** Reviewed against the graph-v3 cutover and projected compiler self-hosting closure
**Date:** 2026-08-17
**Subject:** Complete file-level inventory of true language-resolver code (the only hand-authored executable surface permitted in `scenario-driven-architecture/languages`) versus every other executable body in `languages/`, which must be a projected artifact. The classification is grounded in the external resolution evidence from the adjacent `agentic-harness` workspace, which digests and resolves SDA executable bodies directly.

---

## 1. Executive summary

The `languages/` folder exists to implement stable, mechanical language kernels that resolve executable-semantics-to-language-projection. ADR-0013 (accepted 2026-08-14) makes this categorical: **the hand-authored surface of the SDA repository is language resolver bodies only**; every executable file that is not a declared language-resolver body must score zero on the twelve forbidden executable mechanics and carry projection provenance.

The adjacent `agentic-harness` workspace resolves SDA executable bodies through four surfaces:

1. digest-pinned provider bindings (`authority/sidefx-semantic-brain/platform/*.binding.json`),
2. projected execution-plan `implementationRef` / `conformanceRef` entries in every capability's `projected/query/*` files,
3. projected consumer build references (Node imports, C# project references, Python `PYTHONPATH`), and
4. capability authority references to SDA `capabilities/sda-platform/*` authorities and conformance receipts.

The resolved set includes non-resolver bodies — the Node mechanic-provider modules, the sidefx JSON-ingestion and proof-binding providers, the query CLI, and the C#/Python/Java transformation engines and adapter stores. Because these bodies are resolved as *implementations* by downstream consumers, they cannot remain hand-authored: they are projection obligations. The only SDA executable bodies the harness may keep resolving to hand-authored code are the language resolvers themselves: the kernel state machines, disposition resolvers, platform entrypoints, native mechanic primitives, and conformance harnesses.

This document inventories both sides — **Section 5: the complete resolver inventory (retained)** and **Section 6: the complete projection inventory (everything else)** — plus the mechanic-to-capability mapping, the current migration status, and the re-pinning obligations the discovery imposes on `agentic-harness`.

### 1.1 Graph-v3 review result

The single-geometry work changes one boundary without changing the governing rule. The
target-native graph schedulers and their admitted consumer hosts are language resolver
bodies: they embody queueing, branch selection, joins, bounded recurrence, cancellation,
provider dispatch, and execution testimony from immutable graph authority. They may not
compile capability meaning or invent topology. The canonical compiler remains tooling, not
a resolver. It is now the projected `compile-semantic-execution-graph` capability, composed
through the admitted Node `@sda/semantic-execution-graph-resolver` boundary; ADR-0014's
temporary bootstrap admission is closed and its former source directory is empty.

Graph-native generated consumers now bind only to
`projected-consumer-application-binding.v3` and
`consumer-execution-embodiment-plan.v3`. Node, C#, and Python load that same plan shape and
apply their target-native scheduler; the older authority/scenario loop is reached only for
explicit v1/v2 bindings. All three harness pilots have exactly one v3 plan per target and no
v2 plan artifact. The generated C# `Directory.Build.targets` that copies the referenced plan
is projection output, not a new resolver body.

The post-review harness aggregate passes its 6/6 conveyor pretest and all 250 main-suite
tests. As part of that closure, the SideFX JSON-ingestion, proof-binding, vector-retrieval,
public ASK, lineage, precedent, and impact consumers were advanced through declarative
bindings and ordinary reprojection. The complete SDA gate is also green. The compiler's
20-entry self-hosting corpus is digest-equivalent, so the ADR-0014 bootstrap-replacement
gate is satisfied rather than deferred into the languages boundary.

This review also closes the former ambiguity around the Node graph provider modules for
these pilots: provider binding is realization-overlay data, while the generic provider
dispatch/evaluation seam is part of the admitted language host. Domain-specific provider
behavior still belongs to projected capabilities and remains a projection obligation.

---

## 2. Governing law (already ratified)

- **ADR-0013 — Hand-authored surface is language resolver bodies only** (`docs/decisions/0013-hand-authored-surface-is-language-resolvers-only.md`). Definition: *"A language resolver is the admitted hand-authored executable body that embodies the forbidden executable mechanics natively and resolves them from semantic data: authority, contracts, transformations, projection and execution authority, target profiles, and lineage. It is the sole surface allowed to contain branching, iteration, exception policy, throwing, object construction, serialization, normalization, validation, fallback, retry, and state mutation as its own execution body."* Declared surface rule (§3): *"the language kernel, its platform mechanic providers, and the native mechanic-provider bodies admitted as that resolver. Projection, CLI, compatibility, document-generation, and capability-scenario tooling are not resolver bodies and must be projected."*
- **ADR-0008 — Language ecosystems own runtime and presentation providers** (`docs/decisions/0008-*.md`), refined by ADR-0013.
- **Workspace governance rules K016–K022** (`governance/workspace/governance-rules.json`):
  - K016 Projected consumer mechanical sterility (the twelve forbidden mechanics; `PROJECTED_EXECUTION_MECHANIC_VIOLATION`)
  - K017 Adapter physical-mechanics boundary
  - K018 Pre-runtime platform mechanic closure (`MISSING_SDA_PLATFORM_CAPABILITY`)
  - K019 Active-language consumer platform parity (`sda-consumer-mandatory-mechanics.v1`, 13 mechanics)
  - K020 Authority-driven semantic transformation
  - K021 Runtime domain contract admission
  - K022 Durable artifact materialization
- **`docs/consumer-platform-invariants.md`**: allowed consumer executable origins are `PROJECTED` and `ADMITTED_PLATFORM_CAPABILITY` only; `HAND_AUTHORED` and `UNKNOWN` are rejected.
- **`docs/workspace-shape-intent.md`** (line 552): `languages/{language}/generated` contains no hand-authored files.
- **Agentic-harness governance** (`agentic-harness/governance/no-hand-authored-code.policy.v1.json`): `handAuthoredExecutableBodyAllowed: false`; failure disposition `NON_CANONICAL_EXECUTABLE_BODY_REJECTED`. The harness README states: *"No executable domain behavior is hand-authored in this workspace… If a target cannot be projected from the same authority, its proof remains open; a handwritten substitute cannot satisfy it."*

---

## 3. External resolution evidence (the discovery)

### 3.1 Surface A — digest-pinned provider bindings

`agentic-harness/authority/sidefx-semantic-brain/platform/` contains two `ADMITTED` bindings that now pin SDA revision `9bfc23d841226599a338bc530c0d5a0fe327531e` and digest-bind the split SDA provider surface:

| Harness binding | platformCapabilityId | `providerSourceSet` sourceRefs (digest-pinned) | providerAuthority authorityRef |
|---|---|---|---|
| `json-authority-ingestion-provider.binding.json` | `sda-json-authority-ingestion-port.v1` | `languages/typescript/runtimes/node/json-authority-ingestion-provider.mjs` (sha256:dce62c…), `tools/src/primitives/strict-json.ts` (sha256:c787ee…), `languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs` (sha256:b0b5eb…) | `capabilities/sda-platform/bind-profile-governed-json-authority-ingestion/profile-governed-json-authority-ingestor.authority.json` |
| `proof-binding-evaluation-provider.binding.json` | `sda-proof-binding-evaluation-port.v1` | `languages/typescript/runtimes/node/proof-binding-evaluation-provider.mjs` (sha256:7e4bb3…), `languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs` (sha256:b0b5eb…), `kernel/contracts/execution/scenario-kernel-execution-vector.json` (sha256:efefc6…) | `capabilities/sda-platform/bind-profile-governed-proof-binding-evaluation/profile-governed-proof-binding-evaluator.authority.json` |

Both bindings also digest SDA conformance receipts (`capabilities/sda-platform/verify-json-authority-ingestion-conformance/conformance/…v1.json`, `verify-proof-binding-evaluation-conformance/conformance/…v1.json`) and declare dispositions `SDA_JSON_AUTHORITY_INGESTION_PROVIDER_CONFORMANT` / `SDA_PROOF_BINDING_EVALUATION_PROVIDER_CONFORMANT`.

### 3.2 Surface B — projected execution-plan and conformance-query references

Every harness capability's `projected/query/platform-mechanic-resolution.{node,csharp,python}.json` and `conformance-query.*.json` resolves platform mechanics to `implementationRef` / `conformanceRef` paths inside `scenario-driven-architecture/languages`:

| Referenced SDA file | Role in harness resolutions | Classification |
|---|---|---|
| `languages/typescript/runtimes/node/admitted-consumer-platform.mjs` | `implementationRef` for the core mechanics (document read, canonicalization, bind, query, deliver, conformance-query, runtime) in every projected consumer | **Resolver — retain** |
| `languages/typescript/runtimes/node/node-native-mechanic-providers.mjs` | Historical `implementationRef` for the effect ports before the split registry | **Retired.** The file is deleted; live SideFX bindings and the authoring consumer are re-pinned/reprojected. Older checked-in corpus queries that are not exercised by the aggregate still require the separate corpus re-projection wave. |
| `languages/typescript/runtimes/node/json-authority-ingestion-provider.mjs` | `implementationRef` + binding sourceRef | **Non-resolver — project** |
| `languages/typescript/runtimes/node/proof-binding-evaluation-provider.mjs` | `implementationRef` + binding sourceRef | **Non-resolver — project** |
| `languages/typescript/runtimes/node/query-cli.mjs` | `implementationRef` for the query CLI seam | **Non-resolver — project** |
| 11 `languages/typescript/runtimes/node/*-port.conformance.test.mjs` + `query-cli.conformance.test.mjs` | `conformanceRef` for each port (external-observation, governed-http-effect-ports, governed-repository-observation, generic-llm-connector, governed-tooling-binding-transaction, governed-tooling-migration-operation, batch-filesystem-shaper, governed-target-execution-observation, canonical-capability-feature-resolution, projected-capability-invocation, governed-serial-execution, query-cli) | **Conformance harness — retain** |
| C#: `ScenarioKernel/ScenarioKernel.cs`, `ScenarioKernel.Adapters/*` (Consumer/AdmittedConsumerPlatform.cs, AtomicFilesystemArtifactStore.cs, DeclarativeConsumerMechanics.cs, SemanticTransformationEngine.cs, InMemory/*, Json/*, Schema/*, Telemetry/*), `ScenarioKernel.UiAuthority/*`, `ScenarioKernel.Wpf/*`, ConformanceTests | `implementationRef` / `conformanceRef` in C# conformance queries | Kernel/platform = retain; adapters + UiAuthority/Wpf = **project** |
| Python: `scenario_kernel/kernel/scenario_kernel.py`, `adapters/core.py`, `platform/consumer.py`, `tests/conformance/*` | same role in Python conformance queries | Kernel/platform/tests = retain; `adapters/core.py` = **project** |
| `languages/{typescript,csharp,python}/projection/language-target-registration.json` | resolved by harness `project-consumer-execution-embodiment-v2` fixtures | **Resolver — retain** |

### 3.3 Surface C — projected consumer build references

- **Node**: every `*.generated.mjs` consumer imports `../../../../../scenario-driven-architecture/languages/typescript/runtimes/node/admitted-consumer-platform.mjs`.
- **C#**: every `ProjectedConsumerSdk.generated.csproj` / `ProjectedConsumerCli.generated.csproj` carries a `ProjectReference` to `scenario-driven-architecture\languages\csharp\src\ScenarioKernel.Platform\ScenarioKernel.Platform.csproj`, with build root `artifacts\cb\8436cf4c2c45f1c1` (via `Directory.Build.props`).
- **Python**: consumers run with `PYTHONPATH=…/scenario-driven-architecture/languages/python/src`.
- **Projection CLI**: `artifacts/tools/dist/interfaces/consumer-projection/project.js` (generator `tools/src/consumer-projection`).

### 3.4 Surface D — capability authority references

Harness `consumer-workspace.authority.json` files reference `kernel/contracts/execution/scenario-kernel-execution-vector.json`, `kernel/semantic-authority/consumer/scenario-conformance-closure.query-authority.json`, `scenario-execution.telemetry-authority.json`, and `sda-platform-capabilities.semantic-authority.json` (data authority — retained). Harness fixtures also digest SDA conformance receipts such as `capabilities/sda-platform/verify-gherkin-compiler-conformance/conformance/gherkin-semantic-ingestion-conformance.v1.json`.

### 3.5 Revision drift disposition

The drift that broke the aggregate is closed. Both SideFX bindings now pin SDA `9bfc23d`,
the split provider source sets, current provider authorities, and current generic conformance
receipts. `ingest-sidefx-json-authority`, `evaluate-sidefx-proof-binding`, and
`author-capability-candidate-from-feature-reference` were reprojected from the repinned
catalog. The broader corpus still contains historical checked-in query artifacts that name
the retired monolith; Section 9 keeps that corpus-wide regeneration as a separate obligation.

---

## 4. Classification categories

| Category | Meaning | Disposition |
|---|---|---|
| **RESOLVER-RETAIN** | Language resolver body per ADR-0013: kernel state machine, disposition resolver, abstract execution ports, platform entrypoint, native mechanic primitives, registry loader, target registration, conformance harness | May remain hand-authored; boundary must be declared in the language binding manifest |
| **PROJECT-CAPABILITY** | Executable body that decides semantics (observation, HTTP, credentials, LLM invocation, ingestion, proof binding, schema admission, artifact storage, tooling transactions, feature resolution, serial execution) | Must be replaced by a projected SDA capability runtime; the hand-authored body may only survive as a frozen behavioral oracle until legacy-provider-equivalence closes |
| **COMPILER-EMITTED** | Hand-authored runtime AST interpreters for semantic transformations | Eliminated by projector-emitted native target code (`map` → `.map()` / `Select` / comprehension) |
| **PROJECT-UI** | UI state stores, view models, action dispatchers, collection projectors, UI semantic models | Replaced by projected UI capabilities; framework layers shrink to thin mechanical hosts |
| **GENERATED** | Already-projected artifacts carrying `.sda-projection-manifest.json` | Fine as-is; never hand-edited |
| **HYGIENE** | Duplicate hand-authored contract trees (`src/contracts` vs `src/generated`), tracked generated build headers, duplicate classes | Removed or relocated |

---

## 5. Complete resolver inventory (hand-authored surface that remains)

### 5.1 TypeScript (`languages/typescript`)

| Path | Role |
|---|---|
| `src/kernel/scenario-kernel.ts` | Kernel state machine (canonical reference implementation) |
| `src/kernel/disposition-resolver.ts` | Deterministic disposition resolution |
| `src/kernel/index.ts` | Kernel package export seam |
| `src/execution/execution-authority-resolver.ts` | Abstract kernel port (execution authority resolution) |
| `src/execution/execution-observer.ts` | Abstract kernel port (telemetry observation) |
| `runtimes/node/admitted-consumer-platform.mjs` | Node consumer platform entrypoint; the single import every projected Node consumer makes |
| `runtimes/node/admitted-graph-platform.mjs` | Graph-v3 token scheduler and topology verifier applied by the admitted consumer host |
| `runtimes/node/native-mechanic-primitives.mjs` | Resolver-admitted native primitives (`valueAt`, `bindValueAt`, `canonicalizeValue`, `canonicalDigest`, `createGovernedEffectContext`) |
| `runtimes/node/node-mechanic-registry-loader.mjs` | Reads declared registry authority (`kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`); the dispatch map is a pure function of declared authority |
| `runtimes/node/*-port.conformance.test.mjs` (11 files) | Platform conformance harness; referenced as `conformanceRef` by harness execution plans |
| `runtimes/node/query-cli.conformance.test.mjs` | Query CLI conformance |
| `test/conformance/*` | Kernel conformance suite (execution-vector test, expectation catalog, fixture drivers, in-memory observer, passthrough resolver, repository paths) |
| `binding/scenario-kernel-node.binding.json` | Language binding manifest (must also declare the resolver boundary — see Section 11) |
| `projection/language-target-registration.json`, `projection/scenario-kernel-node.projection.json`, `projection/target-toolchain-profile.json` | Target registration and toolchain profile |
| `src/generated/*`, `src/generated-execution/*` | **GENERATED** — projected contracts and execution ports with projection manifests |

### 5.2 Python (`languages/python`)

| Path | Role |
|---|---|
| `src/scenario_kernel/kernel/scenario_kernel.py` | Kernel state machine |
| `src/scenario_kernel/kernel/disposition_resolver.py` | Disposition resolution |
| `src/scenario_kernel/execution/execution_authority_resolver.py`, `execution_observer.py` | Abstract kernel ports |
| `src/scenario_kernel/platform/consumer.py` | Consumer entrypoint harness |
| `src/scenario_kernel/platform/execution_graph.py` | Graph-v3 token scheduler; target-native resolver for immutable canonical graph authority |
| `tests/conformance/*` | Kernel conformance suite (execution-vector, platform-adapters, fixture drivers) |
| `binding/scenario-kernel-python.binding.json`, `projection/*`, `conformance/scenario-kernel-python.conformance.json` | Binding, target registration, conformance record |
| `src/scenario_kernel/generated/*`, `generated_execution/*` | **GENERATED** |

### 5.3 C# (`languages/csharp`)

| Path | Role |
|---|---|
| `src/ScenarioKernel/ScenarioKernel.cs`, `DispositionResolver.cs` | Kernel state machine + disposition resolver |
| `src/ScenarioKernel.Execution/*` | Abstract kernel ports (`IContractValidator`, `IDispositionResolver`, `IExecutionAuthorityResolver`, `IExecutionObserver`, `ISemanticExecutor`) |
| `src/ScenarioKernel.Platform/ScenarioKernel.Platform.csproj` | Consumer platform entrypoint; referenced by every projected C# consumer |
| `src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs` | Consumer platform embodiment |
| `src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphScheduler.cs` | Graph-v3 token scheduler; target-native resolver for immutable canonical graph authority |
| `tests/ScenarioKernel.ConformanceTests/*` (kernel suite: ExecutionVectorFixtureTests, AdapterConformanceTests, expectation catalog, fixture drivers, in-memory observer, passthrough resolver) | Kernel conformance harness |
| `binding/scenario-kernel-csharp.binding.json`, `projection/*`, `conformance/scenario-kernel-csharp.conformance.json` | Binding, target registration, conformance record |
| `src/ScenarioKernel/Generated/*`, `src/ScenarioKernel.Contracts/Generated/*` | **GENERATED** |

### 5.4 Java (`languages/java`)

| Path | Role |
|---|---|
| `src/main/java/scenario/kernel/kernel/ScenarioKernel.java`, `DispositionResolver.java` | Kernel state machine + disposition resolver |
| `src/main/java/scenario/kernel/execution/*` | Abstract kernel ports (`ContractValidator`, `ExecutionAuthorityResolver`, `ExecutionObserver`, `SemanticExecutor`, plus execution option/observation value objects) |
| `src/main/java/scenario/kernel/platform/AdmittedConsumerPlatform.java` | Consumer platform entrypoint |
| `src/test/java/scenario/kernel/conformance/ConformanceSuite.java` | Kernel conformance suite |
| `binding/scenario-kernel-java.binding.json`, `projection/*`, `conformance/scenario-kernel-java.conformance.json` | Binding, target registration, conformance record |
| `src/main/java/scenario/kernel/generated/*`, `generatedexecution/*` | **GENERATED** |

### 5.5 Go (`languages/go`)

| Path | Role |
|---|---|
| `kernel/scenario_kernel.go`, `disposition_resolver.go` | Kernel state machine + disposition resolver |
| `execution/ports.go` | Abstract kernel ports |
| `platform/platform.go` | Consumer platform entrypoint |
| `conformance/*` (`consumer_platform_test.go`, `execution_vector_test.go`, conformance record) | Kernel + platform conformance harness |
| `binding/scenario-kernel-go.binding.json`, `projection/*` | Binding, target registration |
| `generated/*`, `generatedexecution/*` | **GENERATED** |

### 5.6 C++ (`languages/cpp`)

| Path | Role |
|---|---|
| `projection/language-target-registration.json`, `scenario-kernel-cpp.projection.json`, `target-toolchain-profile.json`, `provider-authority.json` | Target registration, toolchain profile, provider authority |
| *(no kernel yet)* | Kernel parity gap — a minimal C++ `ScenarioKernel` + `DispositionResolver` embodiment is owed; admission is declared by harness `admit-language-kernel-embodiment` |

### 5.7 Swift (`languages/swift`) and Kotlin (`languages/kotlin`)

No kernel bodies exist yet. Both ecosystems carry presentation-only surfaces (Section 6). Kernel parity gap — minimal `ScenarioKernel` + `DispositionResolver` embodiments are owed; admission is declared by harness `admit-language-kernel-embodiment`.

---

## 6. Complete projection inventory (everything that must stop being hand-authored)

### 6.1 TypeScript

| Path | Classification | Target home |
|---|---|---|
| `runtimes/node/governed-repository-observation-provider.mjs` (~6 KB) | PROJECT-CAPABILITY | `observe-governed-repository` (scenario of `realize-sda-execution-plan-mechanics`) |
| `runtimes/node/governed-http-exchange-provider.mjs` (~10 KB) | PROJECT-CAPABILITY | `execute-governed-http-exchange` |
| `runtimes/node/generic-llm-connector-provider.mjs` (~4.4 KB) | PROJECT-CAPABILITY | `invoke-governed-model` |
| `runtimes/node/external-credential-reference-binding-provider.mjs` (~4.3 KB) | PROJECT-CAPABILITY | `bind-external-credential-reference` |
| `runtimes/node/governed-tooling-binding-transaction-provider.mjs` (~3.3 KB) | PROJECT-CAPABILITY | `transact-governed-tooling-binding` |
| `runtimes/node/governed-tooling-migration-operation-provider.mjs` (~1.5 KB) | PROJECT-CAPABILITY | `execute-governed-tooling-migration-operation` |
| `runtimes/node/batch-filesystem-shaper-provider.mjs` (~2.6 KB) | PROJECT-CAPABILITY | `shape-file-system-batch` |
| `runtimes/node/governed-target-execution-observation-provider.mjs` (~8.3 KB) | PROJECT-CAPABILITY | `observe-governed-target-execution` |
| `runtimes/node/canonical-capability-feature-resolution-provider.mjs` (~6.4 KB) | PROJECT-CAPABILITY | `resolve-canonical-capability-feature` |
| `runtimes/node/governed-serial-execution-provider.mjs` (~4 KB) | PROJECT-CAPABILITY | `execute-governed-capability-sequence` |
| `runtimes/node/external-observation-provider.mjs` (~0.9 KB) | PROJECT-CAPABILITY | `observe-external-representation` |
| `runtimes/node/filesystem-artifact-store-provider.mjs` (~4.5 KB) | PROJECT-CAPABILITY | `materialize-governed-artifact` (K022) |
| `runtimes/node/schema-contract-admission-provider.mjs` (~3 KB) | PROJECT-CAPABILITY | `evaluate-bounded-schema` (canonical feature: harness `features/evaluate-bounded-schema.feature`); consumed per K021 |
| `runtimes/node/semantic-transformation-evaluator.mjs` (~3.7 KB) | COMPILER-EMITTED | `execute-authority-transformation` (canonical feature: harness `features/execute-authority-transformation.feature`); end-state is projector-emitted native operations (K020) |
| `runtimes/node/execution-evidence-evaluators-provider.mjs` (~3.3 KB) | PROJECT-CAPABILITY | `verify-expected-execution-trace` / `verify-artifact-materialization` / `verify-projected-executable-origin` |
| `runtimes/node/json-authority-ingestion-provider.mjs` (~38 KB) | PROJECT-CAPABILITY | `bind-profile-governed-json-authority-ingestion` (already admitted in SDA); bound by harness `ingest-sidefx-json-authority` |
| `runtimes/node/proof-binding-evaluation-provider.mjs` (~13.6 KB) | PROJECT-CAPABILITY | `bind-profile-governed-proof-binding-evaluation` (already admitted in SDA); bound by harness `evaluate-sidefx-proof-binding` |
| `runtimes/node/semantic-vector-index-provider.mjs` (~8.6 KB) | PROJECT-CAPABILITY | `deterministic-semantic-vector-indexer` (authority admitted at `b40153a`); consumed by harness `project-sidefx-semantic-identity-index` / `lexical-index` |
| `runtimes/node/query-cli.mjs` (~2.3 KB) | PROJECT-CAPABILITY | Projected query CLI seam from semantic query authority |
| `runtimes/node/node-graph-mechanic-providers.mjs`, `node-graph-physical-providers.mjs` | PROJECT-CAPABILITY | `project-language-mechanic-registry` (canonical feature: harness `features/project-language-mechanic-registry.feature`); graph provider profiles declared in `node-mechanic-registry.authority.v1.json`; interim resolver-admitted bodies until projected runtimes pass equivalence |
| `runtimes/node/node-native-mechanic-providers.mjs` (deleted at HEAD; 1,263 LOC at pinned `fb4c98f`) | RETIRED | Pre-split monolith; its behavior is the frozen oracle for the per-port capability projections above |
| `src/execution/semantic-executor.ts` | PROJECT-CAPABILITY | Execution orchestration moves to projected consumers |
| `src/execution/contract-validator.ts` | PROJECT-CAPABILITY | Contract admission via `evaluate-bounded-schema` (harness `features/evaluate-bounded-schema.feature`) |
| `src/contracts/*` (28 files duplicating `src/generated/`) | HYGIENE | Delete; retain `src/generated/` (workspace-shape-intent line 552) |
| `runtimes/browser/runtime/*` (`consumer-ui-semantic-model.mjs`, `ui-state-store.mjs`, `ui-collection-projector.mjs`, `ui-operation-executor.mjs`, `ui-embodiment-plan-v1.mjs`) | PROJECT-UI | Projected UI capabilities (state store, collection projection, operation execution) |
| `runtimes/browser/conformance/browser-vector-driver.mjs` | RESOLVER-RETAIN | UI conformance driver |
| `presentation/react/runtime/*` + `presentation/browser-dom/runtime/*` (application wrappers, `ui-structural-contract.mjs`, `v3-plan-embodiment.mjs`) | PROJECT-UI (SLIM) | Thin mechanical hosts only, per `project-native-presentation-shell` (harness `features/project-native-presentation-shell.feature`); semantic model and state logic move to projected UI capabilities |
| `presentation/*/conformance/browser-vector-driver.mjs` | RESOLVER-RETAIN | UI conformance drivers |

### 6.2 Python

| Path | Classification | Target home |
|---|---|---|
| `src/scenario_kernel/adapters/core.py` (`SemanticTransformationEngine`, ~340 LOC AST interpreter; `AtomicFilesystemArtifactStore`; `JsonSchemaContractValidator`) | COMPILER-EMITTED + PROJECT-CAPABILITY | Compiler-emitted native comprehensions per `execute-authority-transformation` (harness `features/execute-authority-transformation.feature`); artifact store → `materialize-governed-artifact`; validator → `evaluate-bounded-schema` (harness `features/evaluate-bounded-schema.feature`) |
| `src/scenario_kernel/contracts/*` (29 files duplicating `generated/`) | HYGIENE | Delete; retain `generated/` |
| `src/scenario_kernel/execution/semantic_executor.py`, `contract_validator.py` | PROJECT-CAPABILITY | Same as TypeScript counterparts |

### 6.3 C#

| Path | Classification | Target home |
|---|---|---|
| `src/ScenarioKernel.Adapters/Consumer/SemanticTransformationEngine.cs` (~157 LOC) | COMPILER-EMITTED | Projector-emitted LINQ/native expressions per `execute-authority-transformation` (harness `features/execute-authority-transformation.feature`) |
| `src/ScenarioKernel.Adapters/Consumer/AtomicFilesystemArtifactStore.cs` | PROJECT-CAPABILITY | `materialize-governed-artifact` |
| `src/ScenarioKernel.Adapters/Consumer/DeclarativeConsumerMechanics.cs` | PROJECT-CAPABILITY | Realized execution-plan mechanics |
| `src/ScenarioKernel.Adapters/InMemory/*` (`InMemoryExecutionAuthorityResolver.cs`, `InMemorySemanticExecutor.cs`) | PROJECT-CAPABILITY | Replaced by fixture-driven conformance corpus per `admit-fixture-driven-conformance-corpus` (harness `features/admit-fixture-driven-conformance-corpus.feature`) |
| `src/ScenarioKernel.Adapters/Json/*` (`JsonCanonicalizer.cs`, `JsonContractDocumentReader.cs`, `JsonScenarioDocumentReader.cs`, `JsonScenarioDocumentWriter.cs`) | PROJECT-CAPABILITY | Lossless JSON ingestion capability |
| `src/ScenarioKernel.Adapters/Schema/*` (`JsonSchemaContractValidator.cs`, `KernelSchemaRegistry.cs`) | PROJECT-CAPABILITY | `evaluate-bounded-schema` (harness `features/evaluate-bounded-schema.feature`) |
| `src/ScenarioKernel.Adapters/Telemetry/*` (`InMemoryExecutionObserver.cs`, `JsonLinesExecutionObserver.cs`) | PROJECT-CAPABILITY | Telemetry observation capability |
| `src/ScenarioKernel.UiAuthority/*` (`AuthorityBackedViewModel.cs`, `UiStateStore.cs`, `UiOperationExecutor.cs`, `UiCollectionProjector.cs`, `UiActionDispatcher.cs`, `AuthorityCommand.cs`, `AuthorityRow.cs`, `ObservableValueMap.cs`, `ConsumerUiApplication.cs`, `UiEvidenceObjects.cs`) | PROJECT-UI | Projected UI capabilities (state store, view models, dispatch) |
| `src/ScenarioKernel.UiEmbodiment/UiEmbodimentPlan.cs` | PROJECT-UI | Embodiment planning capability |
| `src/ScenarioKernel.Wpf/*`, `src/ScenarioKernel.Avalonia/*` (surfaces, `UiStructuralContract.cs`, `V3PlanEmbodiment.cs`) | PROJECT-UI (SLIM) | Thin mechanical XAML hosts per `project-native-presentation-shell` (harness `features/project-native-presentation-shell.feature`); no meaning-bearing code-behind (consumer-platform-invariants) |
| `src/ScenarioKernel.Wpf.Conformance/*`, `src/ScenarioKernel.Avalonia.Conformance/*`, `tests/ScenarioKernel.*.ConformanceTests/*` | RESOLVER-RETAIN | UI conformance drivers and tests |
| `src/ScenarioKernel.Contracts/*` (24 files duplicating `Generated/`) | HYGIENE | Delete; retain `Generated/` |

### 6.4 Java

| Path | Classification | Target home |
|---|---|---|
| `src/main/java/scenario/kernel/adapters/SemanticTransformationEngine.java` | COMPILER-EMITTED | Projector-emitted streams/lambdas per `execute-authority-transformation` (harness `features/execute-authority-transformation.feature`) |
| `src/main/java/scenario/kernel/adapters/AtomicFilesystemArtifactStore.java`, `JsonDocuments.java`, `JsonSchemaContractValidator.java` | PROJECT-CAPABILITY | `materialize-governed-artifact`, lossless JSON, `evaluate-bounded-schema` (harness `features/evaluate-bounded-schema.feature`) |
| `src/main/java/scenario/kernel/execution/DispositionResolver.java` (duplicate of `kernel/DispositionResolver.java`) | HYGIENE | Delete duplicate |
| `presentation/javafx/…/ConsumerUiModel.java`, `UiRuntime.java` | PROJECT-UI | Projected UI capabilities |
| `presentation/javafx/…/AuthorityBackedJavaFxApplication.java`, `UiStructuralContract.java`, `UiEvidenceContracts.java` | PROJECT-UI (SLIM) | Thin JavaFX host per `project-native-presentation-shell` (harness `features/project-native-presentation-shell.feature`) |
| `presentation/javafx/src/test/…/*` (vector driver, native proof test) | RESOLVER-RETAIN | UI conformance drivers |

### 6.5 Go

| Path | Classification | Target home |
|---|---|---|
| `generatedui/ui_protocol_v3.generated.go` | HYGIENE (RELOCATE) | Generated UI protocol belongs with generated capability packages, not a hand-adjacent tree |

### 6.6 C++

| Path | Classification | Target home |
|---|---|---|
| `ui/consumer_ui_model.cpp/.hpp`, `ui/authority_backed_appkit_application.cpp/.hpp`, `ui/ui_evidence.hpp`, `ui/projected-main.cpp.template` | PROJECT-UI | Projected UI capability; AppKit host slims to mechanical shell per `project-native-presentation-shell` (harness `features/project-native-presentation-shell.feature`) |
| `presentation/winui3/*` | PROJECT-UI (SLIM) + HYGIENE | Thin WinUI3 shell per `project-native-presentation-shell`; remove tracked `Generated Files/winrt/**` build output from Git |

### 6.7 Swift

| Path | Classification | Target home |
|---|---|---|
| `presentation/swiftui/Sources/ScenarioKernelSwiftUI/ConsumerUiModel.swift`, `UiRuntime.swift` | PROJECT-UI | Projected UI capabilities |
| `…/AuthorityBackedApplication.swift`, `UiEvidenceContracts.swift` | PROJECT-UI (SLIM) | Thin SwiftUI host per `project-native-presentation-shell` (harness `features/project-native-presentation-shell.feature`) |
| `…/Generated/UiProtocolV3.generated.swift` | GENERATED | Fine as-is |
| `…/Tests/*`, `NativeProofApp/*`, `NativeProofUITests/*`, conformance drivers | RESOLVER-RETAIN | UI conformance drivers |
| *(missing kernel)* | RESOLVER-RETAIN (owed) | Add minimal `ScenarioKernel` + `DispositionResolver` Swift embodiment; admission declared by `admit-language-kernel-embodiment` (harness `features/admit-language-kernel-embodiment.feature`) |

### 6.8 Kotlin

| Path | Classification | Target home |
|---|---|---|
| `presentation/android-compose/runtime/src/main/kotlin/dev/scenariodriven/compose/ConsumerUiModel.kt`, `UiRuntime.kt` | PROJECT-UI | Projected UI capabilities |
| `…/AuthorityBackedComposeApplication.kt`, `UiEvidenceContracts.kt` | PROJECT-UI (SLIM) | Thin Compose host per `project-native-presentation-shell` (harness `features/project-native-presentation-shell.feature`) |
| `…/scenario/kernel/generated/UiProtocolV3.generated.kt` | GENERATED | Fine as-is |
| `…/androidTest/*` (ComposeVectorDriver, NativeComposeProofTest), conformance drivers | RESOLVER-RETAIN | UI conformance drivers |
| *(missing kernel)* | RESOLVER-RETAIN (owed) | Add minimal `ScenarioKernel` + `DispositionResolver` Kotlin embodiment; admission declared by `admit-language-kernel-embodiment` (harness `features/admit-language-kernel-embodiment.feature`) |

---

## 7. Node mechanic → capability mapping (the surface the harness pins)

Each `implementationRef` resolved by harness execution plans maps from a platform port to a provider module and onward to a canonical capability home:

| Platform port (capability id) | Provider module (SDA HEAD) | Canonical capability / scenario | Harness capability consuming it |
|---|---|---|---|
| `sda-governed-repository-observation-port.v1` | `governed-repository-observation-provider.mjs` | `observe-governed-repository` | `observe-governed-repository` |
| `sda-governed-http-exchange-port.v1` | `governed-http-exchange-provider.mjs` | `execute-governed-http-exchange` | `observe-governed-http-exchange`, `execute-governed-model-invocation`, `obtain-governed-model-response` |
| `sda-generic-llm-connector-port.v1` | `generic-llm-connector-provider.mjs` | `invoke-governed-model` | `execute-governed-model-invocation`, `obtain-governed-model-response` |
| `sda-external-credential-reference-binding-port.v1` | `external-credential-reference-binding-provider.mjs` | `bind-external-credential-reference` | `bind-external-credential-reference` |
| `sda-governed-tooling-binding-transaction-port.v1` | `governed-tooling-binding-transaction-provider.mjs` | `transact-governed-tooling-binding` | `transact-governed-tooling-responsibility-binding` |
| `sda-governed-tooling-migration-operation-port.v1` | `governed-tooling-migration-operation-provider.mjs` | `execute-governed-tooling-migration-operation` | `operate-tooling-migration-inventory/verify/promote/run` |
| `sda-batch-filesystem-shaper-port.v1` | `batch-filesystem-shaper-provider.mjs` | `shape-file-system-batch` | `author-canonical-feature` |
| `sda-governed-target-execution-observation-port.v1` | `governed-target-execution-observation-provider.mjs` | `observe-governed-target-execution` | `observe-projected-target-execution` |
| `sda-canonical-capability-feature-resolution-port.v1` | `canonical-capability-feature-resolution-provider.mjs` | `resolve-canonical-capability-feature` | `author-capability-candidate-from-feature-reference` |
| `sda-projected-capability-invocation-port.v1` | registry loader (composed) | `invoke-projected-capability` | `execute-projected-model-provider-attempt`, `operate-tooling-migration-conveyor` |
| `sda-governed-serial-execution-port.v1` | `governed-serial-execution-provider.mjs` | `execute-governed-capability-sequence` | `execute-governed-serial-tooling-migration` |
| `sda-external-observation-port.v1` | `external-observation-provider.mjs` | `observe-external-representation` | `resolve-sidefx-capability-precedents`, `trace-sidefx-scenario-lineage` |
| `sda-filesystem-artifact-store.v1` | `filesystem-artifact-store-provider.mjs` | `materialize-governed-artifact` (K022) | `publish-implementation-evidence`, `materialize-projectable-capability-candidate` |
| `sda-schema-contract-admission.v1` | `schema-contract-admission-provider.mjs` | `admit-contract-value` (K021) | `admit-execution-vector`, `admit-kernel-specification` |
| `sda-authority-transformation-port.v1` | `semantic-transformation-evaluator.mjs` | `execute-authority-transformation` (K020); end-state compiler-emitted | `determine-candidate-origin`, `derive-canonical-type-graph`, `project-semantic-element-realization` |
| `sda-json-authority-ingestion-port.v1` | `json-authority-ingestion-provider.mjs` | `bind-profile-governed-json-authority-ingestion` | `ingest-sidefx-json-authority` (digest-pinned binding) |
| `sda-proof-binding-evaluation-port.v1` | `proof-binding-evaluation-provider.mjs` | `bind-profile-governed-proof-binding-evaluation` | `evaluate-sidefx-proof-binding` (digest-pinned binding) |
| evidence evaluators | `execution-evidence-evaluators-provider.mjs` | `verify-expected-execution-trace`, `verify-artifact-materialization`, `verify-projected-executable-origin` | `verify-governed-placement`, `verify-capability-authoring-lineage` |
| semantic vector index | `semantic-vector-index-provider.mjs` | `deterministic-semantic-vector-indexer` | `project-sidefx-semantic-identity-index`, `project-sidefx-semantic-lexical-index` |
| query CLI | `query-cli.mjs` | projected query CLI seam | `retrieve-sidefx-semantic-candidates`, `resolve-sidefx-capability-precedents` |

The pre-split monolith (`node-native-mechanic-providers.mjs`, 1,263 LOC at pinned revision) contained all of these responsibilities as one undeclared platform capability catalog — the SDA-side decomposition rationale is recorded in `docs/refactoring-node-native-mechanic-providers.md` (20-capability decomposition, then two cohesive families: `realize-sda-execution-plan-mechanics` and `verify-sda-execution-plan-realization`).

---

## 8. Projection baseline (`b40153a`) and graph-v3 review (`9bfc23d`, 2026-08-16)

| Item | State |
|---|---|
| `node-native-mechanic-providers.mjs` | **Deleted**; every gate green (runtime 67/67, tools 44/44, harness resolve-governed-task 9/9) |
| Mechanic registry | Declared data: `kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`; loader dispatch is a pure function of authority; 10 catalog `implementationRef`s repinned to per-port provider modules |
| `realize-sda-execution-plan-mechanics` | Authored — 18 scenarios, 17 transitions; projected node + csharp + python, `PURE_PROJECTION_CONFORMS` |
| `verify-sda-execution-plan-realization` | Authored — 7 scenarios, 6 transitions (includes the language-parity scenario that makes drift structurally impossible) |
| `bind-profile-governed-json-authority-ingestion` / `bind-profile-governed-proof-binding-evaluation` + conformance verifiers | Admitted SDA capabilities with authority + conformance receipts (referenced by harness bindings) |
| `deterministic-semantic-vector-indexer` | Authority admitted at `b40153a` |
| Tooling capabilities | All 47 tooling capabilities promoted to projected runtimes (`e569830`); `LanguageDeclarationProvider` delegated to a projected capability runtime (`72eaffd`); hand-authored provider logic eliminated and bound to projected runtimes (`43daaf6`) |
| Live Semantic Brain re-pin | **Complete:** current SideFX provider bindings, vector testimony, public ASK, provider resolution, lineage, precedent, gap, and impact consumers are declaratively bound and reprojected; Harness conveyor pretest 6/6 and functional aggregate 250/250 |
| Estate-wide historical refresh | Not a Semantic Brain design gate. Older generated queries or machine-local receipts may be refreshed through their normal projector when they enter an active delivery scope; they are not hand-edited or swept merely to make one checkout uniform |

---

## 9. Re-pinning status and remaining obligations in `agentic-harness`

1. **Sidefx platform bindings — complete.** `json-authority-ingestion-provider.binding.json` and `proof-binding-evaluation-provider.binding.json` pin revision `9bfc23d`, the split provider/registry source sets, current authorities, and renewed conformance receipts. Their binding, candidate-set, projected-circuit, and integration-receipt digests reproduce.
2. **Checked-in conformance queries — partial.** The three aggregate-relevant consumers are regenerated. Historical `projected/query/*` files elsewhere in the corpus still embed pre-repin `implementationRef` values; regenerate those through a bounded corpus projection wave rather than hand-editing generated artifacts.
3. **Legitimate resolver references remain.** Node's import of `admitted-consumer-platform.mjs`, C#'s `ProjectReference` to `ScenarioKernel.Platform.csproj`, Python's `PYTHONPATH=languages/python/src`, and the `language-target-registration.json` fixture references stay — these resolve resolver bodies.
4. **Non-languages pinned surfaces.** `tools/src/primitives/strict-json.ts` is in the JSON binding's source set; under ADR-0013 the `tools/src/` surface shrinks monotonically, so this reference should also migrate to a projected primitive capability. `artifacts/tools/dist/interfaces/consumer-projection/project.js` and `artifacts/cb/8436cf4c2c45f1c1` are projection pipeline artifacts, not resolver bodies.

---

## 10. Measurement and gates

- **Twelve-counter sterility scan.** Every executable file outside a declared resolver boundary must score zero on: branching, iteration, exception policy, throwing, object construction, serialization, normalization, validation, fallback, retry, state mutation, meaning hidden in text. Nonzero → `PROJECTED_EXECUTION_MECHANIC_VIOLATION` (K016, ADR-0013 conformance implications).
- **Resolver boundary declarations.** Each language binding manifest must declare its resolver boundary; declarations that include projection, CLI, compatibility, or document-generation tooling are rejected (ADR-0013 §3). *Current gap: no `languages/*/binding/*.binding.json` declares one yet.*
- **Parity rule.** Every `IMPLEMENTING` language binding must resolve `sda-consumer-mandatory-mechanics.v1` (13 mechanics) to `ADMITTED` platform capabilities (K019). A mechanic embodied in only one language is `LANGUAGE_MECHANIC_PARITY_FAILURE` / `CROSS_APPLY_INCOMPLETE` — never an excuse to keep it in one kernel.
- **Monotonic shrinkage.** Hand-authored surface outside declared resolver boundaries shrinks monotonically, measured as line/file counts under `tools/src/` and the `languages/*` non-resolver set between baselines (ADR-0013 §5).
- **Promotion evidence.** Every projected replacement requires canonical-feature-admission, projected-origin, cross-target-acceptance, legacy-provider-equivalence, and repository-full-gate evidence. The retired hand-authored bodies (e.g., the monolith) survive only as frozen behavioral oracles until equivalence closes.
- **Fractal closure.** Each language resolver projects its own full tooling surface (projector, CLI, adapters) through the generic projection protocol; one versioned bootstrap compiler is admitted exactly once with reproducible self-hosting evidence (ADR-0013 §4).

---

## 11. Remaining actions

1. **Declare resolver boundaries.** Ratify this inventory as the governing classification and add the boundary declaration to each `languages/*/binding/scenario-kernel-*.binding.json` (schema choice needed).
2. **Interim provider modules.** The 20 provider modules in `runtimes/node/` (16 loader-admitted port providers, the JSON-ingestion and proof-binding providers, the semantic vector indexer, and the two `node-graph-*` profile providers) remain hand-authored. Their boundary is now explicit: generic target-native graph dispatch/evaluation belongs to the resolver; domain-specific provider behavior is an interim projection obligation. Retire the latter only after projected runtimes pass legacy-provider-equivalence.
3. **Duplicate contract trees.** `src/contracts/` vs `src/generated/` in TypeScript and Python, and `ScenarioKernel.Contracts/` vs `Generated/` in C# — confirm deletion of the hand-authored duplicates (workspace-shape-intent line 552).
4. **Kernel parity gaps.** Swift and Kotlin lack kernel embodiments; C++ has projection config but no kernel. ADR-0013/ADR-0008 imply each active language ecosystem owns its resolver.
5. **C++ hygiene.** Remove tracked WinRT generated headers under `presentation/winui3/Generated Files/`.
6. **Go `generatedui`.** Relocate `ui_protocol_v3.generated.go` to a generated capability package.
7. **Java duplicate `DispositionResolver`.** One in `execution/`, one in `kernel/` — retain only the kernel one.
8. **Harness re-pin sequencing — complete for the live bindings.** The two SideFX bindings now reference the admitted split-provider state at `9bfc23d`. Keep the remaining corpus re-projection serial and digest-driven so historical query artifacts cannot become active again.
9. **Non-languages evidence.** `tools/src/primitives/strict-json.ts` and the projector CLI references belong to the tools-surface shrinkage track (ADR-0013), not the languages track; track them in the same monotonic-shrinkage baseline.
10. **Canonical gap features.** The six inventory items with no harness capability counterpart now have canonical Gherkin write-ups in the harness (`agentic-harness/features/`). Each declares the gap behavior as capability authority, ready for the ordinary authoring circuit (contracts, semantic graph, fixtures, projection). Map and admit them before retiring the corresponding SDA bodies:

| Harness canonical feature | Closes inventory gap | SDA bodies it replaces |
|---|---|---|
| `features/evaluate-bounded-schema.feature` | Generic bounded-schema evaluator | `schema-contract-admission-provider.mjs :: matchesSchema`, C#/Python/Java `JsonSchemaContractValidator`, `KernelSchemaRegistry` |
| `features/execute-authority-transformation.feature` | Generic transformation evaluator | `semantic-transformation-evaluator.mjs`, `SemanticTransformationEngine.cs/.py/.java` |
| `features/project-language-mechanic-registry.feature` | Mechanic-registry projection + graph provider profiles | `node-graph-mechanic-providers.mjs`, `node-graph-physical-providers.mjs`, registry dispatch logic |
| `features/project-native-presentation-shell.feature` | Thin UI framework shells | Wpf/Avalonia/JavaFX/SwiftUI/Compose/WinUI3/AppKit/DOM/React runtime logic beyond declarative layout + bindings |
| `features/admit-language-kernel-embodiment.feature` | Swift/Kotlin/C++ kernel embodiments | *(no legacy body — closes the parity gap before the owed kernels are admitted)* |
| `features/admit-fixture-driven-conformance-corpus.feature` | InMemory adapters | C# `InMemory*` adapters, TS/Python in-memory observers in conformance harnesses |

---

## Appendix A — Current harness binding digest evidence

**`agentic-harness/authority/sidefx-semantic-brain/platform/json-authority-ingestion-provider.binding.json`**

```text
bindingType:               sidefx-json-authority-ingestion-provider-binding.v1
lifecycle:                 ADMITTED
providerRepository:        scenario-driven-architecture
providerRepositoryRevision: 9bfc23d841226599a338bc530c0d5a0fe327531e
platformCapabilityId:      sda-json-authority-ingestion-port.v1
providerAuthority.authorityRef:
  ../../../../scenario-driven-architecture/capabilities/sda-platform/bind-profile-governed-json-authority-ingestion/
  profile-governed-json-authority-ingestor.authority.json
providerSourceSet:
  - languages/typescript/runtimes/node/json-authority-ingestion-provider.mjs
      sha256:dce62cdc3cfc1b5acefbccf5bd28196639e43763a18e188598b935bab6ff7b89
  - tools/src/primitives/strict-json.ts
      sha256:c787ee6f029c9f693a98d61b3b9a62977137837233e04d0d71e4019a790b2cfc
  - languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs
      sha256:b0b5eb06e4ff3f9e31a1d1e085985888c540e38ac91a538c9b1028fbc29eaa83
genericConformance.disposition: SDA_JSON_AUTHORITY_INGESTION_PROVIDER_CONFORMANT
```

**`agentic-harness/authority/sidefx-semantic-brain/platform/proof-binding-evaluation-provider.binding.json`**

```text
bindingType:               sidefx-proof-binding-evaluation-provider-binding.v1
lifecycle:                 ADMITTED
providerRepository:        scenario-driven-architecture
providerRepositoryRevision: 9bfc23d841226599a338bc530c0d5a0fe327531e
platformCapabilityId:      sda-proof-binding-evaluation-port.v1
providerAuthority.authorityRef:
  ../../../../scenario-driven-architecture/capabilities/sda-platform/bind-profile-governed-proof-binding-evaluation/
  profile-governed-proof-binding-evaluator.authority.json
providerSourceSet:
  - languages/typescript/runtimes/node/proof-binding-evaluation-provider.mjs
      sha256:7e4bb359fa4ecac4b76837a0ccb672b7d589f0e4720940dfca50e0b18d286eab
  - languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs
      sha256:b0b5eb06e4ff3f9e31a1d1e085985888c540e38ac91a538c9b1028fbc29eaa83
  - kernel/contracts/execution/scenario-kernel-execution-vector.json
      sha256:efefc64f6c413ec99cca6735d372c4840ea5960859d29517d758ebea771e9142
genericConformance.disposition: SDA_PROOF_BINDING_EVALUATION_PROVIDER_CONFORMANT
```

## Appendix B — Harness capabilities with execution-plan resolution of SDA effect ports

Capabilities whose projected execution plans resolve SDA effect ports (non-exhaustive list from the checked-in queries): `resolve-governed-task`, `execute-governed-model-invocation`, `obtain-governed-model-response`, `observe-governed-http-exchange`, `observe-governed-repository`, `bind-external-credential-reference`, `transact-governed-tooling-responsibility-binding`, `operate-tooling-migration-inventory`, `operate-tooling-migration-verify`, `operate-tooling-migration-promote`, `operate-tooling-migration-run`, `operate-tooling-migration-conveyor`, `execute-governed-serial-tooling-migration`, `execute-projected-model-provider-attempt`, `author-capability-candidate-from-feature-reference`, `author-canonical-feature`, `observe-projected-target-execution`, `verify-governed-placement`, `verify-capability-authoring-lineage`, `resolve-sidefx-capability-precedents`, `resolve-sidefx-eligible-providers`, `resolve-sidefx-semantic-knowledge-request`, `resolve-sidefx-semantic-pattern-candidates`, `retrieve-sidefx-semantic-candidates`, `trace-sidefx-scenario-lineage`, `ingest-sidefx-json-authority`, `evaluate-sidefx-proof-binding`, `project-sidefx-semantic-identity-index`, `project-sidefx-semantic-lexical-index`, `prove-mechanical-sterility`, `prove-projected-execution-behavior`, `publish-implementation-evidence`, `publish-projected-capability`, `materialize-projectable-capability-candidate`, `stage-projected-candidate`, `verify-realization-lifecycle-contracts`, plus the `project-*` presentation family (which resolve `projected-capability-invocation-port.v1`).
