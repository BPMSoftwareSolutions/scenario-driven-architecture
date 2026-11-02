# ADR-0020: Host authority is pinned data the kernel loads

- Status: Accepted
- Date: 2026-11-02
- Refines: ADR-0019 §6 (declared (1) lives in "estate/API/host data")
- Request: [docs/request-host-authority-bundle.md](../request-host-authority-bundle.md)

## Context

ADR-0019 classifies every capability, scenario, contract, port, binding, profile, operation,
configuration and credential reference as declared (1), and names its home as "estate/API/host
data". It does not say how host data is admitted. In practice only the estate's rows carried
declared authority:
- efe0e18 moved the provider authorities from repository files into estate rows and guarded reads
  of `capabilities/**`;
- AGENTS.md's evidence law said a claim not visible in the estate's rows is not evidence.

A host that serves the estate cannot take its own behaviour from that estate. If it did, the estate's
front door would need the estate to know how to be a front door. Without an admitted host source, the
host's meaning ends up in host code, which is hidden authority. The kernel already holds its own SEJ
the right way: compiled into the binary, pinned by `semantic-transformation-bundle.v1` digests, and
refused on mismatch.

## Decision

1. **A host's own declared authority is a host authority bundle.** It is a manifest
   (`host-authority-bundle.v1`) that pins every member document by SHA-256, and it is itself pinned
   by digest in the kernel's runtime configuration.
2. **The kernel admits the bundle at boot and holds it for the process's life.** It checks every
   digest and schema and compiles every capability before serving anything, and refuses to start on
   any failure. Nothing the bundle declares falls back to the estate.
3. **The bundle owns namespaces.** A selection in an owned namespace resolves only from the bundle;
   every other selection resolves from the estate. An envelope served wholly from the bundle reads
   nothing from the estate and opens no estate session.
4. **A bundle is declared (1), never a third state.** It carries the same authority shapes the estate
   carries, interpreted by the same resolver (0): compiler, scheduler, providers and SEJ engine. It
   adds no executable surface, and it may carry credential references, never secrets.
5. **Digest-pinned host authority is evidence.** Every delivery it serves names the bundle digest
   and the documents it used, and the host can produce the bytes for that digest. AGENTS.md's
   evidence law says so.

## Consequences

- **efe0e18's move into rows still governs consumer and provider authority.** It does not govern a
  host's own authority. Consumer authority (sessions, run store, scopes, declared changes) stays in
  the estate. A host reaches it by composition: a bundle capability may invoke an estate capability,
  and the estate session then begins at the envelope's first estate read.
- **Host code may not interpret meaning.** A behaviour the host needs is a bundle declaration, or a
  host provider module named by a declared binding (`providerAuthorityPath`), as ADR-0016 to ADR-0019
  require.
- **Estate capabilities do not invoke host capabilities.** That would make the estate depend on its
  host.
- **The rules and refusals** are `kernel/semantic-authority/execution/host-authority-bundle.semantic-authority.json`;
  the request records the contracts and conformance.
