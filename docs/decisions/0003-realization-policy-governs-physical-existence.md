# ADR-0003: Govern physical existence with realization-policy authority

**Status:** Accepted

**Date:** 2026-08-11

## Context

Capability semantics answer what experience and obligation must be fulfilled. They must not also encode when a workload should be warm, when it may scale to zero, or when idle state should be evicted.

## Decision

Add versioned, digestible `sda-realization-policy.v1` authority. It models orthogonal physical lifecycle decisions for activation, retention, capacity, rehydration, and placement. Plans pin the selected policy digest, and every activation records a governed cause.

The first vertical slice implements explicit or `ON_DEMAND` activation, cold availability, eviction, and rehydration. `ALWAYS_WARM`, `EVENT_DRIVEN`, `SCHEDULED`, hibernation, pressure-based eviction, and other modes are admitted only when each has executable lifecycle and recovery scenarios.

## Consequences

- Physical optimization can evolve without changing capability meaning.
- Policy changes are visible because they change a plan digest.
- Invalid combinations can be rejected by a bounded schema instead of being hidden in a flat mode string.
- Capability-on-demand behavior becomes governed rather than an incidental runtime optimization.

## Conformance implications

`REALIZATION_POLICY_CONFORMANT:<policy>` proves bounded authority, compatibility, and digest pinning. Runtime proof must show that actual activation, retention, eviction, and rehydration agree with the pinned policy.
