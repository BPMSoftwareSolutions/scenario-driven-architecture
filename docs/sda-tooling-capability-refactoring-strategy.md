# SDA tooling capability refactoring strategy

**Status:** Phases 4–6 implemented end to end; Phase 7 remains the implementation plan
**Research date:** 2026-08-09  
**Repository baseline:** `93a1c34` (`main`)  
**Scope:** the JavaScript tooling under `tools/`, the canonical capability/scenario model that governs it, and direct replacement with TypeScript

## Implementation status — 2026-08-10 (Phase 4 complete)

The conformance tooling body has been replaced end to end. All Workspace Governance, Kernel Implementation Admission, and Conformance Evidence Publication scenarios have native v2 authority and strict TypeScript execution through `ToolCapabilityHost`.

- The four Workspace Governance scenarios consume provenance-bearing repository facts through `NodeLanguageBindingRepository` and `NodeWorkspaceGovernanceRepository`; their providers perform no filesystem or schema I/O.
- Kernel specification, schema-family, execution-vector, shape, execution, authority, behavioral, execution-closure, and implementation-admission scenarios now produce independently attributable evidence. Every admission row names its scenario, obligation, and evidence reference.
- `ConformanceService` assembles one explicit `ConformanceEvidenceSet`; observers do not decide admission, admission does not discover hidden process-global inputs, and reporting does not recompute evidence.
- `NodeConformanceAuthorityRepository`, `NodeConformanceEvidenceStore`, `NodeLanguageToolchains`, `AjvSchemaAdmission`, and the admission-input digest adapter own filesystem, subprocess, schema, artifact, and freshness concerns behind ports.
- Scenario runtime predicates now admit complete input/evidence structures rather than accepting any object with one discriminator; regression tests reject structurally partial facts and evidence at the host boundary.
- Every Phase 4 input and evidence schema now declares required fields and a closed top-level shape; authority tests prove each scenario contract, provider, and observation binding resolves to a real artifact.
- Conformance Evidence Publication observes behavior, publishes per-language evidence, and derives cross-language equivalence through declared scenarios. C#, Go, Java, Node, and Python are all admitted with 11/11 obligations passing and all canonical fixtures equivalent.
- `sda observe-conformance`, `sda implementation-admission`, and `sda conformance-report` plus all conformance-related package scripts invoke compiled TypeScript interfaces directly.
- The retained regression suite lives under `tools/tests/conformance/` and covers schema admission, execution-closure mechanics, capability binding closure, complete implementation admission, evidence freshness, and cross-language publication.
- Every former production and test file under `tools/conformance/` has been replaced and deleted. No compatibility wrapper or legacy fallback remains.

Reference verification executes all five language toolchains and the repository-wide gate without the deleted directory present.

## Implementation status — 2026-08-10 (Phase 5 complete)

Phase 5 is implemented end to end and the superseded `tools/projection/` tree has been deleted. Supported commands and imports now reach strict TypeScript modules directly.

- `CanonicalTypeGraph` and `CanonicalExecutionGraph` are serializable, target-neutral IRs. Canonical schema references resolve before a plan exists, and execution protection/failure semantics now live in `kernel/contracts/execution/scenario-kernel-execution-vector.json` rather than a hidden JavaScript constant.
- `TargetProjectionGraphBuilder` and `TargetExecutionGraphBuilder` apply profile policy after canonical meaning is complete. C#, Go, Java, Node, and Python each have structural and execution providers under `tools/src/projection/providers/`.
- All five structural shape observers operate on in-memory plans and admitted facts. Current results are C# 22/22 and Go, Java, Node, and Python 28/28; the former nine-type Python gap is closed.
- Renderers perform no filesystem or subprocess I/O. `NodeTargetToolchain` owns compiler/runtime invocation, while `TransactionalProjectionMaterializer` validates paths and digests, writes an isolated stage and manifest, atomically activates the candidate, commits only proven output, and restores the prior destination on failure.
- Every structural and execution plan is deterministic for identical authority/profile facts and carries per-file SHA-256 digests plus canonical source pointers. Failure-injection tests prove rollback preserves admitted bytes and removes staging/backup residue.
- Structural Model Projection, Execution Vector Projection, and Projected Implementation Promotion now have native v2 capability authority, provider bindings, observation bindings, evidence contracts, and `EXECUTABLE` catalog entries. Structural and execution derivation/rendering scenarios execute through `ToolCapabilityHost`; no second scenario engine was introduced.
- `sda structural-model-projection --language <target>`, `sda execution-vector-projection --language <target>`, both observation commands, and `sda promote-proven-projection` are the supported interfaces. Package projection gates invoke compiled TypeScript interfaces directly.
- Local verification now proves C#, Go, Java, Node, and Python with the same reference toolchain lines pinned in CI: .NET 10, Temurin 21, Node 24, Go 1.26, and Python 3.13. All five structural observations, execution projections, behavioral suites, execution-closure observations, and consumer-platform proofs are conforming, and `test:pinned-toolchains` confirms five complete evidence sets for all five languages. Toolchain absence still produces explicit `NOT_OBSERVABLE` evidence without modifying admitted output, but no reference target is unobservable in the verified environment.
- Exercising the formerly unavailable toolchains exposed and closed two Java-specific integration defects: transactional rollback state is now excluded from the Java compiler source walk, and the Java conformance fixture constructs the canonical five-field projected `ScenarioOutcome` record.

## Implementation status — 2026-08-10 (Phase 6 complete)

Phase 6 is implemented end to end and the superseded `tools/consumer-projection/` tree has been deleted. Consumer compilation and assurance now execute as governed TypeScript capabilities through `ToolCapabilityHost`.

- `NodeConsumerWorkspaceRepository` reads and validates the workspace once into provenance-bearing `ConsumerWorkspaceFacts`. Pure authority builders compose the Gherkin scenario graph, semantic transition graph, canonical capability, platform-responsibility resolution, and deterministic `ConsumerProjectionPlan` without filesystem or subprocess access.
- Consumer Capability Compilation and Consumer Assurance each have native v2 capability authority with six scenarios, complete provider and observation bindings, closed evidence contracts, and `EXECUTABLE` catalog entries.
- Node, C#, and Python application providers only return target plan entries. Common query and telemetry projectors are also pure; filesystem publication, platform catalog access, domain-source inspection, runtime invocation, and assurance persistence live behind consumer-projection ports and adapters.
- Publication reuses `TransactionalProjectionMaterializer` for isolated staging, atomic activation, commit, and rollback. Partial runs preserve untargeted projections, identical facts reproduce identical bytes, and injected failure preserves the prior admitted projection without stage or backup residue.
- Assurance consumes the staged plan plus explicit platform/toolchain facts; it never silently regenerates the projection. Sterility, domain isolation, cross-target equivalence, query closure, experience closure, and all five language mechanic profiles produce independently attributable evidence.
- `sda consumer-capability-projection`, `sda observe-consumer-platform`, `project:consumer-capability`, and `test:consumer-projection` invoke compiled TypeScript interfaces directly. The retained behavioral suite lives under `tools/tests/consumer-projection/`.
- Reference verification proves unchanged generic authority executes equivalently in Node, C#, and Python, all five consumer mechanic profiles are `COMPLETE` with 13/13 responsibilities resolved, all 26 consumer-projection tests pass, and `npm run test:all` is green with no `tools/consumer-projection/` directory present.

## Implementation status — 2026-08-09

The first end-to-end vertical slice and its prerequisite foundation are now implemented:

- v2 capability, scenario, responsibility, obligation, evidence, and experience schemas coexist with v1;
- the explicit v1-to-v2 adapter marks derived meaning as `legacy-derived`;
- provider and observation bindings remain outside capability authority and are closure-checked;
- a strict TypeScript `ToolCapabilityHost` delegates atomic execution to the existing Node Scenario Kernel;
- Determine Authority Conformance is a native v2 tooling scenario with a typed provider, obligation evaluator, source facts, CLI, five-step testimony, and exact legacy-result parity tests;
- structural projection covers promised experience and scenario outcome experience in all five profiles;
- absent toolchains produce `NOT_OBSERVABLE` evidence without regenerating their target;
- consumer compilation stages, proves, manifests, and atomically publishes, preserving untargeted outputs and the admitted projection on injected failure;
- `npm run test:all` and the pinned CI workflow provide the consolidated reference gate.

The remaining capability families continue to use their current entrypoints and are intentionally cataloged as `DEFINED`, not falsely presented as migrated. Phases 4–7 replace those entrypoints incrementally and delete each superseded implementation as its replacement passes.

## Implementation status — 2026-08-10

Phase 4's first scenario is migrated, proving the vertical-slice pattern generalizes beyond the motivating example:

- Workspace Governance is now `EXECUTABLE`: Discover Language Bindings is a native v2 tooling scenario with a typed provider, obligation evaluator, source facts, CLI (`sda language-binding-discovery`), five-step testimony, and exact legacy-result parity against `discoverLanguageBindings()`;
- the obligation evaluator only encodes checks against independently observable facts (duplicate source paths, missing lineage) — no self-referential disposition that the provider can never actually fail;
- `capability-v2.test.js` now also proves Workspace Governance's provider and observation bindings are complete and unambiguous, the same conformance fixture already enforced for Kernel Implementation Admission.

Two portability defects were found and fixed while proving this slice, both pre-existing and unrelated to the new scenario, but blocking local verification on Windows with current Node:

- dynamic `import()` of `dist` module paths failed under Node's ESM loader on Windows (`ERR_UNSUPPORTED_ESM_URL_SCHEME`) in `authority-conformance-capability.test.js`, `enterprise-execution-platform.test.js`, and the new parity test; fixed by routing through `pathToFileURL`, matching the pattern `run.ts`/`sda.js` already used;
- `spawnSync("npm.cmd", …)` without `shell: true` fails with `EINVAL` on current Node (a Node 18+ Windows hardening change for batch-file spawning); fixed in `runs-all-tests.js` and `sda.js`'s `ensureBuild`.

One pre-existing gap surfaced during the earlier slice: Python's admitted structural model was missing nine canonical types. That gap is now closed. The all-target observer reports 28/28 explicit Python matches, so the current `determine-projected-shape-equivalence` evidence is `SATISFIED`; no baseline exception or skipped-type list remains.

Re-running the observation/projection scripts during verification also regenerates several checked-in generated files (`languages/*/generated`, `examples/generic-capability/projected`) even when their source inputs haven't changed, which the "Baseline evidence" section above already flagged as a known risk. That regeneration was discarded before finishing this slice; it is not part of this change.

Workspace Governance's second scenario is now also migrated:

- Determine Active Language Obligations classifies each admitted binding as an active conformance obligation or informational intent, with exact legacy-result parity against `evaluateObligations()`, reusing `NodeLanguageBindingRepository` rather than re-walking the filesystem independently;
- its obligation evaluator checks admitted `status` against the binding schema's actual recognized set (`DECLARED`, `IMPLEMENTING` only — `CONFORMING`/`ADMITTED` are proven facts computed by the conformance harness, never hand-set, per `language-binding.schema.json`'s own comment), flagging a missing or unrecognized status as `NOT_SATISFIED` rather than silently trusting the classification; this is new coverage the legacy evaluator never had, added without changing the legacy-parity evidence shape;
- `sda language-obligation-determination` is the new CLI entrypoint;
- `capability-v2.test.js`'s existing Workspace Governance fixture now proves both scenarios' provider and observation bindings are complete and unambiguous, since both live in the capability's single `capability.json`.

## Decision

Refactor SDA tooling around this architectural law:

> An SDA capability is a governed composition of scenarios whose responsibilities transform admitted information into observable outcomes that satisfy declared obligations and realize promised consumer experiences.

> A Scenario begins with admitted information, exercises one bounded responsibility, and closes when its obligation is observably satisfied and its promised experience becomes true.

The consequences are concrete:

1. The capability definition describes meaning, not files, classes, commands, or providers.
2. A scenario is the smallest independently executable and provable unit.
3. The event names one responsibility. A separate provider binding selects the current implementation.
4. The outcome leads with the promised experience, then declares the obligation that experience requires, the observable conditions that evaluate the obligation, and the evidence contract that proves those observations.
5. CLI commands, filesystem access, subprocesses, AJV, clocks, and artifact stores are adapters around the scenario—not part of its meaning.
6. TypeScript classes follow scenario boundaries. They do not create the boundaries.
7. SDA's existing Node kernel and consumer host become the execution foundation for tool capabilities; the refactor must not create a second scenario engine.
8. Migration is incremental. Existing commands remain compatible until equivalent scenario-driven replacements are proven.

## Why this direction is supported

The proposed model strengthens ideas SDA already contains rather than importing a foreign architecture:

- `capability.schema.json` already composes `scenarios[]`.
- `scenario.schema.json` already enforces exactly one input, event, and outcome.
- `scenario-outcome.schema.json` already separates an outcome contract from an experience statement.
- `promised-experience.schema.json` already distinguishes a consumer promise from its observable conditions.
- The kernel already admits input, resolves authority, executes responsibility, admits outcome evidence, and resolves disposition.
- Consumer experience closure already attempts to prove that a declared promise became observably true.

The Gherkin interpretation is also aligned with the standard reference: `Given` establishes context, `When` describes an event or action, and `Then` should assert an output observable to the user or external system. The current SDA authoring profile is narrower than full Gherkin, but the semantic mapping is sound.

The implementation approach also follows established migration and boundary patterns:

- TypeScript supports gradual JavaScript adoption with separate source/output directories, `allowJs`, and `checkJs`.
- TypeScript project references can enforce logical package boundaries and build order.
- TypeScript's own guidance says a one-instance helper usually does not need a static class. SDA should use classes only when they own dependencies, invariants, or lifecycle.
- Branch by Abstraction permits old and new implementations to coexist while their results are compared.
- Ports and adapters keep a capability testable without its CLI, filesystem, or subprocess environment.

## Current repository findings

### Inventory

The production tooling currently contains 63 top-level JavaScript modules and approximately 7,225 lines:

| Area | Production modules | Approximate lines | Current organizing idea |
| --- | ---: | ---: | --- |
| `tools/conformance` | 20 | 1,836 | procedural evaluators and observers |
| `tools/consumer-projection` | 19 | 1,780 | one compiler plus projectors and proof observers |
| `tools/projection` | 24 | 3,609 | language-specific projectors, comparers, and observers |

There are 24 test files with approximately 1,156 lines. Twenty-six JavaScript files expose direct CLI behavior through `require.main`, `process.argv`, console output, or process exit state.

### What is already strong

- Evaluators generally return structured evidence rather than only printing text.
- Observation and evaluation are often separated.
- Canonical schemas and semantic authorities remain outside language implementations.
- Target-specific projection is already distinguished from shared schema walking.
- Tests consume the same conformance corpus across languages.
- Consumer projections are intended to be disposable and reproducible.

These are assets to preserve.

### Structural problems to remove

1. **Procedure names are the architecture.** Files such as `evaluates-authority-conformance.js` and `computes-admission-input-digest.js` reveal operations but not the capability, scenario, obligation, or consumer promise they serve.

2. **Responsibility is implicit.** `ScenarioEvent.executionAuthorityId` identifies authority, but the bounded responsibility and its provider contract are not first-class.

3. **Obligation is scattered.** Required truth is encoded in comments, boolean fields, test assertions, admission arrays, and implicit return-object conventions. A caller cannot navigate from a scenario to its obligation and evidence contract.

4. **Experience is mostly capability-level.** Projected scenarios carry `outcome.experience.statement`, while the richer actor, promise, and observable conditions live at capability level. The atomic scenario cannot yet prove its own promised experience.

5. **Infrastructure leaks into scenario bodies.** `projects-consumer-capability.js` is 414 lines and combines authority loading, schema validation, graph composition, provider resolution, rendering, destructive directory cleanup, materialization, manifest hashing, CLI parsing, and presentation.

6. **Evidence is temporally coupled to global files.** Some evaluators read observation paths exported by observer modules. The real input is therefore hidden process history rather than an explicit admitted `SourceFact`.

7. **Shared services live behind incidental modules.** Many areas import `REPO_ROOT` from language-binding discovery and schema validation from conformance. This makes conformance an accidental infrastructure package.

8. **Projection repeats a missing intermediate model.** Five structural projectors, five execution-vector projectors, and five shape comparers repeat traversal, mapping, orchestration, and output concerns. Go's structural projector even reuses the Java projector class. The target-specific policy is real; the repeated compiler pipeline is not.

9. **Writes are not transactional.** Consumer projection cleans the destination before all targets are proven. A partial or environment-dependent run can delete previously checked-in target artifacts.

10. **CLI and application logic are coupled.** Direct `process.argv`, `console`, exit codes, and module exports share files, complicating isolated scenario tests and programmatic reuse.

### Baseline evidence

The following checks were run against the stated baseline:

| Check | Result |
| --- | --- |
| `npm test` | 53 passed, 2 Java checks skipped because the JDK was unavailable |
| `npm run test:projection` | failed before evaluation because `promised-experience.schema.json` has no registered projected C# type |
| `npm run test:consumer-projection` | stopped during mechanic-profile observation; its partial regeneration removed untargeted C# projection files before the diagnostic changes were restored |

The refactor must begin from a non-destructive, deterministically green reference workflow. Otherwise parity comparisons will preserve or obscure existing orchestration defects.

## Target semantic model

### Canonical chain

The authority is authored from consumer meaning toward machine proof. Experience is the reason the obligation exists; evidence is not the reason the experience exists.

Keep these three concepts non-interchangeable in schemas, catalogs, evaluators, and reports:

- **Outcome** is the resulting reality established when the scenario closes, identified by `outcomeId`.
- **Experience** is why that reality matters to the promised consumer, identified by `experienceId` and its actor-facing promise.
- **Evidence** is the admitted proof used to determine whether the obligation and therefore the outcome and experience are satisfied, identified by an evidence contract and attributable observations.

An outcome name must never stand in for an experience promise, an experience statement must never serve as an observable condition, and the existence of an evidence artifact must never by itself imply closure.

```text
Capability
  -> Scenario[]
       -> admitted Input
       -> Event
            -> bounded Responsibility
            -> execution Authority
            -> separately bound Provider
       -> Outcome
            -> Promised Experience
                 -> requires Obligation
                      -> evaluated by Observable Condition[]
                           -> proven by Evidence Contract
```

This is the **causal/authoring order**:

```text
EXPERIENCE
  -> requires OBLIGATION
       -> evaluated by OBSERVABLE CONDITIONS
            -> proven by EVIDENCE
```

Runtime proof flows in the reverse direction:

```text
admitted SourceFacts
  -> resolved responsibility provider
  -> produced evidence
  -> admitted evidence contract
  -> evaluated observable conditions
  -> obligation disposition
  -> experience disposition
```

### Versioning decision

Do not silently broaden the current `*.v1` schema identities. Introduce a side-by-side v2 schema family and an explicit v1-to-v2 compatibility adapter.

Reasons:

- The current schemas use `additionalProperties: false` and stable v1 `$id` values.
- Adding responsibility and obligation changes the meaning and generated shapes, even if fields were technically optional.
- Existing consumer authority, projections, and five language embodiments need a deliberate compatibility window.
- A v2 family lets SDA reject under-specified new capabilities without invalidating v1 evidence.

The v2 shape should be equivalent to the following conceptual document:

```json
{
  "capabilityType": "scenario-driven-capability.v2",
  "capabilityId": "kernel-implementation-admission",
  "purpose": "establish whether an implementation satisfies current kernel obligations",
  "consumer": {
    "actor": "SDA maintainer"
  },
  "interfaces": [],
  "scenarios": [
    {
      "scenarioId": "determine-authority-conformance",
      "input": {
        "inputId": "authority-conformance-input",
        "contract": { "contractId": "authority-conformance-input.v1" }
      },
      "event": {
        "eventId": "evaluate-authority-conformance",
        "responsibility": {
          "responsibilityId": "compare-observed-and-canonical-authority",
          "statement": "compare every observed authority relationship with canonical authority"
        },
        "executionAuthorityId": "authority-conformance-evaluation.v1"
      },
      "outcome": {
        "outcomeId": "authority-conformance-known",
        "experience": {
          "experienceId": "governance-integrity-is-understandable",
          "actor": "SDA maintainer",
          "promise": "the maintainer knows whether canonical authority is honored and can see every gap"
        },
        "obligation": {
          "obligationId": "every-authority-requirement-has-a-disposition",
          "statement": "every required authority relationship has an explicit disposition",
          "observableConditions": [
            {
              "conditionId": "no-authority-requirement-disappears",
              "statement": "each canonical requirement is present in the evidence as satisfied, unsatisfied, or unresolved"
            }
          ]
        },
        "evidence": {
          "contract": { "contractId": "authority-conformance-evidence.v1" }
        }
      }
    }
  ]
}
```

This is a semantic document. It must not contain a TypeScript class name, source path, shell command, AJV configuration, or selected provider.

### Provider binding stays separate

An operational authority maps a responsibility to an implementation:

```json
{
  "responsibilityId": "compare-observed-and-canonical-authority",
  "providerId": "typescript-authority-conformance-evaluator.v1",
  "implementationRef": "tools/dist/providers/authority-conformance-evaluator.js",
  "requires": ["authority-repository", "schema-validator"]
}
```

The responsibility remains stable when the provider, language, file layout, or execution environment changes.

### Evidence and closure

Use explicit dispositions instead of ambiguous booleans:

- `SATISFIED`: admitted evidence proves every observable condition.
- `NOT_SATISFIED`: admitted evidence disproves at least one condition.
- `NOT_OBSERVABLE`: required evidence is missing, stale, or could not be produced.

Execution failure remains execution evidence; it must not be collapsed into `NOT_SATISFIED`. Existing `FAIL` versus `NOT_READY` distinctions should be preserved and mapped deliberately.

An observation authority should bind each semantic `conditionId` to its machine evaluator. This prevents JSON Pointer expressions, target-specific commands, or test framework details from leaking into the capability definition.

### SourceFacts

Load external data once at an adapter boundary and pass immutable, provenance-bearing facts into the scenario:

```typescript
export interface SourceFact<T> {
  readonly sourceRef: string;
  readonly digest: string;
  readonly observedAt: string;
  readonly value: T;
}
```

`SourceFact` is for authority and observation lineage, not a wrapper around every local variable. A scenario input should contain only the facts needed by its responsibility.

## Target TypeScript architecture

### Runtime rule

Package the existing Node Scenario Kernel behind a stable local workspace API and execute tooling scenarios through it. Add only a thin `ToolCapabilityHost` for capability graph traversal, provider resolution, and artifact delivery already outside the atomic kernel law.

The five kernel steps remain unchanged. Obligation and experience closure are expressed through the admitted outcome evidence and disposition evaluation; they do not become extra hidden kernel steps.

### ToolCapabilityHost conformance laws

The host is a mechanical capability adapter, not a workflow engine. Enforce these laws as named conformance fixtures:

| Rule | Required behavior |
| --- | --- |
| `TCH001` | Resolve capability and scenario identity only from admitted authority. |
| `TCH002` | Sequence scenarios only through transitions declared in admitted semantic graph authority. |
| `TCH003` | Resolve a provider only through the event's declared `responsibilityId` and admitted provider binding. |
| `TCH004` | Delegate every atomic scenario execution to the Node Scenario Kernel. |
| `TCH005` | Pass admitted inputs and collect outcome evidence without interpreting capability-specific meaning. |
| `TCH006` | Never synthesize a missing responsibility, obligation, condition, experience, transition, or provider binding. |
| `TCH007` | Never contain capability-specific branching or silently recover, retry, skip, compensate, or redirect a failed scenario. |
| `TCH008` | Preserve execution, scenario, capability, provider, authority, and evidence lineage without rewriting semantic dispositions. |

Static dependency checks must prevent capability-specific module imports in the host. Behavioral fixtures must also prove that undeclared transitions, missing providers, and failed executions are reported explicitly rather than repaired by host logic. Passing import rules alone is not sufficient evidence.

### Type and class rule

Use:

- readonly interfaces and discriminated unions for input, evidence, outcomes, and dispositions;
- plain functions for stateless canonicalization and deterministic transformations;
- classes for responsibility providers with injected ports, stateful projector sessions, transactional materializers, and hosts with lifecycle;
- no class solely to rename an existing one-line function;
- no base `Capability` or `Scenario` inheritance tree; composition and structural interfaces are sufficient.

Representative contracts:

```typescript
export interface ResponsibilityProvider<TInput, TEvidence> {
  readonly responsibilityId: string;
  execute(input: TInput): Promise<TEvidence>;
}

export interface ObligationEvaluator<TEvidence> {
  readonly obligationId: string;
  evaluate(evidence: TEvidence): ObligationDisposition;
}

export type ObligationDisposition =
  | { readonly kind: "SATISFIED"; readonly conditionEvidence: readonly ConditionEvidence[] }
  | { readonly kind: "NOT_SATISFIED"; readonly conditionEvidence: readonly ConditionEvidence[] }
  | { readonly kind: "NOT_OBSERVABLE"; readonly reasons: readonly EvidenceGap[] };
```

### Deterministic primitive rule

Permit a production module to be owned as a **deterministic primitive** only when all of the following are true:

- it is stateless and returns the same value or typed error for the same admitted arguments;
- it performs no filesystem, process, network, clock, environment, console, or global-state access;
- it is capability-neutral and contains no obligation, experience, admission, transition, provider-selection, target-policy, or publication decision;
- its contract is small enough to prove exhaustively or with stable property tests.

Qualifying examples are canonical JSON serialization, hashing supplied bytes, comparing supplied digests, and normalizing a supplied relative path. Schema loading, directory walking, compiler invocation, evidence publication, target naming, and deciding a disposition do not qualify: those belong behind a port/adapter, in a provider, in projection-profile authority, or in an evaluator. This category prevents generic mechanics from becoming fake capabilities without restoring an ungoverned `utils` bucket.

### Dependency direction

```text
CLI / tests
    -> capability scenarios
        -> semantic model and ports
            <- provider implementations
                <- Node filesystem/process/AJV/artifact adapters
```

Capability and scenario modules may not import `node:fs`, `node:path`, `node:child_process`, `process`, or `console`.

### Proposed workspace shape

```text
capabilities/
  sda-tooling/
    workspace-governance/
    kernel-implementation-admission/
    conformance-evidence-publication/
    structural-model-projection/
    execution-vector-projection/
    consumer-capability-compilation/
    consumer-assurance/
    tooling-replacement-assurance/

tools/
  cli/                         # supported TypeScript CLIs pointing directly to capability interfaces
  src/
    model/                     # versioned semantic types, evidence, dispositions
    primitives/                # pure deterministic mechanics only; no I/O or policy
    host/                      # ToolCapabilityHost; delegates atomic execution to Node Scenario Kernel
    ports/                     # authority, filesystem, process, clock, artifact, schema validation
    adapters/
      node-filesystem/
      node-process/
      ajv/
      artifacts/
    capabilities/
      kernel-implementation-admission/
        capability.ts
        scenarios/
          determine-authority-conformance/
            definition.ts
            input.ts
            evidence.ts
            obligation.ts
            provider.ts
    conformance/                # coherent evidence, proof mechanics, report construction
    projection/
      ir/
      providers/
        csharp/
        go/
        java/
        node/
        python/
    consumer-projection/        # source graph, target planning, assurance observers
  tests/
    conformance/                 # executable specification after direct cutover
    consumer-projection/         # executable specification after direct cutover
  tsconfig.json

artifacts/
  tools/
    dist/                      # untracked compiler output
```

Do not reorganize all existing files first. Create this shape one vertical slice at a time.

## Target SDA tooling capabilities

The following map turns the existing procedures into a behavioral catalog. Canonical JSON, byte hashing, digest comparison, and relative-path normalization may be deterministic primitives; path walking and schema loading are adapter-backed services. None are promoted into fake consumer capabilities.

| Target capability | Bounded scenarios | Current implementation seeds | Promised consumer experience |
| --- | --- | --- | --- |
| Workspace Governance | Discover language bindings; determine active obligations; verify governed placement; admit language declarations | `discovers-language-bindings`, `evaluates-language-obligations`, `evaluates-workspace-placement`, `evaluates-language-declaration` | Maintainers know which language obligations exist and whether authority is on the correct side of each boundary. |
| Kernel Implementation Admission | admit kernel specification; admit schema family; admit execution vector; determine shape, execution, authority, behavior, and closure conformance; decide implementation admission | `evaluates-*-conformance`, `evaluates-canonical-authority`, `validates-execution-closure`, `evaluates-admission`, `inspects-authority-source` | Maintainers know whether an implementation is governed and exactly which obligations block admission. |
| Conformance Evidence Publication | observe language behavior; publish per-language evidence; derive cross-language equivalence | `observes-behavioral-conformance`, `observes-execution-closure`, `generate-conformance-report`, `evaluates-cross-language-conformance`, digest helpers | Release consumers receive current, attributable, coherent conformance evidence. |
| Structural Model Projection | derive a target-neutral canonical type graph; apply a projection profile; render a target model; compare projected and admitted shape | `walks-canonical-schemas`, target rules embedded in `projects-*-structural-model`, `compares-*-projected-shape`, `observes/evaluates-projection-conformance` | A language maintainer can reproduce the canonical structural model and see every mismatch. |
| Execution Vector Projection | derive a target-neutral canonical execution graph; apply a target-mechanic profile; render a target execution vector; prove projected behavior | `describes-execution-vector`, target rules embedded in `projects-*-execution-vector`, `observes/evaluates-execution-vector-projection` | A language maintainer can reproduce the kernel circuit without semantic drift. |
| Projected Implementation Promotion | stage a candidate; prove its origin and conformance; atomically promote or leave the admitted implementation untouched | `promotes-structural-implementation`, `determines-implementation-origin`, `validates-output-isolation` | A maintainer can adopt generated implementation safely without losing the last admitted source. |
| Consumer Capability Compilation | admit consumer source facts; compose scenario graph; resolve required mechanics; construct a projection plan; materialize target embodiments | `parses-annotated-gherkin`, `projects-scenarios-*`, `projects-transitions-*`, `composes-capability`, `resolves-platform-mechanics`, `projects-consumer-capability`, target application projectors | A consumer receives executable surfaces generated from unchanged semantic authority. |
| Consumer Assurance | prove platform profile, mechanical sterility, domain isolation, projection equivalence, query closure, and experience closure | `observes-consumer-*`, `observes-language-mechanic-profiles`, `validates-no-domain-leakage`, `validates-projected-mechanical-sterility` | A consumer can see that the projected capability is mechanical, equivalent, and observably useful. |
| Tooling Replacement Assurance | replace a proven implementation and delete the superseded files | existing behavioral tests, supported interface tests, and source control | Maintainers can improve SDA tooling through a direct, reversible cutover without maintaining two implementations. |

The existing verb-named files either become providers for these scenarios or are deleted when their replacement passes the existing behavioral gate. They do not each become a class, capability, or forwarding wrapper.

### Scenario-complete bootstrap catalog

The capability summary is not sufficient authority. Every capability must expand into scenario rows that explicitly expose `ScenarioId`, `Input`, `EventId`, `Responsibility`, `OutcomeId`, `Experience`, `Obligation`, and `Evidence`. A scenario identity is never reused as its event identity. The tables below are the bootstrap catalog; Phase 1 replaces them with generated documentation from admitted v2 authority, and a catalog conformance test must fail if prose and authority differ or any required identity is absent.

#### Workspace Governance

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `discover-language-bindings` | workspace language-tree facts | `language-binding-discovery-requested` | enumerate declared binding manifests | `language-binding-inventory-known` | maintainer knows which language implementations exist | every discoverable manifest is represented once with language and source lineage | language-binding discovery evidence |
| `determine-active-language-obligations` | admitted binding facts and lifecycle policy | `language-obligation-determination-requested` | classify each binding as active or informational | `active-language-obligations-known` | maintainer knows which implementations are expected to prove conformance | every binding receives an explicit obligation disposition | language-obligation determination evidence |
| `verify-governed-placement` | corpus, expectation, implementation-claim, and governance-rule facts | `governed-placement-verification-requested` | evaluate placement and reference integrity | `governed-placement-conformance-known` | maintainer trusts that canonical and implementation authority remain separated | every governed document is correctly placed and paired or has a finding | governed-placement evidence |
| `admit-language-declaration` | binding, conformance-claim, and schema facts | `language-declaration-admission-requested` | validate the declared implementation identity and claim | `language-declaration-admission-known` | maintainer knows whether a language declaration is truthful enough to evaluate | every required declaration element has an explicit disposition | language-declaration evidence |

#### Kernel Implementation Admission

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `admit-kernel-specification` | kernel specification and schema facts | `kernel-specification-admission-requested` | validate the canonical specification | `kernel-specification-admission-known` | maintainer knows whether kernel meaning is structurally valid | every specification requirement is admitted or identified | kernel-specification admission evidence |
| `admit-schema-family` | schema documents and reference graph facts | `schema-family-admission-requested` | compile and resolve the schema family | `schema-family-admission-known` | maintainer can rely on the canonical contract family | every canonical schema and reference resolves under the declared dialect | schema-family admission evidence |
| `admit-execution-vector` | execution-vector and schema facts | `execution-vector-admission-requested` | validate the canonical execution circuit | `execution-vector-admission-known` | maintainer knows the execution law being implemented | every declared step and ordering constraint is admitted | execution-vector admission evidence |
| `determine-shape-conformance` | implementation claim and canonical semantic-object facts | `shape-conformance-evaluation-requested` | compare declared embodiments with required semantic objects | `shape-conformance-known` | maintainer sees every missing or mismatched embodiment | every canonical object has an explicit shape disposition | shape-conformance evidence |
| `determine-execution-conformance` | implementation claim and canonical step facts | `execution-conformance-evaluation-requested` | compare declared execution-step embodiments with the vector | `execution-conformance-known` | maintainer knows whether the implementation embodies the kernel circuit | every canonical execution step has an explicit disposition | execution-conformance evidence |
| `determine-authority-conformance` | implementation and canonical authority facts | `authority-conformance-evaluation-requested` | compare observed authority with required authority | `authority-conformance-known` | maintainer knows whether authority is honored and where it is not | every authority requirement has an explicit satisfied, unsatisfied, or unresolved disposition | authority-conformance evidence |
| `determine-behavioral-conformance` | shared fixture, expectation, implementation, and toolchain observation facts | `behavioral-conformance-evaluation-requested` | execute the canonical corpus through the real kernel | `behavioral-conformance-known` | maintainer knows whether claimed semantics actually run | every required fixture has attributable behavior evidence or an explicit observation gap | behavioral-conformance evidence |
| `determine-execution-closure` | ordered execution-observation facts and canonical vector | `execution-closure-evaluation-requested` | evaluate order, lineage, failure boundary, and terminal disposition | `execution-closure-known` | maintainer can trust the completeness of execution testimony | every observed execution is gap-free or has a precise closure finding | execution-closure evidence |
| `decide-implementation-admission` | the complete current obligation-evidence set | `implementation-admission-decision-requested` | derive admission without hiding failed or unobservable obligations | `implementation-admission-known` | maintainer knows whether the implementation is admitted and why | every required obligation participates exactly once in the verdict | implementation-admission decision evidence |

#### Conformance Evidence Publication

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `observe-language-behavior` | implementation, corpus, toolchain, and environment facts | `language-behavior-observation-requested` | invoke the real language suite and capture attributable results | `language-behavior-observation-known` | maintainer can distinguish implementation failure from environment absence | every targeted language produces evidence or an explicit `NOT_OBSERVABLE` reason | language-behavior observation evidence |
| `publish-implementation-evidence` | coherent admission evidence, clock, and provenance facts | `implementation-evidence-publication-requested` | construct and persist the versioned evidence artifact | `implementation-evidence-publication-known` | release consumer receives an inspectable current admission record | published evidence includes source, inputs, environment, dispositions, and digest | published implementation evidence |
| `derive-cross-language-equivalence` | current per-language behavioral evidence | `cross-language-equivalence-derivation-requested` | compare fixture dispositions across languages | `cross-language-equivalence-known` | release consumer knows where language embodiments agree or diverge | every shared fixture has an explicit per-language equivalence result | cross-language equivalence evidence |

#### Structural Model Projection

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `derive-canonical-type-graph` | canonical schema facts | `canonical-type-graph-derivation-requested` | resolve schemas into one target-neutral type graph | `canonical-type-graph-known` | projector authors work from one complete structural meaning | every reachable type and reference is represented or rejected before target policy is applied | canonical-type-graph evidence |
| `derive-target-projection-graph` | admitted canonical type graph and projection-profile facts | `target-projection-graph-derivation-requested` | apply target naming, reserved-word, type-mapping, and file-grouping policy | `target-projection-graph-known` | language maintainer can inspect every target decision before rendering | every canonical type has one attributable target-policy disposition | target-projection-graph evidence |
| `reproduce-target-structural-model` | admitted target projection graph | `target-structural-model-reproduction-requested` | render an in-memory target projection plan | `target-structural-model-plan-known` | language maintainer can regenerate the model deterministically without semantic drift | every target-projection node has an embodiment and identical input produces identical plan bytes | structural projection-plan evidence |
| `determine-projected-shape-equivalence` | projection plan and admitted implementation facts | `projected-shape-equivalence-evaluation-requested` | compare semantic member shape independently of file layout | `projected-shape-equivalence-known` | language maintainer sees exactly where generated and admitted structure differ | every canonical type has an explicit match or finding | projected-shape evidence |

#### Execution Vector Projection

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `derive-canonical-execution-graph` | execution-vector facts | `canonical-execution-graph-derivation-requested` | resolve canonical steps, ports, and failure paths into a target-neutral execution IR | `canonical-execution-graph-known` | projector authors share one execution meaning across languages | every vector step and dependency is represented before target policy is applied | canonical-execution-graph evidence |
| `derive-target-execution-graph` | admitted canonical execution graph and target-mechanic profile facts | `target-execution-graph-derivation-requested` | apply target mechanics without changing canonical execution meaning | `target-execution-graph-known` | language maintainer can inspect every target execution decision before rendering | every canonical execution node has one attributable target-policy disposition | target-execution-graph evidence |
| `reproduce-target-execution-vector` | admitted target execution graph | `target-execution-vector-reproduction-requested` | render an in-memory target execution plan | `target-execution-vector-plan-known` | language maintainer can regenerate the execution circuit deterministically | every target-execution node has an embodiment and identical input produces identical plan bytes | execution projection-plan evidence |
| `prove-projected-execution-behavior` | staged target plan, canonical fixtures, and toolchain facts | `projected-execution-proof-requested` | ask the target toolchain to compile and execute the candidate, then observe the corpus | `projected-execution-behavior-known` | language maintainer knows the projected circuit preserves kernel semantics | every fixture has equivalent admitted behavior or an explicit evidence gap | toolchain and projected-execution evidence |

#### Projected Implementation Promotion

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `determine-candidate-origin` | candidate file and projection-manifest facts | `candidate-origin-determination-requested` | derive source origin from attributable evidence | `candidate-origin-known` | maintainer knows what would be promoted | every candidate file has an explicit projected, hand-authored, mixed, or unknown origin | candidate-origin evidence |
| `stage-projected-candidate` | projection plan and output-isolation facts | `projected-candidate-staging-requested` | materialize into a unique isolated staging location | `projected-candidate-staged` | maintainer can inspect and test a candidate safely | no admitted implementation is modified during staging or proof | staging and isolation evidence |
| `preserve-admitted-projection-on-incomplete-regeneration` | admitted implementation, requested targets, and failed proof facts | `incomplete-regeneration-abandonment-requested` | abandon the staged candidate without publishing it | `admitted-projection-preserved` | maintainer can run projection fearlessly without losing known-good work | every previously admitted and untargeted artifact remains byte-for-byte unchanged | preservation evidence |
| `promote-proven-implementation` | conforming staged candidate and current-admission facts | `proven-implementation-promotion-requested` | atomically replace only the requested admitted target | `proven-implementation-promoted` | maintainer can adopt a proven generated implementation confidently | publication is all-or-nothing and the manifest describes exactly the promoted bytes | promotion evidence |

#### Consumer Capability Compilation

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `admit-consumer-source-facts` | workspace and referenced authority documents | `consumer-source-admission-requested` | load, validate, digest, and relate all declared sources once | `consumer-source-admission-known` | consumer author knows compilation uses the exact declared authority | every required source is admitted with provenance or explicitly rejected | consumer-source admission evidence |
| `compose-canonical-scenario-graph` | admitted capability, Gherkin-binding, and semantic-transition facts | `canonical-scenario-composition-requested` | construct the canonical capability/scenario graph | `canonical-scenario-graph-known` | consumer author sees one coherent behavioral capability | every scenario and transition is explicit, valid, and traceable to authority | scenario-graph evidence |
| `resolve-platform-responsibilities` | admitted scenario graph, mechanic profile, catalog, and target facts | `platform-responsibility-resolution-requested` | bind each required responsibility to an admitted target provider | `platform-responsibility-resolutions-known` | consumer author knows whether each target can realize the capability | every requirement has one resolution or a precise missing-capability finding | responsibility-resolution evidence |
| `construct-consumer-projection-plan` | admitted capability graph, provider resolutions, interface authority, and target facts | `consumer-projection-planning-requested` | ask target providers for a complete in-memory file plan | `consumer-projection-plan-known` | consumer author can preview a complete reproducible embodiment | every requested interface and runtime artifact is planned without touching admitted output | consumer projection-plan evidence |
| `prove-projected-sterility-before-publication` | complete projection plan and sterility policy | `prepublication-sterility-proof-requested` | detect unauthorized domain logic and hidden mechanics | `planned-projection-sterility-known` | consumer trusts that domain meaning stayed in authority | every planned executable file has an explicit sterility disposition | prepublication sterility evidence |
| `publish-projected-capability` | proven projection plan and current destination facts | `projected-capability-publication-requested` | atomically materialize requested targets and write the manifest last | `projected-capability-published` | consumer receives a complete executable surface without collateral loss | published bytes exactly match the proven plan and untargeted outputs remain unchanged | capability-publication evidence |

#### Consumer Assurance

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `determine-platform-mechanic-conformance` | language profile, platform catalog, provider, and toolchain facts | `platform-mechanic-conformance-evaluation-requested` | prove required mechanics through admitted providers | `platform-mechanic-conformance-known` | consumer knows which runtime can genuinely host the capability | every mandatory mechanic has current implementation and conformance evidence | mechanic-conformance evidence |
| `prove-mechanical-sterility` | projected artifact and sterility-rule facts | `mechanical-sterility-proof-requested` | inspect generated mechanics and executable seams | `mechanical-sterility-known` | consumer knows generated code has not acquired hidden domain meaning | every projected artifact is mechanical or has a precise violation | mechanical-sterility evidence |
| `prove-domain-isolation` | SDA repository and external consumer vocabulary facts | `domain-isolation-proof-requested` | detect consumer-domain leakage into platform tooling | `domain-isolation-known` | consumer trusts that SDA remains reusable and domain-neutral | no external domain term or rule is embedded in SDA mechanics | domain-isolation evidence |
| `prove-cross-target-projection-equivalence` | capability, fixtures, and target execution facts | `cross-target-equivalence-proof-requested` | compare admitted outcomes across projected runtimes | `cross-target-projection-equivalence-known` | consumer knows target choice does not change capability meaning | every fixture has an explicit equivalence disposition for every target | cross-target equivalence evidence |
| `prove-query-closure` | declared query catalog, fixtures, and observed query facts | `query-closure-proof-requested` | evaluate every implemented query against required assertions | `query-closure-known` | consumer knows the promised inspectable questions are actually answerable | every declared implemented query is observed or explicitly unproven | query-closure evidence |
| `prove-experience-closure` | promised experience, obligation conditions, and execution evidence | `experience-closure-proof-requested` | evaluate every condition and derive experience disposition | `experience-closure-known` | consumer knows whether the capability delivered its promised value | every promised condition is satisfied, unsatisfied, or not observable | experience-closure evidence |

#### Tooling Replacement Assurance

| ScenarioId | Input | EventId | Responsibility | OutcomeId | Experience | Obligation | Evidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `replace-proven-tooling-implementation` | candidate implementation, existing behavioral tests, supported interface facts, and replaced-file inventory | `tooling-implementation-replacement-requested` | install the candidate, run the existing gate, and delete every superseded file | `tooling-implementation-replaced` | maintainer can refactor directly without carrying a legacy architecture | the existing gate passes through the replacement and no superseded implementation file remains | test results, deletion diff, and clean source-control status |

These tables are navigability views, not a second authority. The generated form must expose the complete behavioral path (capability → scenario → input/event → responsibility → provider → outcome), the causal path (experience → obligation → conditions → evidence contract), the runtime proof path in reverse, and sideways lineage from an interface, test, or SourceFact to the semantic object it reaches or proves.

### Infrastructure guarantees are behavioral scenarios

Transactional publication, deterministic regeneration, and migration parity must appear in feature authority and conformance evidence. Representative scenarios are:

```gherkin
Scenario: Preserve admitted projections when regeneration cannot complete
  Given previously admitted projected implementations
  When a requested projection cannot be completely proven
  Then the previously admitted and untargeted implementations remain unchanged

Scenario: Reproduce a projection deterministically
  Given identical admitted authority and target profile facts
  When the target projection is generated twice
  Then both projection plans contain the same paths, bytes, and digests

Scenario: Replace a tooling implementation directly
  Given an existing behavioral gate and a typed replacement
  When supported entrypoints use the replacement and the gate passes
  Then every superseded implementation file is deleted in the same change
```

Their promised experiences are respectively: projection can be run fearlessly, generated output can be trusted as reproducible, and implementation structure can improve without carrying a parallel legacy architecture.

## Conformance tooling file-body transformation

The `tools/conformance` refactor was a body-system replacement, not a file-extension exercise. Before Phase 4, admission and reporting were assembled from evaluators that frequently reopened repository files or process-global observation artifacts:

```text
PRE-REFACTOR: tools/conformance/evaluates-admission.js

language binding discovery ------------------------------+
workspace/specification/schema/shape evaluators ---------+
execution/authority/behavior/closure evaluators ----------+--> admission object
implementation-origin adapter ----------------------------+        |
                                                                    v
observes-*.js -> spawn toolchains -> write global JSON       generate-conformance-report.js
                                                                    |
                                                                    +--> console + report file

Common body problems:

  SourceFacts are reopened inside evaluators
  observation freshness depends on a global file
  target commands and stdout parsers live in observers
  admission composition owns repository knowledge
  report construction, persistence, CLI, and exit behavior share a file
```

The target body assigns each responsibility once and passes one coherent evidence set through admission and publication:

```text
TARGET: admitted facts + scenario providers + explicit evidence

capabilities/sda-tooling/
|-- workspace-governance/
|-- kernel-implementation-admission/
`-- conformance-evidence-publication/
          |
          v
tools/src/capabilities/
|-- workspace-governance/
|   |-- discover-language-bindings/
|   |-- determine-active-language-obligations/
|   |-- verify-governed-placement/
|   `-- admit-language-declaration/
|-- kernel-implementation-admission/
|   |-- admit-kernel-specification/
|   |-- admit-schema-family/
|   |-- admit-execution-vector/
|   |-- determine-shape-conformance/
|   |-- determine-execution-conformance/
|   |-- determine-authority-conformance/
|   |-- determine-behavioral-conformance/
|   |-- determine-execution-closure/
|   `-- decide-implementation-admission/
`-- conformance-evidence-publication/
    |-- observe-language-behavior/
    |-- publish-implementation-evidence/
    `-- derive-cross-language-equivalence/
          |
          v
tools/src/conformance/
|-- model/
|   |-- conformance-evidence-set.ts
|   |-- implementation-admission.ts
|   `-- toolchain-observation.ts
|-- proof/
|   |-- execution-closure-mechanics.ts
|   `-- evidence-freshness.ts
`-- publication/
    `-- conformance-report-builder.ts
          |
          +--> tools/src/ports/conformance/
          |    |-- conformance-authority-repository.ts
          |    |-- schema-admission.ts
          |    |-- language-toolchain.ts
          |    `-- conformance-evidence-store.ts
          |
          +--> tools/src/adapters/conformance/
          |    |-- node-conformance-authority-repository.ts
          |    |-- ajv-schema-admission.ts
          |    |-- <language>-toolchain.ts
          |    `-- node-conformance-evidence-store.ts
          |
          `--> tools/src/interfaces/conformance/
               |-- observe.ts
               |-- admit.ts
               |-- report.ts
               `-- run-reference-gate.ts

tools/tests/conformance/          [existing behavioral tests, moved as needed]
```

Runtime composition is linear and explicit:

```text
Authority/implementation/environment SourceFacts
                       |
                       v
            bounded scenario providers
                       |
                       v
             admitted scenario evidence
                       |
                       v
             ConformanceEvidenceSet
                       |
                       v
       decide-implementation-admission
                       |
                       v
            ImplementationAdmission
                       |
                       v
       conformance-report-builder -> evidence store
```

Every current production file has a target owner:

```text
tools/conformance/discovers-language-bindings.js
  --> workspace-governance/discover-language-bindings
      + NodeLanguageBindingRepository

tools/conformance/evaluates-language-obligations.js
  --> workspace-governance/determine-active-language-obligations

tools/conformance/evaluates-workspace-placement.js
  --> workspace-governance/verify-governed-placement

tools/conformance/evaluates-language-declaration.js
  --> workspace-governance/admit-language-declaration

tools/conformance/evaluates-specification-conformance.js
  --> kernel-implementation-admission/admit-kernel-specification

tools/conformance/evaluates-canonical-authority.js
  --> kernel-implementation-admission/admit-schema-family
      + kernel-implementation-admission/admit-execution-vector

tools/conformance/evaluates-shape-conformance.js
  --> kernel-implementation-admission/determine-shape-conformance

tools/conformance/evaluates-execution-conformance.js
  --> kernel-implementation-admission/determine-execution-conformance

tools/conformance/evaluates-authority-conformance.js
tools/conformance/inspects-authority-source.js
  --> kernel-implementation-admission/determine-authority-conformance
      + conformance authority repository/source-inspection adapter

tools/conformance/observes-behavioral-conformance.js
tools/conformance/evaluates-behavioral-conformance.js
  --> conformance-evidence-publication/observe-language-behavior
      + LanguageToolchain adapters
      + kernel-implementation-admission/determine-behavioral-conformance

tools/conformance/observes-execution-closure.js
tools/conformance/validates-execution-closure.js
tools/conformance/evaluates-execution-closure.js
  --> LanguageToolchain adapters
      + conformance/proof/execution-closure-mechanics.ts
      + kernel-implementation-admission/determine-execution-closure

tools/conformance/evaluates-admission.js
  --> kernel-implementation-admission/decide-implementation-admission

tools/conformance/evaluates-cross-language-conformance.js
  --> conformance-evidence-publication/derive-cross-language-equivalence

tools/conformance/computes-admission-input-digest.js
  --> SourceFact digests + deterministic canonical JSON/hash primitives
      + conformance/proof/evidence-freshness.ts

tools/conformance/validates-schema-instance.js
  --> SchemaAdmission port + AJV adapter

tools/conformance/generate-conformance-report.js
  --> conformance-evidence-publication/publish-implementation-evidence
      + conformance-report-builder.ts + evidence store + report interface

tools/conformance/asserts-pinned-reference-observability.js
tools/conformance/runs-all-tests.js
  --> compiled reference-gate interfaces invoked by package.json and CI

tools/conformance/tests/**/*.test.js
tools/conformance/tests-execution-closure/**/*.test.js
  --> tools/tests/conformance/ with imports pointed at compiled TypeScript
```

No evaluator may read an observation artifact or repository path that was not admitted as a `SourceFact`. No observer may decide admission, and no report interface may recompute evidence. Tests may move mechanically to leave the old directory, but their behavioral assertions are retained rather than rewritten. When the targeted conformance suites and `npm run test:all` pass through the TypeScript entrypoints, delete the corresponding JavaScript files immediately. Phase 4 ends with no `tools/conformance/` directory.

## Projection-specific redesign

Projection is the largest tooling area and the clearest place to separate shared responsibility from target policy.

The final implementation is strict TypeScript. Migrate the structural projectors, execution-vector projectors, projected-shape comparers, conformance observers, projection-plan construction, and transactional publication logic into `tools/src/projection/`. This is a direct replacement: once a TypeScript slice passes the existing behavioral gate, update its supported imports/commands and delete the superseded JavaScript files in the same change. Do not create a compatibility-wrapper stage or wait for a later breaking release. Source control is the rollback mechanism.

### Projection tooling file-body transformation

The refactor changes the **body system** of `tools/projection`, not merely its file extensions. Today, a projection file commonly owns several architectural roles at once:

```text
CURRENT: tools/projection/projects-<language>-structural-model.js

+------------------------------------------------------------------+
| CommonJS entrypoint / require.main                               |
| process arguments, console output, exit behavior                 |
+------------------------------------------------------------------+
| repository constants and path resolution                         |
| fs reads of schemas and projection profiles                      |
+------------------------------------------------------------------+
| JSON Schema traversal and reference resolution                   |
| nullable/union/property detection                                |
+------------------------------------------------------------------+
| target type mapping and naming                                   |
| target source rendering                                          |
+------------------------------------------------------------------+
| destination cleanup and direct fs writes                         |
| manifest/provenance side effects                                 |
+------------------------------------------------------------------+

Related files repeat the same shape around different responsibilities:

  projects-*-execution-vector.js    = load + render + write + CLI
  compares-*-projected-shape.js     = read + parse + compare + print
  observes-*-projection.js          = project + spawn + observe + write
  evaluates-*-projection.js         = reopen global evidence + decide
  promotes-structural-implementation.js
                                     = backup + project + prove + restore/promote
```

Those bodies are decomposed by semantic and mechanical ownership:

```text
TARGET: scenario authority + strict TypeScript providers + thin adapters

capabilities/sda-tooling/
|-- structural-model-projection/
|   `-- capability.json
|-- execution-vector-projection/
|   `-- capability.json
`-- projected-implementation-promotion/
    `-- capability.json
          |
          | declares experience, obligation, condition, responsibility
          v
tools/src/capabilities/
|-- structural-model-projection/scenarios/
|   |-- derive-canonical-type-graph/
|   |-- derive-target-projection-graph/
|   |-- reproduce-target-structural-model/
|   `-- determine-projected-shape-equivalence/
|-- execution-vector-projection/scenarios/
|   |-- derive-canonical-execution-graph/
|   |-- derive-target-execution-graph/
|   |-- reproduce-target-execution-vector/
|   `-- prove-projected-execution-behavior/
`-- projected-implementation-promotion/scenarios/
    |-- stage-projected-candidate/
    |-- preserve-admitted-projection-on-failure/
    `-- promote-proven-implementation/
          |
          | responsibilityId resolves a provider
          v
tools/src/projection/
|-- model/
|   |-- canonical-type-graph.ts
|   |-- canonical-execution-graph.ts
|   |-- target-projection-graph.ts
|   |-- target-execution-graph.ts
|   |-- projection-profile.ts
|   |-- projection-plan.ts
|   `-- projection-evidence.ts
|-- ir/
|   |-- json-schema-type-graph-builder.ts
|   |-- execution-vector-graph-builder.ts
|   |-- target-projection-graph-builder.ts
|   `-- target-execution-graph-builder.ts
|-- providers/
|   |-- csharp/
|   |   |-- structural-projection-provider.ts
|   |   `-- execution-vector-projection-provider.ts
|   |-- go/       (same two provider roles)
|   |-- java/     (same two provider roles)
|   |-- node/     (same two provider roles)
|   `-- python/   (same two provider roles)
|-- proof/
|   |-- csharp-projected-shape-observer.ts
|   |-- go-projected-shape-observer.ts
|   |-- java-projected-shape-observer.ts
|   |-- node-projected-shape-observer.ts
|   |-- python-projected-shape-observer.ts
|   |-- projection-conformance-evaluator.ts
|   `-- execution-projection-conformance-evaluator.ts
`-- publication/
    |-- output-isolation-validator.ts
    |-- projection-manifest-builder.ts
    |-- staged-projection-writer.ts
    `-- transactional-projection-materializer.ts
          |
          | uses projection ports
          v
tools/src/ports/projection/
|-- projection-source-repository.ts
|-- target-toolchain.ts
`-- projection-artifact-store.ts
          |
          | implemented by Node infrastructure adapters
          v
tools/src/adapters/projection/
|-- node-projection-source-repository.ts
|-- node-target-toolchain.ts
`-- node-projection-artifact-store.ts
```

One current structural projector therefore becomes a composition, not one renamed class:

```text
BEFORE

tools/projection/projects-csharp-structural-model.js
    [CLI + schema loading + graph derivation + C# rendering + file writes]

CUTOVER IN THE SAME CHANGE

supported CLI/import
                 |
                 v
Structural Model Projection scenario via ToolCapabilityHost
                 |
                 +--> JsonSchemaTypeGraphBuilder
                 |
                 +--> TargetProjectionGraphBuilder
                 |       [applies ProjectionProfile]
                 |
                 +--> CSharpStructuralProjectionProvider
                 |       [renders only]
                 |
                 +--> StagedProjectionWriter
                 |
                 +--> TargetToolchain
                 |       [compiles candidate and returns evidence]
                 |
                 +--> ProjectedShapeObserver
                 |
                 `--> TransactionalProjectionMaterializer
                 |
                 v
existing behavioral and projection tests
                 |
                 +--> fail: fix the TypeScript implementation from the signal
                 |
                 `--> pass: delete the superseded JavaScript file

END STATE

tools/projection/projects-csharp-structural-model.js  [removed]
tools/cli/sda project structure --target=csharp      [supported interface]
```

The mapping from every current file family is explicit:

```text
tools/projection/walks-canonical-schemas.js
  --> tools/src/projection/ir/json-schema-type-graph-builder.ts

target naming/type/file rules embedded in projects-*.js
  --> admitted ProjectionProfile facts
      + tools/src/projection/ir/target-projection-graph-builder.ts

tools/projection/describes-execution-vector.js
  --> canonical fields in kernel/contracts/execution/scenario-kernel-execution-vector.json
      + tools/src/projection/ir/execution-graph-builder.ts

tools/projection/projects-*-structural-model.js
  --> tools/src/projection/providers/<target>/structural-projection-provider.ts

tools/projection/projects-*-execution-vector.js
  --> tools/src/projection/providers/<target>/execution-projection-provider.ts

tools/projection/compares-projected-shape.js          (legacy C#)
tools/projection/compares-*-projected-shape.js        (Go/Java/Node/Python)
  --> tools/src/projection/proof/<target>-projected-shape-observer.ts

tools/projection/observes-projection-conformance.js
tools/projection/observes-execution-vector-projection.js
  --> projection capability scenarios + proof observers + TargetToolchain port

tools/projection/evaluates-projection-conformance.js
tools/projection/evaluates-execution-vector-projection.js
  --> typed obligation evaluators consuming explicit ProjectionEvidence

tools/projection/validates-output-isolation.js
  --> tools/src/projection/proof/output-isolation.ts

tools/projection/promotes-structural-implementation.js
  --> promotion scenarios + tools/src/adapters/projection/transactional-projection-materializer.ts

tools/projection/determines-implementation-origin.js
  --> typed candidate-origin evidence provider

tools/projection/tests/projection-conformance.test.js
tools/projection/tests-execution-vector/execution-vector-projection.test.js
  --> existing executable behavioral specification for the replacement
      --> strict TypeScript capability tests; old JavaScript test files deleted in the cutover
```

No final TypeScript provider may read `process.argv`, print to `console`, call `process.exit`, depend on `REPO_ROOT`, or write directly to the admitted destination. Those mechanics belong to interfaces and injected adapters. Do not preserve an old file merely to delegate to the replacement; supported entrypoints point directly to the new implementation.

### Build one canonical intermediate representation

Parse JSON Schema once into a target-neutral `CanonicalTypeGraph` containing:

- objects, enums, arrays, primitives, references, and nullability;
- required/optional/constant fields;
- stable source pointers;
- a complete, resolved dependency graph.

`CanonicalTypeGraph` contains no target name, reserved-word escape, target type mapping, namespace/package decision, or file grouping. A `TargetProjectionGraphBuilder` applies one admitted `ProjectionProfile` to the canonical graph and produces a `TargetProjectionGraph` that records those decisions and their lineage. Reject unresolved references before applying a profile; reject incomplete profile decisions before invoking any target renderer. The current missing `promised-experience` mapping should therefore become a fast target-graph completeness disposition naming every affected profile, not an exception halfway through C# emission.

The structural body flow is explicit:

```text
Schema SourceFacts
       |
       v
JsonSchemaTypeGraphBuilder
       |
       v
CanonicalTypeGraph                  [target-neutral semantic meaning]
       |
       +<---------------- ProjectionProfile SourceFact
       |
       v
TargetProjectionGraphBuilder
       |
       v
TargetProjectionGraph               [target decisions + decision lineage]
       |
       v
StructuralProjectionProvider        [render only]
       |
       v
ProjectionPlan -> isolated staging
                         |
                         v
                  TargetToolchain    [compile/execute]
                         |
                         v
                  ToolchainEvidence
                         |
                         v
                  Shape/Behavior Observer
                         |
                         v
                  ProjectionEvidence -> obligation disposition
```

The execution-vector path follows the same boundary: `CanonicalExecutionGraph` remains target-neutral, a target-mechanic profile produces `TargetExecutionGraph`, a renderer produces a plan, and a `TargetToolchain` produces the compile/execute evidence consumed by observers.

### Make languages providers

Each target implements the same boundaries:

```typescript
interface TargetProjectionGraphBuilder {
  apply(graph: CanonicalTypeGraph, profile: ProjectionProfile): TargetProjectionGraph;
}

interface StructuralProjectionProvider {
  readonly target: ProjectionTarget;
  render(graph: TargetProjectionGraph): ProjectionPlan;
}

interface TargetToolchain {
  compile(candidate: StagedProjection): Promise<ToolchainEvidence>;
  execute(candidate: StagedProjection, fixtures: SourceFact<unknown>): Promise<ToolchainEvidence>;
}

interface ProjectedShapeObserver {
  observe(
    candidate: StagedProjection,
    toolchainEvidence: ToolchainEvidence,
    admittedImplementation: SourceFact<unknown>,
  ): ShapeEvidence;
}
```

Projection profiles own target naming, reserved-word policy, target type mappings, namespace/package decisions, and file grouping. Render providers own only serialization into target syntax and idiomatic source form from an already decided target graph. They do not own schema traversal, profile policy, workspace paths, compiler invocation, publication, or admission semantics.

**Renderers render; toolchains prove.** Compiler and runtime invocation live exclusively behind the `TargetToolchain` port. Toolchains emit attributable compile/execute evidence; observers interpret that evidence and the staged candidate; obligation evaluators derive dispositions. A renderer cannot call a compiler, and a toolchain cannot decide semantic conformance.

### Govern projection mismatches as scenario evidence

Projection mismatches become inputs to the same scenario model used for future regressions. The former Python gap demonstrates the closure path:

| Field | Governed value |
| --- | --- |
| `ScenarioId` | `determine-projected-shape-equivalence` |
| `Input` | canonical type graph, Python projection profile, projection plan, and admitted Python implementation facts |
| `EventId` | `projected-shape-equivalence-evaluation-requested` |
| `OutcomeId` | `projected-shape-equivalence-known` |
| `Disposition` | `SATISFIED` |
| `Evidence` | projected-shape evidence with 28 explicit `MATCH` findings |

The historical evidence named all nine missing identities. The corrected candidate changed the disposition only by producing comparison evidence in which every canonical type has an explicit match; no prose exception, skipped target, or updated golden file closed the obligation.

### Plan first, publish last

All projectors return an in-memory `ProjectionPlan` containing relative paths, bytes, digests, and provenance. The scenario application service and transactional materializer then:

1. writes to a unique staging directory;
2. validates output isolation;
3. invokes the `TargetToolchain` and then the relevant observers against the staged candidate;
4. requires admitted `ToolchainEvidence` and projection evidence before publication;
5. writes the manifest last;
6. atomically replaces only the requested target set;
7. preserves every previously admitted artifact on any failure.

Partial `--targets` execution must never delete untargeted outputs.

## Consumer compiler decomposition

Replace the single `projectConsumerCapability` body with explicit scenarios and evidence handoffs:

1. **Admit consumer source facts** — all referenced authorities exist, validate, and carry digests.
2. **Compose canonical scenario graph** — Gherkin bindings, capability authority, and semantic transitions produce an admitted semantic graph.
3. **Resolve platform responsibilities** — every required mechanic has an admitted provider for every requested target.
4. **Construct consumer projection plan** — target providers return files without touching the destination.
5. **Prove projected sterility** — the complete plan contains no unauthorized domain implementation or hidden mechanics.
6. **Publish projected capability** — an atomic materializer writes the plan and manifest.
7. **Observe consumer closure** — executable fixtures prove outcome obligations and experiences.

Authority loading should produce one immutable `ConsumerWorkspaceFacts` input. Downstream scenarios must not reopen global files or rediscover repository paths.

### Consumer-projection tooling file-body transformation

The current `projects-consumer-capability.js` body is the central coupling point:

```text
CURRENT: tools/consumer-projection/projects-consumer-capability.js

+------------------------------------------------------------------+
| CLI arguments, console output, process exit                       |
+------------------------------------------------------------------+
| workspace paths, JSON reads, schema validation, authority loading |
+------------------------------------------------------------------+
| Gherkin scenario projection + semantic transition composition     |
+------------------------------------------------------------------+
| mechanic discovery and platform-provider resolution               |
+------------------------------------------------------------------+
| Node/C#/Python rendering + queries + expected telemetry           |
+------------------------------------------------------------------+
| sterility checks + origin observation                             |
+------------------------------------------------------------------+
| staging, cleanup, manifest construction, publication              |
+------------------------------------------------------------------+

Sibling observes-*.js files reopen the projection, spawn runtimes,
interpret results, write evidence, print status, and set exit codes.
```

The target body separates consumer compilation from consumer assurance while reusing projection publication and toolchain boundaries:

```text
TARGET: ConsumerWorkspaceFacts -> ProjectionPlan -> Evidence -> Publish

capabilities/sda-tooling/
|-- consumer-capability-compilation/
`-- consumer-assurance/
          |
          v
tools/src/capabilities/
|-- consumer-capability-compilation/
|   |-- admit-consumer-source-facts/
|   |-- compose-canonical-scenario-graph/
|   |-- resolve-platform-responsibilities/
|   |-- construct-consumer-projection-plan/
|   |-- prove-projected-sterility-before-publication/
|   `-- publish-projected-capability/
`-- consumer-assurance/
    |-- determine-platform-mechanic-conformance/
    |-- prove-mechanical-sterility/
    |-- prove-domain-isolation/
    |-- prove-cross-target-projection-equivalence/
    |-- prove-query-closure/
    `-- prove-experience-closure/
          |
          v
tools/src/consumer-projection/
|-- model/
|   |-- consumer-workspace-facts.ts
|   |-- canonical-consumer-capability.ts
|   |-- platform-mechanic-conformance.ts
|   |-- platform-responsibility-resolution.ts
|   `-- consumer-projection-plan.ts
|-- authority/
|   |-- gherkin-scenario-graph-builder.ts
|   |-- semantic-transition-graph-builder.ts
|   |-- consumer-capability-composer.ts
|   `-- platform-responsibility-resolver.ts
|-- providers/
|   |-- consumer-application-provider.ts
|   |-- common/
|   |   |-- consumer-query-projector.ts
|   |   `-- expected-telemetry-projector.ts
|   |-- node/consumer-application-provider.ts
|   |-- csharp/consumer-application-provider.ts
|   `-- python/consumer-application-provider.ts
|-- proof/
|   |-- mechanic-conformance-observer.ts
|   |-- projection-equivalence-observer.ts
|   |-- query-closure-observer.ts
|   |-- experience-closure-observer.ts
|   |-- mechanical-sterility-evaluator.ts
|   |-- domain-isolation-evaluator.ts
|   `-- assertion-evaluator.ts
`-- application/
    |-- consumer-capability-compiler.ts
    |-- consumer-projection-plan-builder.ts
    `-- consumer-assurance-service.ts
          |
          +--> tools/src/ports/consumer-projection/
          |    |-- consumer-assurance-evidence-store.ts
          |    |-- consumer-projection-artifact-store.ts
          |    |-- consumer-runtime-toolchain.ts
          |    |-- consumer-workspace-repository.ts
          |    |-- domain-isolation-repository.ts
          |    |-- gherkin-parser.ts
          |    `-- platform-capability-repository.ts
          |
          +--> tools/src/adapters/consumer-projection/
          |    |-- annotated-gherkin-parser.ts
          |    |-- consumer-platform-input-digest.ts
          |    |-- node-consumer-assurance-evidence-store.ts
          |    |-- node-consumer-assurance-repository.ts
          |    |-- node-consumer-platform-toolchains.ts
          |    |-- node-platform-capability-repository.ts
          |    |-- node-consumer-projection-artifact-store.ts
          |    |-- node-consumer-runtime-toolchain.ts
          |    |-- node-consumer-workspace-repository.ts
          |    `-- node-domain-isolation-repository.ts
          |
          +--> existing transactional projection materializer
          |
          `--> tools/src/interfaces/consumer-projection/
               |-- project.ts
               |-- assure.ts
               `-- observe-platform.ts

tools/tests/consumer-projection/   [retained behavioral tests]
```

The file-body execution path becomes:

```text
workspace path supplied at interface
              |
              v
ConsumerWorkspaceRepository -> ConsumerWorkspaceFacts
              |
              v
admit sources -> compose graph -> resolve responsibilities
              |
              v
target application providers -> ConsumerProjectionPlan
              |
              v
sterility proof -> isolated stage -> TargetToolchain/observers
              |
              v
admitted assurance evidence
              |
              v
transactional materializer -> requested targets + manifest
```

Every current production file has a target owner:

```text
tools/consumer-projection/parses-annotated-gherkin.js
tools/consumer-projection/projects-scenarios-from-gherkin.js
  --> GherkinParser port/adapter
      + authority/gherkin-scenario-graph-builder.ts
      + admit-consumer-source-facts/compose-canonical-scenario-graph

tools/consumer-projection/projects-transitions-from-semantic-graph.js
tools/consumer-projection/composes-capability.js
  --> authority/semantic-transition-graph-builder.ts
      + authority/consumer-capability-composer.ts
      + compose-canonical-scenario-graph

tools/consumer-projection/resolves-platform-mechanics.js
tools/consumer-projection/observes-language-mechanic-profiles.js
  --> resolve-platform-responsibilities
      + determine-platform-mechanic-conformance
      + platform capability repository

tools/consumer-projection/projects-consumer-query.js
tools/consumer-projection/projects-expected-telemetry.js
  --> providers/common/consumer-query-projector.ts
      + providers/common/expected-telemetry-projector.ts

tools/consumer-projection/projects-node-consumer-application.js
  --> providers/node/consumer-application-provider.ts

tools/consumer-projection/projects-csharp-consumer-application.js
  --> providers/csharp/consumer-application-provider.ts

tools/consumer-projection/projects-python-consumer-application.js
  --> providers/python/consumer-application-provider.ts

tools/consumer-projection/projects-consumer-capability.js
  --> six consumer-capability-compilation scenarios
      + application/consumer-capability-compiler.ts
      + workspace/artifact adapters
      + transactional projection materializer
      + project interface

tools/consumer-projection/validates-projected-mechanical-sterility.js
  --> prove-projected-sterility-before-publication
      + prove-mechanical-sterility
      + proof/mechanical-sterility-evaluator.ts

tools/consumer-projection/validates-no-domain-leakage.js
  --> consumer-assurance/prove-domain-isolation
      + proof/domain-isolation-evaluator.ts

tools/consumer-projection/observes-consumer-platform-conformance.js
  --> determine-platform-mechanic-conformance
      + TargetToolchain adapters

tools/consumer-projection/observes-consumer-projection-equivalence.js
  --> prove-cross-target-projection-equivalence
      + proof/projection-equivalence-observer.ts

tools/consumer-projection/observes-consumer-query-catalog.js
  --> prove-query-closure
      + proof/query-closure-observer.ts

tools/consumer-projection/observes-consumer-experience-closure.js
  --> prove-experience-closure
      + proof/experience-closure-observer.ts

tools/consumer-projection/computes-consumer-platform-input-digest.js
  --> ConsumerWorkspaceFacts digests
      + existing canonical JSON/hash primitives
      + explicit evidence-freshness evaluator

tools/consumer-projection/tests/**/*.test.js
  --> tools/tests/consumer-projection/ with imports pointed at compiled TypeScript
```

Target providers return plan entries only; they do not read the workspace, invoke runtimes, or publish files. Assurance observers consume the proven staged plan and explicit toolchain evidence; they do not silently regenerate it. The consumer-projection tests remain the executable specification under `tools/tests/consumer-projection/`, now importing the compiled TypeScript implementation. The corresponding JavaScript files have been deleted, and Phase 6 has ended with no `tools/consumer-projection/` directory.

### Gherkin profile evolution

Keep SDA's bounded scenario semantics even if the parser becomes standards-complete:

- one or more `Given`/`And` steps compose one admitted Input;
- exactly one `When` identifies one bounded Event responsibility;
- one or more `Then`/`And`/`But` steps compose observable conditions for one Outcome obligation;
- multiple `When` steps are rejected rather than silently merged;
- semantic IDs continue to come from explicit tags or authority, never inferred from prose;
- experience actor and promise remain explicit authority, not generated from the `Then` text.

When this richer profile is implemented, replace the handwritten line parser with the official Gherkin AST parser and apply SDA restrictions as a validation profile over that AST. Do not adopt the full Cucumber runtime merely to parse documents.

## Direct replacement strategy

Use one rule for every tooling slice:

```text
implement TypeScript replacement
        -> point supported imports/commands at it
        -> run the existing tests
             -> failure: fix what the test signal identifies
             -> success: delete every superseded source and test file
```

Do not spend a migration slice preserving comments, building forwarding wrappers, maintaining dual implementations, or designing a future retirement ceremony. Tests are the executable documentation of required behavior; Git history preserves the removed implementation when investigation is needed. Add or change a test only when a required behavior is genuinely unobserved or intentionally changed.

### Phase 0 — Restore a trustworthy baseline

Deliver:

- register `promised-experience` in every structural projection profile and restore green structural projection;
- make all projection and observation writes staged and non-destructive;
- add `npm run test:all` covering kernel, structural projection, execution projection, execution closure, consumer projection, and native suites;
- make unavailable toolchains produce explicit `NOT_OBSERVABLE` evidence without modifying admitted artifacts;
- capture deterministic output digests for every current tool entrypoint;
- run the reference workflow in pinned CI with the JDK present.

Exit criteria:

- the reference run is green with no required skip;
- `git status --short` remains empty after success and injected failure;
- two clean runs produce identical normalized evidence and projected-source digests;
- no target's output is removed when another target is unavailable.

### Phase 1 — Ratify the semantic contract

Deliver:

- ADR: capability/scenario/responsibility/obligation/evidence/experience semantics;
- side-by-side v2 schemas for capability, scenario event, outcome obligation, evidence, and experience;
- v1-to-v2 adapter with explicit defaults marked as legacy-derived, never silently inferred;
- provider-binding and observation-binding authority schemas outside the capability object;
- tooling capability definitions for every scenario in the bootstrap catalog above;
- generated scenario-catalog documentation with explicit `ScenarioId`, `Input`, `EventId`, `Responsibility`, `OutcomeId`, `Experience`, `Obligation`, and `Evidence`, plus provider, interface, test, and `SourceFact` lineage;
- schema fixtures proving invalid cases: missing responsibility, missing obligation, missing experience, unbound observable condition, provider leakage into capability authority.

Exit criteria:

- every v2 scenario answers the five questions: admitted information, event, responsibility, observable obligation, consumer experience;
- every observable condition has an evidence contract and observation binding;
- no capability authority contains implementation references;
- generated catalog scenario counts and semantic identities match admitted authority exactly;
- v1 artifacts still validate and project unchanged through the compatibility path.

### Phase 2 — Establish the TypeScript seam

Deliver:

- root-pinned `typescript` and `@types/node` versions;
- `tools/tsconfig.json` with strict checking and a separate untracked output directory;
- initial JavaScript inclusion through `allowJs`; enable `checkJs` per migrated boundary before enabling it globally;
- a stable local package/API for the Node Scenario Kernel;
- ports for authority reads, filesystem plans, subprocess execution, schema validation, clock, and artifact publication;
- supported CommonJS commands and programmatic imports pointed directly at the new TypeScript implementation while unmigrated areas continue to run as JavaScript;
- dependency tests preventing capability modules from importing Node infrastructure;
- static and behavioral conformance fixtures for `TCH001` through `TCH008`.

Preserve CommonJS behavior during the semantic migration. An ESM conversion is a separate decision and should not be combined with the responsibility refactor.

Exit criteria:

- TypeScript compiles with `strict`, `noImplicitReturns`, and no unchecked `any` across the new seam;
- the old CLI contract and programmatic exports remain compatible;
- a scenario can run with in-memory ports and no real filesystem or subprocess;
- undeclared transitions, missing providers, and provider failures remain explicit evidence and are never repaired by host logic.

### Phase 3 — Prove one vertical slice

Migrate **Determine Authority Conformance** first.

Why this slice:

- it is the example that motivated the semantic model;
- its input, responsibility, obligation, evidence, and experience are easy to state;
- the current evaluator is bounded and structured;
- it exercises schema validation, authority loading, source inspection, findings, and admission composition without destructive projection writes.

Implementation sequence:

1. Characterize the current `evaluateAuthorityConformance` result for conforming, missing-manifest, missing-assertion, unexpected-assertion, invalid-schema, and source-inspection failure cases.
2. Define the v2 scenario authority and evidence schema.
3. Extract authority and implementation inputs into immutable `SourceFact` values.
4. Implement `AuthorityConformanceProvider` against authority-repository and source-inspection ports.
5. Implement the obligation evaluator that requires an explicit disposition for every canonical assertion.
6. Execute it through the Node Scenario Kernel and Tool Capability Host.
7. Point `evaluateAdmission` and supported entrypoints directly at the new provider.
8. Run the existing characterization and repository gates.
9. Delete the replaced JavaScript implementation and any temporary comparison fixture in the same change.

Exit criteria:

- the replacement satisfies every existing characterization fixture;
- the scenario emits admitted evidence for all three closure dispositions;
- the capability promise is traceable to concrete condition evidence;
- no existing command or report changes unintentionally.

### Phase 4 — Migrate conformance and evidence publication (complete 2026-08-10)

Delivered the conformance scenario providers, `ConformanceEvidenceSet`, toolchain and authority ports/adapters, report builder, evidence store, and compiled interfaces described in the conformance file-body map. The scenarios were moved in dependency order:

1. Workspace Governance and language discovery.
2. Canonical specification/schema/execution-vector admission.
3. Shape and execution embodiment conformance.
4. Behavioral observation and execution closure.
5. Admission decision.
6. Report and cross-language evidence publication.

For each bounded group, the targeted tests and package scripts were pointed directly at compiled TypeScript interfaces before the replaced JavaScript files were deleted in the same change. Global observation-file reads were replaced with explicit observation facts. Artifact publication is now an output adapter after scenario closure, not an implicit prerequisite discovered by an evaluator.

Exit criteria:

- every admission row points to a scenario obligation and evidence reference;
- report generation consumes one coherent `ConformanceEvidenceSet` input;
- timestamps and environment metadata are injected, not read globally;
- `test:kernel`, the targeted conformance scripts, report generation, execution-closure proof, and `test:all` invoke compiled TypeScript interfaces directly;
- existing behavioral assertions live under `tools/tests/conformance/` without a parallel legacy test suite;
- `tools/conformance/` no longer exists: every production and test file has been replaced or mechanically moved and its superseded path deleted.

### Phase 5 — Refactor structural and execution projection

Deliver target-neutral canonical type/execution IRs, profile-derived target projection graphs, renderer registries, projection plans, target toolchains, transactional publication, and per-target proof adapters as strict TypeScript modules under `tools/src/projection/`. This phase explicitly migrates all production projection responsibilities from JavaScript to TypeScript:

- canonical schema and execution-vector IR construction;
- projection-profile admission and `TargetProjectionGraph`/`TargetExecutionGraph` construction;
- C#, Go, Java, Node, and Python structural projection providers;
- C#, Go, Java, Node, and Python execution-vector projection providers;
- compiler and runtime invocation through `TargetToolchain` adapters, never renderers;
- projected-shape comparison providers;
- structural and execution projection observers and evaluators;
- output-isolation validation, projection-plan construction, manifests, staging, and transactional publication.

Migrate one target at a time, starting with Node, then C#, Java, Python, and Go. For each target, point the existing tests and supported entrypoints at the TypeScript implementation, make the gate green, and delete that target's superseded JavaScript files immediately.

The deletion condition is intentionally simple: the generated file set, normalized contents, compiler result, shape evidence, and existing repository gate pass through the replacement. Once they pass, delete the old projector in that same change. If a later failure appears, use the failing test and Git history to recover the missing behavior rather than restoring a parallel implementation.

Exit criteria:

- adding a referenced schema type requires a profile decision but no traversal-code edit in five projectors;
- all references resolve before any file is written;
- every target passes deterministic regeneration and output-isolation failure injection;
- the preservation-on-failure and deterministic-regeneration scenarios close with admitted evidence for every target;
- the admitted Python `NOT_SATISFIED` projected-shape evidence is replaced by `SATISFIED` evidence with an explicit match for all nine formerly missing types;
- every production module under the projection capability compiles with the strict TypeScript gate and no unchecked `any`;
- `tools/projection/` no longer exists: all superseded production and test files in that directory have been deleted, and supported interfaces point directly to `tools/src/projection/`.

### Phase 6 — Refactor consumer compilation and assurance

Deliver `ConsumerWorkspaceFacts`, the canonical consumer capability model, platform-responsibility resolution, target application providers, assurance observers/evaluators, compiler application service, ports/adapters, and direct interfaces described in the consumer-projection file-body map. Move the compiler through the six Consumer Capability Compilation scenarios and the proof surface through the six Consumer Assurance scenarios.

Point `project:consumer-capability`, `test:consumer-projection`, and their programmatic imports directly at the compiled TypeScript interfaces. Keep the current Gherkin behavior unchanged during this replacement; consider the richer official-parser profile only after the existing consumer gate is green and `tools/consumer-projection/` has been deleted.

Exit criteria:

- compilation is a pure `ConsumerWorkspaceFacts -> ProjectionPlan` operation before publication;
- the existing Node, C#, and Python projection assertions pass through the replacement providers;
- partial target runs preserve untargeted targets;
- scenario obligation and experience closure are proven per fixture, not inferred from successful JSON production;
- consumer assurance reports reference capability, scenario, obligation, condition, evidence, and provider identities;
- target providers only construct plan entries; filesystem access, runtime invocation, and publication occur behind ports/adapters;
- existing behavioral assertions live under `tools/tests/consumer-projection/` without a parallel legacy test suite;
- `tools/consumer-projection/` no longer exists: every production and test file has been replaced or mechanically moved and its superseded path deleted.

### Phase 7 — Enforce the final structure

Deliver:

- one supported `sda` tooling CLI with subcommands mapped to capability interfaces;
- generated documentation/catalog views from tooling capability authority;
- architecture checks that reject unowned production modules;
- an architecture check that rejects reintroduction of forwarding wrappers or superseded implementation trees;
- direct supported imports and commands for every migrated TypeScript capability.

Every production tooling module must then have exactly one primary role:

- scenario definition;
- responsibility provider;
- obligation/experience evaluator;
- semantic value/evidence type;
- port;
- adapter;
- deterministic primitive;
- capability host;
- interface/CLI.

“Utility,” “helper,” and “common” are not ownership categories. Architecture conformance must reject a module claiming `deterministic primitive` when it imports an I/O boundary, reads ambient state, or makes a semantic or target-policy decision.

## Verification strategy

### Existing tests are the migration specification

Run the targeted existing suite before the change, point it at the TypeScript replacement, and run it again with `npm run test:all`. Do not create comment inventories, forwarding files, or speculative parity machinery. When a required observable is missing from the existing suite, add the smallest failing test that states it; otherwise, the current tests are the documentation and deletion gate. Normalize only known volatile evidence such as timestamps and absolute local paths—never semantic differences.

### Test layers

| Layer | Proves |
| --- | --- |
| Semantic schema tests | capability/scenario authority carries all required meaning and rejects provider leakage |
| Responsibility unit tests | one provider transforms admitted input into contract-shaped evidence |
| Obligation tests | every observable condition receives an explicit disposition |
| Scenario tests | input admission, provider execution, outcome admission, disposition, and experience closure work together |
| Adapter tests | filesystem, process, AJV, clock, and artifact behavior honor their ports |
| Supported interface tests | commands and programmatic imports reach the TypeScript implementation with required observable behavior |
| Projection golden tests | file set and normalized content remain deterministic per target |
| Failure-injection tests | missing toolchain, busy files, invalid authority, and partial targets never corrupt admitted output |
| Architecture tests | dependency direction, module ownership, and `ToolCapabilityHost` conformance laws remain enforced |
| End-to-end capability tests | a maintainer's or consumer's promised experience is observably true |

### Pull-request gate

Each replacement change should contain one scenario or provider family and must satisfy only this cutover gate:

1. implement the typed replacement and point supported imports/commands at it;
2. run the targeted existing suite and `npm run test:all`;
3. delete every superseded implementation, test file, and temporary comparison artifact in the same change;
4. confirm the remaining diff and worktree contain only the intended new architecture and generated outputs.

Do not postpone deletion to a cleanup PR. Avoid a repository-wide rename; make bounded replacements whose failures identify the next concrete correction.

## Risks and controls

| Risk | Control |
| --- | --- |
| Turning every noun into a class | enforce the type/class rule; review class invariants and dependencies |
| Building a second execution framework | route atomic scenarios through the packaged Node Scenario Kernel and enforce `TCH001`–`TCH008` with static and behavioral proof |
| Polluting capability authority with implementation | separate responsibility, execution authority, provider binding, and observation binding schemas |
| Big-bang TypeScript conversion | bounded target/scenario replacements; unmigrated JavaScript may coexist, but replaced JavaScript is deleted immediately |
| Preserving current hidden defects as “parity” | establish the green/non-destructive Phase 0 baseline first |
| Changing JSON Schema v1 semantics in place | introduce explicit v2 schema identities and adapters |
| Moving procedure names without clarifying experience | require purpose, consumer, obligation, observable conditions, evidence, and promise before implementation |
| Generic abstractions erasing target-specific language policy | share only canonical IR and ports; keep syntax and idiom in target providers |
| More indirection with no navigability | generate a capability-to-scenario-to-provider-to-evidence catalog and enforce ownership |
| Tooling refactor blocking feature work for months | make one bounded direct replacement per change and avoid maintaining parallel implementations |

## Definition of done

The tooling refactor is complete when:

- SDA tooling is discoverable as governed capabilities and scenarios rather than a directory of procedures;
- every scenario declares admitted input, one bounded responsibility, obligation, observable conditions, evidence contract, and consumer experience;
- experience is the causal reason for each obligation, while runtime closure is proven in the reverse direction from evidence to conditions to obligation to experience;
- providers are replaceable without changing capability meaning;
- capability code is isolated from Node infrastructure by tested ports;
- the Node Scenario Kernel executes the atomic tooling scenarios and the Tool Capability Host conforms to `TCH001` through `TCH008`;
- all supported commands and imports point directly to TypeScript implementations; superseded JavaScript entrypoints and implementation directories are absent;
- `tools/conformance/`, `tools/projection/`, and `tools/consumer-projection/` are absent; their retained tests live outside the deleted implementation trees and exercise compiled TypeScript directly;
- every current suite is green in the pinned reference environment with no required skips;
- successful and failed runs leave the worktree and previously admitted artifacts in a deterministic, intentional state;
- generated structures, execution vectors, and consumer projections are reproducible across all advertised targets;
- infrastructure guarantees—including deterministic regeneration, non-destructive failure, transactional promotion, and migration parity—are admitted scenarios with current evidence;
- generated catalog and evidence views support causal navigation from capability to experience to obligation to condition to evidence, runtime navigation from input to responsibility to provider to evidence and closure, and sideways navigation from interfaces, tests, and source facts to the semantic objects they reach or prove.

## Primary references

- [SDA architecture-at-scale assessment](architecture-at-scale-and-enterprise-evolution.md)
- [Cucumber Gherkin reference](https://cucumber.io/docs/gherkin/reference/)
- [Official Gherkin parser usage](https://github.com/cucumber/gherkin-utils)
- [TypeScript: Migrating from JavaScript](https://www.typescriptlang.org/docs/handbook/migrating-from-javascript.html)
- [TypeScript `checkJs`](https://www.typescriptlang.org/tsconfig/checkJs.html)
- [TypeScript project references](https://www.typescriptlang.org/docs/handbook/project-references)
- [TypeScript classes guidance](https://www.typescriptlang.org/docs/handbook/2/classes.html)
- [Branch by Abstraction](https://martinfowler.com/bliki/BranchByAbstraction.html)
- [Hexagonal Architecture: Ports and Adapters](https://alistair.cockburn.us/hexagonal-architecture)
- [JSON Schema dialect and vocabulary declaration](https://json-schema.org/understanding-json-schema/reference/schema)
