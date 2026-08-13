# ADR-0009: Continue the normalized UI presentation IR as v3

**Status:** Accepted

**Date:** 2026-08-13

## Context

ADR-0007 established a normalized Presentation IR between semantic UI meaning
and deterministic embodiment planning. Its first realized contract,
`sda-ui-presentation-ir.v2`, is bound to the directional compatibility path
from frozen `consumer-ui-authority.v1`. It requires application, interaction,
view, operation, token, and presentation structures that cannot represent the
zero-opinion semantic canvas introduced by
`sda-ui-semantic-presentation.v1`.

The successor must normalize semantic presentation into orthogonal mechanics:
flow, stack, grid, split, scroll, overlay, order, visibility, event binding,
adaptation operations, and token references. It must contain neither consumer
meaning nor target-framework mechanics.

Two identities were possible: a breaking v3 in the existing normalized-IR
lineage, or a new v1 family if the successor had a different responsibility.

## Decision

The successor is `sda-ui-presentation-ir.v3`.

Its responsibility is unchanged from ADR-0007: represent normalized,
framework-neutral presentation mechanics after semantic meaning has been
resolved and before provider requirements or target embodiment are selected.
The source contract and structure change incompatibly, but the architectural
responsibility does not. A new contract family would falsely imply a new
boundary.

The normative ownership boundary is:

| Layer | Owns | Must not own |
|---|---|---|
| `sda-ui-semantic-presentation.v1` | Observable meaning, semantic roles, relationships, experience lineage, accessibility obligations, adaptation intent, optional profile references | Flow axes, tracks, scrolling, overlay alignment, target controls |
| `sda-ui-presentation-ir.v3` | Normalized composition mechanics, order, visibility, event bindings, adaptation operations, token indirection | Consumer concepts, copy invention, framework names, native controls, provider selection |
| Embodiment plan and provider | Exact admitted mechanic bindings, target capability resolution, native application instructions | Reinterpretation of semantic meaning or undeclared fallback |

The following rules are normative:

1. v3 accepts an empty normalized graph. Experience closure is proved before
   compilation; the IR does not invent an application shell for emptiness.
2. Every v3 node traces to semantic element references or an admitted compiler
   mechanic. Mechanical containers do not acquire independent consumer meaning.
3. The semantic-to-v3 compiler is the sole production author of v3. Phase D
   fixtures are non-production design vectors until that compiler closes in
   Phase E.
4. v3 carries source semantic-presentation and compiler-authority digests.
5. v3 does not select providers, frameworks, controls, markup, operating
   systems, or native defaults.
6. `consumer-ui-authority.v1` and v2 remain frozen. Compatibility is
   directional and explicit; no semantic meaning may be inferred from legacy
   controls, layout, coordinates, colors, tokens, or recipes.
7. v2 and v3 have no implicit runtime substitutability. A provider declares
   the exact admitted protocol identity it consumes.
8. The v3 identity is design-approved but not production-admitted until the
   Phase E compiler produces canonical digest-valid fixtures and mutation
   testimony.

## Consequences

- Existing v2 providers and evidence remain unchanged.
- The new semantic contract remains distinct above the normalized IR.
- A major version communicates the intentionally incompatible source and shape.
- Phase E can add the compiler without reopening the identity question.
- Provider planning can derive exact mechanic requirements from v3 without
  reading semantic authority.
- Legacy import remains a separately evidenced compatibility capability rather
  than schema tolerance inside v3.

## Conformance implications

The v3 contract must:

- admit the canonical empty graph;
- expose only the approved normalized mechanic vocabulary;
- reject unknown fields;
- contain no target-framework or consumer-domain vocabulary;
- bind semantic-presentation and compiler-authority digests;
- keep event, adaptation, visibility, and token references explicit; and
- retain a design-only disposition until Phase E compiler evidence exists.

Mutation tests must reject target hints, consumer recipes, implicit defaults,
and unrecognized mechanics. The protocol identity record must digest-bind the
schema and point to this decision.

## Phase E implementation record

On 2026-08-13, `compile-semantic-presentation.v1` satisfied the production
compiler condition in decision rule 8. Its digest-bound authority, canonical
empty and minimal outputs, compilation evidence, and deterministic rejection
mutations are owned by `compile-semantic-presentation`. This changes the
successor identity disposition from design-approved to compiler-implemented;
provider, embodiment, and native-proof admission remain future phases.

## Phase F implementation record

On 2026-08-13, the successor gained exact capability derivation, digest-bound
provider-registry v2 resolution, immutable embodiment planning, and one-model
source generation for all eight language roots. The reference catalog contains
only a `PLANNING_ONLY` headless provider, so this record closes pure planning
without claiming materialization, structural observation, or native proof.

## Phase G implementation record

On 2026-08-13, frozen v1 authority and v2 IR gained a directional compatibility
route into the successor center. The route requires a digest-bound per-fact
origin manifest and separately admitted declared authority. Unmapped semantics
produce a repair workbench; physical and visual facts remain explicitly legacy
and are never promoted through structural inference. Existing v1/v2 contracts
and provider paths remain frozen.

## Phase H implementation record

On 2026-08-13, TypeScript React and browser DOM became the first admitted
successor embodiments. Both consume the same closed plan instruction model
through one shared interpreter and do not reopen declared authority, semantic
presentation, successor IR, consumer recipes, or frozen v2 objects. Their
structural testimony covers semantic native roles, event and accessibility
attachment, composition, and adaptation preservation. The admission is
deliberately `PROVIDER_ADMITTED` with `STRUCTURAL` observation; it is not
browser-native proof.

## Phase I C# increment 1 implementation record

On 2026-08-13, a framework-neutral C# plan parser and projector was added
beneath new WPF and Avalonia successor adapters. Both targets resolve through
provider registry v2, consume the same semantic/mechanic instructions, create
native controls, wire the declared activation, preserve accessibility and
adaptation facts, and remove deleted authority from their native trees. The
new providers are `PROVIDER_ADMITTED` with `STRUCTURAL` observation. Existing
legacy native collectors remain unchanged; successor-specific native
automation testimony is required before either provider can advance to
`NATIVE_PROOF_ADMITTED`.

ADR-0011 subsequently refines the delivery sequence. This C# increment remains
valid protocol and oracle evidence, but it is not complete WPF replacement.
Further horizontal target work pauses while WPF closes every active
presentation responsibility, removes dependency on handwritten
`ScenarioKernel.Wpf`, switches the real binding, and exits the active language
tree and build graph.
