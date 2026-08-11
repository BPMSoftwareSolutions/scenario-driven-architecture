# ADR-0007: UI semantic presentation protocol and deterministic embodiment planning

**Status:** Accepted

**Date:** 2026-08-11

## Context

Consumer UI authority is framework-neutral at its boundary, but its current interpretation is repeated across the Scenario Kernel schema, central tooling, semantic models, target renderers, and testimony collectors. Ordinary UI changes therefore amplify into coordinated architecture changes. Generic UI tooling also contains consumer-specific interpretation that belongs in consumer capabilities.

ADR-0001 established immutable planning before physical realization. ADR-0004 established that targets apply admitted plans rather than reinterpret meaning. The executable realization-planning capability now demonstrates deterministic provider resolution over pinned authority and catalog inputs, producing a content-addressed plan or stable blocking findings without mutating a target.

UI embodiment needs the same laws, but it is not physical realization. A UI target answers whether a framework can faithfully embody presentation and interaction semantics; a physical provider answers whether an environment can host or perform an admitted responsibility.

## Decision

Consumer UI meaning shall be compiled through a separately versioned semantic presentation protocol into a normalized Presentation IR. UI targets shall be resolved as capability-scoped `UiEmbodimentProvider`s through deterministic, digest-bound planning. Target embodiments shall materialize admitted plans rather than reinterpret consumer meaning.

The dependency direction is:

```text
consumer capability
  -> Consumer Semantic Read Model
  -> consumer UI authority
  -> UI semantic compiler
  -> normalized Presentation IR
  -> deterministic UiEmbodimentProvider resolution
  -> immutable EmbodimentPlan
  -> native materialization
  -> semantic and presentation testimony
```

The following boundaries are normative:

1. The Scenario Kernel is opaque to presentation vocabulary. It may retain a UI interface contract identity, version, and digest, but it does not own presentation primitives, target names, or native mechanics.
2. The semantic presentation protocol is a separately versioned UI platform capability. `consumer-ui-authority.v1` is frozen; new semantics enter a successor protocol rather than extending v1.
3. Consumer capabilities own domain interpretation and project a Consumer Semantic Read Model. Renderers do not compute coverage, alignment, proof, document structure, or other consumer meaning.
4. Presentation IR contains normalized, orthogonal presentation and interaction primitives. Named consumer recipes compile to primitives and never become renderer branches.
5. Semantic role and physical placement are independent. Roles may govern meaning, accessibility, and admitted native convention; coordinates, areas, order, span, visibility, and overflow remain explicit layout data.
6. A `UiEmbodimentProvider` is distinct from a physical realization provider. The provider types may share catalog, digest, resolution-finding, evidence, and compatibility infrastructure, but they have different contracts and outputs.
7. Embodiment planning is deterministic over pinned authority, read-model contract, presentation protocol, adaptation profile, provider-capability catalog, compiler, and projector inputs.
8. The output is an immutable, content-addressed `EmbodimentPlan`. Planning either resolves every required capability as `SUPPORTED` or explicitly admitted `ADAPTED`, or returns stable blocking findings without materialization.
9. Target materializers apply an admitted plan and emit testimony. They do not infer consumer meaning, silently ignore protocol fields, or improvise unsupported presentation semantics.
10. Target admission is feature-scoped. A target-wide `ADMITTED` status does not establish protocol vocabulary closure.
11. Ordinary consumer UI changes expressed with admitted capabilities change consumer authority and regenerated artifacts only. They do not change the kernel, central UI tooling, or unrelated target providers.
12. Cross-target testimony proves semantic embodiment, interaction behavior, adaptation, accessibility, and required experience preservation; compilation or visual resemblance alone is insufficient.

The UI plan is composed with physical realization rather than collapsed into it:

```text
Presentation IR
  -> UiEmbodimentProvider
  -> native UI artifact + artifact digest
  -> physical RealizationPlan
  -> hosting provider
  -> running experience
```

## Consequences

- UI stabilization reuses the proven deterministic-planning laws without creating a second planning philosophy.
- UI and physical providers retain precise, non-overlapping responsibilities.
- Consumer algorithms move out of generic UI tooling and into consumer-owned transformations and read models.
- Unsupported target features fail before generation or runtime with stable findings.
- Richer workspace behavior remains deferred until the protocol and reference provider satisfy the accepted Phase 0 and Phase 1 gates.
- The platform may later extract shared deterministic-planning infrastructure after multiple specialized planners prove the common substrate; this decision does not authorize a premature universal planner schema or implementation.

## Conformance implications

`consumer-ui-authority.v1` must match its governed freeze digest. A mutation fails with `UI_PROTOCOL_V1_MUTATION` unless a separately reviewed decision explicitly changes the freeze authority.

Embodiment planning must prove identical output for identical pinned inputs, complete feature-level resolution, plan digest integrity, and stable blocking findings. An authority-only mutation corpus must prove that admitted composition, adaptation, token, and interaction changes create no SDA platform-source diff; a violation reports `CHANGE_AMPLIFICATION_VIOLATION`.

Each admitted target must publish executable `SUPPORTED`, `ADAPTED`, or `NOT_SUPPORTED` evidence for every required protocol capability. Unknown-field tolerance and silent fallback cannot contribute to UI conformance.

The Phase 0/1 delivery sequence and acceptance criteria are maintained in [the supporting UI presentation implementation strategy](../adr-sda-ui-presentation-protocol-phase-0-1.md).
