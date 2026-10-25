# ADR-0018: The platform is no-code; only language runtime resolvers execute

- Status: Accepted
- Canonical detail: ADR-0019 (`0019-the-profile-schema-is-the-architecture-boundary.md`) is the full statement of the profile schema boundary.
- Date: 2026-10-23
- Refines: ADR-0013, ADR-0016, ADR-0017
- Clarifies placement consequences of: ADR-0006, ADR-0008, ADR-0010, ADR-0012

## Context

The SDA kernel is the runtime for a no-code platform. Capabilities,
scenarios, contracts, provider profiles, port bindings, credentials, endpoints,
product behavior and platform capability implementations are declared data.
They are not an invitation to implement those concerns as handwritten code in
this repository.

The only handwritten executable surface admitted to SDA is the
language-specific runtime resolver used to invoke declared authority. That
resolver reads authority, resolves identities and bindings, constructs the
generic operation envelope, dispatches the provider, and maps the generic
result/failure envelope. It does not implement the platform concern it
invokes.

The current expression of the no-code posture is the closed-world artifact
conformance profile:

- Path: `C:\lab\repos\contract-driven-artifact-governance-engine\profiles\closed-world-artifact-conformance.v6.json`
- SHA-256: `A5390256F4B2FDA4830D0974FEB11B1FEB6BE06596774365A181E868CA1287F3`
- `forbiddenExecutableMechanics`: `branch`, `iteration`, `exception-handling`,
  `throw`, `object-construction`, `serialization`, `normalization`,
  `validation`, `fallback`, `retry`, `state-mutation`.

Those mechanics are forbidden in SDA artifacts outside an admitted language
runtime resolver body. A resolver body is not a loophole: placing platform
behavior inside a resolver file does not make it resolver behavior.

Existing authority already supplies part of the inventory. K031 records
declarative ground statements (data, not executable debt), K032 records 49 Class
C files (11,913 lines) inside resolver boundaries, and ADR-0016/ADR-0017 place
provider families and platform capabilities with the host/consumer. Those
records are inputs to the new violation ledger, not exemptions from it.

## Decision

1. **SDA is no-code at the platform boundary.** The repository admits declared
   authority and language runtime resolver code. It does not admit executable
   platform behavior.

2. **Only invocation resolvers execute.** The admitted executable surface is
   the per-language resolver that turns declared authority into a generic
   provider invocation. It is language-specific because the runtime is
   language-specific, not because the platform concern is language-specific.

   Pure object resolving is allowed. Reading a declared plan, selecting graph
   nodes, constructing the generic envelope, loading a declared provider
   assembly/module, invoking a declared method and mapping the outcome are
   resolver work. `SemanticExecutionGraphEffectProvider` is on the allowed side
   when it only performs that work. It crosses the line if it gains
   family-specific HTTP, SQL, filesystem, credential or process semantics.

3. **Forbidden mechanics are not used to build platform behavior.** Outside an
   admitted resolver body, an SDA artifact may not use the profile's forbidden
   mechanics to implement branching, iteration, exception handling, object
   construction, serialization, normalization, validation, fallback, retry or
   state mutation for a platform concern. If the concern requires executable
   behavior, it belongs to the host/consumer.

4. **Platform code in SDA is a violation even when it is useful.** Provider
   families, data access, HTTP exchange, filesystem output, credential
   transport, process/clock/random effects, reference host services,
   hand-authored tooling, presentation runtimes and provider registration that
   points at SDA implementations are violations until moved to the
   host/consumer or replaced by data.

5. **Contracts and projections remain data.** Platform capability identities,
   input/outcome contracts, provider-profile schemas, projection documents and
   conformance fixtures remain in SDA as declared authority. Their presence does
   not authorize an SDA implementation of the capability or provider.

6. **The violation ledger is mandatory.** Every known violation is recorded in
   `governance/kernel-violation-ledger.v1.json` with a stable ID, paths,
   category, law references, exit criteria and the corresponding estate project
   task. A violation is closed only when the paths are removed or repointed and
   the ledger records the evidence.

7. **Existing baselines do not create safe harbors.** K032 `primitiveSurface`
   entries that name data access, credentials, database sessions or process
   isolation are violations under this record even though K032 currently
   treats them as native seams. The ledger records that classification debt and
   the K032 policy must be narrowed as the code moves.

8. **New executable surface requires proof of resolver necessity.** A new file
   or behavior is admitted only when it is a language runtime resolver, contains
   no platform-family semantics, and is covered by the invocation conformance
   tests. Adding a new provider family or platform service is not an SDA change.

9. **The provider registry is host/consumer-owned.** SDA owns the provider
   profile schema and the generic resolver, not the provider set. The
   per-language registry shipped in SDA is a default/conformance catalog, not an
   allowlist. The host/consumer may add provider profiles, configuration ports
   and dependencies through host authority without an SDA change. A duplicate
   profile ID is a conflict (no silent override), not a closed-set rule; the
   host may add a distinct profile and bind it.

10. **The boundary is the profile schema, not a file on disk.** A
    schema-valid provider profile and its host implementation binding may travel
    as declared invocation data through the API/estate. `providerAuthorityPath`
    is one optional host file seam, not the boundary and not a required
    delivery mechanism. The kernel must not require a specific file, registry
    path or provider name to resolve a conforming profile.

## Consequences

- The `kernel-no-code-platform-cleanup` estate project is the work record. The
  repo ledger is the inventory; the estate tasks are the execution surface.
- Data access, persistence providers, MySQL/JSON source providers, governed
  HTTP, external observation, filesystem/repository providers, credential
  stores/vaults/keychains, process execution, `services/sda-api`, `tools/`, the
  49 Class C files and presentation runtimes are cleanup candidates, not
  precedents.
- Provider profiles in the per-language registries must resolve to host/consumer
  modules. Registration data may remain in SDA; the module implementations may
  not.
- The host/consumer owns provider authority, host module roots/assemblies and
  credential channels. The three seams from ADR-0017 remain the integration
  contract.
- Changing the host provider registry, configuration ports or dependencies is a
  host/consumer change and requires no SDA edit. SDA's built-in registry is a
  default catalog, not the platform's provider set. The staging API passes the
  invocation `input` through unchanged; profile/provider authority may be
  carried there when the capability's port configuration declares it.
- The language runtime resolvers remain testable without a live platform.
  Host/consumer acceptance owns platform behavior.
- Removing a violation may require a conversation-level request when the host
  lacks the corresponding provider. The missing host capability is the next
  unit of work, not a reason to keep or add SDA code.

## Conformance implications

- A repository scan rejects forbidden mechanics in non-resolver artifacts and
  rejects new provider-family implementations.
- Existing ledger entries may shrink but may not grow. A new violation must be
  added to the ledger before it can be reviewed.
- Every language suite must continue to prove the generic resolver path with a
  host/consumer provider module and a capability-backed provider.
- K032 must be amended to distinguish true resolver primitives from platform
  code that was misclassified as a primitive surface.
- The ledger and the estate project must agree on task IDs and status. A ledger
  entry with no estate task is incomplete; a completed task with an open ledger
  entry is not closed.
