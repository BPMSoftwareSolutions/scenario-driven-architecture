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

## Design ruling (2026-10-06)

Classified by the transistor model: the resident delivery is a per-language
resolver surface (0), one native body per supported language; the delivery
descriptor remains declared configuration (1) in `sfx.config.json`; no meaning
moves into transport code. Chosen under the architecture decision rubric's
smallest-complete-path rule; larger shapes are deferred with triggers.

### Transport

- New delivery `type: "resident"` beside `"process"`; args carry
  `--resident-envelopes --config kernel-host.json` instead of `--stdin-envelope`.
- One long-lived process reads one `sfx-command-delivery.v1` envelope per UTF-8
  line on stdin and writes one compact result line on stdout, in order. Blank
  lines are ignored; a line is at most 8 MiB; EOF exits 0. A fatal error or a
  per-envelope timeout writes the same failure envelope the process delivery
  writes and exits nonzero; the host respawns. A cancelled envelope is a closed
  pipe and a restarted host, so no transaction, identity or lock survives it.
- Envelopes are serialized. No listener, no port, no token: the pipe is the
  boundary. Loopback transport and parallel envelopes are deferred; trigger is
  measured serialized throughput below a host's concurrency need.
- The installer `switch` verbs learn the type and translate the args; the
  circuit host and the SDA API recognize the type by configuration.

### Identity and session reuse

- The resident process connects once with the boot credential and owns one
  private connection. Driver pooling stays off: the boundary owns the
  connection (the `NO REVERT` reason for `Pooling = false` is deliberately
  replaced, not ignored).
- Impersonation stays declared data. The boot authority's
  `sessionPolicy.impersonation.statement` is re-declared in its revertible form:
  it impersonates with `WITH COOKIE INTO @cookie` and returns the cookie as a
  `cookie` column. The kernel executes the declared statement, retains the
  returned cookie for the envelope and issues `REVERT WITH COOKIE = @cookie` in
  `finally` before rollback, so every envelope leaves the connection as the
  boot login. A resident session whose declared statement returns no cookie
  fails closed with `SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE`. No statement
  is parsed, rewritten or split: identity stays data, the drive is resolver.
- Per envelope: `BEGIN TRANSACTION`, Shared applock on `sidefx:model-write`,
  the coherence pin, then the declared reuse read, then impersonation; the
  envelope runs as the declared reader; `finally` reverts the cookie and rolls
  back. One pin per envelope and the `DATABASE_AUTHORITY_NOT_COHERENT` refusal
  are unchanged.
- The boot authority declares one new read, `reuse-generation`, whose statement
  returns a value that changes whenever the cached ground authority or
  model-definition digest would change (the `model.semantic_object_definition`
  maximum key joined with the `sys.objects.modify_date` maximum over the
  declared schemas). The kernel executes that declared read under the same
  applock as the pin; when the value equals the previous envelope's, the cached
  ground authority and model-definition digest are reused; otherwise both are
  re-read and the cache is refreshed. This is the row-generation key
  `performance-optimization.md` §149-155 requires before reuse, and it is
  estate data, not kernel SQL.
- Parity obligation: disposition, outcome payload, cell and edge testimony,
  `observedPathDigest`, `canonicalGraphDigest`/`realizedGraphDigest` are equal
  to the process delivery. `evidence.readSession` counts and `evidence.timings`
  are expected to differ; that difference is the change.

### Deferred, with triggers

- Loopback/multiplexed envelopes: trigger is measured serialized throughput
  below a host's concurrency need; a cancelled envelope is a closed pipe and a
  restarted host.
- The pin statement itself remains a resolver constant until the language-neutral
  session policy of
  [request-declarative-session-identity.md](request-declarative-session-identity.md)
  declares it (`sda-read-session-policy.v2`); this slice declares what it can
  (identity, reuse key) and records the rest as debt.
- Staging release stays governed admission; the platform release policy refuses
  kernel changes by design. Local repeated-sample measurement stands in until
  that policy is addressed.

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

- [ ] On the staging slot, the fixed cost per envelope (the trivial read above)
      falls from 1.5 s to under 0.3 s, measured over repeated samples. Local
      repeated samples on the resident kernel: steady-state session setup
      239.4 / 239.5 ms (envelopes 3-4, `connections: 0`, `reused: true`) against
      1,093 ms on the first envelope; staging release remains governed admission.
- [ ] Conformance shows equal outcomes and digests between per-process and resident
      delivery in all three languages, including refusals and cancellation.
      Per-language resident suites are green (C# 478/478, Node 493 pass, Python
      831 pass) and the live C# resident second envelope reproduces the process
      delivery's `observedPathDigest` and variant; a shared cross-language
      resident corpus and live Node/Python residents are not yet claimed.
- [ ] The circuit host and SDA API can switch delivery by configuration, with no
      code that names a capability. Both hosts recognize `type: "resident"` and
      speak the protocol (SDA API 44/44 host tests, circuit host 9 fake-kernel
      cases with the process path byte-identical); a live host ride on the
      staging slot is not yet claimed.
- [ ] The kernel can be released to the platform image through governed admission.
      Today the platform's release policy refuses kernel changes by design.

## Implementation landed (2026-10-06)

- Transport in all three languages: `--resident-envelopes`, one
  `sfx-command-delivery.v1` envelope per UTF-8 line on stdin, one compact result
  line on stdout in order, blank lines skipped, 8 MiB bound, EOF exit 0,
  per-envelope `--timeout`, one-shot failure shapes. C#
  `ResidentDelivery.cs` / `DatabaseResidentSession.cs` / `SqlResidentSessionGround.cs`,
  Node `resident-delivery.mjs` / `resident-read-session.mjs`, Python
  `resident_session.py`.
- Session reuse: one boot-credential connection; per envelope transaction,
  Shared applock, coherence pin, declared `reuse-generation` read and declared
  impersonation; the declared statement now returns its cookie
  (`WITH COOKIE INTO @cookie`) and the kernel reverts it in `finally`
  (`REVERT WITH COOKIE`), failing closed with
  `SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE` when absent. Installer `switch`
  learns `--delivery-type resident|process` and translates the args.
- Estate: `declare-resident-reuse-and-revertible-identity{,.commit}.sql` adds
  the 25th declared read `reuse-generation` (17.5 ms measured, stable on reads,
  shifts on definition mint) and re-declares impersonation; the suite's equity
  resolved-live path digest is now the one-of parity set
  `update-kernel-acceptance-suite-equity-path{,.commit}.sql`. Kernel
  `8af4209310cf69f8debc1f836cb0c7425d869454b5ce4b03c5af533a16f587f3` is
  installed, `VERIFIED` and selected; acceptance is 3/3 `ACCEPTED`; the live
  `sfx` CLI is green on the new kernel. (Kernel `8af42093`-scoped result; the
  current installed kernel's live acceptance state is in
  [request-declared-change-execution-class.md](request-declared-change-execution-class.md)
  §4b.)
- Governance: K031 ground gains the three resident revert statements
  (`governance/statement-authority.policy.v1.json`, 18 -> 21).
- Findings recorded, not hidden: (1) the resident-policy commit's in-transaction
  verification left a scratch AUTHORITY (`r4-reuse-key-probe.v1`, definition
  219870) in model 34; `model.retire_semantic_object_definition` refuses it with
  `RETIRE_SELECTED` and no installed writer removes an AUTHORITY object, so the
  removal writer is the next unit of work; (2) the equity `observedPathDigest`
  moved from `acdb735b…` to `7bc7e389…` after the policy install, is
  deterministic across repeated runs and prices (and the pre-resident binary
  reproduces it), while the boot-authority selection and probe removal do not
  change it; the suite now accepts both honest resolved-live paths; (3) the
  `invoke-from-transaction` preflight's Node `PROVIDER_BINDING_DIVERGENCE`
  dispatch gap is closed in the working tree by
  [evidence-sda-cli-dispatch-preflight-parity.md](evidence-sda-cli-dispatch-preflight-parity.md)
  (request-named invocation registered and implemented for Node and Python;
  live uncommitted-state preflight receipts recorded).

## Lost connection (2026-12-09)

Found on sfx-api's GKE staging host: the Python resident kernel's connection was
dropped while it idled, and the driver answered the next envelope's
`BEGIN TRANSACTION` with `08S01` (communication link failure). `run_envelope`
swallowed the failed rollback and kept the connection, so every later envelope
on that session failed the same way until the process was replaced. Its failure
line is well formed, so the host never replaced it.

Ruling, amending "owns one private connection" above for the Python session
(`resident_session.py`): a lost connection is never served again. A connection
the driver reports lost (an ODBC connection exception, SQLSTATE class 08, as the
failure or one of its causes) or that cannot roll back at the envelope's end is
closed, and the session's next envelope opens a fresh one. A reused connection
reported lost as the envelope's transaction begins was lost while it idled:
nothing of the envelope has run on it, so that envelope begins once more on a
fresh connection, once, and a second loss is the envelope's failure. A connect
that fails stays fatal. The C# session already ends a session whose connection
does not survive a failed begin (`SqlResidentSessionGround.BeginEnvelopeAsync`).
Tests: `languages/python/tests/conformance/test_kernel_resident_delivery.py`,
`test_a_connection_lost_while_idle_is_reopened_before_the_envelope_begins` and
the three tests after it.
