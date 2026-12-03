# AGENTS.md

This repository is the Scenario Kernel: language-neutral authority in `kernel/`,
conforming implementations in `languages/`, shared conformance in `conformance/`,
and canonical interface authority in `interfaces/`. The north star for how this
repository and the estate around it grow is
[docs/sidefx-equals-rsi.md](docs/sidefx-equals-rsi.md): **Governed Recursive
Capability Improvement** - the system uses evidence from its own execution to
propose, prove and admit improvements, while independent authority still decides
what becomes durable.

## The loop

Every contribution is one turn of the same loop:

1. **Execute a capability** against the live estate.
2. **Observe evidence** - blueprint deck findings from `sfx-providers` or
   inspect results from `sfx-embody`.
3. **Reason from evidence**, not from assumed intent.
4. **Propose a declared change** - a request document in `docs/`.
5. **Conform** - refusals, digests, reference checks, per-language tests.
6. **Admit** - the change becomes part of the kernel or the estate.
7. **Regenerate and verify** - the deck closes its findings.

Each cycle must leave the machinery more capable than it found it: reusable
mechanics, fewer rediscoveries, more deterministic coverage.

## Evidence law

The live database is the source of truth for the consumer's authority. A host's
own authority is evidence when the host's declared-read provider serves it from
a bundle pinned by digest: every delivery it serves reports the pin in its
authority identity, and the host can produce the bytes for that digest
([ADR-0020](docs/decisions/0020-host-authority-is-served-by-a-host-selected-provider.md)).
Code and markdown are hypotheses to be tested with rows or against a pinned
bundle; a claim that is visible in neither is not evidence. Read base tables
and the `sys.*` catalog; decode retained text with
the UTF-8 cast idiom; always pair lists with counts; the runner does not print
empty result sets, so an absent result set is not proof of absence.

Database truth lanes live in `sfx-embody/sql/inspect/<topic>/` (numbered,
read-only, header states what each set proves) and are cited by the request
documents here. Do not re-derive estate facts from memory.

## Ask first: why isn't this data?

Before adding executable behavior, ask whether the concern can be **declared**
as language-neutral authority interpreted by an existing primitive. If it
genuinely requires executable behavior, it is a **cross-language request**, not
a local edit:

- Follow the request document format in
  [docs/request-sda-embodiment-plan-port-registration.md](docs/request-sda-embodiment-plan-port-registration.md):
  evidence first, declared identity, per-language implementation, registry
  entries, conformance evidence, exit criteria. Its §5 predates the
  contract-driven suite: conformance evidence is now a suite document and a
  binding entry per target, never named per-language test files.
- The four-language obligation (csharp, node, python, java) applies; parity is
  measured per mechanic, and csharp is the live kernel that unblocks acceptance.
  Java joined on 2026-11-30 without the ledgered debt
  ([docs/request-java-kernel-parity.md](docs/request-java-kernel-parity.md)): a
  new mechanic is not owed to java as a copy of a ledgered surface, and java
  never gains one.
- Carry conformance evidence as data ([docs/testing.md](docs/testing.md)): a
  `conformance-suite.v1` suite whose vectors state values, refusals and digests,
  plus a binding entry per target in `conformance/bindings/`. Never a
  per-language test file; a rule no schema or vector can express is a guard
  only when its failure is silent and severe (docs/testing.md rule 9).
- State behavior the kernels owe but lack (a ledger entry's exit, a requested
  design) as an owed suite in `conformance/owed/` before the change: it fails
  until every target meets it, then it is promoted (docs/testing.md §3).
- Never a local hack, and never a specific capability, scenario, contract or
  provider identity named in runtime code.

## Provider boundary (law)

The kernel owns only the provider-profile schema and the generic provider
resolver. A profile names identity, target language, module/export and factory;
the resolver turns it into a provider instance; the kernel invokes a generic
operation with an input, a result envelope, an observation/effect
classification and a failure envelope. The host/consumer owns which providers
exist, connection strings and credentials, endpoints, read/change operations,
SQL/JSON/HTTP semantics, database schemas, sessions, retries and dialect
details. See [ADR-0016](docs/decisions/0016-provider-profile-and-generic-resolver-are-the-boundary.md).

Every provider family belongs to the host/consumer: HTTP, SQL Server, MongoDB,
filesystem, process, clock, random identity and credential transport are
provider modules, not kernel implementations. The RapidAPI providers work only
through kernel HTTP debt and are not precedent. `sfx-sqlserver-read-provider.v1`
is the conforming shape: engine code on the host, each database bound as data.

The SDA kernel is a runtime, not the platform. Platform capability identities are
contracts; the host/consumer may implement them, including with a
capability-backed provider. The target capability, authority and application are
configuration data; no platform provider set or product behavior belongs in the
kernel. See [ADR-0017](docs/decisions/0017-the-kernel-is-a-runtime-not-the-platform.md).

The host/consumer owns the provider registry: profiles, configuration ports,
dependencies, credentials and endpoints. SDA may ship a default registry for
conformance and fixtures, but it is not an allowlist. Host authority may add
provider profiles without an SDA change; runtime code must not name a specific
provider. A duplicate profile ID is a conflict, not a closed-set rule. See
[ADR-0018](docs/decisions/0018-no-code-platform-only-language-resolvers.md).
Runtime/provider target selection is host/consumer-owned: the consumer declares
the capability/provider/binding once, and the host routes to the matching
language runtime or supplies the bridge. A consumer must not be asked to
duplicate a provider entry for the API host's installed kernel language; a
language mismatch is a host configuration failure, not
`PROVIDER_BINDING_DIVERGENCE`. See ADR-0019.

Never add `DataAccess`, `PersistenceProvider`, `sourceKind`, SQL statement
literals, database engine identities, dialect fields, a data-access contract, a
governed HTTP exchange, a filesystem-output provider or a header-shaped
credential binding to kernel runtime code. Fetching the kernel authority is a
generic provider operation, not a SQL ground read.

## No-code platform (law)

The platform is no-code. The only handwritten executable surface admitted to
SDA is the per-language runtime resolver body used for invocation: it reads
declared authority, resolves identities and bindings, constructs the generic
operation envelope, dispatches the provider, and maps the generic result and
failure envelopes. Platform behavior belongs to the host/consumer as declared
data or provider modules.

The current closed-world authority is
`C:\lab\repos\contract-driven-artifact-governance-engine\profiles\closed-world-artifact-conformance.v6.json`
(SHA-256 `A5390256F4B2FDA4830D0974FEB11B1FEB6BE06596774365A181E868CA1287F3`).
Its `forbiddenExecutableMechanics` - `branch`, `iteration`,
`exception-handling`, `throw`, `object-construction`, `serialization`,
`normalization`, `validation`, `fallback`, `retry`, `state-mutation` - are not
used to build platform behavior outside an admitted resolver body. A resolver
file is not a loophole: platform semantics placed inside one remain platform
semantics.

Every known violation is inventoried in
[governance/kernel-violation-ledger.v1.json](governance/kernel-violation-ledger.v1.json)
and tracked by the estate project `kernel-no-code-platform-cleanup`. The
inventory is the source of truth for cleanup scope; the estate project is the
execution record. A new executable platform surface is a violation even if it is
written in a language-resolver directory. `ScenarioKernel.NodePlatform`
(`languages/typescript/runtimes/node/admitted-consumer-platform.mjs`) is a
recorded architecture violation, not a host bridge: it is a bespoke Node
platform implementation beyond the profile schema boundary. That per-language
platform-entry pattern is what the boundary eliminates; do not wrap it as a
resolver or recreate it under another name. K032 `primitiveSurface` entries for
data access, credentials, database sessions and process isolation are
classification debt, not safe harbors. The profile schema boundary is the
architecture, not a provider detail: read
[ADR-0019](docs/decisions/0019-the-profile-schema-is-the-architecture-boundary.md)
before deciding where a new concern belongs; it refines ADR-0016, ADR-0017 and
ADR-0018. ADR-0019 is the canonical boundary statement. Reports, decks, plans and
older design documents are evidence or examples, not authority; where they
conflict, correct them.

## Repair discipline

- Inspect sets live in `sfx-embody/sql/inspect/<topic>/`: numbered (`00-...`),
  read-only, each header states what the set proves.
- Every database change is a migration pair: a preflight ending in `ROLLBACK`
  and a commit twin ending in `COMMIT`, idempotent, keys discovered from rows,
  with verification inside the transaction.
- Deck regeneration from `sfx-providers` is the acceptance test; every finding
  maps to a declared repair.
- If a repair cannot be declared, the missing writer or procedure is the next
  unit of work - record it; never hand-edit rows silently.
- Retire false narratives with rows, not prose.

## CI scope and recorded limits

The `SDA native conformance` workflow (`.github/workflows/conformance.yml`: the
authority suite once, the conformance driver per target, and the C#, Python,
Node, Go and Java native suites while they migrate into suites) is the
conformance bar. A green run means
conformance; there is no second conformance gate to chase, and no suite is
edited to chase an item below. Two limits are recorded outside CI:

- installed launcher shutdown under a stalled collector
  (`LAUNCHER_OBSERVATION_SHUTDOWN_EXCEEDS_DRAIN_DEADLINE`; see
  `docs/evidence-asynchronous-launcher-installed-acceptance.md`);
- the current installed kernel's live acceptance-suite equity digest drift
  (see `docs/request-declared-change-execution-class.md` §4b), which is an
  estate-authority turn, not a suite repair.

## Installed writers to prefer (one line each)

- `model.declare_scenario` - declares a capability scenario with operations and ports.
- `model.remove_scenario_operations` - removes operations and their circuit residue.
- `model.remove_capability_scenario` - unlinks a scenario from a capability.
- `model.repoint_capability_feature` - binds a capability to a feature version.
- `model.reconcile_scenario_variants` - reconciles declared outcome variants.
- `model.remove_scenario_circuit_residue` - removes remaining circuit residue.
- `model.declare_capability_envelope` - declares the capability envelope.
- `model.declare_capability_interface` - declares the CLI/interface projection.
- `model.declare_port_overlay_rule` - declares a port overlay rule.
- `model.bind_provider` - binds a provider to a port or platform capability.
- `model.replace_port_configuration` - replaces a port configuration.
- `model.declare_provider_port` - declares a provider platform port.
- `model.declare_provider_mechanic` - declares a provider mechanic.
- `model.declare_contract` - declares a contract schema.
- `model.put_semantic_definition` - writes the semantic definition primitive.

These are installed in the live database and are authoritative for their
concerns. Do not replace one with hand-written INSERT/UPDATE/DELETE unless
inspect evidence shows the procedure cannot express the change.

## Non-negotiables

- Kernel changes are cross-language requests; no single-language shortcut for a
  mechanic exists.
- No capability, scenario, contract, provider or port identity in runtime code.
- No data-access primitive, database engine identity, dialect, SQL text,
  governed HTTP exchange, filesystem-output provider or header-shaped
  credential binding in the kernel; provider profile plus generic resolver is
  the boundary (ADR-0016).
- The kernel is a runtime, not the platform. Platform capability implementations,
  including capability-backed providers, may live with the host/consumer
  (ADR-0017).
- Database repairs are authored as migrations in `sfx-embody`, not here.
- A missing result set is not an empty list.
