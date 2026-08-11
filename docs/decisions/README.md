# Intent realization architecture decisions

These records capture the Phase 0 decisions approved for the intent-based realization work. They are normative architecture boundaries for implementation; the implementation strategy remains the delivery roadmap.

| Record | Decision |
| --- | --- |
| [ADR-0001](0001-plan-before-realization.md) | Compile and admit an immutable plan before physical realization |
| [ADR-0002](0002-separate-registration-plan-and-realization-lifetimes.md) | Keep capability registration, plan, and realization lifetimes separate |
| [ADR-0003](0003-realization-policy-governs-physical-existence.md) | Govern physical existence with separate realization-policy authority |
| [ADR-0004](0004-target-agents-do-not-reinterpret-and-lineage-is-mandatory.md) | Target agents do not reinterpret, and causal lineage is mandatory |
| [ADR-0005](0005-separate-platform-planes-and-reserve-intentional-environment.md) | Preserve three logical planes and reserve Intentional Environment authority |
| [ADR-0006](0006-project-the-api-and-implement-one-reference-host.md) | Project the API and implement one Node reference host |

New records use the next number and contain status, context, decision, consequences, and conformance implications. Reversing an accepted record requires a superseding record; editing history must not silently reverse an architectural decision.
