# Kernel violation ledger

**Law:** [ADR-0019](decisions/0019-the-profile-schema-is-the-architecture-boundary.md) - the profile schema is the architecture boundary; only the language-specific runtime resolver used for invocation may execute, and everything beyond the schema is host/consumer-owned. It refines [ADR-0016](decisions/0016-provider-profile-and-generic-resolver-are-the-boundary.md), [ADR-0017](decisions/0017-the-kernel-is-a-runtime-not-the-platform.md) and [ADR-0018](decisions/0018-no-code-platform-only-language-resolvers.md).

**Machine inventory:** [governance/kernel-violation-ledger.v1.json](../governance/kernel-violation-ledger.v1.json)

**Estate project:** `kernel-no-code-platform-cleanup` (task IDs below).

**Install change:** [kernel-no-code-platform-cleanup.change.json](kernel-no-code-platform-cleanup.change.json).

Installed in the estate on 2026-10-23 through `apply-declared-change` run
`85aebb1c-12c5-4add-8bac-82ed900c8a15` (`install-project-tracking`,
`COMMITTED`, authority digest
`sha256:513197f4280afc102b3069eccb987316ac848ebac7bc4c7f77aaa5c90e8df811`).
Readback run `0addd965-4284-4d83-9023-1c8218ee2428` returned `READ`: project
`ACTIVE`, 13 tasks, all `OPEN`. Task scopes for KV-006/007/008 were amended by
run `6103b105-d685-4a92-a6c3-a39378ebb618` (`COMMITTED`, 3 updated); the KV-011
registry-ownership scope was amended by run
`f0adba47-3ee6-418a-b434-d728f61b4746` (`COMMITTED`, 1 updated).

The ledger records every known executable platform surface in this repository at
the audit date. It is an inventory, not a proof of absence: a path not listed is
not thereby declared conforming. A newly discovered violation is added before it
is repaired, and its estate task is created or updated in the same turn.

## Authority

The current expression of the no-code posture is
`C:\lab\repos\contract-driven-artifact-governance-engine\profiles\closed-world-artifact-conformance.v6.json`
(SHA-256 `A5390256F4B2FDA4830D0974FEB11B1FEB6BE06596774365A181E868CA1287F3`).
Its forbidden executable mechanics are:

`branch`, `iteration`, `exception-handling`, `throw`, `object-construction`,
`serialization`, `normalization`, `validation`, `fallback`, `retry`,
`state-mutation`.

Those mechanics are forbidden in SDA artifacts outside an admitted language
runtime resolver body. A resolver file is not a loophole: platform behavior
placed inside one remains platform behavior.

Pure object resolving is allowed: reading declared plan objects, selecting
graph nodes, constructing the generic envelope, loading a declared provider
assembly/module, invoking a declared method and mapping the outcome. The
`SemanticExecutionGraphEffectProvider` path is an example of allowed resolver
work; it becomes a violation only if family-specific HTTP, SQL, filesystem,
credential or process semantics are added to it.

## Status

| ID | Category | Disposition | Estate task | Status |
| --- | --- | --- | --- | --- |
| KV-001 | Data access and persistence | Move to host/consumer | `knc-data-access-and-persistence` | OPEN |
| KV-002 | Persistence authority | Move to host/consumer | `knc-persistence-authority` | OPEN |
| KV-003 | HTTP and external observation | Move to host/consumer | `knc-http-external-observation` | OPEN |
| KV-004 | Filesystem and repository | Move to host/consumer | `knc-filesystem-and-repository` | OPEN |
| KV-005 | Credentials | Move to host/consumer | `knc-credentials` | OPEN |
| KV-006 | Process and target execution | Move to host/consumer | `knc-process-target-execution` | OPEN |
| KV-007 | Reference host / NodePlatform | Move to host/consumer | `knc-reference-host-service` | OPEN |
| KV-008 | Hand-authored tooling | Remove | `knc-hand-authored-tooling` | OPEN |
| KV-009 | Resolver Class C | Replace with declared execution | `knc-class-c-burndown` | OPEN |
| KV-010 | Presentation and UI runtime | Move to host/consumer | `knc-presentation-and-ui-runtime` | OPEN |
| KV-011 | Provider registration | Repoint to host/consumer | `knc-provider-registration` | OPEN |
| KV-012 | K032 primitive surface | Reclassify | `knc-k032-primitive-surface` | OPEN |

There is also `knc-enforcement-gate`, which is not a violation entry: it adds
the scan that prevents new violations after the inventory is burned down.

Current totals: **12 entries, 12 open, 0 closed**; **11 confirmed violations**
and **1 ledger-integrity entry** (KV-012).

## What the entries mean

- **KV-001/KV-002** remove the kernel's data-access concern. The old
  `sda-kernel-boot-data-access-authority` schemas are not a safe harbor; ADR-0016
  assigns connections, SQL/dialect semantics, sessions and persistence to the
  host/consumer. KV-001 also holds the request-named capability invocation body
  in all three languages (reached as `generic-capability-invocation.v1`): the
  nested invocation itself is the resolver's recursion (ADR-0019 §7), but its live
  branch adopts the parent's pinned read session and reads its child's authority
  with `authoritySource: DATABASE`. That branch closes with KV-001's boot
  conversion. The resident sessions also report the estate's declared
  declaration generation (the reuse row's `declaration_generation`) and carry
  the envelope's view of the resolver's declaration cache on the data access
  ([request-declaration-generation-cache.md](request-declaration-generation-cache.md)).
  That reporting is interim surface inside the existing KV-001 paths and moves
  to the host provider's result envelope at the boot conversion. The cache
  modules themselves are resolver work, not KV-001. The C# resident session was
  corrected on 2026-11-01 to the behaviour the Node and Python sessions already
  had, without extending it:
  - it binds the revert cookie as `varbinary(8000)`. SQL Server refuses a
    `varbinary(max)` cookie, so each envelope leaked one impersonation level
    and the 33rd failed its nesting limit;
  - a revert that fails ends the session;
  - an envelope that cannot begin, such as on a lock timeout, fails alone.

  That code leaves with KV-001 like the rest of the session.
- **KV-003** removes governed HTTP, external observation and external connector
  bodies. The generic effect envelope and observation/effect classification stay.
- **KV-004** removes filesystem and repository providers, including the
  filesystem slices of `GovernedEffectPorts`.
- **KV-005** removes credential stores, vaults, keychains, environment bindings
  and header-shaped credential injection. Credential references and the generic
  provider contract stay.
- **KV-006** removes process isolation and target-execution observation. Clock
  and random identity belong to the same host/consumer family; any undiscovered
  implementation is added to this entry.
- **KV-007** records `ScenarioKernel.NodePlatform`
  (`languages/typescript/runtimes/node/admitted-consumer-platform.mjs`) as an
  architecture violation, not a host bridge: it is a bespoke Node platform
  implementation inside SDA, beyond the profile schema boundary. The per-language
  platform entry is the pattern to eliminate; it must move to the host/consumer
  or be deleted, not wrapped as a resolver or recreated under another name. The
  same entry moves or deletes `services/sda-api`, the C# consumer host/platform
  classes and the Node vector-index service. ADR-0006 admitted one reference
  host; ADR-0017, ADR-0018 and ADR-0019 place host/platform code with the
  host/consumer.
- **KV-008** removes the remaining hand-authored tooling scripts and tooling
  providers after ADR-0015.
- **KV-009** is the existing K032 Class C baseline: 49 files, 11,913 lines. It
  is linked rather than duplicated. Reduction is the only allowed direction.
  Every removal needs an admitted successor and digest-parity evidence.
- **KV-010** moves executable presentation/UI runtimes out of SDA. Presentation
  contracts, projection documents and conformance fixtures remain.
- **KV-011** repoints built-in provider profiles that currently name SDA
  platform modules. This is not a closed-registry rule: the host/consumer owns
  the provider registry, configuration ports and dependencies, and may add
  providers through host authority or declared invocation input without an SDA
  change. `providerAuthorityPath` is only an optional host file seam, not the
  boundary. The built-in registry is a default/conformance catalog, not an
  allowlist; only the SDA platform implementation paths are violations.
- **KV-012** records the K032 classification defect: `primitiveSurface`
  currently names data access, credential stores, database sessions and process
  isolation as native seams. ADR-0016 says they are host/consumer concerns, so
  K032 is masking debt. Narrowing K032 is part of the cleanup, not a policy
  expansion.

Added 2026-11-30 by [request-java-kernel-parity.md](request-java-kernel-parity.md),
which found three java files that carry the same platform behaviour as their
listed go, cpp and python twins:
`languages/java/src/main/java/scenario/kernel/platform/GovernedEffectPorts.java`
(governed HTTP exchange and credential-reference binding: KV-003, KV-005),
`platform/SemanticExecutionGraphArtifactStoreProvider.java` (filesystem artifact
store: KV-004) and `platform/AdmittedConsumerPlatform.java` (a per-language
platform entry: KV-007). The estate tasks of those entries need the same scope
update.

The same request found the declared-change admission in csharp
(`bootstrap/DeclaredChange.cs`), node (`bootstrap/declared-change.mjs`) and
python (`bootstrap/declared_change.py`) requiring `sourceKind == "tsql"`: a
dialect identity in kernel runtime code. It is added to KV-001. The java port
names no dialect; it asks the host's transaction whether it realizes the
declared source kind (`DECLARED_CHANGE_SOURCE_NOT_SUPPORTED:<kind>` otherwise),
which is the shape the other kernels take when KV-001 closes.

Two more host concerns the same request found in the other kernels' runtime
code: the trusted invocation authority reads its channel key from the
`SDA_TRUSTED_INVOCATION_CHANNEL_KEY` / `SDA_TRUSTED_INVOCATION_KEY_ID` process
environment (csharp `bootstrap/TrustedInvocationAuthority.cs`, node
`bootstrap/trusted-invocation-authority.mjs`, python
`bootstrap/trusted_invocation_authority.py`; KV-005), and declared changes run
through each kernel's own database runner (`bootstrap/DeclaredChangeRunner.cs`,
`bootstrap/declared-change-runner.mjs`, `bootstrap/declared_change_runner.py`,
`bootstrap/run_declared_change.py`; KV-001). Java reaches both through
providers the host binds to `sda-kernel-trusted-channel-port.v1` and
`sda-kernel-declared-change-runner-port.v1`
([host-bound-kernel-ports.semantic-authority.json](../kernel/semantic-authority/execution/host-bound-kernel-ports.semantic-authority.json)).

## Closure rule

A violation is closed only when:

1. its paths are removed, or the profile/module reference is repointed to the
   host/consumer boundary;
2. the relevant language suites prove the generic resolver path with a
   host/consumer provider;
3. the estate task records completion evidence (commit, conformance run,
   digest and readback); and
4. this ledger and the machine inventory agree on the status.

Removing a file is not enough if an equivalent platform behavior is recreated
under a new name in a resolver. The review checks behavior, not only paths.

## Maintaining the ledger

- Add a stable `KV-NNN` entry before repairing a newly discovered violation.
- Update both this page and `governance/kernel-violation-ledger.v1.json`.
- Keep task IDs identical in the ledger, the change document and the estate
  tracker.
- Do not expand K032 to accommodate new executable surface; either declare the
  successor or move the concern to the host/consumer.
- K031 remains declarative ground-statement authority. It is not a violation
  ledger and does not authorize executable behavior.
