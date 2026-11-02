# Request — a host's own authority, pinned by digest and loaded at boot

Cross-language request. A host hands the kernel its own declared authority as a digest-pinned bundle,
checked once at boot and held for the process's life. The kernel serves the host's operations from
that bundle with no estate reads and no estate session. The host keeps no meaning in code, and it
doesn't depend on the estate it serves.

Date: 2026-11-02. Status: **superseded.** Implemented in `cd4fcf5` and reverted in `2f0b9b4`: the design
put a host authority provider inside the kernel (its own configuration member, a kernel-chosen source
per read, and the bundle's admission and recording as kernel code), which crosses the profile schema
boundary (ADR-0019 §§4, 7). Its replacement is
[request-host-selected-declared-read-provider.md](request-host-selected-declared-read-provider.md);
decisions 1 and 2 in section 9 stand as rewritten in AGENTS.md and ADR-0020. Kept as the record of the
superseded design.

Owners:
- SDA language maintainers. csharp is the live kernel; node and python complete parity.
- SDA governance for the evidence-law amendment and ADR-0020 (section 9).
- The host authors its own bundle (section 6). That is host work, not SDA work.

Source citations are at SDA revision `aa32214`.

## 1. Boundary

| Concern | Owner | Classification (ADR-0019 §6) |
| --- | --- | --- |
| The host's own behaviour: its operations, the capabilities behind them, their SEJ, delivery and observation telemetry | The host, as a pinned bundle | declared (1). ADR-0019 §6 already names "estate/API/host data" as its home. |
| Admitting the bundle: digests, schemas, compilation, refusal | Kernel | resolver (0) |
| Resolving the kernel's declared reads from the bundle for the host's own namespaces | Kernel | resolver (0) |
| The consumer's authority: sessions, run store, scopes, declared changes | The estate | declared (1), unchanged |
| Authoring, compiling and pinning the bundle; deploying it with the host | Host | host/consumer |

A host bundle carries declared authority only: capabilities, scenarios, contracts, ports, bindings,
SEJ, operation rows and configuration, with credential references and never secrets (ADR-0019 §7). It
adds no new executable surface. The kernel interprets it with the same compiler, scheduler, providers
and SEJ engine that serve estate authority.

## 2. Evidence

**The kernel already trusts pinned authority it holds itself.** Its rules for command output, timing,
acceptance and graph dispatch are SEJ programs compiled into the binary:
- they are embedded in `ScenarioKernel.csproj:16-24` and `ScenarioKernel.Adapters.csproj:14-16`;
- each comes with a `semantic-transformation-bundle.v1` that pins `authorityDigest` and
  `profileDigest`, for example `command-timing.sej.bundle.v1.json`;
- `SemanticTransformationProgram.Load` refuses a mismatch with `SEJ_AUTHORITY_DIGEST_MISMATCH`
  (`SemanticTransformationProgram.cs:24-30`).

None of it is an estate row. Nothing lets a host supply authority on the same terms.

**Every invocation resolves its authority from the estate.**
- **Command operations:** the `provider-authority` read of `sda-kernel-command-operations.v1`
  (`CommandCarrier.ReadOperationsAsync`, `CommandCarrier.cs:36`, `:264`).
- **Execution delivery:** the `execution-delivery` read (`DeliveryRead.cs:17-23`).
- **The capability:** `AuthorityRead.ReadAuthorityAsync` assembles `AuthorityBundle` (selection,
  authority, closure, resolutions, mechanics, graph source) from the `capability-authority`,
  `capability-closure`, `scenario-resolver-map` and `mechanic-definitions` reads (`AuthorityRead.cs`).
- **The observation telemetry authority,** when a delivery is sampled: an invocation of an estate
  capability (`KernelEntry.ExecuteKernelCommandInSessionAsync`).
- **The CLI invocation contract,** for node only: a retained estate row
  (`cli-invocation-contract.mjs`). csharp and python carry it in code.

A resident kernel begins an estate transaction, pin and impersonation for every envelope
(`DatabaseResidentSession.BeginEnvelopeAsync`), whatever the envelope goes on to read.

**The host files the kernel accepts today carry no capability authority.**
- `providerAuthorityPath` merges host provider entries over the built-in registry
  (`MechanicRegistry.cs:21-41`).
- `dataAccessAuthorityPath` supplies the boot's read declarations (`ProviderReadSession.cs:85-97`).
- `jsonDataSourceRoot` serves one document per read as a single `value` row
  (`JsonDataSourceProvider.cs`). The capability and delivery reads need their own columns
  (`scenario_id` and `graph_source`, `AuthorityRead.cs:100`, `:119`; `configuration` and
  `provider_id`, `DeliveryRead.cs:35-46`), so it can't stand in for them.

**The law points both ways.**
- ADR-0019 §2: a profile "may arrive through the host/consumer authority, the API invocation input
  or the estate; a file path is only one optional transport".
- ADR-0019 §6 lists the home of declared (1) authority as "estate/API/host data".
- AGENTS.md's evidence law: "a claim that is not visible in the estate's rows is not evidence".
- efe0e18 (2026-09-18) moved the provider authorities from repository files into estate rows and
  guarded reads of `capabilities/**`.

Host authority therefore has a declared home in the boundary ADR, but no standing as evidence. Section
9 settles that.

## 3. Contracts

### 3.1 The bundle manifest

`kernel/schemas/host-authority-bundle.v1.schema.json`:

```json
{
  "bundleType": "host-authority-bundle.v1",
  "bundleId": "<host bundle identity>",
  "namespaces": ["<namespace the host owns>"],
  "documents": [
    { "role": "command-operations", "path": "command-operations.json", "digest": "sha256:<hex>" },
    { "role": "execution-delivery", "path": "execution-delivery.json", "digest": "sha256:<hex>" },
    { "role": "observation-telemetry", "path": "observation-telemetry.json", "digest": "sha256:<hex>" },
    { "role": "capability", "path": "capabilities/<id>.json", "digest": "sha256:<hex>" }
  ]
}
```

- `namespaces`: the namespaces this bundle owns. Every selection in an owned namespace resolves from
  the bundle.
- `documents`: every member, by path relative to the manifest, with the SHA-256 of its exact bytes.
  `role` says which kernel resolution the document answers.
  - `command-operations` uses the `sda-kernel-command-operations.v1` schema, and holds the operation
    rows of the host's own verbs.
  - `execution-delivery` holds the delivery declaration that read returns: delivery capability,
    request and result expressions, default target.
  - `observation-telemetry` holds the telemetry authority a sampled delivery applies. It is
    optional; without it, a sampled host delivery reads the estate's.
  - `capability` holds one capability's authority (3.2).

### 3.2 A capability document

`kernel/schemas/host-capability-authority.v1.schema.json`. It carries what `AuthorityRead`
assembles, in declared form rather than as read rows:

```json
{
  "authorityType": "host-capability-authority.v1",
  "capabilityId": "<id>",
  "namespaceId": "<owned namespace>",
  "rootScenarioId": "<scenario>",
  "graphSource": { "...": "the capability's declared graph source" },
  "closure": [{ "downstreamScenarioId": "<scenario>", "owningCapabilityId": "<id>" }],
  "mechanics": [{ "...": "the mechanic definitions its graph uses" }]
}
```

### 3.3 Runtime configuration

The kernel's runtime configuration (`sfx-database-memory-runtime.v1`) gains an optional member:

```json
{ "hostAuthority": { "path": "host-authority/manifest.json", "digest": "sha256:<hex of the manifest bytes>" } }
```

The pin is host data. A host that deploys a new bundle deploys a new pin.

### 3.4 Evidence on every delivery

A delivery that resolved anything from the bundle carries, in `outcome.evidence`:

```json
{
  "hostAuthority": {
    "bundleId": "<id>",
    "bundleDigest": "sha256:<manifest digest>",
    "resolutions": [
      { "role": "capability", "capabilityId": "<id>", "digest": "sha256:<document digest>" }
    ]
  }
}
```

## 4. Rules

The rules are declared in `kernel/semantic-authority/execution/host-authority-bundle.semantic-authority.json`.

| Rule | Statement |
| --- | --- |
| H1 admission | When the runtime configuration names `hostAuthority`, the kernel admits the bundle before it serves anything. It checks the manifest's digest, then every document's digest and schema, then compiles every declared capability. Any failure refuses to start the process with a named code (section 4.1). Nothing the bundle declares falls back to the estate. |
| H2 lifetime | The admitted bundle is read once and held for the life of the process. Every envelope the process serves sees the same bytes. |
| H3 ownership | A selection in an owned namespace resolves only from the bundle. One the bundle does not declare is refused with `HOST_AUTHORITY_CAPABILITY_NOT_DECLARED`, and the estate is never consulted. A selection in any other namespace resolves from the estate as today. |
| H4 vocabulary | An envelope whose operation the bundle's `command-operations` declares is served with that vocabulary. A bundle-served envelope reads no kernel authority from the estate: the CLI invocation contract comes from the kernel's own copy in every language. |
| H5 estate independence | An envelope whose operation, delivery and capability closure all resolve from the bundle performs no estate read and opens no estate session. It is served when the estate is unreachable. |
| H6 composition | A bundle capability may invoke a capability outside the owned namespaces, through its closure or a request-named nested invocation. The estate session then begins at the envelope's first estate read, with today's policy: transaction, pin, impersonation and rollback. |
| H7 same execution | A capability served from the bundle executes through the same compiler, scheduler, providers, testimony, observation and digests as one served from the estate. Equal authority yields an equal `canonicalGraphDigest` and an equal outcome. |
| H8 evidence | Every delivery that resolved anything from the bundle names the bundle and each document it used (3.4). |
| H9 no secrets | A bundle document that carries a secret value is malformed. The bundle may carry credential references and policy data (ADR-0019 §7). |
| H10 parity | H1–H9 hold in csharp, node and python. |

### 4.1 Refusals

| Code | When |
| --- | --- |
| `HOST_AUTHORITY_NOT_FOUND` | The manifest or a document is missing. |
| `HOST_AUTHORITY_DIGEST_MISMATCH` | The manifest's bytes do not match the pinned digest. |
| `HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH` | A document's bytes do not match its declared digest. |
| `HOST_AUTHORITY_MALFORMED` | The manifest or a document fails its schema, or a path leaves the manifest's directory. |
| `HOST_AUTHORITY_CAPABILITY_NOT_COMPILED` | A declared capability does not compile. |
| `HOST_AUTHORITY_NAMESPACE_CONFLICT` | Two bundles, or a bundle and a kernel-owned namespace, claim the same namespace. |
| `HOST_AUTHORITY_CAPABILITY_NOT_DECLARED` | At run time, a selection in an owned namespace that the bundle does not declare. |

The admission refusals end the process before it reads its first envelope, with exit 4 (the kernel's
integrity exit). The last code fails only its envelope.

## 5. What the kernel already provides and keeps

- **SEJ evaluation:** the generic SEJ engine and `sda-authority-transformation-port.v1`, which
  evaluates a binding's declared expression. Host SEJ runs on them unchanged.
- **Caching:** the declaration cache (`3296bc1`) is unchanged for estate resolutions. Bundle
  resolutions need no cache: they are fixed for the process (H2).
- **Host providers:** `providerAuthorityPath` stays the way a host supplies the provider modules its
  bindings name, including any effect that pure SEJ can't express, such as hashing or compression.

## 6. Host binding

1. **Author the bundle:** the host's operation rows, its delivery, its capabilities and, optionally,
   its observation telemetry. Then pin each document's digest in the manifest.
2. **Pin the manifest** in the runtime configuration's `hostAuthority`, and deploy the bundle with
   the host.
3. **Send envelopes as today.** An envelope for a host operation is served from the bundle. One for
   a consumer operation is served from the estate.
4. **Keep in the estate** what is the consumer's: sessions, the run store, scopes and declared
   changes. Host capabilities reach them through composition (H6).

How the host authors the documents is its own choice. One immediate path is to export the graph
sources the estate already compiles for its current declarations and pin them. That uses the estate as
a compiler once, not as a runtime dependency.

## 7. Per-language implementation

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Configuration member (3.3) | `RuntimeConfiguration` | `runtime-configuration.mjs` | `runtime_configuration.py` |
| Admission (H1, H2) | new `HostAuthorityBundle.cs`, run at kernel entry before the first envelope | new `host-authority-bundle.mjs` | new `host_authority_bundle.py` |
| Resolution from the bundle (H3, H4) | `CommandCarrier.ReadOperationsAsync`, `DeliveryRead`, `AuthorityRead.ReadAuthorityAsync` consult the admitted bundle first for owned selections | `command-carrier.mjs`, `delivery-read.mjs`, `authority-read.mjs`, `cli-invocation-contract.mjs` | `command_carrier.py`, `delivery_read.py`, `authority_read.py` |
| Lazy estate session (H5, H6) | `ResidentDelivery`, `DatabaseResidentSession`: begin the envelope at its first estate read | `resident-read-session.mjs` | `resident_session.py` |
| Evidence (H8) | `KernelEntry.ApplyProcessEvidence` | `entry.mjs` | `entry.py` |

## 8. Conformance evidence

Shared vectors in `conformance/corpus/host-authority-bundle/vectors.v1.json`, each run in all three
languages:

- **Admission refusals:** each code in section 4.1 refuses to start, and nothing is served.
- **Estate independence:** a resident kernel whose estate connection always fails serves a
  bundle-only envelope, never attempts the connection, and writes the 3.4 evidence.
- **Same execution:** one capability served from a bundle and from an estate fixture gives an equal
  `canonicalGraphDigest`, equal testimony digests and an equal outcome.
- **Ownership:** a selection in an owned namespace that the bundle doesn't declare is refused
  without any estate read. A selection outside the owned namespaces reads the estate.
- **Composition:** a bundle capability that nests an estate capability begins the estate session
  exactly once, at the nested read, and rolls it back at the envelope's end.
- **Lifetime:** changing a document on disk after admission changes nothing the process serves.

## 9. Decisions (decided 2026-11-02)

1. **Evidence law.** Amend AGENTS.md:

   > The live database is the source of truth for the consumer's authority. A host's own authority is
   > evidence when it is a host authority bundle pinned by digest: every delivery it serves names the
   > bundle digest, and the host can produce the bytes for that digest. Code and markdown remain
   > hypotheses to be tested against rows or against a pinned bundle.

2. **ADR-0020: host authority is pinned data the kernel loads.** It refines ADR-0019 §6, where
   declared (1) lives in "estate/API/host data", by defining how host data is admitted. It also
   records that efe0e18's move into rows governs consumer and provider authority, not a host's own.
3. **Ownership by namespace** (H3) as the routing rule, rather than per-capability flags.
4. **Fail closed at boot** (H1): a bundle that doesn't admit stops the process. It never serves
   estate-only.

## 10. Non-goals

- **Compiling host declarations outside the estate.** A DSL-to-graph-source compiler outside the
  estate is a separate request. The bundle takes compiled graph sources.
- **Estate capabilities invoking host capabilities.** That would make the estate depend on the host.
- **Recording the bundle digest in the estate.** It is optional, and would be a later estate change.
- **The host's own refactor** onto its bundle.

## 11. Exit criteria

- [x] Section 9 decided (2026-11-02).
- [x] The AGENTS.md amendment and ADR-0020 written (2026-11-02).
- [ ] Schemas, semantic authority and vectors admitted.
- [ ] The vectors pass in all three languages; CI green.
- [ ] A resident csharp kernel serves a host bundle envelope with its estate unreachable, and the
      delivery's evidence names the bundle digest.
