# Implementation strategy: Stabilize the SDA UI presentation protocol and provider boundary

**Status:** Phase 0 and Phase 1 complete; additional claimant migrations deferred
**Date:** 2026-08-11
**Decision owners:** SDA architecture maintainers and consumer UI platform maintainers
**Scope:** Phase 0 containment and Phase 1 seam establishment for consumer UI presentation

## Implementation checkpoint — 2026-08-11

Phase 0 is complete:

- ADR-0007 is accepted and `consumer-ui-authority.v1` is guarded by a governed canonical digest;
- generic UI tooling no longer interprets evidence documents, requirement sources, skill vocabularies, or consumer document structure;
- the kernel-owned input-resolution schema that admitted those domain-shaped primitives has been removed;
- the UI gateway now verifies workspace containment and authority digest, binds UI state to semantic source roles, and delegates the opaque authority to a `ConsumerSemanticReadModelProvider`;
- the legacy DOCX/PDF parsing dependencies have been removed from SDA; and
- domain-isolation conformance rejects the retired algorithm markers if they reappear in generic consumer/UI tooling.
- the frozen v1 containment adapter assigns every admitted authority field to a required semantic feature and rejects schema-unknown fields as `UNCONSUMED_UI_AUTHORITY_FIELD` before projection;
- the external UI embodiment catalog binds every target provider to an exact feature profile and emits per-feature `SUPPORTED`, `ADAPTED`, or `NOT_SUPPORTED` evidence;
- missing provider features now fail before generation as `NOT_SUPPORTED_UI_FEATURE`, rather than inheriting a target-wide admission claim; and
- CI evaluates every UI-relevant diff against a declared change class and fails out-of-budget paths as `CHANGE_AMPLIFICATION_VIOLATION`.

There is intentionally no compatibility fallback. A projected UI that declares `resolve-input` without an admitted consumer-owned provider is rejected before the UI server begins with `MISSING_CONSUMER_SEMANTIC_READ_MODEL_PROVIDER`. Existing consumer input-resolution recipes must migrate their interpretation into consumer-owned scenario/transformation/read-model authority before their ordinary source-import workflow is admitted again. The provider boundary does not authorize handwritten consumer UI glue; consumer authority may be executed by an admitted generic platform capability.

The first executable provider increment is also complete. The standard UI serving interface now composes `sda-node-authority-transformation-semantic-read-model.v1`, which admits existing `semantic-transformation-authority.v1` documents as consumer-owned read-model recipes. A recipe receives only role-bound source values and must return presentation-ready output roles through the admitted semantic-transformation evaluator. The provider contains no consumer vocabulary, recipe switches, or domain algorithms.

Every projected `resolve-input` operation is now admitted before the server listens: its authority must remain inside the consumer workspace after link resolution, its canonical digest must match, and its authority type must be supported by the composed provider. The resume-tailoring adversarial workspace has been migrated from the retired `consumer-input-resolution-authority.v1` to three recipes in its existing `semantic-transformation-authority.v1`. Candidate import, opportunity import, and reviewed-source composition now cross the same consumer-owned semantic read-model boundary, and the projected React gateway admits the workspace before listening. The retired central parser and its authority document have not returned.

Source acquisition now has its own [platform contract package](../capabilities/sda-platform/source-observation/README.md). The existing React, WPF, and JavaFX file-selection value is formalized as `ui-file-source-envelope.v1`, and source providers produce `consumer-source-observation.v1` plus digest-only evidence. The transformation-backed read-model provider supplies those observations under semantic source roles without interpreting them. The dependency-free Node text provider admits bounded UTF-8 `text/*` and `application/json` sources. An independently composed document-text provider admits bounded DOCX and PDF, projects only decoded text, and is covered by schema, digest-evidence, media-admission, decoding, and fail-closed tests. Consumer-specific headings, evidence, requirements, and presentation remain absent from both providers.

Phase 1 is complete. The independently versioned `sda-ui-presentation-ir.v2` package owns a closed schema, compatibility policy, canonical identity, provider registry, and five generated language-model descriptors. A deterministic compatibility compiler converts frozen v1 authority into normalized application, interaction, presentation, semantic-event, state-patch, feature-requirement, and lineage data. The compiler has no target-name or consumer-name branches, and nested undeclared renderer data is rejected by schema admission.

React is the completed reference vertical slice. Central projection discovers its embodiment provider from registry data, admits every required feature before materialization, emits digest-bound compilation evidence, and gives the renderer v2 IR rather than raw consumer authority. Its runtime compatibility adapter resolves semantic events and state patches while preserving the existing generic operation executor. Authority-only pressure tests change layout, compact order, tokens, region membership, document composition, and existing event binding while the provider seam remains byte-identical.

The C#, Java, Swift, and Kotlin model descriptors are generated from one language-model definition and pinned to the same protocol digest. The external adversarial consumer authority compiles through the same seam with 70 feature requirements, 7 semantic events, and 6 state patches. WPF, JavaFX, C++ AppKit, and the legacy HTML path have not been represented as completed v2 provider migrations; that work is explicitly beyond Phase 1 rather than an unstated completion dependency. The native C++ AppKit claimant remains admitted through its frozen-v1 compatibility path and is observed only when its declared macOS-arm64 runtime boundary matches the executing host.

## Context

SDA currently accepts framework-neutral consumer UI authority and projects it into multiple native targets. The consumer boundary is declarative, but the platform below it is not yet independently data-driven. UI vocabulary, semantic models, layout decisions, interaction choreography, and testimony behavior are repeated across the kernel, central tooling, and target runtimes.

Recent UI increments demonstrate that an ordinary interaction or composition change can require coordinated edits across the schema, projectors, target models, renderers, evidence collectors, and tests. Some generic UI code also computes consumer-specific meaning, including resume, job, coverage, proof, and document conventions.

Continuing to add workspace features under this structure would increase connascence of name, meaning, algorithm, position, and execution across every admitted target. The architecture therefore needs a stable semantic seam before further vocabulary expansion.

This strategy operationalizes the findings in `docs/sda-ui-presentation-connascence-and-coupling-analysis-2026-08-11.md` under the boundaries accepted by ADR-0007.

## Decision

SDA will freeze `consumer-ui-authority.v1` and establish a separately versioned `sda-ui-presentation-ir.v2` platform capability outside the scenario kernel.

The governing boundary is:

> Consumer UI authority may depend on a stable semantic presentation protocol. Target embodiments may depend on that protocol once. Ordinary consumer composition and interaction changes using admitted primitives must not propagate into the scenario kernel, central tooling, or unrelated target providers.

The resulting dependency direction is:

```text
Scenario kernel
  -> consumer capability contract reference and digest

Consumer domain capability
  -> Consumer Semantic Read Model
  -> consumer interaction and presentation authority
  -> UI semantic compiler
  -> sda-ui-presentation-ir.v2
  -> UiEmbodimentProvider
  -> native target embodiment and testimony
```

### 1. Freeze `consumer-ui-authority.v1`

No new primitive, enum member, presentation recipe, interaction field, role-to-placement convention, or consumer-specific semantic may be added to version 1.

During the freeze:

- defects may be corrected without expanding meaning;
- declared but unsupported fields must fail before runtime;
- compatibility behavior must be explicit and tested;
- new UI requests must first be expressed using already admitted semantics;
- a genuinely new reusable platform capability must enter the versioned v2 design process.

### 2. Keep the scenario kernel UI-opaque

The scenario kernel may retain only the identity, version, and digest of the UI-facing interface contract. It must not define presentation kinds, layout patterns, target names, native mechanics, or consumer domain vocabulary.

The presentation protocol and its capability manifests will be owned by a UI platform capability with its own versioning and compatibility policy.

### 3. Introduce the Consumer Semantic Read Model

Each consumer capability must provide presentation-ready semantic values before UI compilation. This read model owns:

- domain terminology and labels derived from domain state;
- aggregation and calculations;
- coverage, alignment, evidence, and proof classifications;
- consumer document structure and ordering;
- consumer-specific availability and result interpretation.

Generic UI tooling and target providers may bind, format through declared generic policies, and render these values. They may not derive consumer meaning from raw domain objects.

### 4. Define `sda-ui-presentation-ir.v2`

The v2 protocol will be a normalized primitive graph rather than a collection of target-oriented recipes. Its initial primitive families are:

- layout: stack, flow, grid, split, scroll, and overlay;
- content: text, structured value, collection, and document/media;
- interaction: input, action, selection, and navigation;
- state: feedback, validation, progress, and availability;
- adaptation: condition, order, span, visibility, and overflow;
- appearance: semantic tokens and semantic state roles.

High-level consumer recipes may exist above the protocol, but the compiler must expand them into admitted primitives. Target providers must not branch on recipe or consumer names.

Role and placement are independent. A semantic role may affect accessibility and native convention, but coordinates, grid areas, spans, and adaptive order must be explicit layout data.

### 5. Establish the semantic compiler

One authority-to-IR compiler will:

- validate authority and protocol versions;
- bind Consumer Semantic Read Model fields;
- expand high-level recipes;
- resolve declared defaults;
- normalize layout, adaptive rules, events, and state bindings;
- calculate the required capability set;
- reject missing or ambiguous semantics before target projection.

The compiler will not contain target-name branches or consumer-domain algorithms.

### 6. Define `UiEmbodimentProvider`

Every target will be contributed through a provider interface rather than a central closed target union. A provider supplies:

- provider and target identity;
- admitted protocol versions and digests;
- primitive, event-effect, media, accessibility, and adaptation capabilities;
- the native projector/materializer;
- runtime and toolchain references;
- evidence and testimony collectors;
- structured explanations for adaptations and unsupported capabilities.

Central tooling discovers providers and iterates them without branching on target names.

### 7. Use a headless semantic event protocol

Interaction authority will bind generic semantic events such as change, select, activate, submit, and navigate to declared effect sequences. A headless semantic runtime will resolve validation, availability, operation invocation, and state transitions, returning versioned state patches and effect requests.

Target embodiments capture native events, submit semantic events, apply returned state patches, and collect testimony. They do not independently implement interaction meaning.

### 8. Admit capabilities at feature level

A target is not globally admitted merely because it renders the current reference corpus. Each provider publishes exact support for protocol digest and semantic capability IDs.

For every required feature, projection produces one of:

- `SUPPORTED`, with executable evidence;
- `ADAPTED`, with an explicit declared native adaptation and evidence;
- `NOT_SUPPORTED`, rejected before generation or runtime.

Unknown fields and silent fallback are not permitted for an admitted protocol version.

### 9. Enforce change amplification

Every UI change must declare one of these classes:

| Change class | Permitted source impact |
|---|---|
| `CONSUMER_UI_DATA_ONLY` | Consumer authority and regenerated artifacts only |
| `UI_RECIPE_DATA_ONLY` | UI authority or recipe package only |
| `UI_PROTOCOL_EVOLUTION` | Versioned protocol and compatibility layer |
| `TARGET_PROVIDER_EVOLUTION` | Named target provider only |
| `CONSUMER_DOMAIN_EVOLUTION` | Consumer capability and read model only |

If a diff exceeds its permitted impact, governance fails with `CHANGE_AMPLIFICATION_VIOLATION` and reports the unexpected paths.

## Phase 0 acceptance criteria

Phase 0 closed on 2026-08-11 with all of the following executable:

1. **Closed:** `consumer-ui-authority.v1` is documented and mechanically guarded as frozen.
2. **Closed:** resume, job, coverage, proof, source interpretation, and other consumer-specific meaning is absent from generic UI platform and renderer source.
3. **Closed:** every currently declared authority field is assigned to a required feature, explicitly adapted, or rejected before runtime by each claimant.
4. **Closed:** admission evidence reports every required feature instead of only a target-wide disposition.
5. **Closed:** CI classifies UI changes and raises `CHANGE_AMPLIFICATION_VIOLATION` for an out-of-budget diff.
6. **In force:** new workspace primitives and behaviors remain paused unless they can be expressed with the frozen admitted vocabulary.

## Phase 1 acceptance criteria

Phase 1 closed on 2026-08-11 with all of the following executable:

1. **Closed:** `sda-ui-presentation-ir.v2` has an owner, closed schema, compatibility policy, and canonical digest.
2. **Closed:** the protocol is outside the scenario kernel, which retains only interface references and digests.
3. **Closed:** Consumer Semantic Read Model contracts are explicit and domain derivation is prohibited in renderers.
4. **Closed:** the semantic compiler produces normalized IR and required capability IDs without target-name or consumer-name branches.
5. **Closed:** five language-model descriptors are generated from the same protocol definition and verified against its digest.
6. **Closed:** `UiEmbodimentProvider` discovery replaces central target selection for the React reference target.
7. **Closed:** the React provider publishes feature-level capabilities and fails before materialization for missing semantics.
8. **Closed:** an authority-only mutation suite changes layout, adaptive order, tokens, region and document composition, and existing event bindings without changing the renderer/provider seam.

## Reference migration

React was selected as the reference target because it has the strongest executable coverage and the lowest cost of rapid protocol iteration. Its migration is vertical: semantic read model, authority compilation, normalized IR, provider materialization, semantic events, state patches, and testimony use the new seam. The v1 source adapter remains explicitly labeled as compatibility code.

The external adversarial workspace demonstrates layout recomposition, compact-order changes, token changes, region addition/removal, collection/document presentation, and existing-operation event binding without renderer/provider-seam churn. Publication of that workspace remains a repository-ownership concern outside this SDA commit because the supplied directory has no Git metadata or remote.

## Deferred beyond Phase 1

The following capabilities are intentionally deferred unless they are already expressible through frozen admitted primitives:

- resizable sidebars and regions;
- collapsible panels and drawers;
- focus modes;
- document-specific scroll behavior;
- gauges and specialized assurance visualizations;
- export controls and new native device interactions.

Deferral prevents feature pressure from becoming accidental protocol design through target-specific branches.

## Consequences

### Positive

- ordinary consumer UI changes become authority-only changes;
- domain meaning remains in consumer capabilities;
- targets couple once to a stable, normalized protocol;
- support gaps become explicit before runtime;
- adding a target becomes provider work rather than central architecture work;
- conformance measures semantic completeness instead of example rendering alone.

### Costs and risks

- v1 feature expansion pauses during seam construction;
- a compiler, protocol compatibility policy, provider registry, and generated models must be built;
- existing targets will coexist with legacy paths during migration;
- feature-level evidence is more demanding than target-wide admission;
- recipe design must resist leaking consumer or target assumptions into the normalized IR.

These costs are accepted because continuing the existing pattern compounds cross-language change amplification with every new UI semantic.

## Rejected alternatives

### Continue extending `consumer-ui-authority.v1`

Rejected because each new semantic expands kernel vocabulary and forces coordinated target changes before the stable platform seam exists.

### Standardize the existing target switches

Rejected because cleaner switches still preserve a closed target set, duplicated interpretation, and central target knowledge.

### Use a single cross-platform UI framework

Rejected as the architectural answer because it changes embodiment mechanics without separating consumer meaning, presentation protocol, and target capability. It may reduce implementation count but does not resolve the connascence boundary.

### Permit renderer-side domain plugins

Rejected because domain computation would remain coupled to presentation lifecycle and target execution. Consumer capabilities must project semantic read models before rendering.

## Post-Phase 1 work

The following work is intentionally not a Phase 1 completion dependency:

1. migrate WPF, JavaFX, and C++ AppKit to discovered v2 embodiment providers;
2. decide whether the legacy HTML claimant should migrate or retire;
3. remove the frozen v1 compatibility adapter only after all retained claimants have digest-bound v2 parity evidence; and
4. introduce new reusable primitives only through versioned protocol evolution and its change-amplification budget.
