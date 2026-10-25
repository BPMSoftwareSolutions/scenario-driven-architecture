# ADR-0016: Provider profile and generic resolver are the kernel boundary

- Status: Accepted
- Canonical detail: ADR-0019 (`0019-the-profile-schema-is-the-architecture-boundary.md`) is the full statement of the profile schema boundary.
- Date: 2026-10-23
- Refines: ADR-0008, ADR-0013, ADR-0015
- Supersedes: the data-access special case in
  `docs/data-access-fabric-design-2026-09-19.md`, specifically the acceptance
  of a SQL ground read, a `DataAccess` primitive, or a data-access contract as
  kernel authority

## Context

The kernel is a resolver. It resolves declared authority into runtime
execution for the language kernels. The provider boundary is the only place
where an implementation is selected and loaded. That boundary is generic:
a provider profile names identity and a language implementation, and the
generic resolver turns that profile into a provider instance.

A frontier deviation introduced a second, database-shaped boundary:

- `kernel/semantic-authority/consumer/persistence-providers.authority.v1.json`
  declares engines, dialects, parameter styles, identifier quoting, result
  modes, session pinning, and read/change/transaction capabilities.
- `languages/csharp/src/ScenarioKernel/bootstrap/DataAccess.cs`,
  `DataAccessSources.cs`, `PersistenceProviderBindings.cs`, and
  `ProviderReadSession.cs` introduce a kernel `DataAccess` primitive and a
  SQL Server ground read.
- `PersistenceProviderBindings` branches on `sourceKind == "mysql"` and
  `sourceKind == "json"` and instantiates classes directly. It ignores the
  authority's declared `implementations` map.
- Node and Python data-access modules register `tsql` only. Their declared
  MySQL providers are not resolved through the generic provider registry.

This is connascence: the kernel knows database engines, dialects, SQL text, and
read/change vocabulary. It is not the resolver architecture. The provider
profile and generic resolver are the boundary; data access is consumer-side
provider implementation.

## Decision

### The boundary

| SDA kernel | Host/consumer |
| --- | --- |
| Provider profile schema: identity, target language, module/export, factory | Which providers exist |
| Generic provider resolver: profile -> module -> provider instance | Connection strings, credentials, endpoints |
| Generic operation invocation: operation name, input, result envelope | Read/change operations, SQL/JSON/HTTP semantics |
| Observation/effect classification and failure envelope | Database schemas, sessions, retries, dialect details |

### Kernel law

1. **Provider profile is the only provider identity.** The kernel may define and
   validate the provider-profile schema: stable profile identity, target
   language, module, export, and factory. It must not require or interpret
   engine, dialect, parameter style, identifier quoting, result mode, session
   pinning, or data-access capability fields.

2. **The generic resolver is the only provider loader.** Resolution is
   `providerProfileId -> language registry -> module/export -> provider instance`.
   The kernel must not switch on provider names, instantiate provider classes
   directly, or keep a fixed provider allowlist in runtime code.

3. **The kernel invokes operations, not data access.** The generic boundary is
   an operation name, input, result envelope, observation/effect classification,
   and a failure envelope. The kernel must not define reads, changes, queries,
   transactions, sessions, or database result contracts as kernel concepts.

4. **The host/consumer owns the provider set and its semantics.** Provider
   selection, connection strings, credentials, endpoints, SQL/JSON/HTTP
   operations, schemas, pooling, retries, transactions, and dialect behavior
   are host/consumer data. They may be declared in the estate or host
   configuration and resolved through the provider profile.

5. **Boot authority is a provider operation.** Fetching the declared kernel
   authority is itself an operation on a host-selected provider. The kernel may
   contain the generic invocation of that provider; it may not contain a SQL
   statement, table names, engine functions, or a database-specific ground
   read.

6. **No data-access contract in the kernel.** There is no kernel `DataAccess`,
   `PersistenceProvider`, `sourceKind`, read/change contract, or
   `persistence-providers` authority. Data access is one provider family,
   implemented and selected by the host/consumer like any other provider.

7. **Every provider family belongs to the host/consumer.** HTTP, SQL Server,
   MongoDB, filesystem, process, clock, random identity and credential
   transport are provider modules selected by a provider profile and resolved
   through the generic resolver. The kernel provides the profile schema, the
   resolver and the generic operation/effect envelope; it does not provide the
   family's semantics. An exchange, driver, browser, filesystem or header
   injection written in kernel runtime code is non-conforming debt, not a
   pattern to copy. The RapidAPI providers work today only because that debt is
   present. `sfx-sqlserver-read-provider.v1` is the conforming shape: engine
   code written once on the host, with each database bound as data.

### Non-conforming artifacts

The following are debt, not precedent, and must be removed or moved to the
host/consumer:

- `kernel/semantic-authority/consumer/persistence-providers.authority.v1.json`
- `kernel/schemas/persistence-provider-authority.v1.schema.json` as a live
  provider authority; only a provider-neutral profile schema may remain in SDA
- `DataAccessAuthority`, `DataAccess`, `DataAccessSourceRegistry`,
  `PersistenceProviderBindings`, and `ProviderReadSession`
- the SQL ground reads in C#, Node, and Python
- the kernel HTTP exchange and filesystem output implementations in
  `GovernedEffectPorts.cs`, `governed-http-exchange-provider.mjs` and their
  Python equivalents
- the kernel `sda-governed-http-exchange-port.v1` and
  `sda-governed-filesystem-output-port.v1` family semantics and registrations
- the HTTP-shaped credential binding (`injectionRule.headerName` /
  `credentialInjectionRules`) as a kernel model; the host/consumer owns how a
  credential is applied to its own transport
- the RapidAPI providers as evidence of the target shape; they work only through
  the kernel HTTP debt above
- any runtime branch on database engine, dialect, or provider identity

## Consequences

- The live provider authority moves to the host or estate that owns the
  providers. SDA may retain a provider-neutral schema and conformance fixtures.
- The boot configuration points at the host-selected authority provider; it does
  not name a database engine or a SQL statement.
- `providerAuthorityPath` supplies the host/estate provider authority. The
  language resolver merges it with its built-in platform catalog and rejects a
  duplicate profile identity. A profile declared only in the host/estate
  resolves without editing SDA.
- C# host entries may name a `providerAssembly`; the resolver loads that
  assembly and resolves the declared module/export. Node and Python host entries
  may name host module roots or absolute module paths.
- Three host integration seams apply equally to every family: the resolver
  reads the host/estate provider authority, the host supplies the provider
  module root/assembly, and the host supplies its credential channel. HTTP and
  SQL Server use the same three seams.
- The governed HTTP exchange and the header-shaped credential binding are
  non-conforming debt. The RapidAPI providers are not a model for new work;
  `sfx-sqlserver-read-provider.v1` is the conforming host-provider shape.
- C#, Node, and Python use the same provider-profile and generic-resolver
  boundary. Database and HTTP adapters are language provider modules, not kernel
  bootstrap code.
- Existing data-access tests are replaced by provider-boundary tests using
  neutral synthetic providers with distinct modules.
- Adding PostgreSQL, MySQL, Mongo, HTTP, filesystem, or another provider is a
  declaration plus a language provider module, never a kernel edit.

## Conformance implications

- A repository scan fails if kernel runtime code contains SQL statement
  literals, database engine identifiers, `DataAccess`, `PersistenceProvider`,
  `sourceKind`, dialect fields, a data-access contract, a governed HTTP exchange,
  a filesystem-output provider, or a header-shaped credential binding rule.
- Resolver tests must prove that two different provider profiles resolve to two
  different modules through the same generic path, with no engine-specific
  branch.
- Boot authority tests must prove that the authority is fetched through an
  injected provider operation and that no SQL text is required.
- Provider-profile validation must reject engine-specific fields.
- The three-language obligation applies to the removal and the replacement
  boundary: C#, Node, and Python must resolve the same profile shape and expose
  the same operation/failure envelope.
