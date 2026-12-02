# Durable kernel architecture (achieved)

This is the durable statement of what the SDA kernel **is** at the recorded
revision, as proven by checked-in code, schemas, tests, and recorded digests.
It is written against SDA `HEAD 3103eed236bec8273b7f7a485e042d4b02330141`
(2026-09-18, "Close the C# kernel seams and reach installed-kernel parity") and
its immediately preceding evidence.

Method: every claim cites a path, schema, test, or digest. Where a claim rests
on a sibling-repo receipt or a locally generated artifact, the citation says so.
Statements that could not be evidenced are omitted and listed in the closing
"Omitted" section of the authoring report (not in this document).

---

## 1. The resolver boundary and the law

### 1.1 The law

- **ADR-0013 — hand-authored surface is language resolver bodies only**
  (`docs/decisions/0013-hand-authored-surface-is-language-resolvers-only.md`).
  A language resolver is "the admitted hand-authored executable body that
  embodies the forbidden executable mechanics natively and resolves them from
  semantic data: authority, contracts, transformations, projection and
  execution authority, target profiles, and lineage" (§1, lines 33-40).
  Everything else is a projected artifact: it "must score zero on all twelve
  forbidden executable mechanics and carry projection provenance", and a
  nonzero count outside a declared boundary yields
  `PROJECTED_EXECUTION_MECHANIC_VIOLATION` (§2, lines 42-46). Resolver
  boundaries are declared (§3, lines 48-53): the language kernel, its platform
  mechanic providers, and the native mechanic-provider bodies admitted as that
  resolver; "projection, CLI, compatibility, document-generation, and
  capability-scenario tooling are not resolver bodies and must be projected."
  The fractal closure (§4) admits exactly one versioned bootstrap compiler
  with reproducible self-hosting evidence. Monotonic shrinkage (§5) measures
  the surface as a declining line/file count under `tools/src/`.
- **K029 — the workspace enforcement**
  (`governance/workspace/governance-rules.json:236-241`): every executable file
  must either (a) reside inside a declared language-resolver boundary — "the
  `projectReferences.kernel` path of an admitted language-binding manifest plus
  its admitted native mechanic-provider bodies" — or (b) score zero on all
  twelve forbidden executable mechanics and carry projection provenance.
  Nonzero outside the boundary yields `NON_RESOLVER_HAND_AUTHORED_MECHANIC`.
  Binding manifests may not declare projection, CLI, compatibility,
  document-generation, or capability-scenario tooling as resolver boundaries.
- **K016** (`governance/workspace/governance-rules.json:145-150`) states the
  same sterility for projected consumers and names the twelve mechanics and
  `PROJECTED_EXECUTION_MECHANIC_VIOLATION`.

### 1.2 The twelve forbidden executable mechanics

The names are the schema enum
(`kernel/schemas/projected-artifact-mechanical-sterility.schema.json:11-28`):

```
branch, iteration, exception-handling, throw, object-construction,
serialization, normalization, validation, fallback, retry, state-mutation,
meaning-hidden-in-text
```

The counters are the evaluator's regexes
(`tools/src/consumer-projection/proof/mechanical-sterility-evaluator.ts:7-20`).
Every recognized non-seam executable scores a floor of
`meaning-hidden-in-text: 1` (same file, line 119). The evaluator's executable
extension set is
`.js|.mjs|.cjs|.ts|.tsx|.cs|.py|.java|.swift|.kt|.cpp` (line 38) and omits
`.go` — a recorded gap (transistor model G5, below). Its disposition is
`PURE_PROJECTION_CONFORMS` or `PROJECTED_EXECUTION_MECHANIC_VIOLATION`
(`projected-artifact-mechanical-sterility.schema.json:43`).

### 1.3 The declared(1) / resolver(0) binary

`docs/transistor-model.md` §1 states the binary this architecture enforces:
every executable behavior is either **declared authority (1)** — language-
invariant data (rows, JSON) that the kernel interprets — or an **admitted
resolver boundary (0)** — hand-authored native mechanics that interpret the
authority (lines 31-57). Corollary 2: "The bootstrap is resolver code (0)" and
"a multi-language runtime owes, per language, an admitted native path from
physical entry to canonical authority to its resolver floor — without
delegating executable semantics to another runtime" (lines 81-85). If a thing
is neither declared nor inside an admitted resolver boundary it is a defect;
there is no third state (lines 87-89). The twelve mechanics are the
capabilities a resolver is *allowed* to embody; the same document maps them to
the schema and evaluator (lines 110-113).

### 1.4 Boot as resolver(0)

The irreducible three plus boot config are resolver code:
frontdoor/loader, database connection/query runner, bootstrap installer, and
delivery/workspace configuration. `docs/m0-node-bootstrap-home.md:6-9` names
the authority and lands the Node boot inside the declared kernel path. The
homing ledger records the boot as resolver (0) with its home in the SDA Kernel
(`sfx-embody/docs/sda-tools-uid-homing.md` §1.2 and §3). Each language's
bootstrap now lives under its binding's `projectReferences.kernel` path:

| language | admitted binding | `projectReferences.kernel` | bootstrap home |
|---|---|---|---|
| node | `languages/typescript/binding/scenario-kernel-node.binding.json` | `src/kernel` | `languages/typescript/src/kernel/bootstrap/**` |
| python | `languages/python/binding/scenario-kernel-python.binding.json` | `src/scenario_kernel/kernel` | `languages/python/src/scenario_kernel/kernel/bootstrap/**` |
| csharp | `languages/csharp/binding/scenario-kernel-csharp.binding.json` | `src/ScenarioKernel` | `languages/csharp/src/ScenarioKernel/bootstrap/**` |

The boundary is still **evaluable but not independently declared**:
`kernel/schemas/language-binding.schema.json:68-79` carries only
`projectReferences` (no boundary key), exactly as recorded in
`docs/m0-node-bootstrap-home.md:22-29` (transistor model G1). What is admitted
where today:

- Language binding status is intent only (`DECLARED | IMPLEMENTING`,
  `language-binding.schema.json:37-41`); admission is **computed** from
  `artifacts/conformance/scenario-kernel-<lang>.conformance-result.json` and is
  never hand-set.
- The generated admission results at `2026-09-18T11:48Z`
  (`artifacts/conformance/`, gitignored by `.gitignore:64`) record `ADMITTED`
  for node, csharp, go, java; `BLOCKED` for python and cpp (behavioral lane did
  not run); and `equivalentCount: 0` of `totalFixtures: 5` in
  `artifacts/conformance/cross-language.conformance-result.json`.
- Graph scheduling is held by the conformance suites
  `conformance/suites/graph-scheduler*.v1.json` on node, csharp, python, java and
  go (cpp keeps its native `execution_graph_test.cpp`); the former
  `language-graph-v1-conformance.json` record was retired for them on 2026-12-02.
- The single bootstrap compiler is closed: ADR-0014
  (`docs/decisions/0014-admit-one-versioned-execution-graph-bootstrap-compiler.md`
  §Closure) records the projected successor, 20-of-20 digest-equivalent
  self-hosting entries, and deletion of the bootstrap source.
  `governance/admitted-bootstrap-compiler.policy.v1.json` records
  `projectionObligation: "CLOSED"`, `isResolverBoundary: false`,
  `admittedOnce: true`, and a closed surface list — "a file not listed is not
  bootstrap surface and is governed by ADR-0013 §2 with no exemption"
  (ADR-0014 §1). Self-hosting evidence:
  `capabilities/sda-tooling/projected-tools/compile-semantic-execution-graph/self-hosting-equivalence.evidence.json`
  (`admittedEntries: 20`, `equivalentEntries: 20`, `disposition: ADMITTED`).

---

## 2. Per-language carrier entries

### 2.1 The common carrier contract

All three languages implement one carrier contract with byte-identical
constants (declared in each installer and asserted by the schemas):

- Carrier protocol: `sfx-command-delivery.v1`
  (`kernel-install.mjs:29`, `kernel_install.py:40`,
  `KernelInstallContract.cs:20`; schema const at
  `sfx-kernel-install-manifest.v1.schema.json:27`).
- Kernel specification: `scenario-kernel.v1`; observation prefix
  `SFX_OBSERVATION`; receipt type `sfx-kernel-install-receipt.v1`; install-root
  token `{installRoot}`.
- A closed envelope is exactly
  `{ deliveryType, operation, request }` (`command-carrier.mjs:130-131`,
  `command_carrier.py:73-75`, `CommandCarrier.cs:71-72`).
- Standard input is bounded at 8 MiB (`entry.mjs:19`, `entry.py:44`,
  `KernelEntry.cs:24`); exit codes: 0 delivered, 2 usage/input, 3 not offered,
  4 delivery/integrity (`entry.mjs:75-78`, `entry.py:80-81`,
  `KernelEntry.cs:89-91`).
- The observation channel is `stderr` with prefix `SFX_OBSERVATION`, status
  `OFFERED`, in every manifest (`kernel-install.mjs:220`,
  `kernel_install.py:219`, `KernelInstaller.cs:111`). Streaming activates with
  `SIDEFX_OBSERVE=1`; only the declared telemetry allowlist leaves the channel
  (`entry.mjs:268-277`, `entry.py:407-438`, `KernelEntry.cs:399-423`), read
  through the declared `read-observation-telemetry-authority` invocation.
- The command vocabulary is a database row, not a table in code:
  `COMMAND_OPERATIONS_AUTHORITY_ID = 'sda-kernel-command-operations.v1'` and read
  id `provider-authority` in all three languages
  (`command-carrier.mjs:13-14`, `command_carrier.py:28-29`,
  `CommandCarrier.cs:25-26`). The row's `operations`,
  `defaultView`, and `defaultFormat` are validated per envelope
  (`command-carrier.mjs:127-161`, `command_carrier.py:68-146`,
  `CommandCarrier.cs` equivalent).
- The database ground is one named read of the data-access authority itself:
  `DATA_ACCESS_AUTHORITY_ID = 'sda-kernel-boot-data-access.v1'`, with the same
  fixed SQL statement in all three languages
  (`data-access.mjs:10-19`, `data_access.py:20-30`, `DataAccess.cs:18-30`).
- The boot credential comes from the vault, never the environment: the
  connection string resolves at the connect boundary through the declared
  credential-store realization (`database-connect-boundary.mjs:14-21`,
  `boot-credential.mjs:57-78`, `boot_credential.py:60-87`,
  `BootCredential.cs:45-76`). There is no environment fallback; sealed or
  absent entries fail closed with `VAULT_SEALED` / `CREDENTIAL_NOT_AVAILABLE`.
  Boot references are non-secret: `sda-kernel-boot`, endpoint digest
  `sda-kernel-boot-database-ground`, effect scope
  `kernel-boot-database-connection`, injection rule
  `sda-kernel-boot-credential-reference.v1`, lifetime 600000 ms, header
  `x-sda-kernel-boot-credential`.

### 2.2 Node / TypeScript

- **Physical entry**: `languages/typescript/src/kernel/bootstrap/entry.mjs`.
  The installer publishes it inside the digest-named root as
  `languages/typescript/src/kernel/bootstrap/entry.mjs`
  (`kernel-install.mjs:58`), with `entryInterpreter = process.execPath` and
  `entryArgs` including `--stdin-envelope --config kernel-host.json`
  (`kernel-install.mjs:251-268`).
- **Vocabulary from rows**: `loadCommandOperationsForEntry`
  (`entry.mjs:87-95`) opens the pinned session and reads
  `sda-kernel-command-operations.v1` through `provider-authority` before the
  grammar decides anything. The Node grammar additionally admits `project`
  (`entry.mjs:130`), routed on the kernel ground to
  `runProject` (`entry.mjs:253-256`).
- **DB ground**: `data-access.mjs` ground read returns the authority document
  whose `reads` list declares every other read (`readId`, `sourceKind`,
  `statement`, `resultMapping`); `authority-read.mjs:36-52` performs the
  declared reads `capability-authority`, `capability-closure`,
  `mechanic-definitions` (plus `scenario-resolver-map` only for
  `resolution: 'requirements'`) and enforces that every retained read shares
  `snapshotId`, `projectionDigest`, and `viewDefinitionDigest`, else
  `DATABASE_AUTHORITY_NOT_COHERENT`.
- **Credential**: `connectionString()` releases the vault credential through
  the host realization before the connect boundary opens
  (`database-connect-boundary.mjs:3-21`); the string lives only in the connect
  closure, never `process.env`, an observation, a child, or evidence.
- **Observation**: `SIDEFX_OBSERVE=1` writes `SFX_OBSERVATION <json>` lines to
  stderr (`entry.mjs:303-305`).
- **Parity digests** (`kernel-install.mjs:49-54`, manifest `parity`):
  `fixture: say-hello-world`,
  `observedPathDigest sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba`,
  `canonicalGraphDigest sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931`,
  `realizedGraphDigest sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de`.
  `docs/m0-node-bootstrap-home.md:52-57` records the byte-identical 15,558-byte
  canonical result before and after the M0 move, with one connection / one pin
  / one reader switch / six queries.
- **Agent lane**: the live timing-coherence acceptance drives
  `request-capability-from-objective` (plus
  `resolve-equity-market-price-evidence`,
  `compose-resolve-equity-market-price-evidence`, and
  `obtain-governed-model-response`) with `RAPID_API_KEY`,
  `LOC_GEMINI_API_KEY`, `LOC_OPENAI_API_KEY` deleted from the process, then
  checks gap closure and the invocation equation and invokes the declared
  `read-invocation-timing` reading over the same testimony
  (`languages/typescript/src/kernel/bootstrap/timing-coherence.mjs:38-46,303-428`;
  credential names at the `REFERENCES` declaration above line 240).
- **Remaining seams**:
  - On non-Windows RIDs `nodeEntryArgs` returns `null`
    (`kernel-install.mjs:251-253`), so the manifest would emit
    `entryArgs: null` while the schema requires an array
    (`sfx-kernel-install-manifest.v1.schema.json:22-26`). No non-Windows Node
    install is exercised by a checked-in test.
  - Process restriction requires Node's permission model: without
    `--experimental-permission` it fails `FILESYSTEM_WRITES_MUST_BE_DISABLED`;
    the profile permits only `git rev-parse HEAD` as a child call and forbids
    reads of `embodiments` (`process-restriction.mjs:10-42`). Its evidence
    fields are `fsWriteAllowed`, `expandedBodyReadAllowed`,
    `databaseCacheReadAllowed`, `childCalls`.
  - `vaultRealization.status` is `OBSERVED` on Windows and `OWED` elsewhere
    (`kernel-install.mjs:339`); the manifest's `module` names the Node vault
    provider even on the other host OSes (`kernel-install.mjs:43-47`).

### 2.3 Python

- **Physical entry**: `languages/python/src/scenario_kernel/kernel/bootstrap/entry.py`.
  The installer writes a `KernelEntry.py` launcher that fixes
  `PYTHONPATH` to the staged `languages/python/src` and runs the bootstrap
  module (`kernel_install.py:89-96,268`); the manifest records
  `entryPoint = KernelEntry.py`, `entryInterpreter = sys.executable`, and
  `entryArgs = [{installRoot}/KernelEntry.py, --stdin-envelope, --config,
  kernel-host.json]` (`kernel_install.py:342-349`).
- **Vocabulary / ground / credential / observation**: same authority ids and
  read id as Node (`command_carrier.py:28-29`, `data_access.py:20-30`); the
  grammar accepts `project` but execution refuses it —
  `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:python` before opening a session
  (`entry.py:395-396`). The audit-hook isolation profile returns
  `{fsWriteAllowed: false, expandedBodyReadAllowed: false,
  databaseCacheReadAllowed: false, childCalls: []}` and refuses all write and
  child-process events (`process_isolation.py:43-65`). The host realization is
  DPAPI on `win32` and sealed elsewhere (`credential_realization.py:160-177`).
- **Parity digests**: asserted in live conformance:
  `languages/python/tests/conformance/test_kernel_bootstrap_entry.py:21-29`
  (the same three say-hello digests), an invoke asserting
  `readSession` `1/1/1/7` connections/pins/readerSwitches/queries
  (`:231-234`), observe with overlay counts
  `{plannedCells: 6, observedCells: 6, plannedEdges: 5, observedEdges: 5}`
  (`:254`), streamed altitudes in order (`:277-286`), and the closed-envelope
  digest path (`:290-311`). Those tests ran against the live sfx estate, gated on the vault
  releasing the boot credential; they were removed on 2026-11-03, because SDA's tests never reach a
  consumer's estate or the host's vault.
- **Remaining seams**:
  - Projection lifecycle refused; no `project` execution path.
  - Non-Windows keystore is sealed (`VAULT_SEALED`); the manifest records
    `vaultRealization.status = OWED` (`kernel_install.py:225-228`).
  - The Python registry declares no `sda-external-credential-reference-binding-port.v1`
    and no `sda-governed-http-exchange-port.v1` event port
    (`kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json`,
    `eventPorts`: compilation, execution, overlay, filesystem artifact store),
    so the governed effect ports are not registry-resolvable on this target
    (handoff gap G7).
  - The generated admission lane at `2026-09-18T11:48Z` records Python
    `admissionDisposition: BLOCKED` with the behavioral lane not run
    (`artifacts/conformance/scenario-kernel-python.conformance-result.json`),
    even though the bootstrap suite itself exists and passes locally (section 6).

### 2.4 C#

- **Physical entry**: `languages/csharp/src/ScenarioKernel/bootstrap/KernelEntry.cs`.
  `Main` dispatches `install|verify|switch` to the installer **before**
  installing the process profile (`KernelEntry.cs:93-104`). The installer
  publishes self-contained for the RID with deterministic settings and renames
  the host app to `KernelEntry.exe`/`KernelEntry`
  (`KernelInstaller.cs:245-274`); the manifest records `entryInterpreter: null`
  and `entryArgs = [--stdin-envelope, --config, kernel-host.json]`
  (`KernelInstaller.cs:107-109`).
- **Vocabulary / ground**: same authority ids as Node; the grammar resolves
  `sda-kernel-command-operations.v1` through `provider-authority`
  (`CommandCarrier.cs:24-26`, `KernelEntry.cs:348-367`). `project` is refused
  twice: at preflight before any session (`KernelEntry.cs:195-198`) and again
  in `ExecuteKernelCommandAsync` (`KernelEntry.cs:380-382`); the conformance
  suite asserts the refusal with no database session
  (`languages/csharp/tests/ScenarioKernel.ConformanceTests/KernelBootstrapEntryTests.cs:87-113`).
- **Credential / isolation**: DPAPI CurrentUser via crypt32 on Windows, sealed
  otherwise (`CredentialRealization.cs:193-212`). The process profile records
  exact fields: `fsWriteAllowed: true`,
  `fsWriteEnforcement: NOT_ENFORCED_MANAGED_HOST`,
  `fsWriteGap: NO_MANAGED_IN_PROCESS_WRITE_INTERCEPTION; OS-level write denial
  requires a restricted-token or AppContainer launch`, and on Windows
  `childProcessAllowed: false` with
  `childProcessMechanism: windows-job-object-active-process-limit` (job object
  active-process limit 1), or an explicit `childProcessGap` elsewhere
  (`ProcessIsolation.cs:47-77`).
- **Parity digests**: the same three say-hello digests in
  `KernelBootstrapEntryTests.cs:13-18`; invoke asserts
  `1/1/1/7` read-session evidence (`:181-184`); the installed-kernel receipt
  records the hello digests, an installed artifact digest, and agent-lane
  evidence (below).
- **Installed evidence** (sibling repo working tree, ignored by
  `sfx-embody/.gitignore:4`, so not tracked in either repository): the C# seam
  unit's receipt
  `sfx-embody/evidence/vault-20260916/csharp-seams/receipt.json` records
  `installRoot .../59d6030fbc4cb5ee7d8316c675281e6ba5c790eada03ec7ec5324385737138c6`,
  `artifactDigest sha256:59d6030f...` and `manifestDigest sha256:944a20e2...`,
  `verify: VERIFIED`, and an estate switch whose entry command carries
  `["--stdin-envelope","--config","kernel-host.json"]` with no SDA path or read
  grant (`sdaPathPresent: false`, `sdaReadGrantPresent: false`). The staged
  manifest itself is
  `sfx-embody/evidence/vault-20260916/csharp-seams/installed.kernel-install-manifest.json`.
  The receipt's SDA head was `9b773142...`; the current HEAD `3103eed` commits
  that unit.
- **Agent lane (installed C#)**: the same receipt records
  `sfx capability observe request-capability-from-objective` exit 0,
  `outcomeVariant EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED`,
  `observedPathDigest sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73`,
  `cellTestimonyEntries: 716`, `overlay: true`, `story: true`, and 180 streamed
  delivery-phase observation lines under `SIDEFX_OBSERVE=1`. The same receipt
  records the equity digests `canonical sha256:2f92d057...`, `realized
  sha256:122f5e96...`, `observed sha256:c507678e...`.
- **Remaining seams**:
  - Projection lifecycle refused (`PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:csharp`).
  - Filesystem write denial is **not** enforced by the managed profile
    (`fsWriteAllowed: true`); child-process blocking exists only on Windows.
  - The C# registry declares no `effects`-invocation credential/HTTP ports
    (`csharp-mechanic-registry.authority.v1.json`, `eventPorts`: compilation,
    execution, overlay, filesystem artifact store,
    `sda-projected-capability-invocation-port.v2`).
  - The manifest's `vaultRealization.module` names the Node provider while the
    boot realization is native DPAPI (`KernelInstaller.cs:26-50`);
    `conformanceReceipt` names `evidence/vault-20260916/kernel-install/live-invoke.csharp.receipt.json`,
    and no `evidence/` directory exists in SDA (`Test-Path evidence` false), so
    the named receipt is not homed in SDA.

### 2.5 Cross-language seams that remain open

- Registries omit the governed effect ports and the cross-language effective
  carrier-path wiring is host-injected in places (handoff
  `docs/handoff/semantic-execution-graph-cross-target-host-gaps.md` G6/G7:
  residual effect factories require injected `effects`/`dispatch`; the Python
  and C# registries still omit the two event ports). The projected-consumer
  host path (Runtime A) is wired and closed for G1-G5 in all three languages.
- No shared cross-language schema-admission corpus exists (same handoff, G9).
- `test:language-resolution` runs no non-Node carrier lane
  (`.github/workflows/conformance.yml:53-54` runs only
  `npm run test:language-resolution`).

---

## 3. Authority as rows

### 3.1 The irreducible ground read

The boot's one non-declared read fetches the data-access authority itself:

```
DATA_ACCESS_AUTHORITY_ID = 'sda-kernel-boot-data-access.v1'
```

`languages/typescript/src/kernel/bootstrap/data-access.mjs:3-19`,
`languages/python/src/scenario_kernel/kernel/bootstrap/data_access.py:14-30`,
`languages/csharp/src/ScenarioKernel/bootstrap/DataAccess.cs:7-30`:

```sql
SELECT co.byte_length,
       LOWER(CONVERT(varchar(64),co.content_digest,2)) AS content_digest,
       co.content_bytes
FROM analysis.v_selected_semantic_definition d
JOIN source.content_object co
  ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
WHERE d.estate_model_pk=@estate_model_pk
  AND d.object_kind='AUTHORITY'
  AND d.declared_id=N'sda-kernel-boot-data-access.v1'
```

**Why it is minimal**: the statement is fixed because a declaration of the
reader cannot be read before the reader exists (circularity; the comment cites
`docs/target-architecture.md`), so it "cannot be declared" in the same document.
It resolves exactly one thing: the byte content of an authority row, verified
against the row's own `content_digest` (sha256 over the bytes, fail closed with
`DATA_ACCESS_AUTHORITY_CONTENT_DIVERGED`). The returned document is a list of
`reads`, each with `readId`, `sourceKind`, `statement`, and `resultMapping`;
every other read the boot needs is declared inside that document, so no further
statement text and no repository path are kept in the boot. The authority is
resolved once per session query runner and shared (`groundReads` WeakMap,
`data-access.mjs:79-88`). Reads resolve by `sourceKind` through a registered
resolver (`tsql` by default; the registry is extensible,
`data-access.mjs:49-58`).

### 3.2 Provider authority: the command vocabulary

The carrier's verb table is one retained row,
`sda-kernel-command-operations.v1`, served through the declared
`provider-authority` read (`command-carrier.mjs:7-14,24-53`). The document's
`operations` map declares object, subject/query/input requirements, view and
format lists, and observation-altitude support; `defaultView` and
`defaultFormat` are read with it. A new operation is a row, not a dispatch
rule: the Node, Python, and C# grammars all derive their accepted verb set from
this document (`entry.mjs:126-139`, `entry.py:189-272`,
`KernelEntry.cs:203-281`).

### 3.3 Registry authorities per language

Six declared registry authorities exist under
`kernel/semantic-authority/consumer/`:

| language | file | registryType | loader |
|---|---|---|---|
| node | `node-mechanic-registry.authority.v1.json` | `node-mechanic-registry-authority.v1` | `languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs` |
| python | `python-mechanic-registry.authority.v1.json` | `python-mechanic-registry-authority.v1` | `languages/python/src/scenario_kernel/kernel/bootstrap/mechanic_registry.py` |
| csharp | `csharp-mechanic-registry.authority.v1.json` | `csharp-mechanic-registry-authority.v1` | `languages/csharp/src/ScenarioKernel/bootstrap/MechanicRegistry.cs` |
| java | `java-mechanic-registry.authority.v1.json` | `java-mechanic-registry-authority.v1` | none |
| go | `go-mechanic-registry.authority.v1.json` | `go-mechanic-registry-authority.v1` | none |
| cpp | `cpp-mechanic-registry.authority.v1.json` | `cpp-mechanic-registry-authority.v1` | none |

The Node registry generates `languages/typescript/runtimes/node/node-mechanic-registry.generated.mjs`
and pins two graph provider profiles to digest-bound mechanic authorities
(`node-mechanic-registry.authority.v1.json:11-28`): the deterministic
semantic-value provider bound to
`kernel/semantic-authority/consumer/semantic-value-mechanics.authority.v1.json`
(`mechanicAuthorityDigest sha256:533b856d...`, 36 mechanics) and the
profile-bound physical provider bound to
`platform-effect-mechanics.authority.v1.json`
(`mechanicAuthorityDigest sha256:3b39afa7...`, 18 mechanics). The platform
effect authority marks 18 mechanics `nativeFloor: true` (for example
`read-file-bytes`, `perform-http-exchange`, `execute-bounded-process`,
`read-clock`, `read-environment-credential`).

### 3.4 How resolution works at runtime

1. The boot reads the data-access authority via the single ground statement and
   builds the read map (`createDataAccess`).
2. Each declared read (`capability-authority`, `capability-closure`,
   `mechanic-definitions`, `provider-authority`, ...) resolves by `sourceKind`
   through the registered resolver; the default `tsql` resolver passes the
   declared statement to the one pinned read session.
3. The carrier reads `sda-kernel-command-operations.v1` through
   `provider-authority`, validates the envelope against it, then reads the
   selected capability's declaration.
4. A graph cell that names a `platformCapabilityId` carries no module path; the
   per-language registry loader resolves the implementation:
   Node by provider module/export and registration-authority digest admission
   (`node-mechanic-registry-loader.mjs:26-49`), Python by
   `providerModule`/`providerExport` with `kind=direct` and
   `invocation=configuration` (`mechanic_registry.py:46-67`), C# by the same
   shape and reflective type lookup (`MechanicRegistry.cs:92-133`).
   Scheduler providers are factory-resolved per invocation
   (`mechanic_registry.py:70-96`, `MechanicRegistry.cs:33-71`).
5. Cross-language consumer parity is itself declared authority:
   `sda-platform-mechanic-parity.semantic-authority.json` (profile
   `sda-consumer-mandatory-mechanics.v1`, 13 required mechanics:
   contract-document-reading, canonicalization, schema-admission,
   authority-resolution, semantic-execution, telemetry-observation,
   scenario-invocation, transition-binding-projection, interface-delivery,
   runtime-projection, artifact-result-delivery, authority-driven-
   transformation, durable-artifact-materialization), enforced by K019 for
   every `IMPLEMENTING` binding.

---

## 4. The install contract

### 4.1 Installer homes

| language | installer home | CLI modes |
|---|---|---|
| node | `languages/typescript/src/kernel/install/kernel-install.mjs` | `install`, `verify`, `switch`, `provision`, `accept` |
| python | `languages/python/src/scenario_kernel/kernel/install/kernel_install.py` | `install`, `verify`, `switch`, `provision`, `accept` |
| csharp | `languages/csharp/src/ScenarioKernel/Install/` (`KernelInstallCommand.cs`, `KernelInstaller.cs`, `KernelInstallContract.cs`, `EstateSwitch.cs`, `KernelProvision.cs`, `KernelAcceptance.cs`) | `install`, `verify`, `switch`, `provision`, `accept` dispatched from `KernelEntry.Main` |

The contract is stated identically in the three bodies ("Contract (identical in
…)", `kernel-install.mjs:11-14`, `kernel_install.py:10-15`,
`KernelInstallContract.cs:9-16`).

### 4.2 `sfx-kernel-install-manifest.v1`

Schema file exists byte-identically at all three homes
(`languages/typescript/src/kernel/install/…`,
`languages/python/src/scenario_kernel/kernel/install/…`,
`languages/csharp/src/ScenarioKernel/Install/…`): SHA-256
`aaa4cf2ed786674c6498baebdcb61773991bc2b7b30648bc41c3eb1e99732658`.
Required fields (`sfx-kernel-install-manifest.v1.schema.json:6-11`):
`manifestType`, `kernelLanguage`, `kernelSpecification`, `hostOs`,
`hostArch`, `rid`, `entryPoint`, `entryArgs`, `carrierContract`,
`observationChannel`, `sdaRevision`, `publishCommand`, `artifactDigest`,
`manifestDigest`, `vaultRealization`, `parity`, `conformanceReceipt`,
`stagedDependencies` (`entryInterpreter` and `publishedAt` optional,
`additionalProperties: false`). Closed enums: `kernelLanguage [csharp, node, python]`,
`hostOs [windows, macos, linux]`, `hostArch [x64, arm64]`,
`rid [win-x64, osx-x64, osx-arm64, linux-x64, linux-arm64]`,
`carrierContract = sfx-command-delivery.v1`.

Later (2026-11-30, [request-java-kernel-parity.md](request-java-kernel-parity.md)):
the schema now has a fourth home (`languages/java/src/main/java/scenario/kernel/kernel/install/`)
and admits `kernelLanguage: java`. For java only, `vaultRealization` is absent and
`stagedDependencies` is empty (KV-005; no third-party dependency), and `parity` and
`conformanceReceipt` are optional. The required list above still holds unchanged for csharp, node
and python, now under the schema's `else` branch.

### 4.3 Digests

- `artifactDigest` is a deterministic manifest-of-tree digest:
  newline-joined, sorted `relative-path TAB sha256(content)` lines, hashed
  whole, prefixed `sha256:` (`kernel-install.mjs:167-187`,
  `kernel_install.py:136-151`, `KernelInstallContract.cs:90-118`). The four
  metadata files (`kernel-install-manifest.json`, `kernel-manifest.json`,
  `kernel-install-receipt.json`, `kernel-acceptance-receipt.json`) are excluded.
- `manifestDigest` is the stable-JSON (sorted keys) hash of the manifest with
  `manifestDigest` and `publishedAt` excluded
  (`kernel-install.mjs:162-165`, `kernel_install.py:131-133`,
  `KernelInstallContract.cs:79-88`).
- The installer also writes a compatibility manifest
  `sfx-kernel-manifest.v1` with `kernelVersion`, `rid`, `entryExecutable`,
  `outputDigest`, `manifestDigest`, and `compatibilityManifestDigest`
  (`kernel-install.mjs:235-249` and siblings).
- The install manifest schema requires digest shape
  `^sha256:[0-9a-f]{64}$` (`:70`).

### 4.4 Versioned roots, idempotence, fail-closed

- The install root is named by the artifact digest hex
  (`<outputDir>/<digest-hex>`); `verify` requires
  `basename(installRoot) == artifactDigest` and fails
  `KERNEL_INSTALL_DIGEST_MISMATCH` otherwise
  (`kernel-install.mjs:331,406-417`).
- Install is idempotent: an existing digest-named root is re-verified in full
  (artifact digest recomputation, manifest digest, rid, language); agreement
  returns `ALREADY_INSTALLED` with a receipt, any disagreement fails closed
  (`kernel-install.mjs:344-358`, `kernel_install.py:352-371`,
  `KernelInstaller.cs:198-215`). New trees are staged, digested, renamed only
  after the digest matches, then verified again after write; failure removes
  staging (`kernel-install.mjs:325-375`).
- Source state is gated: a dirty published-input scope fails
  `KERNEL_SOURCE_DIRTY` unless `--allow-dirty`; the manifest records
  `sourceState` (`kernel-install.mjs:317-324`, `kernel_install.py:189-329`,
  `KernelInstaller.cs:171-181`).
- `switch` verifies the install before writing; it rewrites each named estate
  delivery to `{type: process, command, cwd, args}` with `{installRoot}`
  substituted, and refuses unknown deliveries
  (`kernel-install.mjs:432-459`, `kernel_install.py:438-487`,
  `EstateSwitch.cs:14-78`). The verifier fails closed on tampered trees
  (`kernel-install.conformance.test.mjs:83-85`).

### 4.5 Host selection as data

Each installer holds the same RID matrix: `win-x64 → KernelEntry.exe`,
`osx-x64|osx-arm64|linux-x64|linux-arm64 → KernelEntry`
(`kernel-install.mjs:35-41`, `kernel_install.py:46-52`,
`KernelInstaller.cs:16-24`). The host OS default install roots are
`%LOCALAPPDATA%\sfx\kernel`, `~/Library/Application Support/sfx/kernel`, and
`${XDG_DATA_HOME:-~/.local/share}/sfx/kernel`. The vault realization is
selected by `hostOs` (`windows → windows-credential-store-provider`,
`macos → macos-keychain-credential-store-provider`,
`linux → linux-secret-service-credential-store-provider`) with status
`OBSERVED` on Windows and `OWED` elsewhere
(`kernel-install.mjs:43-47,339`, `kernel_install.py:54-73`,
`KernelInstaller.cs:26-50`). The RID/root matrix is covered by tests
(`kernel-install.conformance.test.mjs:12-19`,
`test_kernel_install.py:22-32`). The per-OS substrate direction is also stated
in `docs/portable-environment-roadmap.md:25`.

### 4.6 Recorded install

The only installed-kernel receipt found is the C# unit receipt in the sibling
estate working tree (ignored by `sfx-embody/.gitignore:4`, not tracked):
artifact
`sha256:59d6030fbc4cb5ee7d8316c675281e6ba5c790eada03ec7ec5324385737138c6`,
manifest `sha256:944a20e26bf7207eef65800b31398d37e105121c8c34e04b08d4660d7ed85fc1`,
`verify: VERIFIED`. SDA's own checked-in manifests name receipt paths under
`evidence/vault-20260916/kernel-install/…` (for example
`kernel-install.mjs:340`), but no `evidence/` tree exists in SDA; those receipt
paths are pointers, not homed evidence.

### 4.7 Staging completeness and the ground-credential provision (K7)

An installed entry that cannot load its database driver cannot connect, and the
initial connection string cannot be stored through the declared
`store-credential` capability because that capability needs a session. Two K7
closures:

- **Staging is admission.** Each installer stages its declared runtime set,
  checks it present before the artifact digest is computed, and records it as
  `stagedDependencies` in the manifest: Node stages the root `dependencies` and
  present `optionalDependencies` under `node_modules` (missing ones fail
  `KERNEL_RUNTIME_DEPENDENCY_MISSING`); Python stages the `pyodbc` and
  `cryptography` installed distribution closure into
  `languages/python/site-packages` (added to the launcher `sys.path`, with
  `sys.dont_write_bytecode = True` so the immutable tree is never written); C#
  inspects the `dotnet publish --self-contained` set (entry, hostfxr, adapters,
  `Microsoft.Data.SqlClient.dll`, Windows SNI).
- **`provision` is resolver (0).** All three CLIs add
  `provision [--install-root DIR] [--reference-name NAME] [--replace]
  [--store-locator LOC] [--maximum-secret-bytes N]`: the secret is read from
  stdin and never from the environment; an existing entry is refused with
  `CREDENTIAL_ALREADY_PROVISIONED` unless `--replace`; an unavailable
  realization or a target OS other than the host fails closed `VAULT_SEALED`.
  The value is stored through the host realization in the same
  `sda-secret-vault.v1` body the boot's connect boundary applies. Downstream
  provider credentials still go through the declared `store-credential`
  capability.
- Observed on this host (`win-x64`): the three installers installed and
  `VERIFIED`; each provision re-wrote the real `DB_CONNECTION_STRING` through
  its native Windows realization; each installed entry (and the other two)
  completed `say-hello-world` with the recorded observed path digest
  `sha256:20864ba2…`. Receipts:
  `sfx-embody/evidence/vault-20260916/kernel-install/receipt.k7.json` (ignored
  tree) with `provision.*` and per-reader `invoke.*` stdout captures. macOS and
  Linux execution remains owed; the macOS commands are listed in the receipt's
  `notClaimed`.
- The shipped Node boot-credential conformance
  (`boot-credential.conformance.test.mjs`) now resolves its provider module
  from its own module path, not the process working directory; it passes when
  invoked from an unrelated directory.

### 4.8 The turnkey acceptance command (`accept`)

All three installer CLIs add

```
<installer> accept [--install-root DIR] [--manifest FILE] [--timeout MS]
```

It verifies the admitted install, derives the entry's declared delivery
command from the manifest (`entryInterpreter`/`entryArgs`, `{installRoot}`
resolved) and runs the three recorded acceptance invocations through the
declared `sfx-command-delivery.v1` carrier with every credential environment
name (`DB_CONNECTION_STRING`, `RAPID_API_KEY`, `LOC_OPENAI_API_KEY`,
`LOC_GEMINI_API_KEY`, `sidefx-connection-string`) absent, case-insensitively:

| invocation | compared reading |
|---|---|
| `capability invoke say-hello-world --input {}` | observed `sha256:20864ba2…`, canonical `sha256:8b859397…`, realized `sha256:f7655bd9…` |
| `capability invoke resolve-equity-market-price-evidence --display --input AVGO` | observed `sha256:c507678e…` and a live AVGO payload (`symbol`, `observedPrice > 0`, `marketState`) |
| `capability observe request-capability-from-objective --input "What is Broadcom's current market price?" --json` | observed `sha256:26c85c04…`, overlay and story present |

It writes a manifest-stamped `sfx-kernel-acceptance.v1` receipt
(`kernel-acceptance-receipt.json`, metadata-excluded from the artifact digest)
next to the install manifest and exits 0 only when all three matched. Any
mismatch, failed delivery, timeout, or unresolvable entry arguments
(`KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED` for a manifest with no entry args)
writes the `REJECTED` receipt and exits 4. The entry-args guard is what makes
the non-Windows Node seam fail closed: those manifests currently record
`entryArgs: null` (`kernel-install.mjs:381-382`), so Node acceptance there
refuses rather than spawning a bare interpreter.

Observed here (`win-x64`, 2026-09-18): the installed C# kernel passed all
three invocations with every credential name scrubbed from the child
environment (`RAPID_API_KEY`, `LOC_OPENAI_API_KEY`, `LOC_GEMINI_API_KEY` and
`sidefx-connection-string` were present in the parent and absent in the
children); the live equity payload read `observedPrice 357.61 / marketState
POST`. Receipt:
`sfx-embody/evidence/vault-20260916/cross-host/windows-csharp/windows-csharp.kernel-acceptance-receipt.json`
(ignored tree). The WSL `linux-x64` attempt installed all three kernels
natively and recorded every `provision` failing closed with `VAULT_SEALED`
because the Secret Service session bus is absent; the macOS runbook is
`sfx-embody/docs/cross-host-acceptance.md`.

---

## 5. Projection

### 5.1 The frozen M2 surface

`governance/projector-surface-freeze.policy.v1.json` fixes the consumer
projector surface while homing proceeds:

- subject `tools/src/consumer-projection/projection`, evaluator
  `artifacts/tools/dist/consumer-projection/proof/mechanical-sterility-evaluator.js`,
  baseline recorded `2026-09-17` at revision `0bff62b`: **9 files, 4,004
  mechanics**; `surfaceListIsClosed: true`; shrink-only.
- growth dispositions: `PROJECTOR_SURFACE_EXPANSION`,
  `PROJECTOR_MECHANIC_GROWTH`, `PROJECTOR_SURFACE_UNMEASURABLE`,
  `PROJECTION_TOOLING_DECLARED_AS_RESOLVER_BOUNDARY`.
- homing status `BLOCKED` on "an admitted versioned bootstrap compiler whose
  closed surface projects the central consumer projector, with reproducible
  self-hosting evidence (ADR-0013 §4)"; the sole admission
  (`governance/admitted-bootstrap-compiler.policy.v1.json`) is CLOSED,
  enumerates only `tools/src/execution-graph/**`, is not a resolver boundary,
  and ADR-0014 §5 forbids a second bootstrap.
- The nine files and counts: csharp emitters 1076/477/29, shared
  expression-emitter 257, shared mechanic-registry 131, node emitter 880,
  pattern-binder 330, python emitter 557, python expression-emitter 267.
  The freeze and sterility tests pass 9/9 locally
  (`tools/tests/consumer-projection/projector-surface-freeze.test.js`,
  `mechanical-sterility.test.js`).

### 5.2 Emitters and the projection command

The projector's hand-authored emitters are exactly the frozen surface:
`tools/src/consumer-projection/projection/expression-emitter.ts`,
`mechanic-registry.ts`, `pattern-binder.ts`, `node/capability-execution-emitter.ts`,
`python/capability-execution-emitter.ts`, `python/expression-emitter.ts`,
`csharp/capability-execution-emitter.ts`, `csharp/expression-emitter.ts`,
`csharp/mechanic-registry.ts`.

Projection is served once, by Node, from the kernel ground:

- `languages/typescript/src/kernel/bootstrap/project.mjs` validates the project
  request, stages the capability's declared documents read through the
  declared `capability-authority` read, then imports the admitted frozen
  artifact `artifacts/tools/dist/interfaces/consumer-projection/project.js`
  and calls `projectConsumerCapability` (`project.mjs:93-119`). It emits
  `projection-conformance.json` whose disposition comes from the mechanical
  sterility evaluator (`PURE_PROJECTION_CONFORMS` when zero violations).
- Declared targets are data: `project.mjs:18` fixes `ADMITTED_TARGETS` to
  `node`, `python`, `csharp`, and the ten codegen pattern types at `:19-20`.
  Each language declares its projection target in
  `languages/<language>/projection/language-target-registration.json`
  (`registrationType: language-target-registration.v1`, with `bindingRef`,
  `projectionProfileRef`, `toolchainProfileRef`, and digest-pinned
  provider refs); target discovery is
  `tools/src/projection/proof/projection-observation.ts:10`
  (`discoverProjectionTargets(process.cwd())`), and consumer workspaces
  declare `projectionTargets` facts
  (`tools/src/consumer-projection/model/consumer-workspace-facts.ts:24,33`).

### 5.3 What projected testimony must satisfy

`conformance/projected-testimony/verify-projected-testimony.mjs` executes one
process per target (`TARGETS = [node, python, csharp]`, line 39) on a declared
fixture and checks:

- timing fields `durationMilliseconds`, `startedAt`, `completedAt` exist and
  are valid on every cell/edge/pattern testimony record
  (`:12-14`, `:375-394`);
- `graphExecution.observedPathDigest` is present, non-null, and equal across
  targets for the identical declared-fixture execution (`:15-16`, `:356`,
  `:459-472`);
- `graphExecution.resolverTestimony` is present in every target and its count
  is shared (`:17`, `:354-355`, `:403`, `:463-466`);
- every observed `cellId` is a canonical cell id from the target's
  `consumer-execution-plan.<target>.v3.json` `canonicalGraph.cells`, and for an
  identical fixture the observed cell-id sets and per-cell occurrence counts
  are equal across targets (`:18-21`, `:357-373`, `:404-411`, `:433-458`).

The testimony record itself is schema-closed at
`kernel/schemas/cell-execution-testimony.schema.json`: required identity and
lineage fields (`cellId`, `cellAltitude`, `cellExecutionId`,
`rootExecutionId`, `parentCellExecutionId`, `occurrenceId`,
`inputContractId`, `inputDigest`, `executionAuthorityId`, `authorityDigest`,
`outcomeContractId`, `outcomeDigest`, `outcomeVariant`, `disposition`,
`selectedEdgeIds`, `logicalOrder`) plus optional
`semanticAddress` (`:47`), timing fields (`:44-46`), and
`providerEvidence` restricted to provider/physical altitudes (`:57-58`).

### 5.4 Cross-target parity assertions

`conformance/projected-performance/projected-performance.mjs` runs one
subprocess per run per target, computes whole-invocation median/p95 (process
startup included), and asserts: outcome variants shared across all three
targets; canonical `canonicalGraphDigest` shared; canonical cell sets shared
(`:488-530`). A differing `observedPathDigest` across targets is reported as
evidence, not failure, because testimony granularity differs per target
(`:524-525`). Per-cell durations are read from testimony only; absent timing
fields report `PER_CELL_TIMING_UNAVAILABLE` (`:13-14`).

Deterministic graph parity itself is declared: `conformance/suites/graph-scheduler.v1.json`
holds the cross-target-selection plan (`canonicalGraphDigest
sha256:c0851cb6324f493e2cb6241e07afd12a590dd738200228cfcfddfaefe2ec8c8a`) and its
observed path digest on five targets.

### 5.5 Disposition: the projector is not a per-language carrier

`docs/projection-lifecycle-carrier-disposition.md` records the decision: the
projection lifecycle is authoring/publish tooling, served once by the admitted
consumer projector through the Node kernel ground; a non-TypeScript kernel
neither reimplements nor delegates it.

| language | carrier `project` | form |
|---|---|---|
| node | offered | `entry.mjs:253-256` imports the admitted projector artifact natively |
| python | refused | `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:python` (`entry.py:395-396`) |
| csharp | refused | `PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER:csharp`; no projection request parsed (`KernelEntry.cs:195-198,380-382`; `KernelBootstrapEntryTests.cs:87-113`) |

An ADR-0013 §4 projector successor per language remains owed if projection is
ever required from a non-Node kernel — "never a C# reimplementation of the
frozen TS projector, and never a Node subprocess"
(`docs/projection-lifecycle-carrier-disposition.md:51-53`).

---

## 6. Conformance and evidence

### 6.1 Suites, commands, and what each guards

| suite | command | guards |
|---|---|---|
| Node kernel conformance | `npm --prefix languages/typescript test` (builds `tsc`, runs `dist/test/conformance/execution-vector.test.js`) | the five-step execution vector and exact-order-prefix closure per K013 |
| Python conformance | `python -m pytest languages/python/tests/conformance -q` | execution vector, bootstrap carrier, install contract, graph schedulers, effect ports, credential vault, adapters |
| C# conformance | `dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests` | the same corpus in C#, plus `KernelBootstrapEntryTests`, `KernelInstallContractTests`, `ProcessIsolationTests`, `SemanticExecutionGraph*`, `ProjectedConsumerPlatformTests` |
| execution-graph | `node conformance/execution-graph/run-mechanic-conformance.mjs <evaluator> [export]` | per-mechanic vectors; "no target's runtime is the specification, including the Node one" (runner header, lines 1-9) |
| consumer projection | `npm run test:consumer-projection` = `build:tools`, `observe-platform.js`, `node --test --test-concurrency=1 tools/tests/consumer-projection/` | sterility (`PROJECTED_EXECUTION_MECHANIC_VIOLATION`), platform parity, emitter equivalence, pattern binding, projector freeze, domain isolation |
| projected testimony | `node conformance/projected-testimony/verify-projected-testimony.mjs --expect-closed` | the four closure criteria of §5.3; exit 0 only when TESTIMONY CLOSED |
| projected performance | `node conformance/projected-performance/projected-performance.mjs [--runs N] [--targets ...]` | whole-invocation median/p95 and the cross-target stable acceptance of §5.4 |
| timing coherence | `node languages/typescript/src/kernel/bootstrap/timing-coherence.mjs` and `node --test languages/typescript/runtimes/node/timing-coherence.conformance.test.mjs` | per-window gap closure (elapsed minus completing cell duration), the invocation equation with every residual zero or named, and agreement with the declared `read-invocation-timing` reading |
| projected consumer circuit | `node --test examples/generic-capability/projected/node/capability.projected.test.mjs`; `PYTHONPATH=languages/python/src python examples/generic-capability/projected/python/consumer.generated.py --test`; `dotnet test … --filter FullyQualifiedName~AdapterConformanceTests` | the projected consumer runs its declared fixture to terminal with `PROJECTED_ONLY` origin (`tools/src/adapters/consumer-projection/node-consumer-platform-toolchains.ts:28-116`) |
| full reference gate | `npm run test:all`; language-resolution gate `npm run test:language-resolution` (CI `.github/workflows/conformance.yml:53-54`) | repository admission, deterministic tracked outputs (`git diff --exit-code`, line 56-57) |

### 6.2 Counts

Generated admission results in `artifacts/conformance/` (gitignored,
`.gitignore:64`), generated `2026-09-18T11:48Z`:

| language | admission | origin | behavioral | steps | assertions | closure fixtures |
|---|---|---|---|---|---|---|
| node | ADMITTED | PROJECTED (8 projected, 0 hand-written) | `tests 5, pass 5, fail 0` | 5 | 8 | 5 |
| csharp | ADMITTED | PROJECTED (8/0) | `Passed 5 / Failed 0` | 5 | 8 | 5 |
| go | ADMITTED | PROJECTED (8/0) | — | 5 | 8 | 5 |
| java | ADMITTED | PROJECTED (8/0) | `tests 8, pass 8, fail 0` | 5 | 8 | 5 |
| python | BLOCKED | PROJECTED (8/0) | not run | 5 | 8 | 5 |
| cpp | BLOCKED | PROJECTED (8/0) | not run | 5 | 8 | 5 |

`artifacts/conformance/cross-language.conformance-result.json`:
`equivalentCount 0` of `totalFixtures 5` because python and cpp report
`NOT_READY` in every row; `artifacts/conformance/workspace.conformance-result.json`
passes placement and kernel specification.

Local runs on this Windows host, 2026-09-18 (raw outputs):

| run | result |
|---|---|
| `npm --prefix languages/typescript test` | 5 tests, 5 pass, 0 fail |
| `python -m pytest languages/python/tests/conformance -q` | 190 passed, 1 failed in 15.37s |
| `dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests --nologo` | Failed 0, Passed 181, Skipped 0, Total 181 |
| `node conformance/execution-graph/run-mechanic-conformance.mjs languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs` | 157 vectors passed, 0 failed, 32/32 mechanics conformant |
| `node --test tools/tests/semantic-execution-graph.test.js` | 55 tests, 55 pass, 0 fail |
| `node --test --test-concurrency=1 tools/tests/consumer-projection/` | 122 tests, 114 pass, 8 skipped, 0 fail |
| `node --test tools/tests/consumer-projection/projector-surface-freeze.test.js mechanical-sterility.test.js` | 9 tests, 9 pass |
| `node --test languages/typescript/src/kernel/install/kernel-install.conformance.test.mjs` | 4 tests, 4 pass |
| `node --test languages/typescript/runtimes/node/timing-coherence.conformance.test.mjs` | 6 tests, 6 pass |
| `PYTHONPATH=languages/python/src python examples/generic-capability/projected/python/consumer.generated.py --test` | `disposition ADMITTED`, fixture PASS |
| `node --test examples/generic-capability/projected/node/capability.projected.test.mjs` | 0 pass, 1 fail: `CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH` expected `sha256:af5725c4...` observed `sha256:9c0c6cf9...` |

Two current-state notes on the local runs, each with exact cause or raw
failure:

- The Python failure is
  `languages/python/tests/conformance/test_load_memory_scenario.py::test_load_memory_scenario_requires_the_admitted_dependency_to_be_installed`
  (`DID NOT RAISE RuntimeError`). The test declares admitted dependency
  `jsonschema` with no version and expects
  `MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH` (`:83-90`); the checked-in code
  only raises when a requirement is pinned or the admission declares a version
  (`languages/python/src/scenario_kernel/adapters/load_memory_scenario.py`,
  the `_declared_dependencies`/version comparison). The test and the code
  disagree at HEAD.
- The Node circuit failure is a line-ending artifact, not semantic drift: the
  binding's recorded `executionPlanDigest sha256:af5725c4...` equals the SHA-256
  of the Git blob
  (`git cat-file blob HEAD:examples/generic-capability/projected/execution-plans/consumer-execution-plan.node.json`),
  while the runner hashes the working-tree bytes and this checkout has
  `core.autocrlf=true`, yielding `sha256:9c0c6cf9...`. An LF working tree
  reproduces the recorded digest; the Python circuit lane passes here unchanged.

Kernel-observation guarantees: K011 requires one
`scenario-execution-observation.v1` per canonical vector step through an
injected `ExecutionObserver`; K012 fixes shared lineage; K013 fixes exact-order
prefix closure. The C# and Python live parity tests assert
`authoritySource: DATABASE`, read-session `1/1/1/7`, and the shared digests on
both the direct argv and closed-envelope paths.

---

## 7. UID status in SDA

**Pointer**: the `tools/**` inventory, classification, findings, and ordered
migration units live in the sibling estate at
`sfx-embody/docs/sda-tools-uid-homing.md` (recorded 2026-09-17 from SDA
revision `0bff62b`; SDA was not modified by the ledger).

Summary of that ledger:

- Scope: 854 candidate executable files outside `languages/**` and
  `kernel/**`; 393 generated/projected seams excluded; **461 hand-authored
  files** inventoried, plus the 12-file estate boot set, for 473 total files
  (55,135 LOC, 20,396 mechanic counts) (§1.1, §3).
- Classification: **declared (1)** 275 files / 18,784 LOC / 5,870 mechanics;
  **resolver (0)** the 12-file boot set homed in the SDA Kernel / 1,401 LOC;
  **delete (eliminated by target-architecture Disposition)** 68 files / 6,121
  LOC / 2,490; **no-home defect (K029)** 23 files / 10,782 LOC / 4,791
  (projector, host, enterprise, database-artifact materialization); **no-home
  defect (K029)** 95 test/verification harness files / 18,047 LOC / 7,245
  (§3).
- Every inventoried file scores above zero today; 231 of the 275 declared files
  exceed the evaluator's per-file floor of 1. "This ledger does not excuse
  them, it homes them" (§1.3).

The freeze policy (section 5.1) is the SDA-side instrument for the projector's
nine `N-PROJ` files: 9 files / 4,004 mechanics at `0bff62b`, shrink-only, with
`homing.status: BLOCKED` until an admitted bootstrap compiler with reproducible
self-hosting evidence exists, and `soleAdmissionState: CLOSED`.

What remains grey, with the units that home it:

| open item | evidence code / finding | home unit |
|---|---|---|
| consumer projector core (9 files, 4,004 mechanics) | F1 / N-PROJ | **M2** — blocked; ADR-0014 closed the sole bootstrap admission and forbids a second |
| database-artifact materialization target (1 file, 259 LOC) | F2 / N-AUTH | **M1** — delete (no replacement; kernel interprets in process) |
| `ToolCapabilityHost` + provider loader (2 files) | F3 / N-HOST | **M3** — admit into the Node resolver boundary or replace with authority-backed execution |
| enterprise reference machinery (11 files) | F4 / N-UNBOUND | **M6** — delete or declare (K015/K025 authority absent) |
| sterility evaluator itself (147 lines, 106 mechanics) | F5 | **M7** — admit as resolver (0) or projected tooling; wire the repository-wide scan |
| 95 test/verification harness files (18,047 LOC) | F6 / T-HARNESS | **M7** — declared (1) data, admitted resolver (0) harness, or delete |
| scan coverage gap: evaluator omits `.go` and does not run repo-wide | F7 / G5, G2 | **M7** — add `.go`, wire the K029 repo-wide scan |
| binding manifests declare no resolver-boundary key | G1 | **M7** — `language-binding.schema.json` has `projectReferences` only (`:68-79`); the schema boundary key is owed |
| C++ binding points `kernel` at projected `generated/execution` | G10 | M7/CPP — resolver boundary undeclared by construction |
| materialization and native-body verification surfaces | E-MAT/E-VER/E-LEG, 68 files | **M4/M5** — delete; verification becomes declared readings/receipts |
| Node boot moved into the declared kernel path | M0 (landed) | done — `docs/m0-node-bootstrap-home.md`; Python and C# bootstraps now exist at the paths in §1.4 |

The ledger's closing rule is the architecture's: "Declare it or resolve it.
There is no third place for executable meaning to live" (§10, final line).

---

## 8. Build and run

### 8.1 Build and test

```powershell
# language-home install (each home owns its own runtime; the root declares none)
npm ci --prefix languages/typescript

# Node kernel build + kernel conformance
npm --prefix languages/typescript run build
npm --prefix languages/typescript test

# Python kernel (reference toolchain per .github/workflows/conformance.yml:47-51)
python -m venv languages/python/.venv
languages/python/.venv/Scripts/python -m pip install -e "languages/python[dev]"
languages/python/.venv/Scripts/python -m pytest languages/python/tests/conformance -q

# C# kernel + conformance
dotnet test languages/csharp/tests/ScenarioKernel.ConformanceTests

```

### 8.2 Publish and install a kernel

Each installer publishes into a digest-named immutable root and writes the
admission manifest, compatibility manifest, and receipt (section 4).

```powershell
# Node
node languages/typescript/src/kernel/install/kernel-install.mjs install `
  --rid win-x64 --output-dir "$env:LOCALAPPDATA\sfx\kernel" `
  --source-root C:\lab\repos\scenario-driven-architecture --kernel-language node

# Python (needs the package importable; set PYTHONPATH=languages/python/src or install -e)
python -m scenario_kernel.kernel.install.kernel_install install `
  --rid win-x64 --output-dir "$env:LOCALAPPDATA\sfx\kernel" `
  --source-root C:\lab\repos\scenario-driven-architecture --kernel-language python

# C# (dispatched by the entry; built or published binary)
dotnet run --project languages/csharp/src/ScenarioKernel/ScenarioKernel.csproj -- install `
  --rid win-x64 --output-dir "$env:LOCALAPPDATA\sfx\kernel" `
  --source-root C:\lab\repos\scenario-driven-architecture --kernel-language csharp

# Verify and switch (same verbs in all three)
<installer> verify --install-root "$env:LOCALAPPDATA\sfx\kernel\<artifact-digest-hex>"
<installer> switch --estate C:\lab\repos\sfx-embody `
  --install-root "$env:LOCALAPPDATA\sfx\kernel" --deliveries database-memory
```

`--allow-dirty` admits a working tree and records
`sourceState: working-tree`; `publishCommand` in the manifest is the exact
publish recipe that produced the root. The staged `kernel-host.json` is
`{ "configurationType": "sfx-database-memory-runtime.v1", "sdaRoot": "." }`
(`kernel-install.mjs:298-301`, `kernel_install.py:271-274`,
`KernelInstaller.cs:284-288`).

### 8.3 Run an invocation through an installed kernel

Every installed entry speaks the closed envelope. Direct argv also works, but
the closed envelope is the supported process-delivery form (it emits a closed
result envelope on stdout, failures included).

```json
{"deliveryType":"sfx-command-delivery.v1","operation":"invoke",
 "request":{"object":"capability","verb":"invoke","subject":"say-hello-world","input":{}}}
```

```powershell
# Node
node "<installRoot>/languages/typescript/src/kernel/bootstrap/entry.mjs" `
  --stdin-envelope --config kernel-host.json   # envelope on stdin

# Python
"<installRoot>/KernelEntry.py" --stdin-envelope --config kernel-host.json

# C# (installed)
"<installRoot>/KernelEntry.exe" --stdin-envelope --config kernel-host.json
```

Requirements: a vault entry for the kernel's named connection credential
(`DB_CONNECTION_STRING` by default,
`RuntimeConfiguration.cs:30`, `runtime_configuration.py:24`); the OS keystore
realization must release it (DPAPI observed on Windows; other hosts are
recorded `OWED`). The boot opens one pinned read session, reads the declared
authority, executes the declared graph natively, and returns the declared
outcome plus `evidence` (`authoritySource: DATABASE`, snapshot/projection/view
digests, read-session counters, process profile). With `SIDEFX_OBSERVE=1`, the
declared telemetry allowlist streams as `SFX_OBSERVATION <json>` on stderr.

Acceptance readings for the canonical fixture (`say-hello-world`) are the
shared digests of section 2; the agent-lane timing reading is produced by
`languages/typescript/src/kernel/bootstrap/timing-coherence.mjs` and the
installed C# run recorded in the sibling receipt (`observedPathDigest
sha256:26c85c04...`, 716 cell testimony entries, 180 streamed phase lines).
