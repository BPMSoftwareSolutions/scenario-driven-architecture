# Request — declared application reference by digest (`applicationRef`) for `sda-projected-capability-invocation-port.v2`

Cross-language request for the projected-capability port configuration, so
projected application chains are **stored once and referenced**, in rows and in
the runtime, instead of being re-embedded at every level and every port.
Date: 2026-10-01. Status: implemented in SDA and the estate (csharp, node,
python and shared vectors landed; the estate application references carry the
declared canonical encoding digest as of 2026-10-06).
Owners: SDA language maintainers (csharp is the live kernel and unblocks
acceptance; node completes parity with its existing implementation; python
implements the port path as part of this request).

Evidence. Live database `sidefx` (estate_model_pk 34), measured with the
declared body-analysis tools installed in `sfx-embody` by
`sql/migrations/declare-definition-body-analysis{,.commit}.sql` (`fccceee`):

- `analysis.fv_over_cap_definition_bodies(34, 1048576, 'PORT')`:
  **20 selected definitions over 1 MiB, all PORT, 246,897,717 B total, max
  13,631,802 B**.
- `analysis.read_definition_body('PORT','select-capability-model-port')`:
  body 12,961,192 B = `declaredApplication` 12,959,730 B, of which
  `nestedApplications` 12,850,156 B is the single child key
  `../../execute-projected-model-provider-attempt/projected/application-binding.node.json`
  (12,850,061 B), whose own `nestedApplications` is a further 11,620,482 B —
  the same chain re-serialized at each level.
- `model.assert_capability_topology_conformance` refuses both
  `request-capability-from-objective-v3` model ports on dimension 15
  (`TOPOLOGY_SUPPLIER_SCAN_TRUNCATED`), because the bodies exceed the declared
  scan cap that protects the 5 s budget.
- Estate research: `sfx-embody/docs/research/topology-conformance/body-analysis.md`,
  `sfx-embody/docs/research/provider-boundary-routing/review-supplier-scan.md`.
- Load cost on the working path (2026-10-01): the estate graph assembly
  `analysis.capability_graph_source(<cap>, 1, NULL)` returns **12,442,811 chars
  in 2,193 ms** for `request-capability-from-objective` and **12,452,843 chars
  in 2,116 ms** for `-v2`, against **11,291 chars in 75 ms** for
  `say-hello-world`; `request-capability-from-objective-v3` exceeded a 5 s
  probe bound (two inline applications). Live invocations on the installed
  kernel: v1 22.7 s, v2 27.9 s, v3 27.6 s, `say-hello-world` 2.9 s; the
  balance is model-call latency, while the load share scales with the
  duplication this request removes.
- This repository already names the blocker: `docs/efficient-query-tooling-plan-2026-09-22.md`
  (`:16`, `:29`, `:211`, `:226`) — "the runtime's graph JSON remains heavy
  until the `declaredApplication`-by-reference request lands (24.9 MB of the
  25.0 MB graph)". This document is that request.

This request now carries the SDA implementation (schemas, three language
providers and shared vectors). No database change was made.

## 1. Scope

`sda-projected-capability-invocation-port.v2` today accepts exactly two
configuration forms (node `languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:12-23,56-86`;
csharp `languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:72-180`):

1. **`configuration.declaredApplication`** — an inline object carrying
   `bindingDocument`, `executionPlanDocument`, `fixturesDocument`,
   `mechanicalSterilityDocument` and `nestedApplications`: a map keyed by the
   exact nested `bindingRef` string the plan already names
   (`languages/typescript/runtimes/node/admitted-consumer-platform.mjs:52-70,77-106`,
   `ProjectedConsumerPlatform.cs:160-180,461-473`).
2. **`configuration.bindingRef`** (+ `bindingBase`) — a file path under the
   estate root (`admitted-consumer-platform.mjs:108-127`). The estate retired
   this form deliberately: `sfx-embody/sql/migrations/compose-declared-consumer-bindings.sql:13-24`
   removed `bindingRef`/`bindingBase` so the Port row is the authority and no
   repository path is read; `implement-model-placement-procedures{,.commit}.sql:113`
   refuses the "legacy bindingRef form".

The inline form honors the dependency law but has a structural cost: it
re-embeds each descendant application at every level, and the same chain is
duplicated again on each port that references it. The estate cannot shrink the
bodies by rows (there is no row-addressable reference), and will not reintroduce
file reads. The missing form is a **declared reference resolved by the host**.

**Normalized reuse.** The target is one document per digest, referenced by
name, deduplicated at four points: at rest (content-addressed storage), at
declaration (one AUTHORITY document), at composition (digest-keyed memo), and
at execution (host resolver cache). A chain referenced N times costs one stored
document and one composition, not N inline copies in ports, plans or testimony.

## 2. Declared contract to add

Port configuration member, mutually exclusive with `declaredApplication` and
`bindingRef`:

```json
"applicationRef": { "ref": "<host-resolvable token>", "digest": "sha256:<64 hex>" }
```

- `ref` is **opaque to the kernel**. The host/carrier resolves it; the estate
  binds it to a declared application authority, conformance binds it to a
  fixture map. No estate namespace may be named in kernel code.
- `digest` is SHA-256 over the referenced application document's canonical
  bytes, where canonical bytes are the declared canonical encoding
  (`conformance/corpus/kernel/canonical-encoding.v1.json`, RFC 8785/JCS). The
  kernel verifies it **before** composition.
- Nested references: a `nestedApplications` entry may be either the existing
  inline declared object or `{ "applicationRef": { ... } }`; the composition
  resolves reference entries through the same seam, keyed by the same exact
  `bindingRef` string the plan names.
- Resolution seam: the invocation context (or host binding) carries
  `resolveDeclaredApplication(ref, digest)`; providers call it only when the
  reference form is present, and the returned application is composed with the
  existing `composePlanApplication` semantics unchanged.
- Memoization is part of the contract: resolution and composition are keyed by
  digest, so a chain referenced many times (and a digest reached by two paths)
  is composed once per invocation.
- Refusal codes to register per language:
  `PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING` (reference form with no
  resolver bound), `PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED` (resolver
  returns no document), `PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH`,
  `PROJECTED_CAPABILITY_APPLICATION_CYCLE` (a reference chain revisits a
  digest). The existing `PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID`
  and `PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING` cover the inline form and
  required members unchanged.
- Schema: add the member to the consumer interface authority that constrains
  the port (`kernel/schemas/consumer-interface-authority.schema.json:80`,
  `kernel/schemas/projection-authoring-context.schema.json:31`) and to the
  parallel plan-application shape where the declared application documents are
  schematized. Governance and statement authority are unchanged.

## 3. Required per-language implementation

| Language | Module | Entry point | Change |
| --- | --- | --- | --- |
| csharp (live) | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs` | `ComposeApplication`, `DeclaredNestedApplications` | accept `applicationRef` and the resolver seam; digest-keyed composition memo; nested reference entries |
| csharp | `languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedCapabilityInvocationProvider.cs` | invocation entry | treat `applicationRef` as the declared form in the required-member check; emit the new refusal codes |
| node | `languages/typescript/runtimes/node/admitted-consumer-platform.mjs` | `composePlanApplication`, `nestedPlanApplication`, `admitDeclaredNestedApplications` | reference branch, resolver seam, digest memo |
| node | `languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs` | `createProjectedCapabilityInvocationProvider` | `applicationRef` counts as `declaredApplication` for required members (`:56-64`); new refusal codes |
| python (parity, new) | `languages/python/src/scenario_kernel/platform/consumer.py` + a new composition module | referenced application composition | implement the v2 port provider path including `applicationRef`; **python's registry does not yet name `sda-projected-capability-invocation-port.v2`** (measured), so this includes the registry entry |

Registry entries: csharp and node already name the platform id
(`kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json:192`,
`.../node-mechanic-registry.authority.v1.json:409`,
`sda-platform-capabilities.semantic-authority.json:613`); no new platform id is
invented. Python registration is part of this request's parity. A host that
offers the provider without a resolver must fail closed with
`PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING`.

## 4. Conformance evidence expected

Per-language tests:

- node `languages/typescript/runtimes/node/projected-capability-invocation-provider.conformance.test.mjs`;
- csharp `languages/csharp/tests/ScenarioKernel.ConformanceTests/ProjectedCapabilityInvocationProviderTests.cs`;
- python `languages/python/tests/test_projected_capability_invocation.py`.

(2026-12-02: these native tests are deleted. Their assertions are vectors of
`conformance/suites/projected-capability-invocation.v1.json` and
`conformance/suites/declared-application-resolver.v1.json`, run on csharp, node,
python and java.)

Assertions: (a) a shared reference used at two levels is resolved and composed
**once** (instrumented resolver or composition counter = 1); (b) digest
mismatch refuses; (c) unresolved refuses; (d) a reference cycle refuses;
(e) the inline form is byte-for-byte unchanged; (f) a reference-backed
invocation produces the same disposition, outcome and testimony as the
equivalent inline declaration.

Vectors: add shared-chain, digest-mismatch, unresolved and cycle fixtures to
`conformance/` and run them across node, python and csharp; parity is measured
per fixture, with csharp gating live acceptance.

## 5. Database side (the estate will provide once this contract lands; not re-declared here)

- **Store**: one AUTHORITY definition per application document in a declared
  application namespace; `source.content_object` is already content-addressed
  by `content_digest`, so identical documents are stored once at rest.
- **Ports**: replace inline `declaredApplication` with `applicationRef` on the
  20 over-cap PORT definitions (and the altitude family); the logical graph is
  unchanged, only the reference spelling changes.
- **Measurement**: `analysis.fv_over_cap_definition_bodies` before/after;
  topology gate dimension 15 cleared for `request-capability-from-objective-v3`;
  graph-source size delta against today's 24.9 MB inline share.
- **Writers**: existing AUTHORITY mint (`model.put_semantic_definition`) plus
  the port replacement writer; no new estate runtime code and no new file
  reads.

## 6. Non-goals

- Do not restore the file `bindingRef`/`bindingBase` form; the reference must
  resolve from declared data.
- Do not change `sda-embodiment-plan-port.v1` (input-driven invocation) or the
  clone-port path; this is the config-time projected application only.
- Do not require estate namespaces, table names or SQL in kernel code; `ref`
  stays opaque.
- Do not change composed-application semantics, digest checks or testimony; the
  reference form is a storage/transport change, not a behavior change.

## 7. Exit criteria

> Kernel-scoped: each acceptance claim in this document records the kernel
> selected at that step's date. The current installed kernel's live acceptance
> state (2/3, equity one-of drift recorded) is in
> [request-declared-change-execution-class.md](request-declared-change-execution-class.md)
> §4b.

- [x] `applicationRef` in the consumer authority schemas
      (`kernel/schemas/consumer-interface-authority.schema.json`, `$defs`
      `applicationReference`/`declaredApplication`); the four refusal codes are
      emitted by csharp, node and python.
- [x] the estate declares the resolution seam: read
      `projected-application-document` in the selected
      `sda-kernel-boot-data-access.v1` authority (sfx-embody migration
      `declare-projected-application-document-read{,.commit}.sql`) resolves
      `{ref, digest}` to the selected AUTHORITY's application document bytes;
      the csharp host binds it as `KernelHostBindings.ResolveDeclaredApplication`
      in `InvocationBoot` and `CommandCarrier`. Python forwards the boot
      resolver through its carrier; node's consumer host takes it as a host
      option.
- [x] node/python/csharp vectors pass: shared-once, mismatch, unresolved,
      cycle, inline parity, reference-equivalence
      (`conformance/corpus/projected-capability-invocation/application-reference.v1.json`).
- [x] step 2: kernel `d0fe2b83…` (SDA `f82b1e3`: the `applicationRef` host
      binding plus the re-admitted request-named capability invocation provider
      that the live lane dispatches through) is installed, `VERIFIED`,
      `ACCEPTED` 3/3 and selected in `sfx-embody/sfx.config.json`. Live:
      `say-hello-world` and `observe request-capability-from-objective` both
      terminate with the equity result. The suite AUTHORITY
      `sfx-kernel-acceptance-suite.v1` records the current observed path digests
      (equity `acdb735b…`; objective `6659d126…` appended), with the estate
      config mirror; migration
      `sfx-embody/sql/migrations/update-kernel-acceptance-suite-live-digests{,.commit}.sql`.
      The earlier refusal is recorded by
      `sfx-embody/sql/inspect/projected-application-reference/01-request-capability-provider-binding.sql`.
- [x] step 3 (the live estate work): the 20 over-cap PORT definitions carry
      `applicationRef`; the applications are stored once as 8 AUTHORITY rows
      (`sidefx:authorities`, refs `application:<digest>`), 11 altitude ports
      sharing one document, `obtain-governed-model-response` and its fallback
      sharing one, the protocol pair sharing one.
      `analysis.fv_over_cap_definition_bodies(34,1048576,'PORT')` is 0 (was 20 /
      246,897,717 B); `model.assert_capability_topology_conformance`
      for `request-capability-from-objective-v3` returns `CONFORMANT` (0
      violations, state digest `b6811fcd…`); the graph source fell to 30,668
      chars (v3) and 28,167 chars (v1) from multi-MB >5 s reads;
      `sfx capability observe request-capability-from-objective` and
      `sfx capability invoke request-capability-from-objective-v3` terminate
      live through the resolver; kernel acceptance is 3/3 `ACCEPTED`.
      Estate migrations:
      `sfx-embody/sql/migrations/migrate-over-cap-ports-to-application-references{,.commit}.sql`,
      `correct-application-reference-canonical-digests{,.commit}.sql`,
      `reextract-application-reference-documents{,.commit}.sql`.
- [x] cross-language canonical-digest parity (resolved 2026-10-06). The kernel
      ruling: the reference digest and the binding digest checked on the same
      invocation path are the SHA-256 of the declared canonical encoding
      (`conformance/corpus/kernel/canonical-encoding.v1.json`, RFC 8785/JCS) of
      the document, not the .NET `UnsafeRelaxedJsonEscaping` artifact. Each
      language computes it with its admitted canonical-record writer:
      `CanonicalDocumentDigest.Sha256` in C#,
      `runtimes/node/canonical-application-digest.mjs` in Node,
      `canonical_application_digest` in Python. The shared vector
      `canonical-encoding-digest-parity` (digest
      `sha256:c578fd094d53ad8ab9abe9e6440aeb0e521a04278aa3833169595030ca397bba`,
      carrying U+00A0, C1 controls, U+2028/U+2029, astral, private-use, U+007F
      and `-0`) is asserted by all three suites: C# 463/463, Node 29/29
      projected (456/456 `test:sej`), Python 816/816 conformance. The estate
      migration `redeclare-application-references-canonical-encoding{,.commit}.sql`
      re-declared 4 of 8 application AUTHORITY digests and 6 of 22 port
      `applicationRef` digests (0 binding digests changed; U+00A0 is exactly the
      changed locus), census in
      `sfx-embody/sql/inspect/projected-application-reference/02-application-reference-canonical-encoding-census.sql`.
      Kernel `7da5be061f747d48d45fc485d78fc929e4e33a91839d9fcc9916a5e51653a1f0`
      (working tree from SDA `7075bb6`) is installed, `VERIFIED` and selected;
      acceptance is 3/3 `ACCEPTED` with the recorded path digests unchanged; live
      `invoke request-capability-from-objective-v3` returns `ADMITTED` with real
      AVGO provider evidence.

## 8. Implementation landed

(2026-12-02: the per-language tests named below are deleted;
`conformance/suites/projected-capability-invocation.v1.json` and
`conformance/suites/declared-application-resolver.v1.json` hold their rules.)

- csharp: `ProjectedConsumerPlatform` (`applicationRef`, `DeclaredApplicationSession`
  digest memo/cycle chain, resolver seam in `ProjectedCapabilityInvocationProvider`),
  tests `languages/csharp/tests/ScenarioKernel.ConformanceTests/ProjectedCapabilityInvocationProviderTests.cs`
  (9 passed).
- node: `admitted-consumer-platform.mjs` (`composeApplicationWithReferences`,
  `composeConfiguredApplication`, session memo, nested reference entries),
  `projected-capability-invocation-provider.mjs` and the registry loader's
  `invoke-binding-v2` branch; tests
  `languages/typescript/runtimes/node/projected-capability-invocation-provider.conformance.test.mjs`
  (21 passed).
- python: `platform/projected_capability_invocation_provider.py` (composition,
  resolver seam, digest memo, linear plan execution) and the
  `sda-projected-capability-invocation-port.v2` entry in
  `kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json`;
  tests `languages/python/tests/conformance/test_projected_capability_invocation.py`
  (16 passed).
- shared: `conformance/corpus/projected-capability-invocation/application-reference.v1.json`
  is consumed by all three language suites.
- host binding: `KernelHostBindings.ResolveDeclaredApplication` is bound by
  `MechanicRegistry` into the `CreateProjectedCapabilityInvocationProvider`
  factory; `InvocationBoot.CreateDeclaredApplicationResolver` executes the
  boot-declared read `projected-application-document` (constant
  `InvocationBoot.ProjectedApplicationDocumentReadId`) and returns the parsed
  document. `CommandCarrier` binds the same resolver for reader graphs. Python
  binds `create_declared_application_resolver(data_access)` into the boot host
  and forwards it through `declared_operation_carrier` port contexts.
- estate read: installed in the live estate (commit twin applied; uncommitted
  preflight invocation of `say-hello-world` returned the recorded
  `observedPathDigest`; the read is idempotent on replay).
- request-named re-admission: SDA `f82b1e3` reverses `55de13e` so kernels
  published from HEAD serve the live lane's request-named dispatch
  (`docs/dynamic-invocation-repair.md` records the revoked-registration
  finding); the applicationRef host binding and the request-named provider
  coexist in kernel `d0fe2b83`.
- estate migration: 20 ports moved to `applicationRef` over 8 AUTHORITY
  documents; the declared read `projected-application-document` now compares
  `semantics.canonicalDigest` (canonical) and `semantics.contentDigest` (raw
  bytes). Two follow-up migrations repaired the extraction: the first round
  tripped on the SQL nvarchar decode being lossy for the mojibake documents
  (kernel observed `8ca56044…` against the extracted `4465512e…`), so the
  documents are stored verbatim via `SUBSTRING` at byte offsets computed from
  the retained port bytes, with the C# `GraphCanonical` digest declared.
  Acceptance 3/3 `ACCEPTED`; v3 gate `CONFORMANT`; v1 observe and v3 invoke
  terminate live (equity evidence resolved, `observedPrice` > 0).
- canonical encoding (2026-10-06): the reference/binding digest rule is the
  declared canonical encoding. C#
  `ScenarioKernel.Adapters.Consumer.CanonicalDocumentDigest` (used at
  `ProjectedConsumerPlatform.cs:188,276`), Node
  `runtimes/node/canonical-application-digest.mjs` (used at
  `admitted-consumer-platform.mjs:150`,
  `projected-capability-invocation-provider.mjs:102`,
  `node-mechanic-registry-loader.mjs:355`, `invoke-binding-v2` branch only),
  Python `canonical_application_digest`
  (`projected_capability_invocation_provider.py:42,163,303`). No graph
  canonicalizer changed, so `canonicalGraphDigest` pins do not drift. The
      `invoke-from-transaction` preflight of the estate objective was refused by
      the then-pre-existing Node `PROVIDER_BINDING_DIVERGENCE` dispatch gap
      (reproduced with the Node runtime at HEAD before the change), so the
      real-surface acceptance is the installed C# kernel, as recorded for this
      capability. That dispatch gap is closed in the working tree by
      [evidence-sda-cli-dispatch-preflight-parity.md](evidence-sda-cli-dispatch-preflight-parity.md).
