# ADR-0002: Keep registration, plan, and realization lifetimes separate

**Status:** Accepted

**Date:** 2026-08-11

## Context

Capability availability is not the same fact as a running workload. Treating eviction as uninstallation would make capability-on-demand unsafe and would erase the distinction between portable availability, compiled intent, and physical instances.

## Decision

Capability registration, realization plan, and physical realization have independent identities and status machines:

- registration: `REGISTERED`, `DEPRECATED`, `REVOKED`;
- plan: planning and admission followed by `STALE`, `SUPERSEDED`, or `REVOKED` when applicable; and
- realization: apply, active, proof, eviction, and terminal failure states.

`COLD` is a derived availability state for an eligible registration, target scope, and realization policy when no active realization exists. Eviction leaves registration and history intact. Rehydration creates a new fenced realization and records its causal relationship to prior history; it does not reopen an evicted record.

## Consequences

- Registered capabilities may remain available with zero physical footprint.
- Historical realization and proof identity remains stable.
- Registration revocation can block new planning while separately governing existing workloads.
- Availability queries compose registration, policy, target state, and proof rather than trusting one overloaded status.

## Conformance implications

`CAPABILITY_REGISTRATION_CONFORMANT` proves registration lifecycle and immutable release resolution. Lifecycle tests must prove eviction-to-cold behavior and new-identity rehydration.
