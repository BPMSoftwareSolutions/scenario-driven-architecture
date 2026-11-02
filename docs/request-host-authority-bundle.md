# Request — a host's own authority, pinned by digest and loaded at boot

Cross-language request. A host hands the kernel its own declared authority as a digest-pinned bundle,
checked once at boot and held for the process's life. The kernel serves the host's operations from
that bundle with no estate reads and no estate session. The host keeps no meaning in code, and it
doesn't depend on the estate it serves.

Date: 2026-11-02. Status: approved 2026-11-02 and implemented (section 12). Decision 3 in section 9
was amended at implementation; the contracts in section 3 and the rules in section 4 are as built.
No database changes.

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
| Resolving the kernel's declared reads from the bundle for the host's own request subjects | Kernel | resolver (0) |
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
  "serves": ["<request subject the host owns>"],
  "dataAccessAuthority": { "path": "data-access-authority.json", "digest": "sha256:<hex>" },
  "documents": [
    { "read": "<declared read id>", "input": { "...": "the read's exact input" },
      "path": "reads/<hex>.json", "digest": "sha256:<hex>" }
  ]
}
```

- `serves`: the request subjects the bundle owns. A delivery envelope whose `request.subject` is
  listed resolves every declaration from the bundle.
- `dataAccessAuthority`: the boot's read declarations (`sda-kernel-boot-data-access.v1`) as the
  bundle pins them.
- `documents`: one per declared read and exact input, holding exactly what that read returns. Member
  order in `input` is not identity; `input` is `null` for a read that takes none. Paths are relative
  to the manifest and may not leave its directory.

A document is a recorded declared read, not a role-typed document. Every resolution the kernel makes
already goes through one seam, a declared read with an input: the operation vocabulary, the CLI
invocation contract where it is a read, the execution delivery, the capability's authority, closure
and mechanics, and a sampled delivery's telemetry authority. Pinning the answers to those reads covers
every role, including the capabilities a host capability composes, with no new document schema and no
change to any resolver. The role-typed documents of the approved draft would have needed a resolver
per role in every language.

### 3.2 Runtime configuration

The runtime configuration (`sfx-database-memory-runtime.v1`) gains an optional member, in one of two
shapes. To serve a pinned bundle:

```json
{ "hostAuthority": { "path": "host-authority/manifest.json", "digest": "sha256:<hex of the manifest bytes>" } }
```

To record a bundle from the estate:

```json
{ "hostAuthority": { "record": { "bundleId": "<id>", "serves": ["<subject>"] } } }
```

The manifest path resolves against the configuration file. Any other shape is
`RUNTIME_CONFIGURATION_REJECTED`. The pin is host data: a host that deploys a new bundle deploys a new
pin.

### 3.3 Evidence on every served delivery

```json
{
  "hostAuthority": {
    "bundleId": "<id>",
    "bundleDigest": "sha256:<manifest digest>",
    "resolutions": [{ "read": "<read id>", "digest": "sha256:<document digest>" }]
  }
}
```

in `outcome.evidence`, beside `readSession` and `declarations`.

### 3.4 Recording

A kernel configured to record serves the named subjects from the estate as usual and keeps every
declared read they make. The kernel writes no file; filesystem output is a host concern (ADR-0016).
Every recorded delivery that succeeds carries the bundle recorded so far in `outcome.evidence`:

```json
{
  "hostAuthorityRecording": {
    "bundleId": "<id>",
    "manifestDigest": "sha256:<manifest digest>",
    "files": [{ "path": "manifest.json", "digest": "sha256:<hex>", "base64": "<exact bytes>" }]
  }
}
```

`files` holds the manifest first, then `reads/<sha256>.json` for every document. The host writes each
file's bytes at its path and pins `manifestDigest`. A recording that cannot produce a bundle carries
`{ "refused": "<code>", "message": "..." }` instead. The estate is used as a compiler once; the
recorded bundle has no runtime dependency on it.

## 4. Rules

The rules are declared in
`kernel/semantic-authority/execution/host-authority-bundle.semantic-authority.json`.

| Rule | Statement |
| --- | --- |
| H1 admission | When the runtime configuration names a bundle to serve, the kernel admits it before it serves anything: the manifest's bytes against the pin, then every document's path, digest and shape. A failure refuses the process with a named code and exit 4 (4.1). |
| H2 lifetime | The admitted bundle is read once and held for the process's life. A change on disk after admission changes nothing served. |
| H3 routing | A delivery envelope whose request subject the bundle serves resolves every declared read from the bundle, by read id and exact input. A read the bundle does not hold fails that delivery with `HOST_AUTHORITY_READ_NOT_DECLARED` and is never read from the estate. Any other delivery resolves from the estate as today. |
| H4 closure | A served delivery's whole declaration closure resolves from the bundle, composed capabilities and a sampled delivery's telemetry authority included. |
| H5 estate independence | A resident kernel begins a served delivery's estate envelope (transaction, pin, impersonation) only when a data query first needs it, and rolls it back at the delivery's end. A served delivery that queries no data never connects, and is served with the estate unreachable. |
| H6 data stays the estate's | A served delivery's data queries and declared changes still run against the estate; the bundle pins declarations, never the consumer's data. A one-shot served delivery opens its session eagerly. |
| H7 same execution | A served delivery runs through the same compiler, scheduler, providers, testimony and digests as the same delivery served from the estate. Equal declarations give an equal outcome. |
| H8 evidence | Every served delivery names the bundle, its manifest digest and each document it used (3.3). |
| H9 recording | Recording keeps every declared read with its exact input and result, and every recorded delivery that succeeds carries the bundle recorded so far as data (3.4); the kernel writes no file. A read recorded twice with different results is incoherent, and the delivery carries the refusal instead. The bundle carries declared read results only: credential references, never secrets (ADR-0019 §7). Released credentials come from the vault boundary, never from a declared read. |
| H10 parity | H1–H9 hold in csharp, node and python, and a bundle any producer records is admitted by every producer. |

Admission does not compile: a served delivery compiles its graph exactly as an estate delivery does
(H7), so a declaration that does not compile fails the same way from either source.

### 4.1 Refusals

| Code | When | Effect |
| --- | --- | --- |
| `HOST_AUTHORITY_NOT_FOUND` | The manifest or a document is missing. | Process refused, exit 4 |
| `HOST_AUTHORITY_DIGEST_MISMATCH` | The manifest's bytes do not match the pin. | Process refused, exit 4 |
| `HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH` | A document's bytes do not match its digest. | Process refused, exit 4 |
| `HOST_AUTHORITY_MALFORMED` | The manifest or a document fails its shape, a path leaves the manifest's directory, a served subject repeats, or two documents answer the same read and input. | Process refused, exit 4 |
| `HOST_AUTHORITY_READ_NOT_DECLARED` | A served delivery makes a read the bundle does not hold. | That delivery fails |
| `HOST_AUTHORITY_RECORDING_INCOHERENT` | A read was recorded twice with different results. | No bundle; the refusal is in `hostAuthorityRecording` |
| `HOST_AUTHORITY_RECORDING_EMPTY` | Nothing served was recorded. | No bundle |

The draft's `HOST_AUTHORITY_CAPABILITY_NOT_COMPILED`, `HOST_AUTHORITY_NAMESPACE_CONFLICT` and
`HOST_AUTHORITY_CAPABILITY_NOT_DECLARED` are retired with the amendment: admission does not compile,
there are no namespaces to conflict, and `HOST_AUTHORITY_READ_NOT_DECLARED` names the exact read.

## 5. What the kernel already provides and keeps

- **SEJ evaluation:** the generic SEJ engine and `sda-authority-transformation-port.v1`, which
  evaluates a binding's declared expression. Host SEJ runs on them unchanged.
- **Caching:** the declaration cache (`3296bc1`) is unchanged for estate resolutions. Bundle
  resolutions need no cache: they are fixed for the process (H2).
- **Host providers:** `providerAuthorityPath` stays the way a host supplies the provider modules its
  bindings name, including any effect that pure SEJ can't express, such as hashing or compression.

## 6. Host binding

1. **Record.** Run the kernel with `hostAuthority.record` naming the host's own subjects, and deliver
   each host operation once, sampled the way it will be served, so the telemetry authority read is
   recorded too. Write the files of the last delivery's `hostAuthorityRecording` and keep its
   `manifestDigest`.
2. **Pin.** Set `hostAuthority {path, digest}` to the recorded manifest and its digest, and deploy the
   bundle with the host.
3. **Serve.** Send envelopes as today. A host subject is served from the bundle; any other subject is
   served from the estate.
4. **Re-record** when the host's declarations change. A new bundle is a new pin.

Keep in the estate what is the consumer's: sessions, the run store, scopes and declared changes. Host
capabilities still reach them as data (H6).

A read whose input carries a per-request value is not a declaration. A served delivery that makes one
fails with `HOST_AUTHORITY_READ_NOT_DECLARED:<read id>`, naming the read, so the host can see it.

## 7. Per-language implementation

| Mechanic | csharp | node | python |
| --- | --- | --- | --- |
| Configuration member (3.2) | `RuntimeConfiguration.ReadHostAuthority` | `runtime-configuration.mjs` | `runtime_configuration.py` |
| Admission and recording (H1, H2, H9) | `HostAuthorityBundle.cs` | `host-authority-bundle.mjs` | `host_authority_bundle.py` |
| Resolution from the bundle (H3, H4) | `DataAccess.ReadAsync` (served and recording views) | `createDataAccess`, bound to the delivery's query runner | `served_data_access`, `HostAuthorityRecorder.recording` |
| Lazy estate envelope (H5, H6) | `ResidentDelivery.HostedLease` | `createResidentReadSession().runDeferred` | `ResidentReadSession.run_deferred` |
| Admission at boot, routing and evidence (H1, H8) | `KernelEntry` | `entry.mjs` | `entry.py` |

Every resolver keeps its one read path. The bundle answers at the data-access seam the resolvers
already call, so `CommandCarrier`, `DeliveryRead`, `AuthorityRead` and their node and python
counterparts are unchanged.

## 8. Conformance evidence

- **Shared vectors:** `conformance/corpus/host-authority-bundle/vectors.v1.json` and its fixture
  bundles (pinned by exact bytes in `.gitattributes`). The vectors cover 15 admissions (one admitted
  bundle and each refusal in 4.1), 5 resolutions (exact input, member order, null input, a different
  input, an undeclared read) and 3 routings. Every producer runs every vector.
- **End to end, per language** (`HostAuthorityBundleConformanceTests.cs`,
  `host-authority-bundle.conformance.test.mjs`, `test_host_authority_bundle.py`):
  - a bundle recorded from a stub estate serves the same delivery with an equal outcome, begins no
    estate envelope and names the bundle digest and the documents it used;
  - a subject the bundle does not serve goes to the estate;
  - a served read the bundle does not hold is refused without the estate, and the next envelope is
    served;
  - the recorded delivery carries every file with its bytes and digest, and the host's copy admits;
  - an empty or incoherent recording produces no bundle;
  - the runtime configuration's two shapes are read and every other shape is rejected.
- **Lazy estate envelope** (`resident-read-session.conformance.test.mjs`,
  `test_kernel_resident_delivery.py`):
  - a deferred envelope that queries no data never connects;
  - one that queries begins once, at its first data query, and reverts and rolls back at its end;
  - one whose estate cannot begin fails the query that needed it.

## 9. Decisions (decided 2026-11-02)

1. **Evidence law.** Amend AGENTS.md:

   > The live database is the source of truth for the consumer's authority. A host's own authority is
   > evidence when it is a host authority bundle pinned by digest: every delivery it serves names the
   > bundle digest, and the host can produce the bytes for that digest. Code and markdown remain
   > hypotheses to be tested against rows or against a pinned bundle.

2. **ADR-0020: host authority is pinned data the kernel loads.** It refines ADR-0019 §6, where
   declared (1) lives in "estate/API/host data", by defining how host data is admitted. It also
   records that efe0e18's move into rows governs consumer and provider authority, not a host's own.
3. **Ownership by served subject** (H3) as the routing rule, rather than per-capability flags.
   *Amended at implementation, 2026-11-02:* the approved text said ownership by namespace. A
   capability's namespace is known only from its `capability-authority` read (`namespace_id` on the
   root row), so routing by namespace would read the estate before deciding not to read it, which
   breaks H5. The request subject is on the envelope before any read.
4. **Fail closed at boot** (H1): a bundle that doesn't admit stops the process. It never serves
   estate-only.

## 10. Non-goals

- **Compiling host declarations outside the estate.** A DSL-to-graph-source compiler outside the
  estate is a separate request. The bundle takes compiled graph sources.
- **Estate capabilities invoking host capabilities.** That would make the estate depend on the host.
- **Recording the bundle digest in the estate.** It is optional, and would be a later estate change.
- **The host's own refactor** onto its bundle.

## 11. Exit criteria

- [x] Section 9 decided (2026-11-02); decision 3 amended at implementation.
- [x] The AGENTS.md amendment and ADR-0020 written (2026-11-02).
- [x] Schema, semantic authority and vectors admitted.
- [x] The vectors and the end-to-end tests pass in all three languages locally; CI pending.
- [x] A resident kernel serves a bundle envelope with no estate envelope and names the bundle digest in
      its evidence: proven in conformance in csharp and python with a session that counts begins,
      and in node with an estate connection that always fails.
- [ ] The host records, pins and serves its own bundle on an installed csharp kernel (host work,
      section 6).

## 12. Implementation record

- Admission, recording, resolution, the lazy estate envelope and evidence are implemented in csharp,
  node and python as in section 7.
- The draft's role-typed documents and namespace routing are replaced by recorded declared reads and
  served subjects (3.1, decision 3). The rules in section 4 are the rules as built.
- No database changes and no resolver changes.
