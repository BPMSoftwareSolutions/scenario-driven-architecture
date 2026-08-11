# ADR-0004: Target agents do not reinterpret, and causal lineage is mandatory

**Status:** Accepted

**Date:** 2026-08-11

## Context

A remote target needs enough local mechanics to apply artifacts and reconcile physical state. If it can reinterpret capability meaning or resolve policy independently, it becomes an ungoverned second control plane. Operators also need to explain every active workload.

## Decision

A target agent verifies and applies an admitted plan and permitted artifacts. It may make explicitly bounded physical placement decisions, but it cannot change intent, capability, scenario, responsibility, obligation, experience, provider requirement, or realization policy.

Every admitted workload records a gap-free causal chain:

```text
physical workload
  -> target and parent realization
  -> realization plan and policy
  -> provider binding and requirement
  -> responsibility
  -> scenario
  -> capability registration and bundle
  -> intent
```

The chain includes activation cause, trusted actor or workload identity, target profile, policy decision, start time, and lease/fencing identity.

## Consequences

- Target implementations stay replaceable physical providers.
- The evidence plane can answer “why is this running?” without log archaeology.
- A workload with incomplete lineage cannot contribute to a proved experience.
- Reverse workload lookup requires independently authorized and redacted evidence access.

## Conformance implications

`TARGET_AGENT_CONFORMANT:<profile>` proves the apply-only boundary. `CAUSAL_LINEAGE_CONFORMANT:<target>` fails for any missing or contradictory edge, identity, digest, or activation cause.
