# Language, authority, tool, and evidence implementation strategy

- **Status:** Proposed for team review
- **Date:** 2026-08-11
- **Repository baseline:** `7d34d07` (`main`)
- **Scope:** the semantic tool plane, provider resolution, agent-facing MCP projection, and migration of existing SDA platform and UI mechanics

## Decision requested

Adopt the following architectural sentence as the target boundary:

> **Language expresses. Authority defines. Tools realize. Evidence proves.**

Apply it as a simplification of implementation taxonomy, not as a claim that every non-language artifact is literally a tool.

- Programming languages, natural languages, DSLs, forms, graphs, and structured documents are expression surfaces.
- Admitted SDA authority is the provider-independent definition of meaning.
- A tool capability is a bounded, provider-independent mechanic that can be resolved and invoked.
- A provider is an admitted implementation of one or more tool capabilities.
- Evidence records what was requested, selected, performed, observed, and admitted.
- MCP is the preferred agent-facing projection of the tool plane. It is not the owner of capability meaning and is not a required internal transport between components.

The implementation should evolve the repository's existing capability catalogs, provider snapshots, realization plans, presentation protocol, and evidence contracts. It should not introduce a parallel orchestration model.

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
2. define canonical tool-capability, provider, resolution, invocation, and evidence contracts;
3. compile existing catalogs and registries into one immutable provider-catalog snapshot;
4. resolve every invocation to a digest-pinned plan before effects occur;
5. prove the circuit with a read-only structural inspection capability;
6. project admitted capabilities into MCP without embedding provider choice in the MCP surface;
7. migrate UI compilation, materialization, interaction, observation, and parity mechanics into the same plane; and
8. retire special-purpose registries only after compatibility and conformance gates pass.

This does not discard the current UI work. It identifies that work as the source of reusable tool capabilities and native providers.

## Architectural boundary

### Canonical flow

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
| Authority | Versioned, admitted data defining intent, scenarios, responsibilities, obligations, contracts, and policies | semantic meaning and constraints | framework mechanics or ambient runtime decisions |
| Tool capability | A provider-neutral, contract-backed mechanic that can be independently resolved and invoked | input, outcome, failure, effect, determinism, and evidence requirements | implementation technology or business meaning not present in authority |
| Provider | An admitted implementation that supplies a tool capability in a bounded environment | physical mechanics, target adaptation, native dependencies | the capability's semantic definition |
| Interface projection | A delivery surface such as MCP, CLI, API, SDK, UI, message, or RPC | transport shape, authentication handoff, protocol adaptation | provider selection or capability semantics |
| Evidence | An attributable record of resolution, invocation, observation, and disposition | lineage, digests, testimony, findings, and admission state | retroactive invention of meaning |

### Repository meaning of `language`

The broader architecture can recognize English, Gherkin, JSON, diagrams, and programming languages as expression surfaces. The repository's `languages/` directory should retain its narrower accepted meaning: programming-language ecosystems that own native implementations.

This distinction avoids reopening ADR-0008 or creating top-level roots for English, Gherkin, JSON, React, Node, or MCP.

### Repository meaning of `tool`

A technology is not an admitted tool merely because it exists in the dependency graph.

React, OpenCV, Kafka, a compiler, a database, a browser, or an LLM becomes a provider in SDA only when all of the following are true:

1. a provider-independent capability is defined;
2. input, outcome, failure, and effect contracts are closed;
3. the implementation is registered with identity and digest;
4. environment and policy constraints are explicit;
5. conformance evidence is reachable and current;
6. resolution can select it without inspecting hidden implementation details; and
7. invocation emits the required evidence.

Libraries can remain internal provider dependencies. Not every class, function, or executable should become a separately discoverable tool.

## Architectural laws

1. **Capability meaning precedes provider selection.** A scenario requires a semantic capability, never a framework by name unless the framework itself is an explicit operator constraint.
2. **Providers perform bounded mechanics.** They cannot reinterpret consumer, scenario, or presentation meaning.
3. **Resolution precedes effects.** Every effectful invocation is backed by an immutable, content-addressed plan.
4. **MCP projects the catalog.** MCP names, descriptions, and schemas are derived from admitted capability contracts rather than handwritten beside provider code.
5. **MCP does not choose providers.** The resolver selects an admitted provider under policy; the interface invokes the pinned plan.
6. **Interface choice does not change capability meaning.** The same capability can be projected to MCP, CLI, API, SDK, UI, or an in-process port.
7. **Provider substitution is explicit and attributable.** A changed provider or implementation digest produces a changed resolution-plan digest.
8. **Effects are classified before exposure.** Read, write, external, privileged, and destructive behaviors are visible to policy and the invoking interface.
9. **Evidence is part of the contract.** Success without required testimony is not an admitted success.
10. **Language ecosystems own native code.** The common tool plane owns contracts and resolution; it does not centralize every provider implementation under `tools/`.
11. **The Scenario Kernel remains small.** Tool discovery, MCP transport, framework selection, and catalog reconciliation stay outside the five-step kernel.
12. **Failure is closed and typed.** Missing, ambiguous, unauthorized, incompatible, unproven, and unavailable providers never trigger an inferred fallback.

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

### Gaps to close

1. There is no single canonical definition of an invocable tool capability.
2. Provider metadata is fragmented across generic catalogs, consumer catalogs, UI registries, realization snapshots, and code registries.
3. Existing platform entries list mechanics but do not consistently close invocation, failure, effect, authorization, and evidence contracts.
4. MCP exists in the interface vocabulary but is not projected from the capability catalog.
5. Provider discovery and provider resolution are not yet one deterministic, reusable capability.
6. Some registries are target-wide when admission needs to be capability- and feature-scoped.
7. The word `tool` currently refers both to the architectural concept and the TypeScript implementation under `tools/`; the strategy must keep those distinct.

## Target contract model

The following names are proposed working names. The team should ratify semantics before final schema names.

### `sda-tool-capability.v1`

Defines one provider-independent invocable mechanic.

Required content:

- stable capability ID and version;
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

### `sda-tool-provider.v1`

Defines one implementation supplier.

Required content:

- provider ID, version, class, and owner;
- owning programming-language ecosystem;
- capability IDs and supported version ranges;
- implementation reference and content digest;
- supported targets, operating systems, architectures, and runtime constraints;
- supported feature IDs where a capability has feature-scoped admission;
- required configuration contract;
- execution mode such as in-process, local process, remote service, or native host;
- operational profile references;
- conformance evidence digest and freshness policy;
- trust state and release state; and
- adapter/interface compatibility facts.

The provider definition does not repeat or weaken capability semantics.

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

- request and authority digests;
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

- capability, provider, implementation, plan, catalog, policy, and contract digests;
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

MCP is the common agent-facing tooling surface because it provides discovery and structured invocation. It should expose the exact admitted tool universe available to a caller in an environment.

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

1. Project stable tool names from capability IDs, not provider or framework names.
2. Derive descriptions from admitted capability purpose and contract metadata.
3. Derive input schemas from canonical contracts; do not maintain a second handwritten schema.
4. Expose effect, authorization, determinism, availability, and evidence metadata to the gateway and agent where the protocol permits.
5. Filter discovery by caller, tenant, environment, policy, and provider availability.
6. Resolve before invocation and bind the returned plan digest to the execution.
7. Return canonical outcomes plus evidence references, not raw provider-specific result shapes.
8. Keep provider-specific diagnostic detail in typed testimony behind access controls.
9. Version incompatible capability changes under a new capability contract; do not silently mutate an MCP tool.
10. Permit the same capability to have non-MCP projections without semantic drift.

### What MCP must not become

- the source of scenario or capability meaning;
- a registry of arbitrary executables;
- a way for agents to bypass realization policy;
- a provider-specific naming layer such as `run-react-renderer` when the need is `materialize-semantic-surface`;
- a mandatory network hop for pure in-process mechanics;
- an ungoverned escape hatch for filesystem, shell, cloud, or destructive access; or
- a replacement for native conformance and evidence collection.

## UI as the first broad provider family

UI should move from a special architectural category to a family of tool capabilities. The target-neutral UI presentation protocol remains semantic authority. React, WPF, JavaFX, AppKit, SwiftUI, Qt, and browser DOM implementations become providers.

The family should be decomposed rather than hidden behind one coarse `present-ui` operation.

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

A request for `materialize-semantic-surface` can constrain environment to Windows and require desktop-native presentation. The resolver may then select an admitted WPF, WinUI, or Qt provider according to policy. The scenario authority does not change.

### UI migration rule

Do not delete, move, or generalize a target implementation merely to make the new vocabulary visible. First add provider facts beside the owning language ecosystem, compile them into the common catalog, prove identical plan and testimony behavior, and only then remove the special registry entry.

## Proposed repository shape

```text
capabilities/
  sda-platform/
    tool-plane/
      README.md
      contracts/
      capability-catalog/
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
    projection/mcp/
    compatibility/
```

The proposed paths are ownership boundaries, not an instruction to duplicate contracts already owned elsewhere. Schema placement should follow the repository's existing authority rules during implementation review.

### Ownership rules

- `capabilities/sda-platform/tool-plane/` owns common tool-plane contracts, catalog authority, and compatibility policies.
- `interfaces/sda-tool-plane/` owns the canonical MCP interface declaration.
- `languages/{language}/...` owns native provider code and provider manifests.
- `tools/src/tool-plane/` contains the TypeScript reference compiler, resolver, projector, and host adapters.
- `artifacts/` receives generated snapshots, plans, projections, and evidence only.
- `kernel/` retains only genuinely kernel-wide primitives and schemas already governed there; the kernel runtime does not gain tool-plane behavior.

## Implementation phases

### Phase 0 - Ratify vocabulary and freeze the boundary

Deliverables:

- an ADR accepting the language/authority/tool/evidence boundary;
- a glossary distinguishing tool capability, provider, dependency, interface, and evidence;
- a decision that `languages/` continues to mean programming-language ecosystems;
- an inventory mapping every current catalog and registry entry to capability, provider, interface, policy, or evidence; and
- an explicit list of first-wave and deferred capabilities.

Exit criteria:

- no framework or runtime remains modeled as a peer semantic authority;
- no proposed contract makes MCP or a provider the owner of capability meaning; and
- the team agrees on whether the common catalog evolves the current platform catalog or is compiled from it during migration.

### Phase 1 - Establish canonical contracts and compatibility compilers

Deliverables:

- closed schemas for tool capability, provider, resolution request, resolution plan, invocation request, and execution evidence;
- a canonical catalog identity and digest algorithm;
- compatibility readers for the platform capability catalog, UI provider registry, and TypeScript target registries;
- deterministic compilation into one provider-catalog snapshot; and
- validation that every implementation and conformance reference is reachable and digest-bound.

Exit criteria:

- identical source facts produce byte-identical catalog snapshots;
- duplicate, contradictory, or incomplete provider facts fail closed;
- legacy catalogs remain authoritative only through explicit compatibility policy; and
- no existing consumer or UI execution behavior changes.

### Phase 2 - Implement deterministic capability resolution

Deliverables:

- a new SDA tooling capability for tool-capability resolution;
- provider filtering by capability, version, feature, target, environment, policy, authorization, and evidence;
- deterministic selection with typed rejection reasons;
- integration with existing realization plans and provider snapshots;
- plan admission and content-addressed persistence; and
- CLI diagnostics for catalog inspection and resolution explanation.

Exit criteria:

- every successful resolution selects exactly one provider;
- ordering of catalog input cannot change the selected provider or plan digest;
- missing, ambiguous, incompatible, unauthorized, and unproven states are separately testable; and
- no effect occurs before the plan is admitted.

### Phase 3 - Prove one read-only vertical slice

Use `inspect-target-structure` as the first reference capability because the repository already has structural inspectors and equivalence proof, and the operation has no target mutation.

Deliverables:

- one canonical capability definition;
- provider definitions for at least two existing language targets;
- deterministic resolution under a target/environment constraint;
- invocation through the existing TypeScript host;
- a common evidence envelope referencing current structural testimony; and
- exact parity tests against the existing structural observation command.

Exit criteria:

- the legacy command and tool-plane invocation produce equivalent canonical evidence;
- swapping providers changes provider and plan identity but not capability identity;
- an unadmitted target reports `MISSING` or `UNPROVEN`; and
- provider code contains no scenario-specific meaning.

### Phase 4 - Project the first MCP surface

Deliverables:

- canonical MCP interface authority under `interfaces/`;
- deterministic MCP schema and metadata projection from the admitted capability catalog;
- an authorization-aware MCP gateway;
- plan-pinned invocation of `inspect-target-structure`;
- discovery resources describing available capabilities, contracts, constraints, and current evidence; and
- protocol conformance tests that compare MCP schemas with canonical contract digests.

Exit criteria:

- no handwritten MCP schema or provider-specific tool name exists;
- changing only the eligible provider does not change the stable MCP capability identity;
- unauthorized or unavailable capabilities are not invocable;
- MCP output retains complete resolution and execution lineage; and
- the same capability remains callable through a non-MCP interface.

### Phase 5 - Migrate the UI capability family

Deliverables:

- capability definitions for compilation, materialization, interaction, observation, capture, parity evaluation, and promotion;
- React as the first common-contract UI provider;
- provider definitions for already proven native claimants as their current admission permits;
- feature-scoped resolution from the v2 UI presentation IR;
- common execution evidence referencing existing UI testimony; and
- compatibility comparison between the UI provider registry and common catalog.

Exit criteria:

- the same UI authority and protocol digests reach the same target plans as before migration;
- target providers receive only normalized plans and resolved bindings;
- missing feature support fails before materialization;
- cross-target parity evidence remains digest-bound; and
- at least one UI provider is invoked through the common tool plane without a UI-specific resolver.

### Phase 6 - Consolidate catalogs and retire special dispatch

Deliverables:

- provider manifests for projection, execution, UI, observation, validation, and delivery providers;
- generated registries replacing hard-coded TypeScript registration switches;
- deprecation policy for legacy catalog and registry shapes;
- repository governance for provider ownership and manifest placement; and
- migration reports proving no unresolved references.

Exit criteria:

- all admitted providers appear in one content-addressed snapshot;
- special registries are generated views or compatibility inputs, not independent authority;
- adding a provider requires no central source-code switch; and
- removal of compatibility readers is governed by explicit version and evidence gates.

### Phase 7 - Operational hardening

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

### Pull request 1 - Contracts and inventory

- Add the tool-plane README and closed schemas.
- Add fixtures for one capability, two providers, and every resolution disposition.
- Add a machine-readable inventory of current registries and their migration classification.
- Do not change runtime behavior.

### Pull request 2 - Snapshot compiler and resolver

- Compile the reference capability and provider fixtures into a canonical snapshot.
- Resolve an `inspect-target-structure` request deterministically.
- Persist plan and decision evidence under `artifacts/`.
- Add CLI commands for catalog listing, provider explanation, and dry-run resolution.

### Pull request 3 - Native invocation and equivalence

- Adapt existing structural inspectors behind the plan-pinned invocation port.
- Emit the common evidence envelope.
- Compare legacy and tool-plane evidence for exact canonical equivalence.
- Keep the legacy command as a compatibility interface.

### Pull request 4 - MCP projection

- Project the reference capability into MCP.
- Enforce identity, authorization, effect, and environment filters.
- Invoke only admitted resolution plans.
- Prove that MCP and CLI reach the same capability circuit and evidence semantics.

Only after these four changes pass should the UI provider family begin migration.

## Verification strategy

### Contract and taxonomy tests

- Reject provider IDs, framework names, paths, or server addresses in capability definitions.
- Reject capability semantics duplicated or weakened in provider manifests.
- Reject unknown effect, determinism, failure, interface, or evidence classifications.
- Prove all referenced contracts and capability versions exist.

### Catalog tests

- Compile identical facts to byte-identical canonical JSON and digest.
- Reject duplicate provider identity with divergent content.
- Reject a provider claiming a capability version or feature it has not proven.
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
- The kernel cannot depend on MCP, catalog, resolver, or provider adapters.
- MCP projectors cannot import concrete provider implementations.
- Providers cannot read raw consumer authority when a normalized plan is required.
- Adding a provider cannot require a central target switch.

## Release gates

| Gate | Required proof |
| --- | --- |
| Tool contract closure | All contracts are closed, versioned, reachable, and digest-bound |
| Provider admission | Implementation, environment support, features, and conformance evidence match the provider claim |
| Deterministic resolution | Identical admitted facts produce identical selection, findings, plan bytes, and digest |
| Pre-effect admission | No external or mutating action occurs without an admitted plan |
| Interface equivalence | MCP and non-MCP interfaces preserve capability, contract, outcome, and evidence meaning |
| Evidence closure | Resolution, invocation, native testimony, effect, and disposition lineage is complete |
| Provider substitutability | A provider can be replaced without moving semantic authority or changing the capability contract |
| UI parity preservation | Existing semantic, interaction, presentation, structure, wiring, and origin gates remain satisfied |
| Extension without central switch | A conforming provider can be added through authority and registration data |

## Risks and controls

| Risk | Control |
| --- | --- |
| The term `tool` becomes so broad that it loses engineering value | Require an invocation contract, provider registration, effect classification, and evidence contract before something is cataloged |
| MCP becomes the architecture instead of an interface | Keep canonical contracts and resolution independent of MCP; require at least one non-MCP conformance path |
| A universal catalog becomes a new monolith | Separate capability definitions, provider manifests, operational profiles, policies, snapshots, and evidence; compile them into immutable views |
| Provider descriptions smuggle business meaning into tooling | Derive public descriptions from capability authority and reject provider-owned semantic fields |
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
- Making every dependency or internal function externally invocable.
- Requiring MCP for all in-process calls.
- Letting an LLM choose an executable provider outside admitted policy.
- Eliminating target-native UI code or native testimony collectors.
- Rewriting all existing catalogs in one change.
- Treating screenshots, logs, or successful exit codes alone as proof of semantic conformance.
- Claiming provider equivalence where capability-specific evidence has not established it.

## Team decisions to settle before Phase 1

1. Should the canonical tool capability catalog be a v2 evolution of `sda-platform-capability-catalog.v1`, or should v1 compile into a new contract during migration?
2. Which fields belong in the general provider definition versus the existing operational `provider-profile.v1`?
3. Which capability names and granularity should be used for the first structural and UI slices?
4. Should incompatible capability contract changes use semantic versions, new capability IDs, or both?
5. Which effect classes require explicit human approval at the MCP gateway?
6. What evidence freshness policy is sufficient for local development, CI, and production catalogs?
7. Where should provider manifests live within each language ecosystem so ownership is clear without relocating implementations?
8. When does a low-level mechanic remain an internal provider detail, and when is it valuable as an independently resolvable tool capability?

## Definition of done

This strategy is implemented when:

- capability needs are expressed without framework or provider coupling;
- all admitted providers compile into one immutable, content-addressed catalog snapshot;
- deterministic resolution selects exactly one provider or returns a typed closed failure;
- every invocation is bound to an admitted plan before effects occur;
- MCP surfaces are projected from canonical contracts and filtered by caller policy;
- CLI and MCP can invoke the same capability without changing semantic or evidence meaning;
- UI frameworks participate as registered providers of presentation capabilities;
- typed native testimony remains intact and is referenced by common execution evidence;
- adding a conforming provider requires authority and registration data, not a central source switch;
- legacy registries have been retired or are generated compatibility views; and
- the Scenario Kernel remains independent of provider discovery, resolution, MCP, and framework mechanics.

## Recommended review outcome

Approve the four-part boundary and the incremental migration direction, with one refinement:

> Everything that performs non-semantic mechanics is a **candidate provider**, but it becomes an SDA tool only after its capability, contracts, policy, admission, invocation, and evidence are explicit.

That refinement preserves the elegance of the proposed model while giving the implementation a governable boundary. It also gives the current cross-apply and UI work a durable role: those implementations are the discovery record and first provider set for the common tool plane.
