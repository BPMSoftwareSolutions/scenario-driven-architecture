# ADR-0019: The profile schema is the architecture boundary

- Status: Accepted
- Date: 2026-10-23
- Refines: ADR-0013, ADR-0016, ADR-0017, ADR-0018
- Canonical: this record is the detailed statement of the profile schema
  boundary. Where another document, deck, report, plan or older design appears
  to assign a provider implementation or platform behavior to SDA, this record
  and the cited ADRs govern. The weaker text is debt to be corrected.

## Context

ADR-0016 named the provider profile and generic resolver as the kernel
boundary. ADR-0017 named the kernel a runtime rather than the platform.
ADR-0018 named the platform no-code and limited SDA executable surface to
language runtime resolvers. Those records are correct, but the architecture
still gets read as if the boundary were a registry, a module path, a provider
list, a deployment package or a particular implementation.

It is none of those. The boundary is the **profile schema**: the contract by
which declared authority names a provider and the generic resolver turns that
declaration into a provider instance and a generic operation invocation.

This distinction is the architecture. It decides where every new concern goes,
what may execute in SDA, what the host/consumer owns, how capabilities compose,
how languages stay equivalent and how the estate records debt. It is not a
snippet around the provider resolver; it is the rule that gives the transistor
model its scope.

## Known contradictions in this repository

This record states the target law. Some existing code and documentation in this
repository still contradicts it. Those contradictions are not competing
authority and do not weaken the boundary. Every known violation is inventoried in
[governance/kernel-violation-ledger.v1.json](../../governance/kernel-violation-ledger.v1.json)
with paths, classification, law references, exit criteria and the corresponding
estate task; the human view is
[docs/kernel-violation-ledger.md](../kernel-violation-ledger.md). The estate
project is `kernel-no-code-platform-cleanup`.

When a file or document disagrees with this ADR, the ledger is the explanation:
the artifact is either recorded debt or a new violation to add before it is
reviewed. A contradiction is not evidence for another architecture; it is
evidence for the cleanup inventory.

## Decision

### 1. The profile schema is the only crossing

There is exactly one way SDA selects an implementation:

```text
capability -> port -> provider profile -> language resolver -> module/export/factory
           -> provider instance -> generic operation -> result/failure envelope
```

The provider profile is declared authority (1). The per-language resolver is
the admitted executable body (0). The provider implementation is the selected
realization beyond the schema. No other path may select, instantiate or invoke
an implementation.

The boundary is the schema's contract, not a file, directory, process,
deployment, database table or provider name. It is also not the built-in
registry, `providerAuthorityPath`, a module path, a provider implementation, a
capability catalog, a provider allowlist or a code directory. A schema-valid
profile may arrive through the host/consumer authority, the API invocation
input or the estate; a file path is only one optional transport.

### 2. What the profile schema owns

The schema owns only the generic contract needed to cross the boundary:

- provider/profile identity and digest;
- target language;
- the declared implementation binding (module/export, assembly/type, factory, or
  an opaque implementationRef resolved through host/consumer authority);
- the generic operation name, input, result and failure envelope;
- observation/effect classification and determinism;
- conformance references and physical primitive references where declared.

The schema does **not** own engines, dialects, SQL, HTTP, filesystem semantics,
connection strings, endpoints, sessions, retries, credential injection,
headers, product behavior or the set of providers that exist. Those are
provider implementation details or host/consumer configuration. Adding such a
field to the profile schema is not a convenience; it re-imports the platform
into the kernel and is a violation.

The schema also does not own a closed registry. It validates a profile; it does
not decide that only SDA-named profiles are admissible.

### 3. What the resolver owns

The resolver owns only the generic invocation mechanics:

- read and validate the declared profile;
- resolve the target language and the declared implementation binding;
- load the host/consumer provider module/assembly and construct the provider
  instance;
- construct the generic operation envelope, invoke the operation and map the
  result or failure envelope;
- apply the declared observation/effect classification and refusal mapping.

Pure object resolving is resolver work. The resolver may read plans, select
nodes, resolve references, construct envelopes, load declared assemblies and
modules, invoke declared methods and map outcomes. It may not implement the
provider's semantics.

The resolver must not:

- branch on a provider name, capability identity, engine, dialect, source kind,
  transport, header name or credential scheme;
- describe SQL, HTTP, MongoDB, filesystem, process, clock, random identity or
  credential transport as kernel concepts;
- hold a fixed provider allowlist;
- contain a platform capability body because that body is convenient,
  currently used, or already present;
- treat a file inside a language-resolver directory as resolver code by
  location. Location is not authority.

A language-specific resolver is required for each language that boots the
kernel. Adding a language adds a resolver; it does not add a new declaration or
a new provider family.

### 4. What the host/consumer owns

Everything beyond the schema is host/consumer authority:

- which provider profiles exist;
- provider implementations, modules, assemblies and factories;
- configuration ports, dependencies, connection strings, credentials,
  endpoints, certificates and identity;
- SQL/JSON/HTTP/Mongo/filesystem/process/clock/random semantics;
- database schemas, sessions, pooling, retries, transactions and dialect
  details;
- platform capability bodies, including capability-backed providers;
- product behavior, presentation, users and operating surface;
- the provider authority path, host module roots/assemblies and credential
  channel.

The host/consumer may add a provider profile, a port configuration or a
dependency without an SDA change. The built-in per-language registry is a
default and conformance catalog, not an allowlist. A duplicate profile ID is a
conflict, not a closed-set rule; the consumer may add a distinct profile and
bind it.

### 4a. Runtime selection is host/consumer-owned

The consumer declares the capability, the provider profile(s), the port binding
and the overlay. It does not choose the installed kernel language of a
particular API deployment, and it is not required to author a duplicate provider
entry for every runtime.

A provider profile may carry per-language entries. The host/consumer platform
selects the target language for the invocation and supplies the matching
provider module or assembly. If a capability is declared for Node and the API
host only runs the C# kernel, the host must route the invocation to a Node
runtime or supply a host-owned bridge; it must not ask the consumer to
redeclare the provider in C#. A provider profile bound by the plan with no entry
for the selected language is a host/consumer configuration failure
(`PROVIDER_LANGUAGE_UNAVAILABLE` or an equivalent host error), not
`PROVIDER_BINDING_DIVERGENCE`, not a consumer repair and not a generic SDA
resolver change. A bound profile with no declared provider entry at all remains
`PROVIDER_BINDING_DIVERGENCE`; the two failures are distinct.

Language profiles are provider declarations, not per-invocation consumer
obligations. The platform may package every runtime profile a capability needs;
the consumer's declaration remains one capability/provider/binding set.

### 4b. `NodePlatform` is a violation, not a host bridge

`ScenarioKernel.NodePlatform` (`languages/typescript/runtimes/node/admitted-consumer-platform.mjs`)
is a bespoke Node platform implementation inside SDA. It is not a provider
profile, not the generic resolver body, and not a host-owned bridge supplied by
a consumer. It implements platform behavior beyond the profile schema boundary
in Node-specific code, so it is an architecture violation, recorded as KV-007 in
the kernel violation ledger.

The pattern is the problem: SDA must not grow a separate bespoke platform entry
per language. A host bridge belongs to the host/consumer and is reached through
a declared provider profile, generic resolution and invocation. `NodePlatform`
must not be cited as precedent, wrapped as a resolver, or recreated under a
different name while its concern is moved to the host/consumer or deleted.

### 5. The transistor model's scope

Inside SDA, the transistor remains binary:

- **resolver (0)**: the per-language native body that resolves and invokes
  declared authority;
- **declared (1)**: the capabilities, scenarios, contracts, ports, bindings,
  provider profiles, operations, configuration, credential references and
  catalogs that the resolver interprets.

There is no third SDA state. A provider implementation is not a third state. It
is consumer-owned code selected by a declared profile (1); SDA does not own it
and does not classify its internal mechanics. If the consumer projects or
declares the implementation, it is a (1) embodiment on the consumer side. If the
consumer hand-authors it, it is consumer code selected by (1). Either way, SDA's
only access is the profile schema and the generic resolver.

`nativeFloor:true` is a consumer obligation to provide a native implementation
for the named language/OS profile. It is not permission for SDA to implement the
effect. A native-floor effect implemented in SDA is ledger debt, not a resolver
right.

### 6. How the boundary decides architecture

Every proposed executable behavior is classified before code is written:

| Question | Classification | Home |
| --- | --- | --- |
| Is it capability, scenario, contract, port, binding, profile, operation, configuration or credential reference? | declared (1) | estate/API/host data |
| Is it the generic per-language act of resolving and invoking a declared profile? | resolver (0) | SDA, cross-language conformance |
| Is it a provider implementation, provider family, connection, endpoint, transport, credential release or platform capability body? | consumer-selected implementation | host/consumer |
| Is it a new language runtime? | resolver (0) | SDA, plus that language's bootstrap |
| Is it none of the above? | **defect** | declare it or resolve it; there is no third place |

The practical rule:

- adding a capability is data; no SDA change;
- adding a provider is data plus a consumer module; no SDA change;
- adding a provider family is consumer data plus consumer modules; no SDA
  change;
- changing a connection, endpoint, credential, dependency or port configuration
  is host/consumer data; no SDA change;
- adding or changing resolver mechanics, envelopes or the profile schema is an
  SDA change and owes three-language conformance;
- placing platform behavior in SDA is a violation even if it is useful, already
  deployed or written inside a resolver directory.

### 7. Consequences for the whole architecture

**Boot.** The kernel's own authority fetch is a provider operation. There is no
SQL ground read, table name, engine branch or data-access primitive in the
kernel. The host selects the boot authority provider and supplies its
connection and credential channel.

**Data access.** Data access is one provider family, not a kernel primitive.
There is no `DataAccess`, `PersistenceProvider`, `sourceKind`, persistence
authority, engine identity, dialect field or SQL read contract in the kernel.
The host owns the database driver, schema, sessions, retries and transactions.

**HTTP, filesystem, process, clock and random identity.** They are provider
families. The kernel owns their generic envelope and classification, not their
implementations or transport semantics. File paths, headers, process arguments,
time sources and random sources are consumer data or consumer code.

**Credentials.** The profile and operation may carry credential references and
policy data, never secrets. The host credential channel releases the value and
supplies it to the selected provider operation. SDA must not implement a vault,
keychain, environment fallback or header injection rule as a provider family.

**Capabilities.** A capability can be the implementation behind a provider
profile. The provider is a generic capability-invocation provider; the target
capability, application, contracts and authority digests are data. The kernel
must not name the target capability. This recursion is the closure of the
resolver, not an exception to the profile schema.

**Contracts and catalog.** Platform capability identities, contracts,
projection documents and provider-profile schemas are data. An entry in a
capability catalog does not authorize an SDA implementation. An
`implementationRef` that points at SDA platform code is debt and must be
repointed to the host/consumer or removed.

**Language parity.** The profile schema is shared across languages. Each
language owes resolver bodies for the generic path and for its native runtime
floor. The same declared capability executes through each language's resolver
with digest parity. No language is the specification.

**Provider registry.** The host/consumer owns the registry. The SDA-built-in
registry is a default/conformance catalog. Host authority may add profiles,
ports and dependencies without an SDA edit. Duplicate profile IDs fail closed.

**Testing and evidence.** SDA tests the schema, resolver, envelopes, refusals,
effect/observation classification and cross-language parity. The host/consumer
tests provider behavior, connections, credentials, endpoints, SQL/JSON/HTTP
semantics and product acceptance. A live consumer test belongs at the host
seam, not in a kernel provider implementation.

**Documentation.** This record, ADR-0016, ADR-0017 and ADR-0018 are the law.
README is the entrypoint summary. The transistor model explains 0/1. Reports,
plans, decks, screenshots and historical analyses are evidence or examples; they
do not create implementation ownership. When weaker text conflicts, it is
corrected, not obeyed.

## Anti-patterns this record rejects

- "SDA implements the platform" or "the kernel is the platform."
- "Add the provider to the SDA registry" as a code change.
- "The profile schema should carry engine, dialect, connection, header or
  transport fields."
- "The provider is in use, so its implementation belongs in the kernel."
- "Move the platform code into the resolver directory; then it is resolver
  code."
- "A native-floor effect means SDA owns the effect implementation."
- "A platform capability catalog entry requires an SDA body."
- "A projected executable is a third state between resolver and declared."
- "A missing result set means the provider set is empty."
- "A host declaration is not real until SDA implements a reader for it."

## Enforcement

- Every known violation is inventoried in
  [governance/kernel-violation-ledger.v1.json](../../governance/kernel-violation-ledger.v1.json)
  and [docs/kernel-violation-ledger.md](../kernel-violation-ledger.md), and
  tracked by the `kernel-no-code-platform-cleanup` estate project.
- K032 `primitiveSurface` entries do not create safe harbors. Data access,
  credentials, database sessions and process isolation recorded there are
  classification debt.
- A new file or behavior outside the resolver boundary that uses the profile's
  forbidden executable mechanics is a violation.
- A provider profile whose implementation path names SDA platform code is a
  violation.
- A change to the profile schema is an architecture change and owes
  cross-language conformance; a change to a provider's values does not.
- The ledger and the estate project must agree. A ledger entry without a task
  is incomplete; a completed task with an open entry is not closed.

## Conformance implications

- The profile schema must reject engine, dialect, transport, credential
  injection, connection and endpoint semantics.
- Resolver tests must prove two different profiles resolve to two different
  host/consumer modules through the same generic path.
- A capability-backed provider test must prove the recursion without naming the
  target capability in runtime code.
- The host/consumer owns live provider, credential and SQL/HTTP/filesystem
  acceptance; SDA owns the generic resolver and envelope evidence.
- The ledger stays open until every listed implementation is removed or
  repointed and the evidence is recorded.
