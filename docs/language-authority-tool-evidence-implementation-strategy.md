# Language, authority, tool, and evidence implementation strategy

- **Status:** Revised after team review; proposed for approval
- **Date:** 2026-08-11
- **Repository baseline:** `7d34d07` (`main`)
- **Scope:** the semantic tool plane, provider resolution, agent-facing MCP projection, and migration of existing SDA platform and UI mechanics

## Decision requested

Adopt the following architectural sentence as the target boundary:

> **Language expresses. Authority defines. Tools realize. Evidence proves.**

Apply it as a simplification of implementation taxonomy, not as a claim that every non-language artifact is literally a tool.

- Programming languages, natural languages, DSLs, forms, graphs, and structured documents are expression surfaces.
- Admitted SDA authority is the provider-independent definition of meaning.
- A tool capability begins as canonical Gherkin feature authority and companion structured authority defining a bounded, provider-independent mechanic that can be resolved and invoked.
- A provider is an admitted implementation of one or more tool capabilities.
- Evidence records what was requested, selected, performed, observed, and admitted.
- MCP is the preferred agent-facing projection of the tool plane. It is not the owner of capability meaning and is not a required internal transport between components.

Every independently resolvable tool capability must trace to one canonical feature before provider implementation or MCP projection. That feature is the human-readable governed implementation request. Its companion structured authority closes the scenario, contract, effect, obligation, evidence, and provider requirements that make the request executable through the Agentic Harness.

The implementation should evolve the repository's existing capability catalogs, provider snapshots, realization plans, presentation protocol, and evidence contracts. It should not introduce a parallel orchestration model.

## Review correction incorporated

The review's omission finding is accepted. This revision:

- makes canonical feature lineage mandatory in `sda-tool-capability.v1`;
- adds feature-before-provider and governed Harness implementation laws;
- adds implementation-obligation and provider-candidate contracts so a feature can become a bounded Harness work item without allowing model output to self-admit;
- moves feature and companion-authority closure ahead of catalog, provider, resolver, and MCP work;
- makes feature/provider coverage a computed architecture-runway backlog; and
- blocks MCP projection until feature, capability, provider, and interface admission are complete.

## Executive summary

The proposed simplification is directionally correct and is already visible in the repository:

- `languages/` now contains programming-language ecosystems, while runtimes and presentation frameworks live beneath their owning ecosystems.
- capability authority lives outside language implementations;
- realization planning already binds semantic responsibilities to providers from a digest-pinned catalog;
- the consumer compiler already resolves required mechanics to admitted platform capabilities;
- the UI presentation protocol already separates target-neutral presentation meaning from a React embodiment provider; and
- `interface-binding.v2` already recognizes MCP as an interface kind.

The missing piece is one common, machine-resolvable tool plane. Today, related facts are split across the SDA tooling catalog, consumer platform capability catalog, realization provider catalog, target registries, UI provider registry, hard-coded TypeScript provider registries, and interface declarations. These artifacts express compatible ideas but do not yet form one discovery, resolution, invocation, and evidence circuit.

The recommended implementation is incremental:

1. ratify the vocabulary and ownership laws;
2. close a canonical feature, scenario authority, fixtures, expected experience, and evidence requirements for every first-wave capability;
3. define canonical tool-capability, implementation-obligation, provider-candidate, provider, resolution, invocation, and evidence contracts;
4. submit open target obligations to the Agentic Harness and retain its output as candidate testimony rather than provider admission;
5. promote conforming candidates and compile only admitted providers into one immutable provider-catalog snapshot;
6. resolve every invocation to a digest-pinned plan before effects occur;
7. prove the circuit with a read-only structural inspection capability;
8. project feature-complete admitted capabilities into MCP without embedding provider choice in the MCP surface;
9. migrate UI compilation, materialization, interaction, observation, and parity mechanics into the same plane; and
10. retire special-purpose registries only after compatibility and conformance gates pass.

This does not discard the current UI work. It identifies that work as the source of canonical platform features, reusable tool capabilities, and native provider claimants.

## Architectural boundary

### Capability birth and provider-promotion flow

```text
discovered mechanic
     |
     v
canonical feature authored
     |
     v
scenario and companion authority closed
     |
     v
tool capability admitted
     |
     v
target implementation obligation opened
     |
     v
Agentic Harness proposes or realizes candidate
     |
     v
projection, cross-apply, and conformance
     |
     v
provider admitted
     |
     v
interface, including MCP, becomes projectable
```

The canonical feature is the governed reason that the tool exists. The implementation obligation is the governed request to close missing provider coverage. Agentic Harness output is candidate implementation and testimony; SDA conformance and promotion remain the only path to provider admission.

An existing provider enters the same circuit through a retrospective adoption obligation. Existing code is not grandfathered into the common catalog without feature lineage and current conformance evidence.

### Runtime resolution and invocation flow

```text
human / agent
     |
     v
expression language or interface
     |
     v
intent admission and semantic authority
     |
     v
provider-independent capability requirements
     |
     v
deterministic tool resolution plan
     |
     v
admitted provider invocation
     |
     v
effect and observation
     |
     v
digest-bound evidence and admission
```

The authority-to-effect flow is canonical. MCP, CLI, API, SDK, UI, and agent bindings are interface projections over it.

### Primitive concepts

| Concept | Definition | Owns | Must not own |
| --- | --- | --- | --- |
| Expression language | A grammar or symbolic surface through which meaning or instruction is expressed | syntax, grammar, representation rules | admitted scenario meaning or provider selection |
| Authority | Versioned, admitted data defining intent, features, scenarios, responsibilities, obligations, contracts, and policies | semantic meaning and constraints | framework mechanics or ambient runtime decisions |
| Tool capability | A provider-neutral mechanic rooted in one canonical feature and companion structured authority that can be independently resolved and invoked | feature and scenario lineage; input, outcome, failure, effect, determinism, and evidence requirements | implementation technology or business meaning not present in authority |
| Implementation obligation | A target-scoped, authority-pinned request to supply missing provider coverage | required target, profile, proof, and completion disposition | authority to admit its own candidate |
| Provider | An admitted implementation that supplies a tool capability in a bounded environment | physical mechanics, target adaptation, native dependencies | the capability's semantic definition |
| Interface projection | A delivery surface such as MCP, CLI, API, SDK, UI, message, or RPC | transport shape, authentication handoff, protocol adaptation | provider selection or capability semantics |
| Evidence | An attributable record of resolution, invocation, observation, and disposition | lineage, digests, testimony, findings, and admission state | retroactive invention of meaning |

### Repository meaning of `language`

The broader architecture can recognize English, Gherkin, JSON, diagrams, and programming languages as expression surfaces. The repository's `languages/` directory should retain its narrower accepted meaning: programming-language ecosystems that own native implementations.

This distinction avoids reopening ADR-0008 or creating top-level roots for English, Gherkin, JSON, React, Node, or MCP.

### Repository meaning of `tool`

A technology is not an admitted tool merely because it exists in the dependency graph.

React, OpenCV, Kafka, a compiler, a database, a browser, or an LLM becomes a provider in SDA only when all of the following are true:

1. a canonical feature states the human-readable promise and scenario boundary;
2. companion structured authority defines a provider-independent capability;
3. input, outcome, failure, effect, obligation, and evidence contracts are closed;
4. a target implementation obligation identifies why a provider claimant is needed;
5. the implementation is registered with feature, capability, obligation, identity, and digest lineage;
6. environment and policy constraints are explicit;
7. conformance evidence is reachable and current;
8. resolution can select it without inspecting hidden implementation details; and
9. invocation emits the required evidence.

Libraries can remain internal provider dependencies. Not every class, function, or executable should become a separately discoverable tool.

### Canonical Gherkin carries the promise

The feature must describe why the capability matters and what observable experience it promises. It must not restate an RPC schema in Given/When/Then form.

```gherkin
@capability:inspect-target-structure
@root-scenario:observe-target-semantic-structure
Feature: Inspect the semantic structure of an implementation target

  As an architecture verifier
  I want the structure of an admitted target implementation to be inspected
  So that its embodiment can be compared with canonical semantic authority

  @scenario:observe-target-semantic-structure
  Scenario: Observe the semantic structure of an admitted target
    Given an admitted implementation target and its authority identity
    When its semantic structure is inspected
    Then structural testimony is available for conformance evaluation
```

The feature carries the human-readable promise and stable scenario address. Companion structured authority carries exact input and outcome contracts, target identity, effect classification, required inspector capability, structural-testimony contract, failure dispositions, environments, cross-apply obligations, and evidence rules.

The anti-pattern is a feature that says only "Given a path string, when the tool is invoked, then JSON is returned." That describes transport mechanics and does not establish a semantic reason for the tool to exist.

## Architectural laws

1. **Feature before provider.** Every independently resolvable tool capability must have admitted canonical Gherkin feature authority before provider implementation begins. The feature defines the human-readable promise and scenario boundary; companion structured authority defines the exact machine semantics.
2. **Harness implementation is governed.** An admitted tool feature creates target-scoped implementation obligations that may be submitted to the Agentic Harness. Harness output is a provider candidate and testimony, never self-admission.
3. **Capability meaning precedes provider selection.** A scenario requires a semantic capability, never a framework by name unless the framework itself is an explicit operator constraint.
4. **Providers perform bounded mechanics.** They cannot reinterpret consumer, scenario, or presentation meaning.
5. **Resolution precedes effects.** Every effectful invocation is backed by an immutable, content-addressed plan.
6. **MCP projects feature-complete authority.** MCP names and human-readable promises derive from canonical feature authority; schemas, effects, and evidence rules derive from companion capability contracts. Neither is handwritten beside provider code.
7. **MCP does not choose providers.** The resolver selects an admitted provider under policy; the interface invokes the pinned plan.
8. **Interface choice does not change capability meaning.** The same capability can be projected to MCP, CLI, API, SDK, UI, or an in-process port.
9. **Provider substitution is explicit and attributable.** A changed provider or implementation digest produces a changed resolution-plan digest.
10. **Effects are classified before exposure.** Read, write, external, privileged, and destructive behaviors are visible to policy and the invoking interface.
11. **Evidence is part of the contract.** Success without required testimony is not an admitted success.
12. **Language ecosystems own native code.** The common tool plane owns contracts and resolution; it does not centralize every provider implementation under `tools/`.
13. **The Scenario Kernel remains small.** Feature authoring, implementation coordination, tool discovery, MCP transport, framework selection, and catalog reconciliation stay outside the five-step kernel.
14. **Failure is closed and typed.** Missing, ambiguous, unauthorized, incompatible, unproven, and unavailable providers never trigger an inferred fallback.

## Current repository fit

The target architecture is an evolution of existing work, not a replacement for it.

| Existing artifact | Current role | Target use |
| --- | --- | --- |
| `capabilities/sda-tooling/catalog.json` | Catalog of SDA maintenance and projection capabilities | Remains the semantic catalog for tooling capabilities; contributes capability definitions to the common tool plane |
| `kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json` | Admitted target-specific platform suppliers and mechanics | Migrates through a compatibility compiler into canonical provider definitions |
| `capabilities/sda-tooling/realization-planning/contracts/provider-catalog-snapshot.schema.json` | Digest-pinned provider selection input | Becomes the common immutable resolution snapshot, extended only where tool invocation needs additional contract facts |
| `realization-plan.schema.json` | Pins responsibility-to-provider bindings and policy decisions | Remains the outer plan authority; tool-resolution plans specialize or are embedded within it rather than competing with it |
| `kernel/schemas/responsibility-provider-binding.schema.json` | Separates semantic responsibility from operational provider choice | Continues as the binding law; provider selection must remain outside capability meaning |
| `capabilities/sda-platform/ui-presentation-protocol/provider-registry.json` | React-specific UI embodiment discovery | Becomes a compatibility input until UI providers use the common provider contract |
| structural and execution provider registries under `tools/src/projection/providers/` | In-process target dispatch | Replace hard-coded registration with compiled provider facts while retaining the current provider implementations |
| `kernel/schemas/provider-profile.schema.json` | Deployment and operational characteristics | Remains an operational profile; it must not be overloaded with semantic tool contracts |
| `interface-binding.v2.schema.json` | Canonical interface kinds, including MCP | Supplies interface intent; a new projector derives the actual MCP surface |
| UI and execution testimony schemas | Native observation and proof | Feed the generic tool-execution evidence envelope without losing domain-specific testimony |
| sibling `agentic-harness` workspace | Governs canonical feature authoring, projection, normalized testimony, and cross-target proof | Consumes target-scoped implementation obligations and returns provider candidates plus evidence; never admits its own output |

### Gaps to close

1. Existing tool and platform capabilities do not uniformly require canonical feature lineage.
2. There is no single canonical definition of an invocable tool capability.
3. There is no common implementation-obligation and provider-candidate contract joining SDA tool authority to the Agentic Harness.
4. Provider metadata is fragmented across generic catalogs, consumer catalogs, UI registries, realization snapshots, and code registries.
5. Existing platform entries list mechanics but do not consistently close invocation, failure, effect, authorization, and evidence contracts.
6. MCP exists in the interface vocabulary but is not projected from feature-complete capability authority.
7. Provider discovery and provider resolution are not yet one deterministic, reusable capability.
8. Some registries are target-wide when admission needs to be capability- and feature-scoped.
9. The word `tool` currently refers both to the architectural concept and the TypeScript implementation under `tools/`; the strategy must keep those distinct.

## Target contract model

The following names are proposed working names. The team should ratify semantics before final schema names.

### `sda-tool-capability.v1`

Defines one provider-independent invocable mechanic and binds it to its canonical human-readable promise.

Required content:

- stable capability ID and version;
- canonical feature ID, reference, and digest;
- root scenario ID and complete scenario ID set;
- concise semantic purpose;
- responsibility and mechanic IDs supplied;
- input and outcome contract IDs plus digests;
- canonical failure codes and failure contract;
- effect classification: `NONE`, `READ`, `WRITE`, `EXTERNAL`, `PRIVILEGED`, or `DESTRUCTIVE`;
- determinism classification and admitted ambient inputs;
- idempotency and retry semantics;
- timeout and cancellation semantics;
- required evidence and observation contracts;
- data-classification and authorization requirements;
- composition constraints; and
- eligible interface projections.

The definition must not contain a provider ID, framework name, executable path, host path, or MCP server address.

Feature lineage is required, not descriptive metadata. A missing feature, mismatched feature digest, dangling scenario tag, or scenario set inconsistent with companion authority prevents capability admission.

### `sda-tool-implementation-obligation.v1`

Defines one governed request to close provider coverage for one capability and target profile.

Required content:

- obligation ID and state;
- canonical feature, capability, scenario, contract, and authority digests;
- required target, programming-language ecosystem, environment, and provider profile;
- required mechanics and protocol/embodiment features;
- projection and cross-apply target set;
- fixture, expected-experience, and evidence references;
- allowed implementation origins and sterility constraints;
- existing claimant or cross-apply testimony available to the implementer;
- completion and non-fulfillment dispositions; and
- Harness request identity and lineage when submitted.

An admitted capability with no conforming provider for a required target produces an open implementation obligation. This is explicit `RED` architecture-runway data, not an invitation to insert handwritten glue.

### `sda-tool-provider-candidate.v1`

Defines the non-authoritative result of a Harness run or a retrospective adoption request for existing code.

Required content:

- candidate ID and implementation-obligation ID;
- canonical feature and capability digests;
- proposed provider manifest and implementation digest;
- origin such as projected, Harness-realized, or existing-claimant adoption;
- Harness execution and planning-testimony references when applicable;
- projection, build, fixture, cross-apply, and conformance evidence references;
- unresolved findings and supported target facts; and
- candidate disposition.

A candidate cannot declare itself admitted, update the provider catalog directly, or project an MCP interface. Provider admission remains a separate deterministic SDA decision.

### `sda-tool-provider.v1`

Defines one implementation supplier.

Required content:

- provider ID, version, class, and owner;
- canonical feature, capability, and implementation-obligation lineage;
- owning programming-language ecosystem;
- capability IDs and supported version ranges;
- implementation reference and content digest;
- supported targets, operating systems, architectures, and runtime constraints;
- supported protocol or embodiment feature IDs where a capability has feature-scoped admission, distinct from the canonical Gherkin feature;
- required configuration contract;
- execution mode such as in-process, local process, remote service, or native host;
- operational profile references;
- conformance evidence digest and freshness policy;
- trust state and release state; and
- adapter/interface compatibility facts.

The provider definition does not repeat or weaken capability semantics. It may be published only from a provider candidate whose required conformance and promotion gates have closed.

### `sda-tool-resolution-request.v1`

Carries the admitted facts necessary to choose a provider:

- capability ID and compatible version range;
- required mechanic and feature IDs;
- input and outcome contract digests;
- target and environment profile;
- effect and authorization constraints;
- latency, locality, privacy, residency, and resource constraints where admitted;
- catalog and policy snapshot identities; and
- caller and tenant scope where relevant.

Free-text agent preference is not a resolution constraint until it has been admitted as structured policy data.

### `sda-tool-resolution-plan.v1`

Records the deterministic selection result:

- request, canonical feature, capability authority, and provider-admission digests;
- provider-catalog and policy-snapshot digests;
- selected provider and implementation digest;
- exact input, outcome, failure, and evidence contract digests;
- selected environment and operational profiles;
- authorization and effect decisions;
- rejected candidates with typed reasons;
- projection or adapter binding;
- deterministic resolver identity; and
- plan digest.

This plan should be embedded in or referenced by the existing realization plan when an invocation is part of a larger realization.

### `sda-tool-invocation-request.v1`

Contains only the selected plan reference, admitted input, execution lineage, caller context, and cancellation/deadline information. It cannot override provider choice, policy, or contract identity.

### `sda-tool-execution-evidence.v1`

Provides the common evidence envelope:

- canonical feature, capability, implementation obligation, provider candidate, provider admission, implementation, plan, catalog, policy, and contract digests;
- execution, root, parent, tenant, and correlation lineage;
- canonical input and outcome digests;
- started, completed, failed, or cancelled disposition;
- canonical failure code when applicable;
- effect references and compensation state;
- domain-specific testimony references;
- authorization and policy-decision references;
- evidence completeness disposition; and
- an observation-time envelope that does not alter deterministic plan identity.

UI testimony, structural observations, compiler output, screenshots, traces, and parity findings remain typed evidence documents referenced by this envelope. They are not flattened into an unstructured log.

## Agentic Harness integration

The canonical sibling Agentic Harness already proves this authority chain:

```text
canonical Gherkin + semantic authority + fixture authority
  -> SDA projection
  -> generated consumer runtimes
  -> normalized testimony
  -> cross-target conformance evidence
```

Its `author-canonical-feature` capability also proves recursive feature authoring from bounded, schema-backed model testimony. The tool-plane integration should reuse that circuit rather than invent a second implementation agent.

### Handoff into the Harness

SDA supplies an admitted implementation obligation containing feature and capability authority, fixtures, expected evidence, target profile, provider constraints, and existing cross-apply testimony. The Harness may plan, project, generate, modify, build, and execute within that bounded request according to its admitted capabilities and policies.

The Harness returns a provider-candidate bundle and execution testimony. It does not return an admitted provider. SDA independently validates origin, contracts, sterility, target behavior, cross-apply equivalence, evidence closure, and promotion policy before publishing a provider definition.

```text
SDA tool plane                         Agentic Harness
--------------                         ----------------
canonical feature             ----->   governed implementation request
companion authority                    bounded planning testimony
implementation obligation              candidate realization
fixtures and evidence rules            build and vector execution
target/provider profile        <-----   candidate bundle and testimony

candidate conformance
provider admission
catalog publication
MCP projection
```

### Existing and missing implementations

- A missing target provider creates a prospective implementation obligation that the Harness may realize.
- Existing implementation code creates a retrospective adoption obligation. The Harness and SDA evaluate it as a claimant against the same feature and authority.
- A projected implementation remains disposable and authority-derived.
- A deliberately hand-developed native provider may be a claimant when the capability policy allows that origin, but its source never becomes semantic authority.
- Failure to close one target remains visible as missing coverage; it cannot be waived by success on another target.

### Feature backlog as architecture runway

The tool backlog should be computed from authority rather than maintained as a list of utilities.

| Capability feature | Authority | Required providers | Admitted providers | Open obligations | MCP |
| --- | --- | ---: | ---: | ---: | --- |
| Inspect target structure | `ADMITTED` | 5 | 3 | 2 | `PROJECTABLE` |
| Observe native presentation | `ADMITTED` | 6 | 4 | 2 | `PROJECTABLE` |
| Capture native presentation | `ADMITTED` | 6 | 2 | 4 | `BLOCKED` |
| Compile semantic presentation plan | `DRAFT` | 1 | 0 | 0 | `BLOCKED` |

The values above illustrate the required view; they are not current repository claims. The computed backlog must distinguish semantic completeness, provider coverage, cross-apply coverage, and interface readiness.

### Promotion ladder

```text
DISCOVERED_MECHANIC
  -> FEATURE_AUTHORED
  -> SEMANTIC_AUTHORITY_CLOSED
  -> TOOL_CAPABILITY_ADMITTED
  -> IMPLEMENTATION_OBLIGATION_OPEN
  -> PROVIDER_CANDIDATE_PROPOSED
  -> CROSS_APPLY_AND_CONFORMANCE_CLOSED
  -> PROVIDER_ADMITTED
  -> MCP_PROJECTABLE
  -> MCP_ADMITTED
  -> RUNTIME_EVIDENCE
```

Each transition has its own evidence and disposition. In particular, `FEATURE_AUTHORED` is not capability admission, candidate execution success is not provider admission, and provider admission is not MCP admission.

## Resolution and invocation lifecycle

```text
1. Admit expression
2. Resolve semantic intent
3. Load admitted authority
4. Derive capability requirements
5. Snapshot eligible providers and policy
6. Reject incompatible or unproven candidates
7. Select exactly one provider deterministically
8. Compile and admit the resolution plan
9. Project the selected interface adapter
10. Invoke with plan-pinned input
11. Capture native and canonical testimony
12. Admit the outcome and evidence
```

### Resolution dispositions

The resolver should return one of these closed outcomes:

| Disposition | Meaning |
| --- | --- |
| `RESOLVED` | Exactly one provider satisfies authority, policy, environment, contracts, and evidence requirements |
| `MISSING` | No provider supplies the required capability or feature |
| `AMBIGUOUS` | Policy cannot deterministically choose among equally eligible providers |
| `INCOMPATIBLE` | Candidates exist but conflict with contract, target, environment, or version constraints |
| `UNAUTHORIZED` | The caller or execution scope cannot use the capability or effect class |
| `UNPROVEN` | Implementation exists but required admission evidence is absent, stale, or mismatched |
| `UNAVAILABLE` | An admitted provider is temporarily not invocable under the selected operational profile |

Fallback is a policy decision producing a new plan. It is never an implicit runtime behavior.

## MCP projection strategy

### Role of MCP

MCP is the common agent-facing tooling surface because it provides discovery and structured invocation. It should expose the exact admitted, feature-complete tool universe available to a caller in an environment.

MCP remains below semantic authority and above provider-specific transport:

```text
canonical capability contracts
          |
          v
MCP surface projector
          |
          v
authorization and resolution gateway
          |
          v
digest-pinned provider adapter
```

### Projection rules

1. Reject projection unless canonical feature, scenario, companion authority, provider-admission, and interface-admission lineage is complete.
2. Project stable tool names from capability IDs, not provider or framework names.
3. Derive the human-readable promise from canonical feature authority and exact descriptions from admitted companion authority.
4. Derive input schemas from canonical contracts; do not maintain a second handwritten schema.
5. Publish canonical feature and capability identity so an agent can inspect why the tool exists and what promise governs it.
6. Expose effect, authorization, determinism, availability, and evidence metadata to the gateway and agent where the protocol permits.
7. Filter discovery by caller, tenant, environment, policy, provider admission, and availability.
8. Resolve before invocation and bind the returned plan digest to the execution.
9. Return canonical outcomes plus evidence references, not raw provider-specific result shapes.
10. Keep provider-specific diagnostic detail in typed testimony behind access controls.
11. Version incompatible feature or capability changes under new admitted authority; do not silently mutate an MCP tool.
12. Permit the same capability to have non-MCP projections without semantic drift.

### What MCP must not become

- the source of scenario or capability meaning;
- a projection for feature-incomplete or provider-unproven capabilities;
- a registry of arbitrary executables;
- a way for agents to bypass realization policy;
- a provider-specific naming layer such as `run-react-renderer` when the need is `materialize-semantic-surface`;
- a mandatory network hop for pure in-process mechanics;
- an ungoverned escape hatch for filesystem, shell, cloud, or destructive access; or
- a replacement for native conformance and evidence collection.

## UI as the first broad provider family

UI should move from a special architectural category to a family of tool capabilities. The target-neutral UI presentation protocol remains semantic authority. React, WPF, JavaFX, AppKit, SwiftUI, Qt, and browser DOM implementations become providers.

The family should be decomposed rather than hidden behind one coarse `present-ui` operation.

Each row below must first exist as canonical feature authority. The migration is therefore "admit these platform features and implement their provider ecosystems," not "wrap these functions as tools."

| Proposed tool capability | Character | Current source to reuse |
| --- | --- | --- |
| `compile-semantic-presentation-plan` | Pure and deterministic | UI presentation IR compiler and feature resolution |
| `materialize-semantic-surface` | Effectful | React reference provider and target materializers |
| `execute-interaction-vector` | Effectful and observable | shared UI vector drivers |
| `observe-native-presentation` | Read/observe | target testimony collectors |
| `capture-native-presentation-artifact` | Read/produce artifact | screenshot and native capture mechanics |
| `inspect-presentation-structure` | Read/observe | semantic structural inspectors |
| `compare-experience-parity` | Pure and deterministic | UI parity evaluator |
| `promote-proven-presentation-candidate` | Write/privileged | current quarantine and promotion flow |

```text
features/
  compile-semantic-presentation-plan.feature
  materialize-semantic-surface.feature
  execute-interaction-vector.feature
  observe-native-presentation.feature
  capture-native-presentation-artifact.feature
  inspect-presentation-structure.feature
  compare-experience-parity.feature
  promote-proven-presentation-candidate.feature
```

A request for `materialize-semantic-surface` can constrain environment to Windows and require desktop-native presentation. The resolver may then select an admitted WPF, WinUI, or Qt provider according to policy. The scenario authority does not change.

### UI migration rule

Do not delete, move, or generalize a target implementation merely to make the new vocabulary visible. First author and admit the canonical platform feature, close its companion authority, open a retrospective adoption obligation for each existing claimant, add provider facts beside the owning language ecosystem, compile admitted providers into the common catalog, prove identical plan and testimony behavior, and only then remove the special registry entry.

## Proposed repository shape

```text
capabilities/
  sda-platform/
    tool-plane/
      README.md
      features/
      capabilities/
      contracts/
      capability-catalog/
      implementation-obligations/
      resolution-policies/
      compatibility/

interfaces/
  sda-tool-plane/
    mcp-interface.authority.json
    fixtures/

languages/
  {language}/
    ... existing runtimes and presentation providers ...
    provider-manifests/

tools/src/
  tool-plane/
    authority/
    resolution/
    invocation/
    evidence/
    harness/
    projection/mcp/
    compatibility/
```

The proposed paths are ownership boundaries, not an instruction to duplicate contracts already owned elsewhere. Schema placement should follow the repository's existing authority rules during implementation review.

### Ownership rules

- `capabilities/sda-platform/tool-plane/` owns canonical tool features, companion capability authority, common contracts, implementation obligations, catalog authority, and compatibility policies.
- `interfaces/sda-tool-plane/` owns the canonical MCP interface declaration.
- `languages/{language}/...` owns native provider code and provider manifests.
- `tools/src/tool-plane/` contains the TypeScript reference authority compiler, obligation projector, Harness adapter, resolver, MCP projector, and invocation host adapters.
- the sibling Agentic Harness consumes immutable implementation obligations and returns candidate bundles; it does not own SDA tool authority or catalog publication.
- `artifacts/` receives generated snapshots, plans, projections, and evidence only.
- `kernel/` retains only genuinely kernel-wide primitives and schemas already governed there; the kernel runtime does not gain tool-plane behavior.

## Implementation phases

### Phase 0 - Ratify vocabulary and freeze the boundary

Deliverables:

- an ADR accepting the language/authority/tool/evidence boundary plus feature-before-provider and Harness-implementation laws;
- a glossary distinguishing canonical feature, capability authority, implementation obligation, provider candidate, admitted provider, dependency, interface, and evidence;
- a decision that `languages/` continues to mean programming-language ecosystems;
- an inventory mapping every current catalog and registry entry to feature, capability, obligation, candidate, provider, interface, policy, or evidence; and
- an explicit list of first-wave and deferred capabilities.

Exit criteria:

- no framework or runtime remains modeled as a peer semantic authority;
- no proposed contract makes the Harness, MCP, or a provider the owner of capability meaning;
- the team accepts that missing feature or provider coverage remains explicitly `RED`; and
- the team agrees on whether the common catalog evolves the current platform catalog or is compiled from it during migration.

### Phase 1 - Close canonical features and companion authority

Deliverables:

- a canonical tool-feature authoring profile built on the Harness's existing annotated Gherkin pattern;
- one human-readable canonical feature for every first-wave tool capability;
- companion scenario authority, fixtures, expected experience, effects, failure dispositions, and evidence requirements;
- closed schemas for tool capability, implementation obligation, provider candidate, provider, resolution request, resolution plan, invocation request, and execution evidence;
- required feature ID, feature digest, root scenario, and scenario set lineage in every capability definition;
- a feature/capability closure report for existing catalog entries; and
- compatibility disposition `LEGACY_FEATURE_INCOMPLETE` for providers that have not completed retrospective adoption.

Exit criteria:

- every first-wave capability traces to exactly one admitted canonical feature;
- feature annotations and companion scenario authority agree exactly;
- Gherkin states actor promise and observable behavior rather than restating transport schemas;
- capability contracts cannot be admitted with missing or mismatched feature lineage; and
- no provider implementation or MCP projection is authorized by draft or incomplete feature authority.

### Phase 2 - Establish the Harness obligation and candidate circuit

Deliverables:

- deterministic derivation of target-scoped implementation obligations from admitted capability authority and required coverage profiles;
- an Agentic Harness request adapter carrying immutable feature, authority, fixture, target, provider-profile, and evidence references;
- a governed Harness capability for consuming an implementation obligation and returning a provider-candidate bundle;
- retrospective adoption requests for existing implementations;
- candidate validation and quarantine; and
- a separate deterministic provider-promotion decision.

Exit criteria:

- identical admitted coverage facts produce byte-identical obligations;
- the Harness cannot alter the requested feature, capability, target, contracts, or evidence rules;
- candidate output cannot write the admitted provider catalog;
- existing and newly realized providers pass the same capability-specific admission gates; and
- every candidate and promoted provider retains feature, obligation, Harness-run, implementation, and evidence lineage.

### Phase 3 - Compile the catalog and resolve capabilities deterministically

Deliverables:

- a canonical catalog identity and digest algorithm;
- compatibility readers for the platform capability catalog, UI provider registry, and TypeScript target registries;
- deterministic compilation of admitted providers into one provider-catalog snapshot;
- exclusion of draft capabilities, open candidates, and feature-incomplete legacy providers;
- a new SDA tooling capability for tool-capability resolution;
- provider filtering by capability, version, feature, target, environment, policy, authorization, and evidence;
- deterministic selection with typed rejection reasons;
- integration with existing realization plans and provider snapshots;
- plan admission and content-addressed persistence; and
- CLI diagnostics for feature closure, obligation coverage, candidate state, catalog inspection, and resolution explanation.

Exit criteria:

- identical source facts produce byte-identical catalog snapshots;
- duplicate, contradictory, feature-incomplete, or unproven provider facts fail closed;
- legacy catalogs remain authoritative only through explicit compatibility policy;
- every successful resolution selects exactly one provider;
- ordering of catalog input cannot change the selected provider or plan digest;
- missing, ambiguous, incompatible, unauthorized, and unproven states are separately testable; and
- no effect occurs before the plan is admitted.

### Phase 4 - Prove one read-only vertical slice

Use `inspect-target-structure` as the first reference capability because the repository already has structural inspectors and equivalence proof, and the operation has no target mutation.

Deliverables:

- one admitted `inspect-target-structure` feature and companion capability definition;
- implementation obligations and retrospective candidate bundles for at least two existing language targets;
- promoted provider definitions with complete feature and obligation lineage;
- deterministic resolution under a target/environment constraint;
- invocation through the existing TypeScript host;
- a common evidence envelope referencing current structural testimony; and
- exact parity tests against the existing structural observation command.

Exit criteria:

- the legacy command and tool-plane invocation produce equivalent canonical evidence;
- swapping providers changes provider and plan identity but not capability identity;
- an unadmitted target reports `MISSING` or `UNPROVEN`;
- provider code contains no scenario-specific meaning;
- the Harness handoff is proven without allowing candidate testimony to self-admit; and
- missing target coverage produces open implementation obligations.

### Phase 5 - Project the first MCP surface

Deliverables:

- canonical MCP interface authority under `interfaces/`;
- deterministic MCP schema and metadata projection from admitted feature-complete capability authority;
- an authorization-aware MCP gateway;
- plan-pinned invocation of `inspect-target-structure`;
- discovery resources describing available capabilities, contracts, constraints, and current evidence; and
- protocol conformance tests that compare MCP schemas with canonical contract digests.

Exit criteria:

- no handwritten MCP schema or provider-specific tool name exists;
- incomplete feature, capability, provider, or interface authority blocks projection;
- MCP discovery exposes canonical feature and capability identity;
- changing only the eligible provider does not change the stable MCP capability identity;
- unauthorized or unavailable capabilities are not invocable;
- MCP output retains complete resolution and execution lineage; and
- the same capability remains callable through a non-MCP interface.

### Phase 6 - Migrate the UI capability family

Deliverables:

- canonical features and companion capability definitions for compilation, materialization, interaction, observation, capture, parity evaluation, and promotion;
- computed implementation obligations for required UI targets;
- React as the first common-contract UI provider;
- retrospective candidate bundles and promoted provider definitions for already proven native claimants as their current admission permits;
- feature-scoped resolution from the v2 UI presentation IR;
- common execution evidence referencing existing UI testimony; and
- compatibility comparison between the UI provider registry and common catalog.

Exit criteria:

- the same UI authority and protocol digests reach the same target plans as before migration;
- every UI provider traces to the platform feature whose implementation obligation it closes;
- target providers receive only normalized plans and resolved bindings;
- missing feature support fails before materialization;
- cross-target parity evidence remains digest-bound; and
- at least one UI provider is invoked through the common tool plane without a UI-specific resolver.

### Phase 7 - Consolidate catalogs and retire special dispatch

Deliverables:

- provider manifests for projection, execution, UI, observation, validation, and delivery providers;
- feature-closure and provider-coverage reports for every migrated capability;
- generated registries replacing hard-coded TypeScript registration switches;
- deprecation policy for legacy catalog and registry shapes;
- repository governance for provider ownership and manifest placement; and
- migration reports proving no unresolved references.

Exit criteria:

- all admitted providers appear in one content-addressed snapshot;
- special registries are generated views or compatibility inputs, not independent authority;
- adding a provider requires no central source-code switch; and
- removal of compatibility readers is governed by explicit version and evidence gates.

### Phase 8 - Operational hardening

Deliverables:

- durable catalog publication and rollback;
- signed provider releases and evidence freshness enforcement;
- tenant- and identity-scoped discovery;
- quotas, deadlines, cancellation, retry, compensation, and circuit-breaking profiles;
- telemetry export that preserves canonical SDA evidence identity; and
- conformance profiles for local, remote, privileged, and destructive providers.

Exit criteria:

- provider substitution, revocation, and rollback are auditable;
- discovery never reveals or enables capabilities outside caller policy;
- effectful retries follow explicit idempotency policy; and
- operational telemetry can be correlated to canonical plans and evidence without becoming semantic authority.

## First implementation slice

The first pull-request sequence should be deliberately small.

### Pull request 1 - Feature authority, contracts, and inventory

- Use the Harness's governed `author-canonical-feature` circuit to materialize the initial `inspect-target-structure` feature workspace from predeclared identities, verify tool-specific authority closure, and retain projection as a separate governed request.
- Add the tool-plane README and closed capability, obligation, candidate, provider, resolution, invocation, and evidence schemas.
- Add fixtures for feature closure, one capability, two target obligations, two provider claimants, and every resolution disposition.
- Add a machine-readable inventory of current registries and their migration classification.
- Do not change runtime behavior.

### Pull request 2 - Harness obligation and candidate handoff

- Derive two target implementation obligations from the admitted reference capability.
- Submit them as retrospective adoption requests for existing structural inspectors.
- Return quarantined provider-candidate bundles with Harness and existing conformance testimony.
- Prove candidates cannot write catalog or admission state.
- Promote only candidates that independently close the capability-specific gates.

### Pull request 3 - Snapshot compiler and resolver

- Compile only promoted providers into a canonical snapshot.
- Resolve an `inspect-target-structure` request deterministically.
- Persist plan and decision evidence under `artifacts/`.
- Add CLI commands for feature closure, obligation coverage, candidate inspection, catalog listing, provider explanation, and dry-run resolution.

### Pull request 4 - Native invocation and equivalence

- Adapt existing structural inspectors behind the plan-pinned invocation port.
- Emit the common evidence envelope.
- Compare legacy and tool-plane evidence for exact canonical equivalence.
- Keep the legacy command as a compatibility interface.

### Pull request 5 - MCP projection

- Project the feature-complete, provider-admitted reference capability into MCP.
- Enforce identity, authorization, effect, and environment filters.
- Invoke only admitted resolution plans.
- Prove that MCP and CLI reach the same capability circuit and evidence semantics.

Only after these five changes pass should the UI provider family begin migration.

## Verification strategy

### Contract and taxonomy tests

- Reject a capability with a missing, draft, mismatched, or non-canonical feature reference.
- Prove feature tags, scenario IDs, companion authority, fixtures, and expected evidence form one closed graph.
- Reject Gherkin that exposes only transport parameters and no actor promise or observable semantic outcome.
- Reject provider IDs, framework names, paths, or server addresses in capability definitions.
- Reject capability semantics duplicated or weakened in provider manifests.
- Reject unknown effect, determinism, failure, interface, or evidence classifications.
- Prove all referenced contracts and capability versions exist.

### Harness obligation and candidate tests

- Derive byte-identical implementation obligations from identical coverage facts.
- Prove the Harness receives only authority-pinned, target-scoped implementation requests.
- Reject a candidate whose feature, capability, target, contract, or evidence identity diverges from its obligation.
- Prove Harness execution success cannot set provider admission or catalog state.
- Apply identical conformance and promotion gates to generated, modified, and existing-code claimants.
- Preserve root lineage from feature through obligation, Harness run, candidate, conformance, and promotion.

### Catalog tests

- Compile identical facts to byte-identical canonical JSON and digest.
- Reject duplicate provider identity with divergent content.
- Reject a provider claiming a capability version, canonical feature lineage, or protocol feature it has not proven.
- Reject unreachable implementation or conformance references.
- Prove source ordering does not alter catalog identity.

### Resolution tests

- Exercise every closed disposition.
- Prove selection is deterministic under reordered candidates.
- Prove policy and environment changes alter plan identity.
- Prove no hidden host fact affects resolution unless present in the admitted environment profile.
- Prove provider substitution cannot preserve the old plan digest.

### Invocation and effect tests

- Prove the invocation cannot override its selected provider or contract digests.
- Prove effects cannot start before plan admission.
- Prove cancellation, timeout, retry, and compensation follow the selected profile.
- Prove read-only tools cannot emit undeclared write effects.
- Inject provider failure and verify typed failure plus complete partial testimony.

### MCP tests

- Reject MCP projection for incomplete feature, companion authority, provider admission, or interface admission.
- Prove projected discovery retains the canonical feature ID and digest.
- Compare projected MCP input schema identity with the canonical input contract.
- Prove stable capability naming across provider changes.
- Prove caller-specific discovery and invocation filtering.
- Reject provider-specific output that is not normalized to the canonical outcome contract.
- Prove MCP and CLI invocation emit equivalent canonical evidence.

### UI migration tests

- Preserve current v2 protocol and authority digests.
- Resolve every UI field to an admitted provider feature before generation.
- Compare current and tool-plane target plans for semantic equivalence.
- Re-run interaction, presentation, structure, wiring, and origin gates.
- Preserve quarantine and promotion rollback behavior.

### Architecture tests

- Capability authority cannot live under `languages/`.
- Native provider implementation cannot move into the common capability catalog.
- The kernel cannot depend on the Agentic Harness, MCP, catalog, resolver, or provider adapters.
- The Harness cannot own or mutate canonical tool features, provider admission, or catalog publication after an obligation is issued.
- MCP projectors cannot import concrete provider implementations.
- Providers cannot read raw consumer authority when a normalized plan is required.
- Adding a provider cannot require a central target switch.

## Release gates

| Gate | Required proof |
| --- | --- |
| Canonical feature closure | One admitted feature states the promise and scenario boundary, and all annotations match companion authority, fixtures, experience, and evidence |
| Tool contract closure | All contracts are closed, versioned, reachable, and digest-bound |
| Implementation-obligation closure | Every required target has an admitted provider or a typed, visible open/non-fulfilled obligation |
| Candidate lineage | Harness or adoption testimony traces without gaps from the feature and obligation to immutable candidate bytes |
| Provider admission | Implementation, environment support, feature lineage, protocol features, and conformance evidence match the provider claim |
| Deterministic resolution | Identical admitted facts produce identical selection, findings, plan bytes, and digest |
| Pre-effect admission | No external or mutating action occurs without an admitted plan |
| Interface equivalence | MCP and non-MCP interfaces preserve capability, contract, outcome, and evidence meaning |
| MCP projectability | Feature, companion authority, provider admission, and interface authority are complete before projection |
| Evidence closure | Resolution, invocation, native testimony, effect, and disposition lineage is complete |
| Provider substitutability | A provider can be replaced without moving semantic authority or changing the capability contract |
| UI parity preservation | Existing semantic, interaction, presentation, structure, wiring, and origin gates remain satisfied |
| Extension without central switch | A conforming provider can be added through authority and registration data |

## Risks and controls

| Risk | Control |
| --- | --- |
| The term `tool` becomes so broad that it loses engineering value | Require canonical feature authority, an invocation contract, implementation-obligation lineage, provider admission, effect classification, and evidence before something is cataloged |
| Gherkin becomes RPC documentation | Require actor, promise, semantic scenario boundary, and observable experience in the feature; keep parameter and schema precision in companion authority |
| Feature text and structured authority drift | Bind feature and scenario digests, validate annotated identities, and admit them as one closure graph |
| Harness output is mistaken for provider admission | Quarantine candidate bundles and require a separate deterministic conformance and promotion decision |
| Recursive tool improvement becomes uncontrolled self-modification | Require every recursive change to begin with admitted feature authority and a bounded obligation; keep candidate, admission, and catalog publication under separate authorities |
| MCP becomes the architecture instead of an interface | Keep canonical contracts and resolution independent of MCP; require at least one non-MCP conformance path |
| A universal catalog becomes a new monolith | Separate capability definitions, provider manifests, operational profiles, policies, snapshots, and evidence; compile them into immutable views |
| Provider descriptions smuggle business meaning into tooling | Derive the human promise from canonical feature authority and exact semantics from companion authority; reject provider-owned semantic fields |
| Agents receive too many unsafe or irrelevant tools | Filter discovery by identity, tenant, environment, policy, effect class, evidence, and availability |
| Provider selection becomes probabilistic | Keep candidate selection deterministic; inference may propose structured intent, but admitted policy resolves providers |
| Wrapping every local function in MCP adds latency and fragility | Invoke in-process providers directly behind the same plan; use MCP only at the agent or process boundary |
| Existing UI evidence is lost during generalization | Reference typed UI testimony from the common envelope and require parity before removing special dispatch |
| Catalog migration creates two competing authorities | Mark every legacy input with a compatibility policy and publish one canonical compiled snapshot |
| Operational provider profile is overloaded with semantic fields | Keep provider capability claims separate from concurrency, scaling, payload, and drain profiles |
| Dynamic provider loading expands the attack surface | Require signed releases, digest verification, allowlists, sandbox profiles, and fail-closed loading |

## Deliberate non-goals

- Reclassifying English, Gherkin, JSON, or diagrams as programming-language roots.
- Moving all runtime and framework code into `tools/`.
- Replacing the Scenario Kernel with an agent loop.
- Treating Gherkin prose as a replacement for closed structured contracts.
- Allowing the Agentic Harness or a successful build to self-admit a provider.
- Requiring every native provider to be generated; developed implementations may remain claimants when their capability policy permits that origin.
- Making every dependency or internal function externally invocable.
- Requiring MCP for all in-process calls.
- Letting an LLM choose an executable provider outside admitted policy.
- Eliminating target-native UI code or native testimony collectors.
- Rewriting all existing catalogs in one change.
- Treating screenshots, logs, or successful exit codes alone as proof of semantic conformance.
- Claiming provider equivalence where capability-specific evidence has not established it.

## Team decisions to settle before Phase 1

1. What exact annotated-Gherkin profile and admission rules define canonical tool feature authority?
2. Does every independently resolvable capability map to exactly one canonical feature containing one or more scenarios, as this strategy recommends?
3. What target coverage profile automatically opens implementation obligations for each capability family?
4. Which existing Agentic Harness capability should accept `sda-tool-implementation-obligation.v1`, or must one new governed capability be added?
5. Which candidate origins may each capability admit: projected, Harness-realized, modified existing code, or deliberately developed native code?
6. Should the canonical tool capability catalog be a v2 evolution of `sda-platform-capability-catalog.v1`, or should v1 compile into a new contract during migration?
7. Which fields belong in the general provider definition versus the existing operational `provider-profile.v1`?
8. Which capability names and granularity should be used for the first structural and UI slices?
9. Should incompatible feature or capability contract changes use semantic versions, new IDs, or both?
10. Which effect classes require explicit human approval at the MCP gateway?
11. What evidence freshness policy is sufficient for local development, CI, and production catalogs?
12. Where should provider manifests live within each language ecosystem so ownership is clear without relocating implementations?
13. When does a low-level mechanic remain an internal provider detail, and when is it valuable as an independently resolvable tool capability?

## Definition of done

This strategy is implemented when:

- capability needs are expressed without framework or provider coupling;
- every independently resolvable tool capability traces to exactly one admitted canonical feature and its closed companion authority;
- every admitted tool feature can be projected into target-scoped implementation obligations consumable by the Agentic Harness;
- every provider implementation traces through an obligation and candidate bundle to the feature and capability authority that requested it;
- Harness output remains candidate testimony until independent conformance and provider-promotion gates close;
- provider coverage gaps are queryable as explicit open or non-fulfilled implementation obligations;
- all admitted providers compile into one immutable, content-addressed catalog snapshot;
- deterministic resolution selects exactly one provider or returns a typed closed failure;
- every invocation is bound to an admitted plan before effects occur;
- MCP surfaces are projected only from feature-complete capability authority with admitted provider and interface lineage, then filtered by caller policy;
- CLI and MCP can invoke the same capability without changing semantic or evidence meaning;
- UI frameworks participate as registered providers of presentation capabilities;
- typed native testimony remains intact and is referenced by common execution evidence;
- adding a conforming provider requires authority and registration data, not a central source switch;
- legacy registries have been retired or are generated compatibility views; and
- the Scenario Kernel remains independent of feature authoring, Harness coordination, provider discovery, resolution, MCP, and framework mechanics.

## Recommended review outcome

Approve the four-part boundary and the incremental migration direction with feature-before-provider as a mandatory admission law:

> A discovered mechanic becomes an SDA tool only after canonical feature authority states why it exists, companion authority closes its exact semantics, an implementation obligation requests provider coverage, and conformance evidence admits a candidate. MCP is a later projection of that admitted tool, never its origin.

This preserves the elegance of the proposed model while making it fully scenario-driven. It also gives the current cross-apply and UI work a durable role: those implementations are the discovery record and first provider-claimant set for a feature-governed common tool plane.
