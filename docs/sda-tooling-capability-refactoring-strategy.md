# SDA tooling capability refactoring strategy

**Status:** proposed implementation plan  
**Research date:** 2026-08-09  
**Repository baseline:** `93a1c34` (`main`)  
**Scope:** the JavaScript tooling under `tools/`, the canonical capability/scenario model that governs it, and the compatibility path to TypeScript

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

The remaining capability families continue to use their compatibility entrypoints and are intentionally cataloged as `DEFINED`, not falsely presented as migrated. Phases 4–7 remain incremental retirement work.

## Implementation status — 2026-08-10

Phase 4's first scenario is migrated, proving the vertical-slice pattern generalizes beyond the motivating example:

- Workspace Governance is now `EXECUTABLE`: Discover Language Bindings is a native v2 tooling scenario with a typed provider, obligation evaluator, source facts, CLI (`sda language-binding-discovery`), five-step testimony, and exact legacy-result parity against `discoverLanguageBindings()`;
- the obligation evaluator only encodes checks against independently observable facts (duplicate source paths, missing lineage) — no self-referential disposition that the provider can never actually fail;
- `capability-v2.test.js` now also proves Workspace Governance's provider and observation bindings are complete and unambiguous, the same conformance fixture already enforced for Kernel Implementation Admission.

Two portability defects were found and fixed while proving this slice, both pre-existing and unrelated to the new scenario, but blocking local verification on Windows with current Node:

- dynamic `import()` of `dist` module paths failed under Node's ESM loader on Windows (`ERR_UNSUPPORTED_ESM_URL_SCHEME`) in `authority-conformance-capability.test.js`, `enterprise-execution-platform.test.js`, and the new parity test; fixed by routing through `pathToFileURL`, matching the pattern `run.ts`/`sda.js` already used;
- `spawnSync("npm.cmd", …)` without `shell: true` fails with `EINVAL` on current Node (a Node 18+ Windows hardening change for batch-file spawning); fixed in `runs-all-tests.js` and `sda.js`'s `ensureBuild`.

One pre-existing, unrelated gap surfaced by running the full reference gate and confirmed to reproduce on a clean baseline: Python's hand-written structural model is missing nine types present in the other four language projections (`Capability`, `CapabilityBackground`, `LanguageBindingProjectReferences`, `PromisedExperience`, `PromisedExperienceObservableCondition`, `ScenarioOutcome`, `ScenarioOutcomeExperience`, `ScenarioTransitionFrom`, `ScenarioTransitionTo`), so `test:projection` fails on `python: structural projection reproduces the admitted hand-written shape`. This predates this slice and is unrelated to Workspace Governance; it should be tracked and closed separately.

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
    structural-model-projection/
    execution-vector-projection/
    consumer-capability-compilation/
    consumer-assurance/
    tooling-migration-assurance/

tools/
  cli/                         # final TypeScript CLIs; stable legacy wrappers remain during migration
  src/
    model/                     # versioned semantic types, evidence, dispositions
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
    projection/
      schema-ir/
      providers/
        csharp/
        go/
        java/
        node/
        python/
  legacy/                      # compatibility adapters only; removed at the final gate
  tsconfig.json

artifacts/
  tools/
    dist/                      # untracked compiler output
```

Do not reorganize all existing files first. Create this shape one vertical slice at a time.

## Target SDA tooling capabilities

The following map turns the existing procedures into a behavioral catalog. Helpers such as canonical JSON, path walking, hashing, and schema loading remain services; they are not promoted into fake consumer capabilities.

| Target capability | Bounded scenarios | Current implementation seeds | Promised consumer experience |
| --- | --- | --- | --- |
| Workspace Governance | Discover language bindings; determine active obligations; verify governed placement; admit language declarations | `discovers-language-bindings`, `evaluates-language-obligations`, `evaluates-workspace-placement`, `evaluates-language-declaration` | Maintainers know which language obligations exist and whether authority is on the correct side of each boundary. |
| Kernel Implementation Admission | admit kernel specification; admit schema family; admit execution vector; determine shape, execution, authority, behavior, and closure conformance; decide implementation admission | `evaluates-*-conformance`, `evaluates-canonical-authority`, `validates-execution-closure`, `evaluates-admission`, `inspects-authority-source` | Maintainers know whether an implementation is governed and exactly which obligations block admission. |
| Conformance Evidence Publication | observe language behavior; publish per-language evidence; derive cross-language equivalence | `observes-behavioral-conformance`, `observes-execution-closure`, `generate-conformance-report`, `evaluates-cross-language-conformance`, digest helpers | Release consumers receive current, attributable, coherent conformance evidence. |
| Structural Model Projection | derive a canonical type graph; render a target model; compare projected and admitted shape | `walks-canonical-schemas`, `projects-*-structural-model`, `compares-*-projected-shape`, `observes/evaluates-projection-conformance` | A language maintainer can reproduce the canonical structural model and see every mismatch. |
| Execution Vector Projection | describe the canonical execution circuit; render a target execution vector; prove projected behavior | `describes-execution-vector`, `projects-*-execution-vector`, `observes/evaluates-execution-vector-projection` | A language maintainer can reproduce the kernel circuit without semantic drift. |
| Projected Implementation Promotion | stage a candidate; prove its origin and conformance; atomically promote or leave the admitted implementation untouched | `promotes-structural-implementation`, `determines-implementation-origin`, `validates-output-isolation` | A maintainer can adopt generated implementation safely without losing the last admitted source. |
| Consumer Capability Compilation | admit consumer source facts; compose scenario graph; resolve required mechanics; construct a projection plan; materialize target embodiments | `parses-annotated-gherkin`, `projects-scenarios-*`, `projects-transitions-*`, `composes-capability`, `resolves-platform-mechanics`, `projects-consumer-capability`, target application projectors | A consumer receives executable surfaces generated from unchanged semantic authority. |
| Consumer Assurance | prove platform profile, mechanical sterility, domain isolation, projection equivalence, query closure, and experience closure | `observes-consumer-*`, `observes-language-mechanic-profiles`, `validates-no-domain-leakage`, `validates-projected-mechanical-sterility` | A consumer can see that the projected capability is mechanical, equivalent, and observably useful. |
| Tooling Migration Assurance | prove legacy/new parity; preserve interface compatibility; authorize legacy retirement | compatibility wrappers and new dual-run/parity harnesses | Maintainers can improve SDA tooling without silently changing established behavior. |

The existing verb-named files become either providers for these scenarios or compatibility entrypoints. They do not each become a class or capability.

### Scenario-complete bootstrap catalog

The capability summary is not sufficient authority. Every capability must expand into scenario rows that expose admitted input, event, bounded responsibility, obligation, and experience. In these compact bootstrap tables, the scenario name is the event-facing behavior; generated v2 documentation must expose the distinct `scenarioId` and `eventId`. The tables below are the bootstrap catalog; Phase 1 replaces them with generated documentation from admitted v2 authority, and a catalog conformance test must fail if prose and authority differ.

#### Workspace Governance

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Discover language bindings | workspace language-tree facts | enumerate declared binding manifests | every discoverable manifest is represented once with language and source lineage | maintainer knows which language implementations exist |
| Determine active language obligations | admitted binding facts and lifecycle policy | classify each binding as active or informational | every binding receives an explicit obligation disposition | maintainer knows which implementations are expected to prove conformance |
| Verify governed placement | corpus, expectation, implementation-claim, and governance-rule facts | evaluate placement and reference integrity | every governed document is correctly placed and paired or has a finding | maintainer trusts that canonical and implementation authority remain separated |
| Admit language declaration | binding, conformance-claim, and schema facts | validate the declared implementation identity and claim | every required declaration element has an explicit disposition | maintainer knows whether a language declaration is truthful enough to evaluate |

#### Kernel Implementation Admission

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Admit kernel specification | kernel specification and schema facts | validate the canonical specification | every specification requirement is admitted or identified | maintainer knows whether kernel meaning is structurally valid |
| Admit schema family | schema documents and reference graph facts | compile and resolve the schema family | every canonical schema and reference resolves under the declared dialect | maintainer can rely on the canonical contract family |
| Admit execution vector | execution-vector and schema facts | validate the canonical execution circuit | every declared step and ordering constraint is admitted | maintainer knows the execution law being implemented |
| Determine shape conformance | implementation claim and canonical semantic-object facts | compare declared embodiments with required semantic objects | every canonical object has an explicit shape disposition | maintainer sees every missing or mismatched embodiment |
| Determine execution conformance | implementation claim and canonical step facts | compare declared execution-step embodiments with the vector | every canonical execution step has an explicit disposition | maintainer knows whether the implementation embodies the kernel circuit |
| Determine authority conformance | implementation and canonical authority facts | compare observed authority with required authority | every authority requirement has an explicit satisfied, unsatisfied, or unresolved disposition | maintainer knows whether authority is honored and where it is not |
| Determine behavioral conformance | shared fixture, expectation, implementation, and toolchain observation facts | execute the canonical corpus through the real kernel | every required fixture has attributable behavior evidence or an explicit observation gap | maintainer knows whether claimed semantics actually run |
| Determine execution closure | ordered execution-observation facts and canonical vector | evaluate order, lineage, failure boundary, and terminal disposition | every observed execution is gap-free or has a precise closure finding | maintainer can trust the completeness of execution testimony |
| Decide implementation admission | the complete current obligation-evidence set | derive admission without hiding failed or unobservable obligations | every required obligation participates exactly once in the verdict | maintainer knows whether the implementation is admitted and why |

#### Conformance Evidence Publication

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Observe language behavior | implementation, corpus, toolchain, and environment facts | invoke the real language suite and capture attributable results | every targeted language produces evidence or an explicit `NOT_OBSERVABLE` reason | maintainer can distinguish implementation failure from environment absence |
| Publish implementation evidence | coherent admission evidence, clock, and provenance facts | construct and persist the versioned evidence artifact | published evidence includes source, inputs, environment, dispositions, and digest | release consumer receives an inspectable current admission record |
| Derive cross-language equivalence | current per-language behavioral evidence | compare fixture dispositions across languages | every shared fixture has an explicit per-language equivalence result | release consumer knows where language embodiments agree or diverge |

#### Structural Model Projection

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Derive canonical type graph | canonical schema and projection-profile facts | resolve schemas into one target-neutral type graph | every reachable type and reference is represented or rejected before rendering | projector authors work from one complete structural meaning |
| Reproduce target structural model | admitted type graph and target-profile facts | render an in-memory target projection plan | every canonical type has a target embodiment and identical input produces identical plan bytes | language maintainer can regenerate the model deterministically without semantic drift |
| Determine projected shape equivalence | projection plan and admitted implementation facts | compare semantic member shape independently of file layout | every canonical type has an explicit match or finding | language maintainer sees exactly where generated and admitted structure differ |

#### Execution Vector Projection

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Derive canonical execution graph | execution-vector and target-mechanic facts | resolve the canonical steps, ports, and failure paths into an execution IR | every vector step and dependency is represented before rendering | projector authors share one execution meaning across languages |
| Reproduce target execution vector | admitted execution IR and target-profile facts | render an in-memory target execution plan | every canonical step has a target embodiment and identical input produces identical plan bytes | language maintainer can regenerate the execution circuit deterministically |
| Prove projected execution behavior | staged target plan, canonical fixtures, and toolchain facts | compile and execute the projected candidate against the shared corpus | every fixture has equivalent admitted behavior or an explicit evidence gap | language maintainer knows the projected circuit preserves kernel semantics |

#### Projected Implementation Promotion

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Determine candidate origin | candidate file and projection-manifest facts | derive source origin from attributable evidence | every candidate file has an explicit projected, hand-authored, mixed, or unknown origin | maintainer knows what would be promoted |
| Stage projected candidate | projection plan and output-isolation facts | materialize into a unique isolated staging location | no admitted implementation is modified during staging or proof | maintainer can inspect and test a candidate safely |
| Preserve admitted projection on incomplete regeneration | admitted implementation, requested targets, and failed proof facts | abandon the staged candidate without publishing it | every previously admitted and untargeted artifact remains byte-for-byte unchanged | maintainer can run projection fearlessly without losing known-good work |
| Promote proven implementation | conforming staged candidate and current-admission facts | atomically replace only the requested admitted target | publication is all-or-nothing and the manifest describes exactly the promoted bytes | maintainer can adopt a proven generated implementation confidently |

#### Consumer Capability Compilation

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Admit consumer source facts | workspace and referenced authority documents | load, validate, digest, and relate all declared sources once | every required source is admitted with provenance or explicitly rejected | consumer author knows compilation uses the exact declared authority |
| Compose canonical scenario graph | admitted capability, Gherkin-binding, and semantic-transition facts | construct the canonical capability/scenario graph | every scenario and transition is explicit, valid, and traceable to authority | consumer author sees one coherent behavioral capability |
| Resolve platform responsibilities | admitted scenario graph, mechanic profile, catalog, and target facts | bind each required responsibility to an admitted target provider | every requirement has one resolution or a precise missing-capability finding | consumer author knows whether each target can realize the capability |
| Construct consumer projection plan | admitted capability graph, provider resolutions, interface authority, and target facts | ask target providers for a complete in-memory file plan | every requested interface and runtime artifact is planned without touching admitted output | consumer author can preview a complete reproducible embodiment |
| Prove projected sterility before publication | complete projection plan and sterility policy | detect unauthorized domain logic and hidden mechanics | every planned executable file has an explicit sterility disposition | consumer trusts that domain meaning stayed in authority |
| Publish projected capability | proven projection plan and current destination facts | atomically materialize requested targets and write the manifest last | published bytes exactly match the proven plan and untargeted outputs remain unchanged | consumer receives a complete executable surface without collateral loss |

#### Consumer Assurance

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Determine platform mechanic conformance | language profile, platform catalog, provider, and toolchain facts | prove required mechanics through admitted providers | every mandatory mechanic has current implementation and conformance evidence | consumer knows which runtime can genuinely host the capability |
| Prove mechanical sterility | projected artifact and sterility-rule facts | inspect generated mechanics and executable seams | every projected artifact is mechanical or has a precise violation | consumer knows generated code has not acquired hidden domain meaning |
| Prove domain isolation | SDA repository and external consumer vocabulary facts | detect consumer-domain leakage into platform tooling | no external domain term or rule is embedded in SDA mechanics | consumer trusts that SDA remains reusable and domain-neutral |
| Prove cross-target projection equivalence | capability, fixtures, and target execution facts | compare admitted outcomes across projected runtimes | every fixture has an explicit equivalence disposition for every target | consumer knows target choice does not change capability meaning |
| Prove query closure | declared query catalog, fixtures, and observed query facts | evaluate every implemented query against required assertions | every declared implemented query is observed or explicitly unproven | consumer knows the promised inspectable questions are actually answerable |
| Prove experience closure | promised experience, obligation conditions, and execution evidence | evaluate every condition and derive experience disposition | every promised condition is satisfied, unsatisfied, or not observable | consumer knows whether the capability delivered its promised value |

#### Tooling Migration Assurance

| Scenario | Input | Responsibility | Obligation | Experience |
| --- | --- | --- | --- | --- |
| Prove legacy/new provider parity | identical admitted inputs plus legacy and candidate provider bindings | execute both providers and compare normalized observable behavior | return values, artifacts, diagnostics, and exit behavior have explicit parity dispositions | maintainer can migrate one responsibility without hidden behavior drift |
| Preserve legacy interface compatibility | legacy CLI/API contract and candidate interface observations | compare arguments, exports, stdout, stderr, exit status, and files | every declared compatibility surface matches or has an approved breaking disposition | existing automation continues to work during migration |
| Authorize legacy retirement | current parity, compatibility, deprecation, and usage evidence | decide whether the legacy provider and wrapper may be removed | every retirement precondition is satisfied and attributable | maintainer can remove old code without losing a still-required behavior |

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

Scenario: Preserve observable behavior while migrating a responsibility
  Given identical admitted input and legacy and candidate provider bindings
  When both providers exercise the same responsibility
  Then every declared observable has an explicit parity disposition
```

Their promised experiences are respectively: projection can be run fearlessly, generated output can be trusted as reproducible, and implementation structure can improve without silently changing consumer behavior.

## Projection-specific redesign

Projection is the largest tooling area and the clearest place to separate shared responsibility from target policy.

The final implementation is strict TypeScript. Migrate the structural projectors, execution-vector projectors, projected-shape comparers, conformance observers, projection-plan construction, and transactional publication logic into `tools/src/projection/`. Existing JavaScript projection entrypoints remain only as compatibility wrappers during migration and are removed in the declared breaking release.

### Build one canonical intermediate representation

Parse JSON Schema once into a target-neutral `CanonicalTypeGraph` containing:

- objects, enums, arrays, primitives, references, and nullability;
- required/optional/constant fields;
- stable source pointers;
- naming decisions explicitly supplied by projection profiles;
- a complete, resolved dependency graph.

Reject unresolved references before invoking any target renderer. The current missing `promised-experience` mapping should become a fast completeness failure naming every affected profile, not an exception halfway through C# emission.

### Make languages providers

Each target implements the same ports:

```typescript
interface StructuralProjectionProvider {
  readonly target: ProjectionTarget;
  render(graph: CanonicalTypeGraph, profile: ProjectionProfile): ProjectionPlan;
}

interface ProjectedShapeObserver {
  observe(plan: ProjectionPlan, admittedImplementation: SourceFact<unknown>): ShapeEvidence;
}
```

Target providers own language syntax, naming, reserved words, file grouping, compiler invocation, and idiomatic shape. They do not own schema traversal, workspace paths, publication, or admission semantics.

### Plan first, publish last

All projectors return an in-memory `ProjectionPlan` containing relative paths, bytes, digests, and provenance. A transactional materializer then:

1. writes to a unique staging directory;
2. validates output isolation;
3. compiles and compares the staged candidate;
4. writes the manifest last;
5. atomically replaces only the requested target set;
6. preserves every previously admitted artifact on any failure.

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

### Gherkin profile evolution

Keep SDA's bounded scenario semantics even if the parser becomes standards-complete:

- one or more `Given`/`And` steps compose one admitted Input;
- exactly one `When` identifies one bounded Event responsibility;
- one or more `Then`/`And`/`But` steps compose observable conditions for one Outcome obligation;
- multiple `When` steps are rejected rather than silently merged;
- semantic IDs continue to come from explicit tags or authority, never inferred from prose;
- experience actor and promise remain explicit authority, not generated from the `Then` text.

When this richer profile is implemented, replace the handwritten line parser with the official Gherkin AST parser and apply SDA restrictions as a validation profile over that AST. Do not adopt the full Cucumber runtime merely to parse documents.

## Migration strategy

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
- generated scenario-catalog documentation with Input, Event, Responsibility, Outcome, Experience, Obligation, provider, interface, test, evidence, and SourceFact lineage;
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
- legacy CommonJS wrappers that preserve current filenames, arguments, stdout/stderr, JSON shapes, and exit codes;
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
7. Adapt the new evidence back to the legacy return shape.
8. Dual-run old and new providers in tests and require normalized deep equality.
9. Switch `evaluateAdmission` to the compatibility adapter only after parity holds.

Exit criteria:

- old and new outputs are equivalent for every characterization fixture;
- the scenario emits admitted evidence for all three closure dispositions;
- the capability promise is traceable to concrete condition evidence;
- no existing command or report changes unintentionally.

### Phase 4 — Migrate conformance and evidence publication

Move the remaining conformance scenarios in dependency order:

1. Workspace Governance and language discovery.
2. Canonical specification/schema/execution-vector admission.
3. Shape and execution embodiment conformance.
4. Behavioral observation and execution closure.
5. Admission decision.
6. Report and cross-language evidence publication.

Replace global observation-file reads with explicit observation facts. Artifact publication becomes an output adapter after scenario closure, not an implicit prerequisite discovered by an evaluator.

Exit criteria:

- every admission row points to a scenario obligation and evidence reference;
- report generation consumes one coherent `ConformanceEvidenceSet` input;
- timestamps and environment metadata are injected, not read globally;
- old conformance scripts are wrappers only.

### Phase 5 — Refactor structural and execution projection

Deliver the canonical type/execution IRs, target provider registries, projection plans, transactional publication, and per-target proof adapters as strict TypeScript modules under `tools/src/projection/`. This phase explicitly migrates all production projection responsibilities from JavaScript to TypeScript:

- canonical schema and execution-vector IR construction;
- C#, Go, Java, Node, and Python structural projection providers;
- C#, Go, Java, Node, and Python execution-vector projection providers;
- projected-shape comparison providers;
- structural and execution projection observers and evaluators;
- output-isolation validation, projection-plan construction, manifests, staging, and transactional publication.

Migrate one target at a time behind parity comparison, starting with Node, then C#, Java, Python, and Go.

Do not delete a legacy projector until its generated file set, normalized contents, compiler result, and shape evidence match the new provider on the full schema corpus.

Exit criteria:

- adding a referenced schema type requires a profile decision but no traversal-code edit in five projectors;
- all references resolve before any file is written;
- every target passes deterministic regeneration and output-isolation failure injection;
- the preservation-on-failure and deterministic-regeneration scenarios close with admitted evidence for every target;
- every production module under the projection capability compiles with the strict TypeScript gate and no unchecked `any`;
- remaining `tools/projection/*.js` entrypoints contain compatibility adaptation only—no projection, comparison, observation, evaluation, or publication responsibility—and are removed in the declared breaking release.

### Phase 6 — Refactor consumer compilation and assurance

Move the consumer compiler through the seven scenarios described above. Add the richer Gherkin profile only after current generic capability parity is green.

Exit criteria:

- compilation is a pure `ConsumerWorkspaceFacts -> ProjectionPlan` operation before publication;
- Node, C#, and Python projections are behaviorally equivalent to the current compiler;
- partial target runs preserve untargeted targets;
- scenario obligation and experience closure are proven per fixture, not inferred from successful JSON production;
- consumer assurance reports reference capability, scenario, obligation, condition, evidence, and provider identities.

### Phase 7 — Enforce and retire

Deliver:

- one supported `sda` tooling CLI with subcommands mapped to capability interfaces;
- generated documentation/catalog views from tooling capability authority;
- architecture checks that reject unowned production modules;
- removal of dual-run flags and legacy implementations after a deprecation window;
- removal of compatibility wrappers only in a declared breaking release.

Every production tooling module must then have exactly one primary role:

- scenario definition;
- responsibility provider;
- obligation/experience evaluator;
- semantic value/evidence type;
- port;
- adapter;
- capability host;
- interface/CLI.

“Utility” is not an ownership category.

## Verification strategy

### Characterization before restructuring

For every migrated entrypoint, capture:

- accepted arguments and environment inputs;
- stdout, stderr, and exit code;
- returned JavaScript value when imported;
- files created, changed, preserved, and deleted;
- normalized artifact content and digest;
- behavior when authority, schema, toolchain, or destination is unavailable.

Normalize only known volatile evidence such as timestamps and absolute local paths. Do not normalize semantic differences away.

### Test layers

| Layer | Proves |
| --- | --- |
| Semantic schema tests | capability/scenario authority carries all required meaning and rejects provider leakage |
| Responsibility unit tests | one provider transforms admitted input into contract-shaped evidence |
| Obligation tests | every observable condition receives an explicit disposition |
| Scenario tests | input admission, provider execution, outcome admission, disposition, and experience closure work together |
| Adapter tests | filesystem, process, AJV, clock, and artifact behavior honor their ports |
| Legacy parity tests | old command/API and new scenario produce equivalent observable behavior |
| Projection golden tests | file set and normalized content remain deterministic per target |
| Failure-injection tests | missing toolchain, busy files, invalid authority, and partial targets never corrupt admitted output |
| Architecture tests | dependency direction, module ownership, and `ToolCapabilityHost` conformance laws remain enforced |
| End-to-end capability tests | a maintainer's or consumer's promised experience is observably true |

### Pull-request gate

Each migration PR should contain one scenario or one provider family and must satisfy:

1. authority/schema change, if any;
2. characterization fixture;
3. new typed implementation;
4. legacy adapter;
5. parity evidence;
6. architecture boundary test;
7. clean-worktree success and failure proof;
8. updated capability catalog entry.

Avoid a repository-wide rename PR. Renames should happen only after behavioral ownership is represented and proven.

## Risks and controls

| Risk | Control |
| --- | --- |
| Turning every noun into a class | enforce the type/class rule; review class invariants and dependencies |
| Building a second execution framework | route atomic scenarios through the packaged Node Scenario Kernel and enforce `TCH001`–`TCH008` with static and behavioral proof |
| Polluting capability authority with implementation | separate responsibility, execution authority, provider binding, and observation binding schemas |
| Big-bang TypeScript conversion | `allowJs`, compatibility wrappers, vertical slices, and dual-run parity |
| Preserving current hidden defects as “parity” | establish the green/non-destructive Phase 0 baseline first |
| Changing JSON Schema v1 semantics in place | introduce explicit v2 schema identities and adapters |
| Moving procedure names without clarifying experience | require purpose, consumer, obligation, observable conditions, evidence, and promise before implementation |
| Generic abstractions erasing target-specific language policy | share only canonical IR and ports; keep syntax and idiom in target providers |
| More indirection with no navigability | generate a capability-to-scenario-to-provider-to-evidence catalog and enforce ownership |
| Tooling refactor blocking feature work for months | keep old entrypoints live and migrate one bounded scenario per PR |

## Definition of done

The tooling refactor is complete when:

- SDA tooling is discoverable as governed capabilities and scenarios rather than a directory of procedures;
- every scenario declares admitted input, one bounded responsibility, obligation, observable conditions, evidence contract, and consumer experience;
- experience is the causal reason for each obligation, while runtime closure is proven in the reverse direction from evidence to conditions to obligation to experience;
- providers are replaceable without changing capability meaning;
- capability code is isolated from Node infrastructure by tested ports;
- the Node Scenario Kernel executes the atomic tooling scenarios and the Tool Capability Host conforms to `TCH001` through `TCH008`;
- all old commands either delegate to the new implementation or have been removed in a declared breaking release;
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
