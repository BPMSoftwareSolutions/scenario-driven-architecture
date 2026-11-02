# Intent realization architecture decisions

These records capture accepted SDA architecture boundaries for intent realization and adjacent deterministic embodiment work. They are normative for implementation; supporting strategy documents remain the delivery roadmaps.

| Record | Decision |
| --- | --- |
| [ADR-0001](0001-plan-before-realization.md) | Compile and admit an immutable plan before physical realization |
| [ADR-0002](0002-separate-registration-plan-and-realization-lifetimes.md) | Keep capability registration, plan, and realization lifetimes separate |
| [ADR-0003](0003-realization-policy-governs-physical-existence.md) | Govern physical existence with separate realization-policy authority |
| [ADR-0004](0004-target-agents-do-not-reinterpret-and-lineage-is-mandatory.md) | Target agents do not reinterpret, and causal lineage is mandatory |
| [ADR-0005](0005-separate-platform-planes-and-reserve-intentional-environment.md) | Preserve three logical planes and reserve Intentional Environment authority |
| [ADR-0006](0006-project-the-api-and-implement-one-reference-host.md) | Project the API and implement one Node reference host |
| [ADR-0007](0007-ui-semantic-presentation-protocol-and-deterministic-embodiment-planning.md) | Compile UI meaning through a separate presentation protocol and deterministic embodiment plan |
| [ADR-0008](0008-language-ecosystems-own-runtime-and-presentation-providers.md) | Keep runtimes and presentation providers beneath their owning language ecosystem |
| [ADR-0009](0009-successor-normalized-ui-presentation-ir-identity.md) | Establish the successor normalized UI presentation IR identity |
| [ADR-0010](0010-project-presentation-mechanics-as-capabilities.md) | Project presentation mechanics as capability-owned multi-language artifacts |
| [ADR-0011](0011-close-wpf-semantically-before-horizontal-presentation-projection.md) | Close WPF semantically before horizontal presentation projection |
| [ADR-0012](0012-author-presentation-replacement-through-semantic-capabilities-only.md) | Author presentation replacement through semantic capabilities and the generic conveyor only |
| [ADR-0013](0013-hand-authored-surface-is-language-resolvers-only.md) | Allow hand-authored executable surface only in declared language-resolver bodies |
| [ADR-0014](0014-admit-one-versioned-execution-graph-bootstrap-compiler.md) | Admit one versioned execution-graph bootstrap compiler, bound to its own replacement |
| [ADR-0015](0015-remove-the-hand-authored-tooling-surface.md) | Remove the hand-authored tooling surface; do not project it |
| [ADR-0016](0016-provider-profile-and-generic-resolver-are-the-boundary.md) | Provider profile and generic resolver are the kernel boundary; data access is host/consumer |
| [ADR-0017](0017-the-kernel-is-a-runtime-not-the-platform.md) | The SDA kernel is a runtime, not the platform; consumers may implement platform capabilities |
| [ADR-0018](0018-no-code-platform-only-language-resolvers.md) | The platform is no-code; only language runtime resolvers execute, and every violation is ledgered |
| [ADR-0019](0019-the-profile-schema-is-the-architecture-boundary.md) | The profile schema is the architecture boundary; everything beyond it is host/consumer-owned, and 0/1 decides placement |
| [ADR-0020](0020-host-authority-is-served-by-a-host-selected-provider.md) | The kernel's declared reads are one generic operation on a host-selected provider; a host's own authority, its pin and its routing live in that provider; pinned host authority is evidence |

New records use the next number and contain status, context, decision, consequences, and conformance implications. Reversing an accepted record requires a superseding record; editing history must not silently reverse an architectural decision.
