# Request: declare the session identity and consistency obligations

Date: 2026-09-28. Status: open design and performance request; no runtime change.
Finding: `SESSION_SETUP_OVERHEAD`. C# live acceptance is required; Node and
Python complete parity for each changed mechanic.

## Evidence first

The estate truth lane is `sfx-embody/sql/inspect/objective-invocation-delay/`,
especially `04-purpose-and-verification.sql`. A traced objective observation
on installed C# kernel PID 28688 measured **603.547 ms** in
`session-setup-pin-and-reader`. The retained trace is
`evidence/objective-invocation-delay-20260928/adversarial-trace/command-75fcd318076c42a785e1eab8809752b8.ndjson`
in sfx-embody. This is one sample, not proof of an invariant per-run cost.

Selected boot authority `sda-kernel-boot-data-access.v1`, definition 209149,
points to content digest
`50302fad8281fa9c2e50ecb1da6a43f0365013375da788435a6adfbde4056751`.
Its declared sessionPolicy reads view/function definitions for a digest and
switches to `sidefx_reader`. C# `bootstrap/DatabaseReadSession.cs` adds a shared
application lock, a HOLDLOCK current-model read and the enclosing transaction.
The measured span also includes boot-authority loading and session setup.

The phase yields no formal-verification readings. That fact does not establish
that its consistency, identity or permission constraints have no purpose.
The request is to remove unnecessary repeated work after stating and proving
those obligations, rather than retain an unexplained ritual or remove a guard
on timing evidence alone. Pooling and launcher startup are separate work.

## Declared identity and policy

Proposed authority: `sda-read-session-policy.v2`, language-neutral and not yet
admitted. Declare the required snapshot/definition identity, permitted reader,
consistency boundary, stale-identity refusal and receipt fields. If verification
needs definition identity, expose it as a declared reading whose dependency
digest is explicit. Identity hashing alone must not be called formal proof.

First determine whether the existing declared policy can express the replacement.
The hard-coded pin/transaction sequence appears to require a carrier change;
that part is a cross-language mechanic, never a capability-specific exception.
Use the installed estate writers and migration twins for policy rows. Do not
name a scenario, provider or capability in runtime code.

## Per-language implementation and registry

| Language | Carrier to assess | Acceptance |
| --- | --- | --- |
| C# | `languages/csharp/src/ScenarioKernel/bootstrap/DatabaseReadSession.cs` | Installed kernel end-to-end command and observation |
| Node | `languages/typescript/src/kernel/bootstrap/database-read-session.mjs` | Same declared policy, refusals and normalized receipts |
| Python | `languages/python/src/scenario_kernel/kernel/bootstrap/database_read_session.py` | Same policy and lifecycle behavior |

This is bootstrap session policy, not a new event port. If existing primitives
suffice, registry delta is explicitly empty. If a new policy primitive is
needed, declare it in kernel authority, register it in each language, and add
shared conformance before admission. No implementation or parity is claimed yet.

## Conformance evidence and exit criteria

- Separate timings for boot authority, lock/pin, definition identity, reader
  selection and cleanup, with comparable repeated samples in all languages.
- Concurrent model changes cannot mix selected generations within an invocation;
  stale or missing required identities produce the declared refusal.
- Declared read permissions remain enforceable; readers cannot gain writer
  authority through reuse, cancellation or a failed identity switch.
- Cancellation, exceptions and connection reuse do not leak transaction,
  identity or lock state. Cross-language normalized receipts and digests agree.
- Formal-verification readings and execution testimony retain their actual
  property scopes; session identity is not relabelled as a proof.
- Install through governed admission and regenerate the affected estate deck.
  Close the report only with the measured replacement and retained obligations.

No pin, impersonation or transaction removal is part of the reporting task.
