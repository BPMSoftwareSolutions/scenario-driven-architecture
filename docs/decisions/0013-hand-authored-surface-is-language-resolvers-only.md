# ADR-0013: Hand-authored surface is language resolver bodies only

- Status: Accepted
- Date: 2026-08-14
- Refines: ADR-0008 and the projected mechanical sterility rules K016–K022

## Context

The workspace governance rules separate kernels from adapters, forbid handwritten
consumer mechanics, and require projected consumer mechanical sterility. They do
not state a categorical rule for the repository as a whole: nothing yet declares
what executable surface, if any, is allowed to be hand-authored anywhere in SDA.

The portable-environment roadmap sets an exit criterion ("the SDA repository's
hand-authored surface outside `languages/*/kernel` shrinks monotonically") and
the execution-mechanics analysis names a bootstrap risk. But without a law that
answers "what may be hand-authored, period", the repository drifts back toward
central tooling that *decides* mechanics: providers that branch, iterate,
construct objects, serialize, and validate as ordinary handwritten program
logic.

The proposed law: SDA is only allowed to have hand-authored kernels, and only
language resolvers are kernels. A language resolver is the one hand-authored
executable body permitted to carry the twelve forbidden executable mechanics
natively, because its job is to *resolve* those mechanics from semantic data
rather than to decide them in code.

## Decision

Define the language resolver and make it the sole authorized hand-authored
executable surface.

1. **Language resolver definition.** A language resolver is the admitted
   hand-authored executable body that embodies the forbidden executable
   mechanics natively and resolves them from semantic data: authority,
   contracts, transformations, projection and execution authority, target
   profiles, and lineage. It is the sole surface allowed to contain branching,
   iteration, exception policy, throwing, object construction, serialization,
   normalization, validation, fallback, retry, and state mutation as its own
   execution body.

2. **Everything else is a projected artifact.** Every executable file in SDA
   that is not a declared language-resolver body must score zero on all twelve
   forbidden executable mechanics and carry projection provenance. Any nonzero
   forbidden-mechanic count outside a declared resolver boundary yields
   `PROJECTED_EXECUTION_MECHANIC_VIOLATION` and rejects admission.

3. **Resolver boundaries are declared.** Each admitted language binding
   declares its resolver boundary in its binding manifest. The declared surface
   is the language kernel, its platform mechanic providers, and the native
   mechanic-provider bodies admitted as that resolver. Projection, CLI,
   compatibility, document-generation, and capability-scenario tooling are not
   resolver bodies and must be projected.

4. **The fractal closure.** Every language resolves itself as a fractal: each
   language resolver projects its own full tooling surface (projector, CLI,
   adapters, document generation, compatibility transforms) from semantic data
   through the same generic projection protocol. No central hand-authored
   projector survives; bootstrap circularity is closed by admitting one
   versioned bootstrap compiler and requiring reproducible self-hosting
   evidence before any non-resolver surface is admitted.

5. **Monotonic shrinkage.** The hand-authored surface outside declared resolver
   boundaries shrinks monotonically, measured as a declining line or file count
   under `tools/src/` between successive baselines. Replacement proceeds through
   the ordinary semantic capability conveyor: capability feature, harness
   candidate authoring, testimony retention, deterministic repair, admission,
   and generic projection bound through `provider-bindings.json`
   `implementationRef` to a generated capability runtime.

## Consequences

- `tools/providers/target-projection-provider.mjs` and
  `registered-source-inspector.mjs` are not C++ resolver bodies; they must be
  replaced by projected C++ capabilities resolved by the C++ resolver itself.
- `tools/cli/sda.js`, `tools/src/interfaces/*`, and
  `tools/compatibility/adapts-v1-capability-to-v2.js` are projected seams, not
  protected infrastructure.
- The `ToolCapabilityHost` sits on the line: if it sequences capability
  transitions it executes a forbidden mechanic, so it is either admitted as the
  Node resolver's own body or its sequencing is replaced by authority-backed
  mechanic execution.
- Adapters and platform mechanics are admitted as SDA platform capabilities and
  are themselves projection obligations unless declared resolver bodies.
- Model-invocation, authoring, and conveyor families live in the Agentic
  Harness, outside SDA, and are the mechanism rather than SDA surface.
- Progress is measured by the decline of hand-authored surface outside resolver
  boundaries and by promoted semantic capabilities, never by the amount of
  generated or handwritten replacement code.

## Conformance implications

- A repository-wide sterility scan runs the twelve-counter evaluator over every
  executable file. Any nonzero forbidden-mechanic count outside a declared
  resolver boundary fails the gate.
- Resolver boundaries must be declared in each language-binding manifest and
  must be deniable in review (a declaration that includes projection, CLI,
  compatibility, or document-generation tooling is rejected).
- Every projected artifact must trace to admitted feature and semantic
  authority plus a target-binding profile.
- Promotion requires canonical-feature-admission, projected-origin,
  cross-target-acceptance, legacy-provider-equivalence, and
  repository-full-gate evidence.
- The bootstrap compiler is admitted exactly once, versioned, and must produce
  reproducible self-hosting evidence; no second hand-authored bootstrap may be
  introduced.