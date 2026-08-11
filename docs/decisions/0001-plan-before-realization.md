# ADR-0001: Compile and admit a plan before physical realization

**Status:** Accepted

**Date:** 2026-08-11

## Context

An intent request can resolve through capability authority, target profiles, policy, providers, and projectors before it changes a target. Performing those decisions inside an opaque realization command would make review, retry, approval, and drift detection unreliable.

## Decision

Every realization is backed by an immutable, content-addressed realization plan. The plan pins all semantic authority, registration, environment-profile, realization-policy, provider-catalog, policy-snapshot, contract, and projector inputs that affected the result.

Production-class profiles require an admitted plan digest before apply. A low-risk simulation profile may accept inline intent only when the service persists and admits the same plan object before applying it.

## Consequences

- Review and authorization can occur before remote side effects.
- Repeated application can use a stable idempotency and drift boundary.
- A stale or revoked plan fails closed rather than being silently re-resolved.
- Planning and application are separate lifecycle resources even if one API request coordinates both for simulation.

## Conformance implications

`REALIZATION_PLAN_CONFORMANT` proves determinism, completeness, source attribution, digest integrity, and the absence of unresolved findings. Identical pinned inputs must produce byte-identical plans.
