# SDA Execution Mechanics and Projected Deterministic Capabilities

## Architecture analysis and refactoring recommendation

**Status:** Proposed for architecture-team review

**Analysis date:** 2026-08-11

**Repository baseline:** `6678f50` on `main`, including the working-tree state inspected on the analysis date

**Primary scope:** the governed projected-execution mechanic taxonomy, its cross-language ownership boundary, mechanical-sterility assurance, conversion of SDA tooling into projected deterministic capabilities, and C++ as the next-language extensibility test

> Implementation status, 2026-08-11: the acceptance target described here is now live as an `IMPLEMENTING` C++20 binding. Apple Clang produces native macOS ARM64 Mach-O kernel, consumer-platform, and AppKit UI executables; the kernel runs the canonical corpus directly, the consumer platform supplies the mandatory 13/13 mechanic floor, and the `cpp-appkit` claimant closes the shared UI vectors and 56-cell cross-apply parity proof. C++ projection data lives in digest-bound JSON profiles, the process provider and governance referee remain outside `languages/cpp`, and the native boundary declares no foreign runtime dependency or semantic delegation.

---

## 1. Executive summary

SDA already defines the relevant execution-mechanic boundary. The authoritative taxonomy is:

```text
branch
iteration
exception-handling
throw
object-construction
serialization
normalization
validation
fallback
retry
state-mutation
meaning-hidden-in-text
```

These mechanics are not consumer-language semantics. Their **meaning and policy are language-neutral**, although each admitted runtime must embody them using native syntax, types, error facilities, control flow, and effect integrations.

The repository currently enforces a strong policy: projected consumer source must contain zero instances of all 12 mechanics. Any nonzero count produces `PROJECTED_EXECUTION_MECHANIC_VIOLATION`. That policy is present in governance, the consumer-platform invariants, a kernel evidence schema, the TypeScript sterility evaluator, tests, and generated projection-conformance artifacts.

The implementation does not yet fully realize that policy as data-driven architecture:

- the 12 mechanic identifiers are duplicated in schema and TypeScript rather than resolved from one admitted authority;
- the sterility evaluator is a hardcoded, mostly token-based regular-expression scanner with exact-template exemptions;
- the scanner is not language-complete and does not parse strings, comments, syntax trees, or semantic provenance;
- the tooling evidence contract is materially weaker than the kernel evidence schema;
- the 12 forbidden-mechanic identifiers do not have an explicit mapping to the differently named mandatory platform mechanics and capability suppliers;
- cross-language platform implementations repeat semantic decisions that should be parameterized by authority;
- deterministic tooling providers exist, but interface orchestration and provider construction remain manually wired.

C++ exposes an additional structural problem. Adding it today would require changes to central JSON Schema enums, TypeScript target unions, provider registries, shape-observer registries, projection branches, toolchain switches, promotion maps, CLI help, and fixed-language tests. That is the opposite of a data-driven language onboarding path.

The recommended target is a **mechanic capability system** with five layers:

```text
mechanic taxonomy authority
        |
        v
typed mechanic programs and policies
        |
        v
deterministic mechanic planner/evaluator
        |
        v
admitted target runtime provider
        |
        v
strict testimony, equivalence, and sterility evidence
```

The consumer projection remains a sterile binding seam. Common mechanic logic is projected into authority documents and admitted platform packages, not copied into each consumer artifact. Target providers retain only native embodiment responsibilities.

### Recommended decision

Approve the 12-item list as the canonical `projected-execution-mechanic-taxonomy.v1`, then implement the first vertical slice around `branch`, `iteration`, `object-construction`, `normalization`, `serialization`, and `validation`. Use C++ as the acceptance target for the registration and projection architecture: after the refactor, onboarding C++ should add a target package and admitted registration data without modifying central dispatch code or reimplementing mechanic policy.

---

## 2. Decisions requested

The team should make the following architecture decisions before implementation begins.

1. **Ratify the taxonomy.** The 12 mechanic identifiers above are the complete governed vocabulary for projected executable sterility v1.
2. **Separate topology from mechanics.** The five Scenario Kernel execution steps describe scenario topology; they do not replace or extend this mechanic taxonomy.
3. **Adopt a two-part implementation model.** Language-neutral mechanic policy is deterministic authority; native language control flow, error capture, type construction, and effects are admitted provider embodiment.
4. **Treat `meaning-hidden-in-text` as an assurance category.** It is a semantic-opacity violation, not a runtime opcode.
5. **Require an explicit mechanic-to-platform-capability map.** A zero-count sterility result is insufficient unless every required mechanic resolves to an admitted platform supplier.
6. **Replace token scanning with normalized semantic observations.** Language-specific parsers may observe syntax; one language-neutral evaluator determines the mechanic and disposition.
7. **Make tooling bindings executable.** Capability, provider, observation, and interface authorities should compile into deterministic run plans consumed by a generic host.
8. **Adopt C++ as the extensibility gate.** The refactor is incomplete if C++ still requires central target unions, switches, registries, CLI edits, or duplicated semantic engines.

---

## 3. Scope and terminology

### 3.1 What the 12 mechanics represent

The taxonomy identifies implementation behavior that must not acquire consumer-specific meaning inside projected source. It covers control flow, failure handling, value construction and transformation, state transition, resilience policy, and semantic opacity.

The governing rule is stated in [governance-rules.json](../governance/workspace/governance-rules.json) and expanded in [consumer-platform-invariants.md](./consumer-platform-invariants.md): projected consumer code may bind canonical references to an admitted execution point and return an admitted outcome, but it may not implement any of the 12 mechanics.

### 3.2 Execution topology is not the mechanic taxonomy

The canonical Scenario Kernel vector in [scenario-kernel-execution-vector.json](../kernel/contracts/execution/scenario-kernel-execution-vector.json) defines this circuit:

```text
admit-input
  -> resolve-event-authority
  -> execute-event-authority
  -> admit-outcome
  -> resolve-disposition
```

Those are semantic execution stages. Each stage can require one or more governed mechanics. For example, outcome admission uses validation; resolution may use branching and fallback; error closure uses exception handling and failure emission; result creation uses object construction. The execution vector should reference admitted mechanic capabilities rather than embed their implementation policy.

### 3.3 Meaning of “projected deterministic capability”

For this analysis, a projected deterministic capability is a capability for which:

```text
plan or evidence = F(
  admitted input facts,
  admitted mechanic authority digest,
  admitted provider algorithm digest
)
```

The function must not depend on ambient file state, current time, randomness, process state, network responses, iteration instability, locale, or unspecified runtime defaults. Observation and effects occur through explicit ports. The deterministic capability consumes the returned facts and produces a plan, decision, or evidence value.

“Projected” does **not** mean that mechanic logic is generated into every consumer application. It means canonical mechanic authority is compiled to an admitted target representation or executed by an admitted generic target runtime. Consumer-generated code remains mechanically sterile.

### 3.4 Meaning of “simple to add C++”

Simple does not mean zero C++ code. A C++ target still needs syntax rendering, a target runtime, source inspection, toolchain execution, and native conformance fixtures. Simple means that those responsibilities are bounded to a new target package and declarative registration.

The C++ onboarding change budget should be:

```text
Allowed:
  add languages/cpp/**
  add one immutable language-target registration document
  add C++ provider binaries/modules and their digests
  add C++ conformance evidence

Not allowed:
  edit a central target union
  add a central switch/case branch
  edit CLI language help or routing
  edit shared mechanic semantics
  copy a semantic transformation engine
  edit existing language providers
  weaken or special-case shared conformance obligations
```

The architecture passes the extensibility test only when `cpp` appears through registry discovery and all generic workflows consume it without source changes.

---

## 4. Current-state repository evidence

### 4.1 The taxonomy is already governed

The same 12 identifiers are present in the following repository surfaces:

| Surface | Current role | Observation |
|---|---|---|
| [governance-rules.json](../governance/workspace/governance-rules.json) | Workspace policy | Declares all 12 forbidden in projected consumer source and defines the rejection disposition. |
| [consumer-platform-invariants.md](./consumer-platform-invariants.md) | Architecture invariant | Places the mechanics in admitted platform capabilities parameterized by authority data. |
| [projected-artifact-mechanical-sterility.schema.json](../kernel/schemas/projected-artifact-mechanical-sterility.schema.json) | Kernel evidence schema | Requires an integer counter for every mechanic. |
| [mechanical-sterility-evaluator.ts](../tools/src/consumer-projection/proof/mechanical-sterility-evaluator.ts) | Tooling proof implementation | Hardcodes one regular expression per mechanic and allowlists exact generated seams. |
| [mechanical-sterility.test.js](../tools/tests/consumer-projection/mechanical-sterility.test.js) | Conformance tests | Verifies representative branch, iteration, throw, construction, serialization, and markup violations. |
| `projection-conformance.json` artifacts | Published evidence | Records zero-count claims for generated projections. |

This is a useful foundation: the project has one stable conceptual boundary and a fail-closed admission disposition. The weakness is that the vocabulary is copied into implementations rather than loaded from an immutable mechanic authority.

### 4.2 Current admitted platform coverage

The [mandatory platform mechanic profile](../kernel/semantic-authority/consumer/sda-platform-mechanic-parity.semantic-authority.json) requires 13 higher-level platform mechanics. The [platform capability catalog](../kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json) contains admitted capability entries for five projection targets and, as cataloged, each target collectively covers the mandatory profile.

| Target | Admitted catalog entries | Unique cataloged mechanics | Mandatory profile gaps |
|---|---:|---:|---|
| C# | 20 | 40 | None cataloged |
| Go | 3 | 14 | None cataloged |
| Java | 3 | 14 | None cataloged |
| Node | 13 | 27 | None cataloged |
| Python | 18 | 20 | None cataloged |

This table is a **catalog-coverage statement**, not proof that all five implementations execute identical semantics. The catalog uses mechanics such as `semantic-execution`, `schema-admission`, `authority-driven-transformation`, and `durable-artifact-materialization`; it does not explicitly state which suppliers own each of the 12 forbidden implementation mechanics.

### 4.3 Cross-language platform implementations

Common consumer-platform behavior is embodied in multiple target implementations:

- [C# admitted consumer platform](../languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs)
- [Java admitted consumer platform](../languages/java/src/main/java/scenario/kernel/platform/AdmittedConsumerPlatform.java)
- [Node admitted consumer platform](../languages/typescript/runtimes/node/admitted-consumer-platform.mjs)
- [Python admitted consumer platform](../languages/python/src/scenario_kernel/platform/consumer.py)
- [Go platform](../languages/go/platform/platform.go)

Authority-driven transformation is also repeated in target-specific engines:

- [C# semantic transformation engine](../languages/csharp/src/ScenarioKernel.Adapters/Consumer/SemanticTransformationEngine.cs)
- [Java semantic transformation engine](../languages/java/src/main/java/scenario/kernel/adapters/SemanticTransformationEngine.java)
- [Python semantic transformation engine](../languages/python/src/scenario_kernel/adapters/core.py)

The shared transformation schema declares 24 operations. The observed implementations do not have uniform operation coverage: Node, C#, and Python expose the full operation vocabulary; Java omits `flat-map` and `parse-json`; Go currently exposes a much smaller subset. Operation-name equality alone also does not prove equality of object comparison, numeric behavior, string formatting, escaping, collection uniqueness, or failure semantics.

The architectural conclusion is not that all target code should be identical. It is that the semantic decisions driving the 12 mechanics need one normative authority and one shared vector corpus.

### 4.4 Current C++ onboarding barriers

No C++ target, binding, projection profile, or source reference currently exists in the repository. More importantly, the target list is closed in multiple central locations.

| Central coupling | Current implementation | Change C++ would require today |
|---|---|---|
| Language admission | [language-binding.schema.json](../kernel/schemas/language-binding.schema.json) has a five-language enum | Add `cpp` to the kernel schema |
| Projection-profile admission | [scenario-kernel-language-projection-profile.schema.json](../kernel/schemas/scenario-kernel-language-projection-profile.schema.json) repeats the enum | Add `cpp` to a second schema |
| Compile-time target model | [projection-profile.ts](../tools/src/projection/model/projection-profile.ts) defines a closed `ProjectionTarget` union | Edit and rebuild central tooling |
| Target discovery | [projection-observation.ts](../tools/src/projection/proof/projection-observation.ts) hardcodes the five-target array | Edit discovery code |
| Structural projection | [structural-provider-registry.ts](../tools/src/projection/providers/structural-provider-registry.ts) imports and constructs all providers | Add a central import and map entry |
| Execution projection | [execution-provider-registry.ts](../tools/src/projection/providers/execution-provider-registry.ts) imports and constructs all providers | Add a central import and map entry |
| Shape proof | [projected-shape-observer-registry.ts](../tools/src/projection/proof/projected-shape-observer-registry.ts) imports and constructs all observers | Add a central import and map entry |
| Structural policy | [target-projection-graph-builder.ts](../tools/src/projection/ir/target-projection-graph-builder.ts) contains target-name branches | Add C++ policy branches |
| Toolchain | [node-target-toolchain.ts](../tools/src/adapters/projection/node-target-toolchain.ts) owns a target-keyed command table and target switch statements | Add compiler/build/test branches |
| Promotion | [promote-proven-projection.ts](../tools/src/interfaces/projected-implementation-promotion/promote-proven-projection.ts) hardcodes output overrides and managed extensions | Add C++ maps and policy |
| CLI | [sda.js](../tools/cli/sda.js) prints fixed language choices | Edit user-facing commands |
| Tests | Several tests declare `csharp`, `go`, `java`, `node`, and `python` arrays | Update central expected lists |
| Sterility assurance | The evaluator scans neither `.go` nor C++ extensions such as `.cpp`, `.cc`, `.cxx`, `.h`, `.hpp`, and `.hxx` | Extend hardcoded source rules |

These are not C++ implementation tasks. They are registry and policy-discovery shortcomings in the shared architecture. The refactor should eliminate them before C++ is added, otherwise C++ will deepen the existing closed-world coupling.

---

## 5. Mechanic-by-mechanic ownership analysis

The following table is the recommended ownership boundary for the canonical taxonomy.

| Mechanic | Language-neutral semantic authority | Deterministic capability output | Target-specific embodiment | Effect boundary |
|---|---|---|---|---|
| `branch` | Ordered cases, predicates, priority, exclusivity, and unmatched-case policy | Selected case ID, selected value/ref, evaluated predicate testimony | Native conditional, pattern match, or dispatch table inside the admitted runtime | None when predicates consume admitted facts |
| `iteration` | Source collection, traversal order, bounds, operation, accumulator rules, and empty-input behavior | Result collection/value plus item-level lineage | Loop, iterator, stream, comprehension, or runtime combinator | Per-item external calls must be emitted as an effect plan, not executed by the pure iterator |
| `exception-handling` | Failure taxonomy, match rules, containment boundary, compensation policy, and disposition | Typed failure disposition and normalized failure evidence | Native `try/catch`, `try/except`, result type, panic recovery, or promise rejection capture | Logging, compensation, quarantine, and publication are ports |
| `throw` | Failure code, category, safe detail fields, originating authority pointer, and terminality | Declared failure value or failure-emission plan | Native exception, error return, rejected promise, result union, or panic policy | Delivery of the failure through a transport is an interface effect |
| `object-construction` | Target contract, field bindings, omission/null policy, defaults, collisions, and additional-field policy | Canonical record/value plus construction lineage | Record/class/map/struct/data-class construction | None unless construction invokes external resources, which is disallowed |
| `serialization` | Media type, canonical form, property ordering, encoding, numeric rules, escaping, null/omission policy | Canonical bytes/text and optional digest | Native serializer adapter conforming to the pinned serialization profile | Reading/writing streams or files is a separate port |
| `normalization` | Ordered normalization operations, Unicode/case/locale/path rules, whitespace rules, and invalid-input policy | Normalized value plus applied-operation testimony | Native library calls selected by the admitted target provider | Locale and platform defaults must not be ambient |
| `validation` | Contract identity and digest, validation vocabulary, mode, severity mapping, and finding format | `ADMITTED`/`REJECTED` plus normalized findings | Native or embedded schema validator with a proven supported vocabulary | Schema retrieval is observation; validation of supplied facts is deterministic |
| `fallback` | Ordered candidates, eligibility predicates, absence versus failure rules, and exhaustion disposition | Selected candidate ID or explicit `NO_ELIGIBLE_FALLBACK` | Native short-circuit/control construct inside the runtime | Candidate observation may be effectful; candidate selection is pure |
| `retry` | Failure classification, attempt limit, backoff formula, jitter policy, idempotency requirement, side-effect certainty, and terminal disposition | `RETRY`, `STOP`, or `QUARANTINE` decision and deterministic next-delay value | Timer/scheduler integration and native cancellation | Waiting, scheduling, leasing, and repeated external invocation are effects |
| `state-mutation` | Prior-state contract, event, transition table, invariants, concurrency version, and allowed patch operations | Next-state value, transition ID, expected version, and effect plan | Native immutable update or controlled mutation within a transaction adapter | Persistence, compare-and-swap, publication, and locking are effects |
| `meaning-hidden-in-text` | Typed identifiers, enumerated codes, expression authority, source pointers, and semantic provenance requirements | Opacity findings identifying text that controls behavior without admitted semantics | Target parsers and source-mapping providers | This is an assurance category, not a runtime operation |

### 5.1 Mechanics suitable for the first deterministic wave

The cleanest pure or fact-pure capabilities are:

```text
branch
iteration
object-construction
serialization
normalization
validation
fallback selection
retry decision
state-transition decision
```

`fallback`, `retry`, and `state-mutation` become deterministic only after observation and effects are separated. Selecting a fallback is pure; probing a remote endpoint is not. Computing a retry disposition is pure; sleeping and reinvoking are not. Deriving a next state is pure; committing it is not.

### 5.2 Mechanics requiring native target facilities

`exception-handling` and `throw` have language-neutral policy but necessarily use native target facilities. The authority should define failure identity, matching, containment, and disposition. A runtime profile should define whether the target embodies that policy through exceptions, error returns, result unions, promise rejection, panic recovery, or another admitted mechanism.

### 5.3 `meaning-hidden-in-text` is different

`meaning-hidden-in-text` should not be added to a runtime opcode catalog. It identifies semantic behavior that is not represented by typed authority. Examples include branching on human-readable messages, parsing codes from labels, domain rules embedded in templates, or relying on comments and string content as executable configuration without a governing contract.

The correct remediation is to introduce typed authority and provenance. The correct proof is semantic traceability, not merely a text regular expression.

---

## 6. Findings

### Finding 1: the taxonomy has no single machine-resolvable authority

The 12 identifiers are required by the kernel schema and repeated in the TypeScript evaluator. The platform capability catalogs use a second vocabulary. There is no admitted document that defines, for each mechanic:

- its identifier and version;
- its semantic purpose;
- whether it is a runtime mechanic or assurance category;
- its required authority contract;
- its deterministic input and output contract;
- its allowed effects;
- its required testimony;
- its platform capability suppliers;
- its target profiles;
- its conformance vectors.

**Impact:** adding, renaming, or refining a mechanic requires synchronized code and schema edits, while platform coverage can be asserted without an explicit trace from the forbidden mechanic to its supplier.

**Recommendation:** add `projected-execution-mechanic-taxonomy.v1` as immutable semantic authority and derive schemas, TypeScript types, counters, documentation tables, and platform-resolution obligations from it.

### Finding 2: current sterility proof is template trust plus lexical heuristics

The [mechanical sterility evaluator](../tools/src/consumer-projection/proof/mechanical-sterility-evaluator.ts) currently:

- uses one regular expression per mechanic;
- scans selected executable extensions;
- does not remove comments or string literals before matching;
- grants full exemption to a set of exact generated-source templates;
- classifies every non-allowlisted executable file as `meaning-hidden-in-text`, regardless of its actual semantics;
- separately scans XAML for selected escape-hatch strings.

The patterns are not cross-language complete. For example:

- the executable extension list does not include `.go`;
- iteration recognizes JavaScript-style `map`, `flatMap`, `reduce`, and `forEach`, but not the full range of LINQ, streams, comprehensions, `range`, sequences, or recursion;
- `throw` does not cover Python `raise`, Go error returns, or panic-based failure;
- serialization does not comprehensively cover target-native serializer APIs;
- state mutation detects selected increment/decrement and array methods but not assignment, property update, dictionary writes, or transactional mutation;
- `meaning-hidden-in-text` recognizes only a few phrases and cannot establish semantic provenance.

The fail-closed default is valuable, but the evidence is not the “precise violation” promised by the obligation. It proves conformance primarily by recognizing trusted output templates, not by proving the absence of mechanics.

**Recommendation:** preserve the fail-closed posture while replacing lexical classification with target parser observations normalized into a language-neutral `source-mechanic-observation.v1` contract.

### Finding 3: the tooling contract is weaker than the kernel contract

The kernel [projected-artifact mechanical sterility schema](../kernel/schemas/projected-artifact-mechanical-sterility.schema.json) closes the counter object and requires all 12 keys. The tooling [mechanical-sterility evidence schema](../capabilities/sda-tooling/consumer-assurance/contracts/mechanical-sterility-evidence.schema.json) only requires `forbiddenExecutableMechanics` to be an object and `violations` to be an array. The tooling [input schema](../capabilities/sda-tooling/consumer-assurance/contracts/prove-mechanical-sterility-input.schema.json) accepts an open `plan` object.

The runtime TypeScript guards likewise validate discriminator fields rather than the full evidence structure.

**Impact:** the capability boundary can admit structurally incomplete evidence even though a stronger kernel schema exists.

**Recommendation:** define one canonical evidence contract, reference or generate it at the tooling boundary, constrain `violations[].mechanic` to the canonical 12 identifiers, and verify counter/finding consistency.

### Finding 4: common semantics are duplicated across admitted runtimes

Target runtimes necessarily contain native control constructs. The problem is that some of those constructs also decide policy: operation dispatch, fallback conditions, collection semantics, error classification, object/value conversion, normalization, validation handling, state projection, and result construction.

Where the same decision appears in C#, Java, Node, Python, and Go, it is a candidate for authority-backed mechanic execution. Differences should be declared in target runtime profiles and proven by vectors, not discovered through divergent source behavior.

**Recommendation:** move policy to typed mechanic programs and leave syntax, native error transport, async/cancellation integration, and physical effects in admitted target providers.

### Finding 5: the tooling capability is deterministic in shape but not projected from authority

The `prove-mechanical-sterility` provider has no declared external requirements and delegates to a pure evaluator. This makes it an excellent deterministic capability candidate. However:

- its taxonomy and detector rules are compiled into TypeScript;
- its provider and evaluator are manually bound;
- its interface constructs dependencies directly;
- the CLI and other interfaces use manually maintained dispatch;
- provider implementation references describe bindings but are not yet compiled into a generic capability run plan.

The enterprise durable orchestrator already contains a more generic provider/evaluator resolution pattern. That resolution mechanism should be factored into the local tooling host rather than duplicated in every interface.

### Finding 6: language extensibility is closed-world and centrally coupled

Target discovery is partly data-driven at the filesystem and binding layers, but central tooling still decides which language names exist and how each one behaves. The same five target identifiers appear in schemas, TypeScript types, registry maps, branching builders, toolchain logic, promotion policy, CLI text, and tests.

**Impact:** C++ onboarding would create a wide change surface before any C++ semantic work begins. Every central edit increases regression risk for existing targets and makes target admission depend on a coordinated tooling release.

**Recommendation:** replace the central language union and target switches with an admitted `language-target-registration.v1` manifest. Generic workflows should discover registrations, validate their digests and supported contract versions, and resolve providers from an immutable registry. Target-specific behavior must enter through provider interfaces and profile data, never a target-name branch in shared code.

---

## 7. Proposed target architecture

### 7.1 Required authority artifacts

Introduce the following versioned contracts.

| Artifact | Purpose |
|---|---|
| `projected-execution-mechanic-taxonomy.v1` | Canonical list of the 12 mechanics, category, deterministic eligibility, and proof requirements |
| `mechanic-authority.v1` | Authority for one invocation of a mechanic: operation, bindings, policy, contracts, failure rules, and testimony |
| `mechanic-program.v1` | Ordered or nested graph of mechanic invocations with explicit data flow |
| `target-mechanic-profile.v1` | Native embodiment choices and supported mechanic/profile versions for one target |
| `source-mechanic-observation.v1` | Normalized parser/AST observations emitted by a target inspector |
| `mechanic-execution-evidence.v1` | Input/output digests, authority digest, provider digest, result/disposition, and ordered testimony |
| `projected-artifact-mechanical-sterility.v2` | Strict zero-mechanic evidence with complete file coverage and provenance |
| `capability-run-plan.v1` | Deterministic tooling run plan compiled from capability and binding authority |
| `language-target-registration.v1` | Open target identity plus immutable references to profiles, providers, toolchain driver, inspectors, runtime capabilities, and vectors |
| `target-toolchain-profile.v1` | Declarative availability, configure, compile, test, and artifact-observation operations expressed as safe argv arrays |

### 7.2 Mechanic authority shape

The following is an illustrative shape, not a proposed final schema:

```json
{
  "mechanicAuthorityType": "mechanic-authority.v1",
  "mechanicId": "fallback",
  "authorityId": "consumer-provider-fallback.v1",
  "inputContractRef": "fallback-input.v1",
  "operation": {
    "kind": "ordered-candidate-selection",
    "candidatesPath": "/providers",
    "eligibilityExpressionRef": "provider-eligible.v1",
    "onExhausted": "NO_ELIGIBLE_FALLBACK"
  },
  "determinism": {
    "ordering": "authority-order",
    "ambientInputsAllowed": false,
    "effectsAllowed": false
  },
  "testimony": {
    "recordEvaluatedCandidates": true,
    "recordSelectedCandidate": true
  }
}
```

The authority describes meaning. The target provider implements the admitted operation using native constructs without adding policy.

### 7.3 Runtime mechanic profile

A target profile should declare only real embodiment differences, for example:

```text
invocation model
await model
cancellation carrier and detection
failure transport and matching
unexpected-failure policy
numeric representation
nullable/optional representation
canonical serializer provider
Unicode and locale providers
state commit adapter contract
module/package layout
supported mechanic authority versions
```

Canonical branch IDs, retry categories, validation severities, fallback order, normalization operations, or state transitions do not belong in the target profile.

The profile must be target-selected data, not a bag of documentation strings interpreted by new `if (target === ...)` branches. When a choice cannot be represented by closed profile data, it belongs behind a registered provider interface.

### 7.4 Execution flow

```text
consumer authority + admitted facts
              |
              v
mechanic-program compiler
              |
              v
deterministic mechanic plan
              |
       +------+------+
       |             |
       v             v
pure evaluator   effect request plan
       |             |
       |       admitted port/provider
       |             |
       +------+------+
              v
typed result + ordered testimony
              |
              v
contract admission + equivalence evidence
```

This preserves determinism without pretending that retry scheduling, persistence, network calls, clocks, files, or process invocation are pure.

### 7.5 Projection boundary

Projection should produce only:

- authority documents specialized for the target profile;
- provider registration and immutable binding metadata;
- target-native types required to cross the platform boundary;
- a minimal consumer seam that identifies authority and invokes the admitted platform;
- digests, manifests, source pointers, and conformance metadata.

Projection should not emit consumer-owned branches, loops, exception policy, serializers, validators, retry loops, state transitions, or domain-text interpretation.

### 7.6 Target-provider bundle boundary

One target registration should resolve a cohesive provider bundle:

```text
structural renderer
execution renderer
mechanic runtime provider
projected-shape observer
source/AST mechanic observer
toolchain driver
promotion policy
managed source extensions
runtime capability manifest
conformance vector adapters
```

Shared tooling imports only the provider contracts and registry resolver. It must not import C#, Go, Java, Node, Python, or future C++ provider classes directly. Provider modules are loaded only after the registration, module digest, authority digest, supported contract versions, and admission status have been verified. This is data-driven registration without unsafe arbitrary dynamic import.

---

## 8. C++ as the extensibility acceptance test

### 8.1 Desired onboarding package

After the refactor, C++ should arrive as a self-contained target package similar to:

```text
languages/cpp/
  binding/
    scenario-kernel-cpp.binding.json
  projection/
    scenario-kernel-cpp.projection.json
    language-target-registration.json
    target-toolchain-profile.json
  providers/
    structural-renderer/
    execution-renderer/
    projected-shape-observer/
    source-mechanic-observer/
    toolchain-driver/
  platform/
    include/
    src/
    capability-manifest.json
  conformance/
    mechanic-vectors/
    execution-vectors/
    projection-vectors/
  CMakeLists.txt
```

The exact physical layout can change. The invariant is that all C++ additions remain under the target package plus immutable registry authority. No existing language provider or central target switch should change.

### 8.2 Proposed C++ registration

The following illustrates the information a generic registry needs. References must resolve to immutable digests before any provider is loaded.

```json
{
  "registrationType": "language-target-registration.v1",
  "targetId": "cpp",
  "displayName": "C++",
  "status": "DECLARED",
  "bindingRef": "binding/scenario-kernel-cpp.binding.json",
  "projectionProfileRef": "projection/scenario-kernel-cpp.projection.json",
  "toolchainProfileRef": "projection/target-toolchain-profile.json",
  "managedExtensions": [".cpp", ".cc", ".cxx", ".h", ".hpp", ".hxx"],
  "providers": {
    "structuralRenderer": {
      "providerId": "sda-cpp-structural-renderer.v1",
      "implementationRef": "providers/structural-renderer",
      "implementationDigest": "sha256:<digest>"
    },
    "executionRenderer": {
      "providerId": "sda-cpp-execution-renderer.v1",
      "implementationRef": "providers/execution-renderer",
      "implementationDigest": "sha256:<digest>"
    },
    "shapeObserver": {
      "providerId": "sda-cpp-shape-observer.v1",
      "implementationRef": "providers/projected-shape-observer",
      "implementationDigest": "sha256:<digest>"
    },
    "sourceMechanicObserver": {
      "providerId": "sda-cpp-source-mechanic-observer.v1",
      "implementationRef": "providers/source-mechanic-observer",
      "implementationDigest": "sha256:<digest>"
    },
    "toolchainDriver": {
      "providerId": "sda-cpp-cmake-toolchain.v1",
      "implementationRef": "providers/toolchain-driver",
      "implementationDigest": "sha256:<digest>"
    }
  },
  "supportedContracts": {
    "mechanicTaxonomy": "projected-execution-mechanic-taxonomy.v1",
    "mechanicProgram": "mechanic-program.v1",
    "sterilityEvidence": "projected-artifact-mechanical-sterility.v2"
  }
}
```

`status: DECLARED` creates no conformance claim. Promotion to `IMPLEMENTING` activates the same discovered obligations used by every other language.

### 8.3 C++ policy belongs in profiles and providers

C++ introduces real embodiment decisions. They must be explicit rather than leaking into shared graph builders.

| C++ concern | Target profile or provider responsibility | Must remain canonical |
|---|---|---|
| Language standard | Pin an admitted baseline such as C++20 or C++23 | Mechanic meaning and contract identity |
| Header/source layout | Namespace, include roots, header/source grouping, include guards or modules | Semantic object graph |
| Nullability | `std::optional`, pointer policy, or another admitted representation | Difference between absent, null, and present |
| Closed alternatives | `std::variant`, enum, or admitted tagged-union representation | Alternative identities and discrimination |
| Failure transport | Exceptions, result/expected type, or another admitted runtime profile | Failure codes, matching, containment, and disposition |
| Cancellation | For example, `std::stop_token` in an admitted invocation profile | Cancellation meaning and testimony |
| Ownership | Value, reference, smart-pointer, copy/move, and lifetime policy | Contract cardinality and identity |
| JSON representation | Registered JSON value/serializer provider | Canonical serialization and validation semantics |
| Collection types | `std::vector`, maps, ordered maps, and iteration adapter | Canonical traversal and ordering |
| Build execution | CMake/compiler/CTest driver and argv | Toolchain obligation and evidence shape |
| Source inspection | Clang tooling, compiler AST, or another admitted parser | The 12-mechanic classification and disposition |

Unordered container traversal, host locale, implementation-defined integer width, compiler-specific exception text, pointer addresses, build paths, and timestamps must never enter deterministic plan or evidence identity.

### 8.4 Data-driven toolchain execution

The current toolchain adapter embeds per-language commands and switches. The replacement should resolve a registered toolchain driver and a closed profile containing safe argument arrays, working-directory roles, timeouts, expected artifacts, and evidence parsers.

A C++ profile could declare operations such as:

```text
availability: cmake --version
configure:    cmake -S <source-role> -B <build-role> -DCMAKE_CXX_STANDARD=<profile>
compile:      cmake --build <build-role> --target <target-role>
test:         ctest --test-dir <build-role> --output-on-failure
```

These are illustrative operations, not shell strings to execute blindly. The admitted driver substitutes governed path roles into argv entries, enforces workspace containment, captures process evidence, and rejects undeclared commands.

### 8.5 C++ sterility observation

The generic sterility evaluator must not learn C++ syntax. A C++ source observer should parse all managed C++ source and header extensions and emit normalized observations such as:

```text
conditional-control
loop-control
exception-region
failure-emission
value-construction
serializer-invocation
normalizer-invocation
validator-invocation
alternative-resolution
retry-control
state-write
untraced-text-dependent-decision
```

The shared classifier maps those observations to the canonical 12 mechanics. Macro expansion, templates, overloaded operators, RAII cleanup, preprocessor conditionals, generated headers, and code outside the compilation database require explicit coverage rules. A file omitted from the compilation database or parser inventory must block sterility admission rather than silently disappear.

### 8.6 C++ onboarding workflow after refactoring

The intended workflow is:

1. Add the C++ target package and `language-target-registration.v1` document.
2. Register immutable provider and authority digests.
3. Run generic language-declaration admission; no schema enum edit is required.
4. Run generic structural projection and shape observation through the registered C++ providers.
5. Run generic execution and mechanic projection through the same canonical mechanic programs used by existing targets.
6. Execute the shared conformance corpus through the registered CMake/CTest driver.
7. Resolve all 12 mechanics to admitted platform suppliers and publish strict sterility evidence.
8. Promote the binding from `DECLARED` to `IMPLEMENTING` only after all discovered obligations close.
9. Invoke every CLI workflow with `--language cpp`; help and validation come from the registry.

### 8.7 C++ extensibility gate

The refactoring must meet all of these conditions before it is considered complete:

- `cpp` is not added to any central TypeScript union or JSON Schema enum;
- no shared `switch`, conditional, command map, extension map, or promotion override is edited;
- the CLI discovers and displays C++ from admitted registration data;
- generic tests discover C++ rather than update fixed expected-language arrays;
- C++ uses the same mechanic authority and vector corpus as existing targets;
- C++ adds no private semantic transformation engine;
- all C++-specific decisions are closed profile fields or registered provider behavior;
- a missing or unadmitted provider fails closed with a typed disposition;
- removing the C++ registration removes it cleanly from discovery without editing code;
- an intentionally minimal synthetic target can be registered using the same path, proving the mechanism is not secretly C++-specific.

The last condition is important. C++ is the next real target, but a small synthetic target should verify that the registry abstraction is genuinely open and not another five-plus-one hardcoded design.

---

## 9. Converting the tools to projected deterministic capabilities

### 9.1 Decompose tools into observation, decision, effect, and proof

Every tooling path should be split into four explicit responsibility kinds.

| Responsibility kind | Examples | Deterministic? |
|---|---|---|
| Observation | Read admitted files, parse a target AST, query toolchain availability, observe a digest | No; produces immutable facts through a port |
| Decision/plan | Classify mechanics, select provider, derive projection graph, decide retry/fallback/admission | Yes, given admitted facts and authority |
| Effect | Materialize files, invoke compiler, publish evidence, wait, persist state | No; executes an admitted plan through a port |
| Proof | Compare facts with obligations, compute coverage, emit normalized findings and digests | Yes, given admitted evidence |

This decomposition is especially important for `retry`, `state-mutation`, `serialization`, and `validation`, where today a single helper can easily combine policy with I/O.

### 9.2 Convert mechanical sterility first

The current sterility tool should become the reference projected deterministic tooling capability.

#### Inputs

- projection manifest and complete file inventory;
- file content digests and source origins;
- target language/profile identifier;
- mechanic taxonomy digest;
- target detector provider digest;
- recognized seam manifest containing generated artifact digests;
- source-mechanic observations from the target parser;
- authority/source-pointer coverage.

#### Deterministic processing

1. Verify inventory and digest closure.
2. Verify every executable artifact has an admitted origin.
3. Normalize target observations into canonical mechanic observations.
4. Classify each observation against the 12-mechanic taxonomy.
5. verify that an allowlisted seam matches an admitted generated-artifact digest, rather than a hardcoded source regular expression.
6. Verify that every behavior-bearing node traces to authority or an admitted platform capability.
7. Aggregate counters in taxonomy order.
8. Produce `PURE_PROJECTION_CONFORMS` only when all counters are zero, provenance is complete, and no file is uninspected.

#### Outputs

- a closed counter object with exactly the 12 mechanic IDs;
- precise findings with file, span/node, mechanic, detector, and source pointer;
- file-coverage totals and uninspected-file count;
- taxonomy, target-profile, provider, projection-plan, and artifact digests;
- final disposition.

### 9.3 Use language-specific observation providers, not language-specific policy

Target parsers are legitimately language-specific. Their output should not decide admission. For example:

```text
Node/TypeScript parser  --+
C# Roslyn inspector      |
Java parser              +--> source-mechanic-observation.v1
Python AST inspector     |
Go parser               --+
C++ parser              --+
                                |
                                v
                   one deterministic classifier
```

An observation can say “conditional node controls value selection” or “call resolves to a serializer provider.” The generic classifier maps that fact to `branch` or `serialization`, applies origin and authority rules, and emits the disposition.

### 9.4 Compile tooling bindings into a run plan

The following existing documents should become executable inputs rather than descriptive metadata:

- capability scenarios;
- responsibility-provider bindings;
- observation/evaluator bindings;
- provider requirements;
- interface authority;
- admitted provider registry;
- schema and mechanic authority digests.

The compiler should emit a `capability-run-plan.v1` containing:

```text
scenario order
input contract admission
provider ID and immutable implementation digest
required observation/effect ports
evidence contract admission
obligation evaluator ID and digest
testimony sequence
failure closure
output identity and digest policy
```

The generic `ToolCapabilityHost` should execute that plan. Interfaces should supply input and render output; they should not reconstruct provider wiring or scenario order.

### 9.5 Deterministic identity

For any plan or evidence output, identity should include:

```text
canonical input digest
mechanic/capability authority digest
target profile digest, when relevant
provider algorithm digest
ordered dependency fact digests
schema version
```

Observation time belongs in a testimony envelope and must not alter the deterministic plan digest. File-system locations should be represented by governed logical references rather than host-absolute paths where reproducibility matters.

---

## 10. Proposed mechanic-to-capability mapping

The platform catalog should make the following relationship explicit. Names below are recommendations; they do not assert that these capability IDs already exist.

| Governed mechanic | Recommended deterministic capability | Existing higher-level platform mechanics that may supply it |
|---|---|---|
| `branch` | `predicate-selection.v1` | `semantic-execution`, `authority-driven-transformation`, `transition-binding-projection` |
| `iteration` | `ordered-collection-evaluation.v1` | `semantic-execution`, `authority-driven-transformation` |
| `exception-handling` | `failure-disposition.v1` | `scenario-invocation`, `telemetry-observation` |
| `throw` | `typed-failure-emission.v1` | `scenario-invocation`, `interface-delivery` |
| `object-construction` | `contract-value-construction.v1` | `authority-driven-transformation`, `artifact-result-delivery` |
| `serialization` | `canonical-serialization.v1` | `canonicalization`, `interface-delivery`, `artifact-result-delivery` |
| `normalization` | `declared-normalization.v1` | `canonicalization`, `authority-driven-transformation` |
| `validation` | `contract-admission.v1` | `schema-admission`, `contract-document-reading` |
| `fallback` | `ordered-alternative-resolution.v1` | `authority-resolution`, `semantic-execution` |
| `retry` | `retry-disposition.v1` | `scenario-invocation`, `telemetry-observation` |
| `state-mutation` | `state-transition-planning.v1` | `transition-binding-projection`, `durable-artifact-materialization` |
| `meaning-hidden-in-text` | `semantic-provenance-assurance.v1` | Assurance over all platform mechanics; not a runtime supplier |

One higher-level platform capability may supply multiple mechanics, but the catalog must declare and prove that relationship. An inferred relationship based on implementation source is insufficient for admission.

---

## 11. Migration roadmap

### Phase 0 — ratify authority and close the proof contract

1. Add `projected-execution-mechanic-taxonomy.v1` with exactly the 12 IDs.
2. Define normative descriptions and category for each mechanic.
3. Upgrade mechanical-sterility evidence to v2 with closed findings and complete file coverage.
4. Make the tooling contract reference or derive from the kernel contract.
5. Constrain violation mechanics to the taxonomy and verify counter consistency.
6. Record the existing v1 regex scanner as a transitional detector with explicit limitations.

**Exit criteria:** one authority digest drives schema, TypeScript type, counter order, report order, and test enumeration.

### Phase 1 — open the language-target registry

1. Replace language enums with registry-validated language identifiers.
2. Add `language-target-registration.v1` and `target-toolchain-profile.v1`.
3. Replace central provider/observer maps with digest-verified provider-bundle resolution.
4. Move naming, file layout, managed extensions, promotion policy, and toolchain operations into profiles or provider contracts.
5. Generate CLI language choices and test matrices from admitted registrations.
6. Register current targets through the new path before adding C++.

**Exit criteria:** current C#, Go, Java, Node, and Python workflows pass without a central target list, and a synthetic target can be discovered without modifying shared source.

### Phase 2 — project the pure mechanic core

Implement typed authorities and shared evaluators for:

```text
branch
iteration
object-construction
normalization
serialization
validation
```

Add normative vectors for null, absence, empty collections, nested objects, Unicode, numeric representation, ordering, duplicate keys, invalid contracts, and unsupported operations.

**Exit criteria:** Node, C#, Java, Python, and Go produce equivalent canonical outputs and findings for the same vector corpus or report an explicit unsupported profile that blocks admission. The vector runner obtains its targets from the registry.

### Phase 3 — project resolution and failure mechanics

Implement:

```text
fallback
exception-handling
throw
retry decision
```

Separate failure observation from failure disposition and retry decision from scheduling. Define cancellation, uncertain-side-effect, idempotency, exhaustion, and quarantine semantics.

**Exit criteria:** target runtimes may use different native failure mechanisms but emit the same canonical disposition and testimony.

### Phase 4 — project state transition semantics

Implement `state-transition-planning.v1` with explicit prior version, event, transition, invariants, next state, and effect plan. Keep persistence and publication behind admitted ports with compare-and-swap or transaction evidence.

**Exit criteria:** next-state derivation is reproducible; commit effects are separately attributable and idempotent.

### Phase 5 — replace lexical sterility proof

1. Introduce target parser/AST observation providers.
2. Normalize observations to `source-mechanic-observation.v1`.
3. Replace exact source-template regexes with digest-bound generated-artifact manifests.
4. Require complete executable-file coverage, including Go and registered C++ extensions.
5. Add semantic provenance checks for `meaning-hidden-in-text`.

**Exit criteria:** the proof reports precise source locations and cannot pass an uninspected or untraceable executable artifact.

### Phase 6 — project the tooling runtime

1. Compile binding authority into `capability-run-plan.v1`.
2. Factor generic provider/evaluator resolution into the local tooling host.
3. Generate CLI/interface dispatch from interface authority.
4. Migrate no-port deterministic scenarios first.
5. Move file, process, clock, network, artifact, and persistence operations behind admitted effect ports.

**Exit criteria:** adding a deterministic tooling scenario requires authority, contracts, a registered provider, vectors, and interface declaration, but no new central dispatch branch.

### Phase 7 — onboard C++ through the new extension path

1. Add the C++ registration, binding, projection profile, provider bundle, platform runtime, and toolchain profile.
2. Project structural contracts and execution mechanics from canonical authority.
3. Implement the C++ source-mechanic observer and complete compilation-database coverage.
4. Run the shared mechanic, execution, projection, and sterility corpora.
5. Publish platform capability resolution and cross-language equivalence evidence.
6. Promote C++ to `IMPLEMENTING` only when every discovered obligation closes.

**Exit criteria:** C++ is admitted without changing existing central code, schemas, CLI routing, tests, or mechanic semantics. The repository diff for onboarding is confined to new C++ target files and immutable registration/evidence artifacts.

---

## 12. Verification strategy

### 12.1 Taxonomy and schema tests

- Assert that governance, kernel evidence, tooling evidence, reports, and generated fixtures resolve the same taxonomy digest.
- Reject missing, duplicate, unknown, or reordered mechanic declarations where order participates in canonical output.
- Verify that every violation count equals the aggregate of its detailed findings.
- Reject evidence containing uninspected executable files.

### 12.2 Determinism tests

- Execute every pure mechanic vector twice and require byte-identical canonical output.
- Vary host OS, file location, environment variables, locale, and time zone without changing output.
- Randomize input object insertion order and require stable canonical results.
- Verify that time and host paths affect testimony metadata only when explicitly admitted.

### 12.3 Cross-language equivalence tests

- Run one canonical corpus through every active target provider.
- Compare canonical output, failure code, disposition, transition ID, and ordered testimony.
- Include negative vectors and unsupported-profile vectors.
- Require exact provider/profile digests in the evidence.

### 12.4 Sterility tests

- Add one positive and one negative fixture for every mechanic in every supported source language.
- Include comments and strings containing mechanic-like tokens to prevent false positives.
- Include target-native constructs that the v1 regex scanner misses.
- Verify generated seam identity by manifest digest.
- Insert a behavior-bearing node with no authority pointer and require `meaning-hidden-in-text`.

### 12.5 Effect-isolation tests

- Retry decisions must not wait or reinvoke.
- State-transition planning must not persist.
- Serialization must not read or write files.
- Validation must not fetch schemas implicitly.
- Fallback selection must not probe candidates.
- Effect providers must reject plans with stale authority or provider digests.

### 12.6 Language-extension tests

- Discover targets exclusively from admitted registrations.
- Register a synthetic target fixture and require it to appear in generic CLI help, validation, and test enumeration without a central source edit.
- Reject duplicate target IDs, stale provider digests, unsupported contract versions, escaping provider references, and unadmitted toolchain commands.
- Remove the synthetic registration and require it to disappear from all discovery surfaces.
- Onboard the C++ registration through the same tests.
- Enforce the C++ change budget by asserting that no shared target union or target-name branch is introduced.

---

## 13. Risks and controls

| Risk | Consequence | Control |
|---|---|---|
| Treating syntax as semantics | False positives, false negatives, and target-specific drift | Target AST observations plus one canonical classifier |
| Moving effects into “deterministic” capabilities | Hidden nondeterminism and unsafe replay | Observation/decision/effect/proof split with explicit ports |
| Projecting mechanic logic into consumer code | Violates the mechanical-sterility invariant | Project authority and provider registrations; retain a minimal seam |
| Over-generalizing target differences | Lowest-common-denominator runtime design | Closed target profiles with explicit supported/adapted/unsupported evidence |
| Silent unsupported behavior | Cross-language semantic divergence | Fail closed with a typed missing-capability or unsupported-profile disposition |
| Retry after uncertain side effects | Duplicate external actions | Require idempotency and side-effect-certainty facts before `RETRY` |
| Ambient serialization or normalization defaults | Digest and behavior drift | Pin encoding, locale, Unicode, number, ordering, and escaping profiles |
| Allowlist drift | Unreviewed code bypasses sterility proof | Digest-bound generated-artifact manifests and provenance validation |
| Bootstrap circularity | Projector must project itself before it can run | Admit a versioned bootstrap compiler and require reproducible self-hosting evidence |
| Taxonomy expansion without migration | Evidence and reports become incomparable | Version the taxonomy and require explicit evidence-profile migration |
| Dynamic provider registration loads untrusted code | Tooling compromise or authority bypass | Resolve only admitted provider IDs with verified implementation digests and compatible contract versions |
| C++ preprocessor, templates, or generated headers escape inspection | False sterility result | Require compilation-database coverage, preprocessor-aware observation, generated-file manifests, and zero uninspected files |
| C++ implementation-defined behavior enters evidence | Cross-compiler drift | Pin standard/profile, canonical numeric and serialization rules, ordering, compiler identity, and supported toolchain matrix |

---

## 14. Recommended first implementation slice

The first slice should convert mechanical sterility and a small pure mechanic subset together.

### Deliverables

1. `projected-execution-mechanic-taxonomy.v1` containing the 12 governed IDs.
2. `projected-artifact-mechanical-sterility.v2` with strict findings and coverage.
3. Generated TypeScript mechanic type/counter initialization from the taxonomy.
4. A normalized source-observation contract.
5. A Node/TypeScript AST observation provider as the first detector.
6. Deterministic classifier and evaluator independent of Node syntax.
7. Typed authority and vectors for `branch`, `object-construction`, and `validation`.
8. Digest-bound seam manifests replacing Node exact-template regex trust.
9. A compiled `capability-run-plan.v1` for `prove-mechanical-sterility`.
10. Cross-run byte-determinism and negative-fixture tests.
11. `language-target-registration.v1` and provider-bundle resolution with all five current targets registered.
12. A synthetic target fixture proving zero central dispatch changes.
13. A `DECLARED` C++ registration and target-profile skeleton validated through the generic admission path.

### Why this slice

- It converts an existing no-port tooling scenario with a clear obligation.
- It removes hardcoded duplication around the canonical taxonomy.
- It proves the observation-versus-decision boundary.
- It establishes the evidence model required for every later mechanic.
- It produces immediate assurance value without first rewriting all platform runtimes.
- It removes the closed-world target seam before C++ implementation work can reinforce it.

### Acceptance criteria

- All 12 identifiers originate from one authority digest.
- The tooling schema is at least as strict as the kernel schema.
- The evaluator reports file and syntax-node provenance for every violation.
- Comments and string literals do not create control-flow false positives.
- An uninspected executable file fails closed.
- A modified generated seam fails its manifest digest check.
- Two runs over identical facts produce byte-identical evidence excluding an explicitly separate testimony envelope.
- The existing `PURE_PROJECTION_CONFORMS` artifacts can be regenerated or receive an explicit migration disposition.
- CLI help, generic workflows, and test enumeration derive target IDs from admitted registrations.
- The C++ declaration is accepted without editing a central language enum, union, switch, or fixed-language test array.

---

## 15. Definition of done

This refactoring is complete when:

- the 12 mechanics exist once as admitted semantic authority;
- projected consumer artifacts remain zero-mechanic seams;
- every mechanic resolves to a named admitted platform capability or to an explicit assurance-only category;
- mechanic policy is represented as typed authority rather than repeated source logic;
- target profiles contain embodiment differences only;
- deterministic providers have no ambient inputs;
- effects are represented as plans and executed through admitted ports;
- every target executes the same normative mechanic vectors;
- unsupported mechanics fail closed;
- sterility evidence covers every executable artifact and reports precise provenance;
- capability bindings compile into executable run plans;
- CLI and other interfaces no longer own scenario dispatch or provider construction;
- cross-language evidence proves semantic equivalence rather than only source presence or catalog claims.
- C++ can be added by supplying one target package and admitted registration/evidence artifacts, with no central language-specific source edits;
- an additional synthetic target proves the extension path is generic rather than C++-special-cased.

---

## 16. Team review checklist

### Taxonomy

- [ ] Are these exactly the 12 mechanics governed by v1?
- [ ] Is `meaning-hidden-in-text` correctly treated as assurance rather than a runtime opcode?
- [ ] Do any mechanics require narrower normative definitions before schema work begins?

### Deterministic boundary

- [ ] Is the observation/decision/effect/proof split acceptable?
- [ ] Are retry, fallback, and state transition decisions cleanly separated from their effects?
- [ ] Which ambient runtime defaults must be explicitly prohibited?

### Cross-language projection

- [ ] Which target differences belong in `target-mechanic-profile.v1`?
- [ ] Must every active target support every mechanic profile, or may a target block admission with `NOT_SUPPORTED`?
- [ ] What canonical value/equality/number/Unicode semantics will the shared vectors enforce?

### C++ extensibility

- [ ] Is the proposed C++ change budget strict enough?
- [ ] Which C++ standard and compiler/toolchain matrix will be admitted first?
- [ ] Will the first C++ failure profile use exceptions, a result type, or both as separate profiles?
- [ ] Which JSON, schema-validation, and source-AST providers will be admitted?
- [ ] How will compilation-database and generated-header coverage be proven complete?
- [ ] Does the provider registry require signed bundles in addition to content digests?

### Assurance

- [ ] Should target AST providers be trusted admitted capabilities or independently reproduced inspectors?
- [ ] What constitutes complete executable-file coverage for each target?
- [ ] Which provenance rule proves that meaning is not hidden in text?

### Tooling

- [ ] Is `prove-mechanical-sterility` approved as the first projected deterministic tooling capability?
- [ ] Should local tooling reuse the provider/evaluator resolution model from the durable orchestrator?
- [ ] What bootstrap compiler and provider-digest process will be admitted?

---

## 17. Conclusion

The architecture does not need a new mechanic list. It needs to operationalize the existing 12-item taxonomy as immutable, executable authority.

The semantic policy for branching, iteration, failure handling, value construction, serialization, normalization, validation, fallback, retry, and state transition is language-neutral. Native syntax and physical effects are not. SDA should therefore project typed mechanic authority into admitted target runtimes while keeping consumer artifacts mechanically sterile.

The tooling should follow the same rule. Target-specific inspectors observe facts; deterministic capabilities classify, decide, and prove; admitted effect providers apply plans. Once binding authority compiles into generic capability run plans, the tools stop being TypeScript procedures that describe SDA and become SDA capabilities that execute under the same authority, determinism, and testimony model they enforce.

C++ is the practical proof of the refactoring. If adding it still requires edits across central schemas, unions, switches, registries, CLI code, and shared tests, the architecture remains language-coupled. If C++ arrives through a bounded target package, admitted provider registration, closed profiles, and the shared mechanic corpus, SDA will have a genuinely data-driven language extension model rather than a larger hardcoded language list.
