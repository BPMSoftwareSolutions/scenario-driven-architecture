# ADR: one semantic execution topology

- Status: Accepted
- Date: 2026-08-16
- Decision owners: Scenario-Driven Architecture maintainers

## Context

SDA previously carried two executable topology authorities: the five-step Scenario Kernel vector and capability-specific scenario/operation/transition paths. Target runtimes then interpreted portions of those authorities independently. That permitted a runtime or provider to hide semantic ordering, branching, recurrence, fallback, or effects.

## Decision

`sda-semantic-execution-graph.v1` is the only authority that may determine executable topology. Every meaningful step is an addressable `Input -> Execution -> Outcome` cell. Every route is a typed edge selected from admitted outcome data. Scenario, mechanic, provider, and physical altitudes share the same five-step `cell-execution-protocol.v1`.

Canonical topology is target-neutral. A digest-bound realization overlay may resolve provider slots and add provider/physical descent, but cannot change canonical cells or edges. Cross-apply compares canonical graph identity and canonical observed paths, not only terminal values.

Control-bearing semantic-transformation operators compile into graph fragments. Native code is limited to the scheduler and admitted terminal primitives. Physical effects require a graph-issued execution context and provider/physical testimony.

## Compatibility

Plans v1 and v2 remain readable only through a temporary, rejecting legacy-plan lifter. The lifter may translate unambiguous linear plans, preserves source identity, and rejects conditional, cyclic, or provider-internal behavior it cannot represent honestly. New projections emit plan v3. Direct v1/v2 authority interpretation is not an admitted execution path after a target passes shadow equivalence.

Languages without graph-v1 scheduler conformance are explicitly `HELD`; they are never silently waived from universal cross-apply claims.

## Consequences

- Graph admission becomes both structural and semantic.
- Branch, broadcast, join, nested return, recurrence, failure, cancellation, fallback, and effects are visible in authority and testimony.
- Providers can realize declared work but cannot add capability meaning.
- Diagrams and topology evidence are projections of the graph rather than source analysis.
- The fixed Scenario Kernel vector remains as the reusable per-cell protocol, not capability topology.
