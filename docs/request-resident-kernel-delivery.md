# Request: resident kernel delivery

Date: 2026-10-06. Status: open. Finding: `PER_INVOCATION_PROCESS_COST`.
C# is the live kernel and carries acceptance; Node and Python complete parity.

## Problem

Every host invocation starts a new `KernelEntry --stdin-envelope` process, which
opens a new database session, runs one envelope and exits. The Live Circuit
Platform's circuit host does this for every catalog, scenario and capability
details read (`sfx-platform/live-circuit/circuit/live-store.mjs`). The SDA API
does it per run and per graph read (`services/sda-api/src/supervisor.ts`,
`capability-graph.ts`). The fixed cost lands on every request before any
capability work starts, and it keeps the Explorer's capability reading over
its 3-second target.

## Evidence (2026-10-06)

The staging slot runs C# kernel `f50865d3…` next to the database. Uncached reads
through the circuit host:

| Request | Time |
| --- | --- |
| Trivial capability (`say-hello-world` scenario read) | 1.5 s |
| `read-capability-details`, 8 scenarios | 3.1–3.4 s |
| `read-capability-details`, equity | 4.3 s |
| Any of the above, cached by the host | 0.3 s |

Locally, on C# kernel `d0fe2b83…` (SDA `f82b1e39`), the kernel's own
`evidence.timings` for a trivial invoke total 1,844 ms:

| Phase | Time | Why |
| --- | --- | --- |
| `readSession.setupMs` | 1,188 ms | Detailed in the next table |
| `readAuthority` | 222 ms | The capability's authority |
| `executeDeclaredGraph` | 198 ms | Compile and execute |
| `readExecutionDelivery` | 63 ms | |
| `processSetup` | 31 ms | .NET start-up is about 70 ms |

The session setup, timed step by step on fresh connections with the kernel's
own statements:

| Step | Time | Why |
| --- | --- | --- |
| Connect and log in | 280–400 ms | A fresh connection on every invocation |
| Ground read | 220–260 ms | The fixed `DataAccess.GroundRead` goes through `analysis.v_selected_semantic_definition` |
| Model-definition identity | 200–300 ms | Downloads 136 modules (516 KB of text) to hash them on every invocation |
| Applock and pin, plus round trips | about 100–200 ms | |

In `read-capability-details` (3,481 ms) the reading's SQL is about 1.6 s; the
remaining 1.6–1.8 s is this fixed cost.

## Cause

- **One connection per invocation, never pooled.** `Pooling = false` is set
  deliberately (`bootstrap/DatabaseConnectBoundary.cs:45`). The declared reader
  identity is `EXECUTE AS USER='sidefx_reader' WITH NO REVERT` (boot authority
  definition 216749), which cannot be undone, so a connection is never reused.
- **The whole session is rebuilt each time.** Connect, `ARITHABORT`, transaction,
  applock and pin, ground read, model-definition identity, then impersonation
  (`bootstrap/DatabaseReadSession.cs:340–378`).
- **One process per envelope.** `--stdin-envelope` reads one envelope and exits,
  so nothing stays warm between requests.

## Ask

A resident delivery: a long-lived kernel process that accepts many
`sfx-command-delivery.v1` envelopes (over a pipe or loopback) and returns the
same outcomes as today, so hosts stop paying process and connection setup for
every request. Host-facing choice: a new delivery `type` in `sfx.config.json`
next to `"process"`.

To decide in the design:

1. **Reader identity on reused connections.** Connect as the reader login, or use
   revertible impersonation (`WITH COOKIE` / `REVERT`), instead of `NO REVERT`.
2. **What may be reused between envelopes.** For example, the ground read and the
   model-definition identity. In-place authoring writes do not change the
   coherence digests, so anything reused needs a row-generation key or a cheap
   per-envelope check.
3. **Concurrency, cancellation and isolation.** How envelopes are scheduled, and
   how a failed or cancelled envelope leaves no transaction, identity or lock
   state behind.

## Must not change

- One coherence pin per envelope and the `DATABASE_AUTHORITY_NOT_COHERENT` refusal.
- Every read runs as the declared reader; no envelope can gain writer authority.
- Outcomes, testimony and digests identical to the per-process delivery.
- Per-phase timings on this path. On the envelope path, `SFX_TIMING_CAPTURE`
  currently emits only `runtime-startup` and `kernel-command`.

Related: [request-declarative-session-identity.md](request-declarative-session-identity.md)
covers what the session setup must prove and leaves pooling and launcher
start-up out of scope; this request is that part. The estate's
`docs/performance-optimization.md` deferred the same item as #10.

## Exit criteria

- On the staging slot, the fixed cost per envelope (the trivial read above) falls
  from 1.5 s to under 0.3 s, measured over repeated samples.
- Conformance shows equal outcomes and digests between per-process and resident
  delivery in all three languages, including refusals and cancellation.
- The circuit host and SDA API can switch delivery by configuration, with no code
  that names a capability.
- The kernel can be released to the platform image through governed admission.
  Today the platform's release policy refuses kernel changes by design.
