# ADR-0020: Host authority is served by a host-selected provider

- Status: Accepted
- Date: 2026-11-02 (rewritten 2026-11-02; the first text, "host authority is pinned data the kernel
  loads", was implemented in `cd4fcf5` and reverted in `2f0b9b4`)
- Refines: ADR-0019 §6 (declared (1) lives in "estate/API/host data") and §7 (Boot, Data access)
- Request: [docs/request-host-selected-declared-read-provider.md](../request-host-selected-declared-read-provider.md)

## Context

ADR-0019 classifies every capability, scenario, contract, port, binding, profile, operation,
configuration and credential reference as declared (1), and names its home as "estate/API/host
data". In practice only the estate's rows carried declared authority:
- efe0e18 moved the provider authorities from repository files into estate rows and guarded reads
  of `capabilities/**`;
- AGENTS.md's evidence law said a claim not visible in the estate's rows is not evidence.

A host that serves the estate cannot take its own behaviour from that estate. If it did, the estate's
front door would need the estate to know how to be a front door. Without an admitted host source, the
host's meaning ends up in host code, which is hidden authority.

The first answer put the source in the kernel. The kernel read a host-authority member from its own
runtime configuration, admitted a bundle format it defined, and decided which reads the bundle
answered. That is a host provider implemented inside the kernel, which ADR-0019 §§4 and 7 forbid. Its
routing rule also broke every host request that invokes a consumer capability.

## Decision

1. **The kernel's declared reads are one generic provider operation.** The kernel resolves the
   provider bound to its declared-read port (`sda-kernel-declared-read-port.v1`) through the generic
   resolver. It sends each read as `declared-read-request.v1` and maps the `declared-read-result.v1`
   it gets back. The kernel chooses no source.
2. **The host binds the port** in its provider authority, as it binds any port. No built-in registry
   binds it. With nothing bound, the built-in reads serve, as KV-001 debt.
3. **A host's own authority lives in the host's provider.** The bundle, its format, its pin, its
   startup check, its recording, and the routing between the host's declarations and the
   consumer's estate are all provider semantics. None of them is kernel code or kernel
   configuration. The provider sends a read to the estate by calling `builtInRead`, which answers it
   on the delivery's own session, so one delivery keeps one session and one pin.
4. **A bundle is declared (1), never a third state.** It carries the same authority shapes the estate
   carries, interpreted by the same resolver (0): compiler, scheduler, providers and SEJ engine. It
   may carry credential references, never secrets.
5. **Digest-pinned host authority is evidence.** The provider reports its pin in each result's
   identity fields. Every delivery reports those fields for the capability authority it ran, and the
   host can produce the bytes for the pin. AGENTS.md's evidence law says so.
6. **Coherence is per capability.** One delivery may run capabilities from the host's bundle and from
   the estate. The reads that assemble one capability share one identity; the delivery's evidence
   names every capability authority it read, with its own identity.
7. **The host's provider may be a declared capability.** The host binds the port to the generic
   capability-invocation provider with the capability's graph source in the binding's configuration,
   ADR-0017's recursion. That provider runs it through the same graph runner every delivery uses,
   on the delivery's data access without the port, and a graph reaches the delivery's session
   through the built-in read step. The host's provider authority declares the overlay rules and
   providers its capabilities use; they join the estate's runner's, and an overlap is refused. The
   kernel loads no host document and checks no pin.

## Consequences

- **efe0e18's move into rows still governs consumer and provider authority.** It does not govern a
  host's own authority. Consumer authority (sessions, run store, scopes, declared changes) stays in
  the estate, and the host's provider reads it there.
- **Host code may not interpret meaning.** A behaviour the host needs is a declaration its provider
  serves, or a host provider module named by a declared binding, as ADR-0016 to ADR-0019 require.
- **Estate capabilities do not invoke host capabilities.** That would make the estate depend on its
  host.
- **The kernel's own estate session, graph statement reads and declared changes are unchanged** by
  this record. They remain KV-001 debt.
- **The rules** are `kernel/semantic-authority/execution/declared-read-port.semantic-authority.json`;
  the request records the contracts and conformance.
