# Request - `sda-fixture-case-graph-provider.v1` (three-language)

Date: 2026-10-18. Status: response to
`sfx-embody/docs/request-sda-provider-fixture-virtualization.md`; this document
names the missing cross-language mechanic. No code has landed for it.

Owners: SDA language maintainers (csharp is the live kernel and unblocks
acceptance; node and python complete parity).

Evidence: SDA source at `c5f204b`. The installed-mechanic identities cited below
are the mechanic registries and consumer platforms in this repository. No
database or estate change is made by this document.

## 0. Answers to the estate's questions

### Q1. Which installed provider profile, port or platform capability already supports runtime fixture-case selection at a provider-port boundary?

No installed provider profile or port is a general runtime fixture-case
selector in the live (csharp) kernel. The installed surface has four relevant
pieces, none of which is that mechanism:

1. **Fixture authority and execution semantics, all three languages.**
   `kernel/schemas/consumer-capability-fixtures.schema.json` declares
   `consumer-capability-fixtures.v1`: a fixture has `fixtureId`, `input`,
   `expected`, and optional `portOutcomes` / `graphOutcomes` /
   `graphOutcomeCatalog`. The consumer platforms execute a selected fixture by
   merging the application-level and fixture-level `portOutcomes` and serving a
   declared port response in place of the live provider:
   - csharp `languages/csharp/src/ScenarioKernel.Adapters/Consumer/AdmittedConsumerPlatform.cs`
     (`--test`, `--fixture=<id>`, `ExecuteFixtureAsync` at line 519, merged
     outcomes at line 527, carrier projection at `AuthorityPortHandler`);
   - node `languages/typescript/runtimes/node/admitted-consumer-platform.mjs`
     (`createDeferredInvocation#executeFixture` at line 481,
     `fixturePortOutput` at line 514);
   - python `languages/python/src/scenario_kernel/platform/consumer.py`
     (`_execute_fixture` at line 773, `_port_outcome_override` at line 394).
   This is a **consumer-host proof surface** in csharp and python (a CLI
   argument), not a registry port a capability can bind.
2. **The only installed provider-port that selects fixture cases at runtime** is
   `sda-governed-external-root-projected-application-execution-port.v1`. Its
   registry entry exists in the **node registry only**
   (`kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`,
   `composition: invoke-external-application-batch-v1`); the csharp and python
   registries do not contain it. A `prove-fixtures` operation names
   `fixtureIds` and the harness executes those declared cases
   (`languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:259-295`;
   conformance `governed-external-root-projected-application-execution-port.conformance.test.mjs`).
   It returns per-fixture **proof observations** (`fixtureId`, disposition,
   outcomeDigest, findingCodes), not the selected fixture's response as the
   invocation outcome.
3. **`sda-projected-capability-invocation-port.v2`** (csharp, node, python;
   csharp registry line 227) invokes a declared application. A fixture document
   embedded in `configuration.declaredApplication.fixturesDocument` is the
   application's proof suite, not a per-invocation selector; the invocation
   provider passes the runtime request to the application unchanged.
4. **`sda-fixture-contract-validator.v1`** is a contract validator. Its only
   graph-registry entry is the node `contractAdmissions` composition
   (`node-mechanic-registry.authority.v1.json:207`,
   `composition: identity-admit`); the csharp and python catalog entries name
   consumer-platform validators, not registry ports. It does not select or
   serve a fixture response.

Two adjacent facts matter to the answer:

- The declared-read provider passes the invocation input to SQL as `@input`
  (`languages/csharp/src/ScenarioKernel/bootstrap/DatabaseReadSession.cs:317`),
  so a declared statement could select a row per invocation. That is a
  general query behavior, not a fixture mechanism: it carries no fixture
  identity, no fixture authority digest, no contract-reference admission and no
  fixture testimony.
- `sda-governed-target-execution-observation-port.v1` selects command fixtures
  for target execution observation; it is not provider-port virtualization.

**Node-only is a parity gap, not a capability class.** The architecture's law is
semantic portability: the same declared capability must be realizable in every
obligation language through a native resolver/provider, and a language that
does not carry a mechanic is UNREGISTERED, never an allowed absence
(`docs/transistor-model.md` corollaries 1-2 and the resolver-floor table;
`docs/deterministic-execution-observability.md`: the same semantic contracts
drive equivalent behavior across languages;
`docs/enterprise-capability-operating-system-reference-architecture.md`:
semantic portability does not mean physical uniformity). The catalog's
`projectionTarget` entries are supplier registrations, not permission for a
capability to exist in one language.

The external-root port is generic by nature (projected-application execution,
fixture outcomes, nested lineage) and is registered only in node; in csharp and
python it is an unregistered parity gap. The live csharp kernel cannot achieve
what node can. This request does not build on it; the csharp-first route for
the fixture-case capability is below. The broader external-root capability has
its own C#-first parity request:
`docs/request-external-root-projected-application-parity.md`.

The catalog's false node-only targets (for example
`sda-projected-capability-invocation-port.v2` and
`sda-semantic-execution-graph-compilation-port.v1`) are corrected. The
capability-level ledger now exists at `docs/capability-parity-ledger.md`,
generated by `tools/scripts/capability-parity-ledger.mjs` and gated by
`languages/typescript/test/conformance/capability-parity.conformance.test.mjs`;
the external-root port is recorded there as `PARITY_OWED`.

### Q2. Can that mechanism accept a declared provider binding, fixture case id, input/output contract references and runtime request, verify those references against the admitted circuit, return the fixture response under its output contract, and emit independently usable testimony?

No single installed mechanism accepts all of those members.

- The node external-root port accepts a declared binding reference and digest,
  a fixture scope (`fixtureIds`), and - on a separate `invoke` operation - a
  runtime request. It verifies the binding and capability-authority digests
  against the binding document, not against the estate's admitted circuit. It
  does not accept input/output contract references, and it returns proof
  observations rather than a fixture response under the output contract. Its
  kernel testimony is the outer port invocation plus the returned observation;
  the fixture authority digest and selected case identity are not in the kernel
  fact.
- The declared-read path returns a declared response for the runtime input, but
  it has no fixture case identity, no contract-reference admission and no
  fixture testimony.
- The consumer-platform fixture executor has the right response semantics
  (including `byCarrierType` and `status: FAILURE`), but only as a proof run,
  not as a bound port.

The composition the question describes is the gap this request fills.

### Q3. If it exists, provide the exact identities, contracts, configuration, required grants and a minimal live example.

It does not exist. Q4 names it.

### Q4. If it does not exist, name the precise cross-language mechanic.

**`sda-fixture-case-graph-provider.v1`** - a graph overlay provider profile,
registered in csharp, node and python, that serves a selected fixture case's
declared port outcome at the port boundary. Sections 2-9 define its identity,
configuration, behavior, testimony, per-language implementation, conformance
evidence and estate composition.

### Q5. How can an estate-side capability select a fixture case per invocation without rebinding the port?

Bind the port once to the fixture-case profile through one declared overlay
rule (`model.declare_port_overlay_rule`). The case id travels **in the
invocation**, at the profile's declared selector path (or as a fixed case id for
a single-case binding). No per-case port version, statement or overlay change is
needed.

The fixture invocation is distinguishable from a live provider invocation by
`providerProfileId` in `cell-execution-testimony.v1` (the profile id is the
virtualization identity; this request requires `providerProfileDigest` beside it
in all three schedulers) and by the fixture `providerEvidence` members defined
in section 5 (case id, authority digest, virtualized port id, binding digest).
A live provider cell has its own profile id and none of those members.

### Q6. What testimony does the kernel emit for the fixture invocation, and why is a live OV3 nested equity run absent from `model.execution_fact`? Is this a kernel telemetry gap, an ingestion gap or a deliberate boundary?

**Testimony.** Every invocation already emits `cell-execution-testimony.v1`
(kind `testimony`), `edge-execution-testimony.v1`, graph capture (kind
`activity`), and ingress admission; at outcome resolution it emits
`execution-outcome-returned.v1` (kind `return`) where the declared outcome was
captured. The cell testimony carries `providerProfileId`, input/outcome
contract ids and digests, disposition and provider evidence. The fixture-case
profile adds the four `providerEvidence` members in section 5. It emits no
request or response payload, only digests.

The existing consumer-platform fixture execution is not a kernel port
invocation: the substitution happens inside the projected application, so the
kernel records the outer application port with the application's profile, and
the selected `fixtureId` appears only in the returned proof observation. That
is the fixture-provenance gap, not an absence of kernel testimony.

**The OV3 run.** The estate fact store is fed by the platform capture at the
platform's hosted Run API admission, not by the SDA Run API host. The platform
documents the boundary explicitly: the source covers user runs admitted through
the platform and "other direct kernel/API ingress is outside this source"
(`sfx-platform/docs/estate-live-capture.md`). The SDA Run API retains runs in
memory and prunes them (`services/sda-api/src/supervisor.ts`,
`RunSupervisor.runs` / `pruneRuns`). A run retained in the API run store but
absent from `model.execution_fact` is therefore **direct SDA Run API ingress, a
deliberate capture boundary**, not a kernel telemetry gap. It would be an
**ingestion gap** only if the run was admitted through the platform's hosted
admission while capture was active; then the capture journal, cursor and
writer receipts for that run are the evidence to check. The kernel-side return
fact is also revision-bound: a run on a kernel before `d003716` has no
`execution-outcome-returned.v1`, and the platform records it as
outcome-unconfirmed rather than inventing one.

## 1. Finding

The estate's `model.simulate_port_with_fixture` binds a specific fixture by
rewriting the port configuration with a deterministic statement and
`fixtureId`/`resultPath`. Selecting another case requires another bind. The
installed kernel has the fixture corpus shape and the response projection
semantics in all three consumer platforms, and has a node-only proof port that
executes a declared fixture suite, but it has no deployed port profile that:

- selects a case per invocation from a declared fixture authority;
- accepts the virtualized binding identity and input/output contract references;
- serves the case's declared port outcome under the port's outcome contract;
- emits fixture provenance as kernel testimony;
- is available in the live csharp kernel.

## 2. Declared identity to register

| Member | Value |
| --- | --- |
| Provider profile | `sda-fixture-case-graph-provider.v1` |
| Kind | graph overlay provider profile (`effectClassification: "effect"`) |
| Projection targets | csharp (live kernel), node, python |
| Fixture authority | `consumer-capability-fixtures.v1` (existing schema) |
| C# module | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphFixtureCaseProvider.cs`; export `CreateFixtureCaseProvider` |
| Node module | `languages/typescript/runtimes/node/semantic-execution-graph-fixture-case-provider.mjs`; export `createFixtureCaseProvider` |
| Python module | `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_fixture_case_provider.py`; export `create_fixture_case_provider` |
| Registry | `schedulerProviders` in each language registry, `factory: true` |

The profile is not a new platform capability id. The virtualized port keeps its
admitted `platformCapabilityId`; the overlay rule selects the profile per port.

## 3. Configuration

The configuration is declared data in the port binding (or in the overlay rule's
port configuration). It carries no estate identity in provider code.

```json
{
  "configurationType": "sda-fixture-case-provider-configuration.v1",
  "fixtureAuthority": { "fixtureType": "consumer-capability-fixtures.v1", "fixtures": [] },
  "fixtureAuthorityRef": { "ref": "estate-relative/document.json", "digest": "sha256:..." },
  "fixtureAuthorityDigest": "sha256:...",
  "selector": { "path": "fixtureCaseId" },
  "fixedFixtureCaseId": "case-id",
  "request": { "path": "request" },
  "virtualizedBinding": {
    "portId": "declared-port-id",
    "platformCapabilityId": "sda-...v1",
    "providerProfileId": "sda-...v1",
    "implementationRef": "...",
    "bindingDigest": "sha256:..."
  },
  "contracts": {
    "input": { "contractId": "...", "schema": {} },
    "output": { "contractId": "...", "schema": {} }
  },
  "requestMatch": "require-declared-input"
}
```

The example shows the alternative pairs side by side; exactly one member of
each pair is declared. `requestMatch` defaults to `require-declared-input`.

Rules:

- Exactly one of `fixtureAuthority` and `fixtureAuthorityRef` is required; a ref
  is resolved through the host's existing declared-application resolution seam
  and its digest must equal `fixtureAuthorityDigest` and the ref's digest.
- Exactly one of `selector` and `fixedFixtureCaseId` is required. The selector
  path must resolve to a non-empty string in the port input.
- `request.path` is required and must resolve in the port input. It names the
  carrier handed to the virtualized provider.
- `virtualizedBinding` is required. The provider checks that the selected
  fixture's effective port outcome is keyed by `virtualizedBinding.portId`, and
  that the canonical digest of the `virtualizedBinding` object without its
  `bindingDigest` member equals `virtualizedBinding.bindingDigest` (the estate
  computes it when declaring the configuration). The kernel independently
  resolves the profile id and provider-definition digest from the admitted
  overlay rule; the provider does not read the database and cannot verify
  estate rows.
- `contracts.input` and `contracts.output` carry the contract id and either an
  inline schema or a ref+digest. They must be admitted with the same schema
  admission the language already uses; a missing admission seam is a refusal,
  never a skip. The scheduler separately admits the cell input and outcome
  against the compiled circuit's contract ids, so the provider's admission is a
  second, declared gate over the same documents.

## 4. Behavior

1. Resolve the fixture authority and verify its digest.
2. Select the case by `fixedFixtureCaseId` or the value at `selector.path`;
   an absent/empty selector refuses `FIXTURE_CASE_REQUIRED`.
3. Find the case by `fixtureId`. Duplicate ids refuse
   `FIXTURE_CASE_DUPLICATE`; an unknown id refuses `FIXTURE_CASE_UNKNOWN`.
4. Resolve the runtime request at `request.path`; absent refuses
   `FIXTURE_REQUEST_MISSING`.
5. Admit the request under `contracts.input`; refusal is
   `FIXTURE_INPUT_CONTRACT_REFUSED`. With
   `requestMatch: "require-declared-input"`, the canonical digest of the
   request must equal the canonical digest of the case's declared `input`;
   divergence refuses `FIXTURE_CASE_INPUT_MISMATCH`. With
   `select-by-case-id-only`, the request is admitted but not compared.
6. Build the effective port outcome: the authority-level `portOutcomes`
   overridden by the case-level `portOutcomes`, keyed by
   `virtualizedBinding.portId`. Missing refuses
   `FIXTURE_PORT_OUTCOME_MISSING`.
7. Project the outcome with the consumer platforms' declared semantics:
   `byCarrierType[request.carrierType]` selects a branch when present; a
   `status: "FAILURE"` declaration raises its declared `error.code` (or
   `FIXTURE_PORT_FAILURE`); an `output` member is served; a bare object is
   served; anything else refuses `FIXTURE_PORT_OUTCOME_INVALID`.
8. Admit the served value under `contracts.output`; refusal is
   `FIXTURE_OUTPUT_CONTRACT_REFUSED`.
9. Emit the testimony in section 5 and return the served value as the port
   outcome. No live provider is called; conformance wires a sentinel live
   provider that throws if reached.

Declared refusals:

`FIXTURE_AUTHORITY_UNRESOLVED`, `FIXTURE_AUTHORITY_DIGEST_MISMATCH`,
`FIXTURE_CASE_REQUIRED`, `FIXTURE_CASE_UNKNOWN`, `FIXTURE_CASE_DUPLICATE`,
`FIXTURE_REQUEST_MISSING`, `FIXTURE_CASE_INPUT_MISMATCH`,
`FIXTURE_INPUT_CONTRACT_REFUSED`, `FIXTURE_PORT_OUTCOME_MISSING`,
`FIXTURE_PORT_OUTCOME_INVALID`, `FIXTURE_PORT_FAILURE`,
`FIXTURE_OUTPUT_CONTRACT_REFUSED`,
`FIXTURE_CONTRACT_ADMISSION_UNAVAILABLE`,
`FIXTURE_VIRTUALIZED_BINDING_MISSING`,
`FIXTURE_VIRTUALIZED_BINDING_INVALID`.

## 5. Testimony

The kernel emits the standard `cell-execution-testimony.v1` for the port cell,
with `providerProfileId = sda-fixture-case-graph-provider.v1` and the cell's
input/outcome contract ids, digests and disposition. The profile returns four
provider-evidence members in its outcome value so the scheduler lifts them into
`providerEvidence` exactly as it does for the HTTP provider:

| Member | Meaning |
| --- | --- |
| `fixtureCaseId` | the selected case |
| `fixtureAuthorityDigest` | the admitted fixture authority bytes |
| `virtualizedPortId` | the port whose outcome was served |
| `virtualizedBindingDigest` | the declared virtualized binding identity |

No request or response payload is emitted; the cell testimony already carries
input/outcome digests.

Authority changes required:

- `kernel/schemas/cell-execution-testimony.schema.json`: add the four members
  to the closed `providerEvidence` properties in each language's scheduler
  (`ProviderEvidenceFields` in csharp, `providerEvidenceFor` in node,
  `_provider_evidence` in python).
- All three schedulers stamp `providerProfileDigest` beside
  `providerProfileId` from the resolved overlay binding (node already does;
  csharp and python carry the profile id only today).
- `conformance/corpus/runtime-facts/execution-fact-kinds.v1.json`: no new
  record type is needed; `cell-execution-testimony.v1` is already mapped to
  kind `testimony`.
- Estate allowlist: the installed observation authority's `providerEvidence`
  list must admit the four names (its current list admits `reachedStage`,
  `exchangeCount`, `transportDisposition`, `redactionVerified`, `httpStatus`);
  its top-level `observationFields` already admit `providerProfileId`,
  `outcomeContractId`, `disposition`, `observedAt` and `kind`. Until that
  migration lands, the members are filtered and the fixture provenance is a
  known gap, not silence.

## 6. Per-language implementation

| Language | Module | Export | Scheduler evidence seam |
| --- | --- | --- | --- |
| csharp | `languages/csharp/src/ScenarioKernel.Adapters/Graph/SemanticExecutionGraphFixtureCaseProvider.cs` | `CreateFixtureCaseProvider` | `AttachProviderEvidence` / `ProviderEvidenceFields` in `SemanticExecutionGraphScheduler.cs` |
| node | `languages/typescript/runtimes/node/semantic-execution-graph-fixture-case-provider.mjs` | `createFixtureCaseProvider` | `providerEvidenceFor` in `runtimes/node/semantic-execution-graph/scheduler.js` |
| python | `languages/python/src/scenario_kernel/adapters/semantic_execution_graph_fixture_case_provider.py` | `create_fixture_case_provider` | `_provider_evidence` in `scenario_kernel/platform/execution_graph.py` |

All three implement the same steps, the same refusal codes and the same
testimony members. The fixture response projection must match the consumer
platforms' `fixturePortOutput` / `_port_outcome_override` behavior exactly; the
shared corpus is the specification.

## 7. Registry entries

One `schedulerProviders` entry per language, `effectClassification: "effect"`,
`factory: true`:

```json
{
  "providerProfileId": "sda-fixture-case-graph-provider.v1",
  "effectClassification": "effect",
  "providerModule": "Graph/SemanticExecutionGraphFixtureCaseProvider.cs",
  "providerExport": "CreateFixtureCaseProvider",
  "factory": true
}
```

Node uses `providerModule: "semantic-execution-graph-fixture-case-provider.mjs"`
and python uses
`providerModule: "adapters/semantic_execution_graph_fixture_case_provider.py"`.
No `eventPorts` entry and no platform-capability catalog entry are added: the
profile is selected by the overlay, not by `platformCapabilityId`.

## 8. Estate-side composition (not part of the SDA code change)

1. Declare the provider identity in `sfx-embody` as a migration pair:
   `model.provider` + `semantic_object` + `provider_definition` (profile
   `sda-platform-capability-catalog.v1`) with the three target
   implementationRef/conformanceRef entries, then
   `model.provider_capability_implementation` with role `PLATFORM`, mirroring
   the `sda-declared-read-graph-provider.v1` precedent
   (`sql/migrations/declare-database-query-runner-provider.commit.sql`).
2. For each port to virtualize, call `model.declare_port_overlay_rule` with the
   profile id, the provider-definition digest and the implementationRef. The
   port's `platformCapabilityId` is unchanged.
3. Replace the port configuration (declared writer) with the fixture-case
   configuration. The fixture authority document is materialized from the
   existing `model.fixture*` corpus by a declared writer/projection; it is not
   hand-edited into the port body. If no installed writer can express the
   authority projection, that writer is the next unit of work and is recorded,
   not bypassed.
4. Add the four provider-evidence names to the estate observation allowlist as
   a preflight/commit migration pair, with read-back proving the admitted list
   and an invocation showing the members in `model.execution_fact`.
5. Acceptance: one port and one overlay rule serve two declared cases by two
   invocations with different case ids; the port version is unchanged between
   invocations; both facts carry the four members; the live provider is never
   called; a live (non-fixture) circuit remains untouched.

## 9. Conformance evidence and exit criteria

- [ ] csharp, node and python providers implement section 4 and are registered.
- [ ] Shared corpus `conformance/corpus/provider-fixtures/` covers: selection by
      case id, fixed case, two cases on one binding, `byCarrierType`, failure
      outcome, unknown/duplicate case, authority digest mismatch, binding
      digest mismatch, request mismatch, input/output contract refusal, missing
      port outcome, and the sentinel live provider never being called.
- [ ] `cell-execution-testimony.schema.json` admits the four provider-evidence
      members and all three schedulers lift them; vectors assert the exact
      `providerEvidence` object and `providerProfileDigest`.
- [ ] The estate allowlist migration admits the four members; an installed
      invocation emits them on the lane and the platform capture ingests them.
- [ ] The estate declares the provider identity and overlay rule, and the
      acceptance in section 8.5 passes on the installed kernel.
- [ ] Full suites green per language; csharp is the acceptance gate.

## 10. Non-goals

- No database read, write or grant in the provider; the fixture authority is
  declared data (inline or digest-resolved).
- No live-provider fallback when a fixture case is selected; no fixture
  fallback when the case is unknown.
- No new platform capability id, scenario identity or estate identity in
  runtime code.
- No change to the node-only
  `sda-governed-external-root-projected-application-execution-port.v1`; it
  remains the declared proof executor.
- No claim that the existing consumer-platform fixture executor is a bound
  port; it is a proof surface.
