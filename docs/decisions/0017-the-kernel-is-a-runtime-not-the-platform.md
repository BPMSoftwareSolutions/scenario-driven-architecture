# ADR-0017: The SDA kernel is a runtime, not the platform

- Status: Accepted
- Canonical detail: ADR-0019 (`0019-the-profile-schema-is-the-architecture-boundary.md`) is the full statement of the profile schema boundary.
- Date: 2026-10-23
- Refines: ADR-0008, ADR-0016
- Related: `docs/transistor-model.md`, `docs/target-architecture.md`

## Context

The SDA kernel resolves declared authority into runtime execution for the
language kernels. It is not a product, a service catalog or a platform. The
platform is the host/consumer that owns the estate's capability set, provider
set, credentials, endpoints, users, product behavior and operating surface.

Repeated frontier work drifted toward treating SDA as the platform: implementing
HTTP exchanges, database access, filesystem output, header-shaped credentials
and platform capability bodies inside the kernel. ADR-0016 establishes the
provider boundary. The projected-capability invocation provider exposes the
next consequence: a capability can itself be the implementation behind a
platform capability's port. A consumer can therefore implement a platform
capability, including by binding another capability as its provider.

That is not an exception to the provider boundary. It is the recursive closure
of the resolver:

```text
capability A
  -> declares a port
  -> provider profile resolves to a generic capability-invocation provider
  -> capability B is named by configuration
  -> capability B executes through the same declared entry path
```

## Decision

1. **SDA is a runtime.** The kernel owns the provider-profile schema, the
   generic resolver, the generic operation/result/failure envelopes and the
   observation/effect classification. It does not own the platform's provider
   set, product behavior or capability implementations.

2. **Platform capabilities are contracts.** A platform capability identity,
   input contract and outcome contract declare an interface. The host/consumer
   may implement that interface with a provider module, including a
   capability-backed provider. The kernel must not assume that it is the
   implementation.

3. **The consumer can implement platform capabilities.** A host/consumer
   provider profile may resolve to a module that invokes a declared capability.
   The target capability identity, application, contracts and authority digests
   are host/estate data. The provider module remains generic; no target
   capability identity enters kernel runtime code.

4. **Built-in mechanics are not the platform.** The kernel may ship generic
   primitives and default mechanics for its own resolution and execution
   envelope. Those defaults do not make the kernel the platform, do not grant
   the kernel ownership of a provider family, and must not become product
   behavior by accretion.

5. **Platform ownership stays with the host/consumer.** Provider selection,
   connections, credentials, endpoints, HTTP/SQL/Mongo/filesystem semantics,
   schemas, sessions, retries, dialect details, user experience and product
   policy belong to the host/consumer.

6. **The platform capability catalog is not an implementation mandate.**
   `sda-platform-capabilities.semantic-authority.json` declares interface
   identities and contracts. An entry there does not require SDA to implement
   the capability body; a consumer provider may implement it.

## Consequences

- Platform capability implementations may live in `sfx-platform`, `sfx-embody`
  or another host/consumer boundary. SDA retains the contract, resolver and
  conformance fixtures.
- The host/consumer owns the provider authority path, host module
  root/assembly and credential channel. Those are the three integration seams
  for every provider family.
- Capability-backed providers are allowed and expected. They are declared by
  provider profile and configuration, not by naming a capability in kernel
  runtime code.
- SDA conformance tests the resolver and the declared envelopes. Platform
  product acceptance belongs to the host/consumer.
- "SDA implements the platform" is not an architectural claim. The language
  kernels are runtimes; the platform is what composes them.

## Conformance implications

- A kernel runtime scan fails on platform-specific implementations or
  identities, including HTTP exchange bodies, database access, filesystem
  output, credential transport and product policy.
- Resolver tests must include a consumer-owned provider module and a
  capability-backed provider, proving both resolve through the same generic
  path.
- Platform capability contract tests must prove the contract is independent of
  any particular implementation.
- Host/consumer tests own provider selection, credentials, endpoints and
  product behavior; SDA tests own schema, resolution, envelopes and refusals.
- No SDA test may assume a platform capability must be implemented by SDA.
