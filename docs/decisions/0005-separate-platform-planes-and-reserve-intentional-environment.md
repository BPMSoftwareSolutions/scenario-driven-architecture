# ADR-0005: Preserve three logical planes and reserve Intentional Environment authority

**Status:** Accepted

**Date:** 2026-08-11

## Context

Planning and applying environment changes, invoking business scenarios, and reading classified proof have different authorization, scale, availability, and retention requirements. A future tailored machine or fleet also needs a composition authority above individual realization requests.

## Decision

Preserve three logical planes even when the first deployment uses one process:

- realization/control plane for plan, admit, resolve, project, realize, and evict;
- execution plane for governed invocation; and
- evidence plane for testimony, lineage, and proof.

Reserve Intentional Environment authority as a higher composition layer referencing registered capabilities, realization policies, environment profiles, and target scopes. It does not duplicate semantic authority. Its schema and reconciler are deferred until the two-target cross-apply proof closes.

## Consequences

- Plane implementations may scale and be secured independently later.
- Runtime kernel steps do not synchronously depend on central control-plane availability.
- The first realization API stays bounded and does not become a general environment manager.
- Future person, role, machine, fleet, and simulation compositions have a named ownership seam.

## Conformance implications

Phase 0 reserves this boundary. No Slice 1 implementation may invent Intentional Environment behavior inside HTTP adapters, target agents, capability authority, or realization policy.
