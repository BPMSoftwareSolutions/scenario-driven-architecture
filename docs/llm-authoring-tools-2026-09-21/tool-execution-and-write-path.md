# Tool execution and write path: how an LLM tool call becomes database state

Research performed 2026-09-21 (read-only; no edits, no commits to either repo).
Repos read: `C:\lab\repos\sfx-embody` (cited `E:`) at HEAD `7b31091`; and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`) at HEAD `61d5f41`.
Every factual claim cites `file:line`; inference is marked **[INFERENCE]**. Worktree
files that exist but are not in a commit are marked **[WORKTREE]** and their status
is stated (`??` untracked / `M` modified). The prior research this builds on is
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md`
(cited `CAP:`).

Scope: the declared mechanism that executes a model tool call, the envelope that
carries it, the registry that admits tools, the per-class write path, the
authority separation that keeps the model out of write authority, the
observation/receipt surface, and the database/declaration phases to a working
tool loop.

Worktree state at read time (relevant to what is already built):

- `E:sql/migrations/declare-capability-candidate-filing.sql` **[WORKTREE, `??`]** —
  the non-executable `capability-candidate` filing kind, its admission read and
  installer, plus new `changeContracts`.
- `E:sql/migrations/declare-capability-candidate-filing.commit.sql` **[WORKTREE, `??`]** —
  same file with `COMMIT TRANSACTION;` instead of `ROLLBACK` (verified tail).
- `E:sql/migrations/extend-observation-failure-testimony.sql` / `.commit.sql`
  **[WORKTREE, `??`]** — failure testimony plus first-class `modelResponse` emission.
- `E:examples/capability-candidate.bundle.json` **[WORKTREE, `??`]** — example bundle.
- `SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json`,
  `capability-candidate-receipt.v1.schema.json`, `alignment-evaluation.v1.schema.json`
  **[WORKTREE, `??`]** — the contracts CAP §C proposed.
- `SDA:languages/csharp/**` model-response/observation-failure changes **[WORKTREE, `M`]**
  and `SDA:languages/csharp/tests/.../ObservationFailureAndModelResponseTests.cs`
  **[WORKTREE, `??`]**.

Whether a live database has committed the `.commit.sql` variants is an estate
state question not answerable from repository files; this document treats them as
declared-in-worktree and makes the live proof a phase exit criterion.

---

## 1. Tool invocation transport

### 1.1 The declared mechanism that already executes a model output

The live model lane is a capability, `request-capability-from-objective`
(`E:sql/migrations/declare-agent-capability.sql:3-8`; `E:docs/agent-lane.md:3-11`).
Its decision chain is declared rows, not boot code:

1. `analysis.capability_relevance(@objective)` — a declared read computing the
   visible capability set from a declared `CAPABILITY_KEYWORD` index
   (`E:sql/migrations/declare-agent-relevance-filter.sql:57-134`), bound through
   the declared-read port (`:269-273`).
2. `build-agent-model-request` — an authority transformation producing
   `governed-model-invocation-request.v1` with structured-generation schema
   `{capability, input}` (`E:sql/migrations/declare-agent-capability.sql:56-90`;
   relevance variant `:150-187`).
3. `obtain-governed-model-response` — a composed child reaching the admitted
   `sda-generic-llm-connector-port.v1` (Gemini; live proof
   `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`).
4. `resolve-proposed-capability` — a declared read that extracts
   `normalizedResponse.structuredValue` and checks
   `analysis.v_selected_semantic_definition` for a selected `CAPABILITY`
   (`E:sql/migrations/declare-agent-capability.sql:166`; relevance filter
   `:260-268`).
5. `decide-agent-route` — an authority transformation emitting `agent-route.v1`
   `{route: ADMITTED|REFUSED, proposal, executionRequest, ...}`
   (`E:sql/migrations/declare-agent-capability.sql:91-99`; relevance filter
   `:191-200`).
6. Declared routing selects the child:
   `ADMITTED → execute-admitted-proposal`, `REFUSED → refuse-proposed-capability`
   (`E:sql/migrations/declare-agent-capability.sql:212`).
   `execute-admitted-proposal` is a declared scenario whose fixed authority
   operations are `shape-equity-execution-request` (transformation) then
   `invoke-scenario resolve-equity-market-price-evidence`
   (`E:sql/migrations/declare-agent-capability.sql:170-172,332-335`).

So, by tool class, the executing mechanism is one of the already-admitted four:

| Mechanism | Executor | Evidence |
| --- | --- | --- |
| capability invocation through `execute-admitted-proposal` | declared scenario tree + graph compiler + providers | `E:sql/migrations/declare-agent-capability.sql:170-172,332-335`; `SDA:languages/typescript/src/kernel/bootstrap/entry.mjs:302-358` |
| declared read | declared-read provider: `configuration.statement` + `resultColumn`, executed by the host query runner under the reader boundary | `SDA:languages/typescript/runtimes/node/semantic-execution-graph-declared-read-provider.mjs:6-22`; bindings at `E:sql/migrations/declare-agent-capability.sql:166` |
| authority transformation | transformation provider evaluates the declared expression (`invocation: "transformation"`) | `SDA:languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:369-374`; `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:93-104` |
| provider add lifecycle | resolver-0 six stages `author → prepare → dry-run → preflight → install → verify` | `SDA:languages/typescript/src/kernel/install/provider-add.mjs:23-52,197-314` |

Which mechanism a given tool call reaches is decided by declared authority, not by
the model: today the route transformation admits exactly one capability id by
literal equality (`E:sql/migrations/declare-agent-capability.sql:93-95`; a
standing guard asserts byte identity,
`E:sql/migrations/declare-agent-relevance-guard.sql:48,60-62`). Generalizing that
literal into a registry lookup (§2) is the only change needed for multiple tools.

### 1.2 Minimal tool-call envelope

The model-facing transport does not exist as a contract today; the proposal is
`{capability, input}` inside `normalizedResponse.structuredValue`
(`E:sql/migrations/declare-agent-capability.sql:57`). The minimal envelope below
adds only the identity members that already exist on the model evidence carriers.

`governed-model-invocation-request.v1` carries `{carrierType, requestId,
requestHash, modelRequest, requestLineage}`
(`SDA:languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs:17-23`);
`governed-model-response-evidence.v1` carries `{carrierType, requestId,
disposition, resolvedProvider, resolvedModel, attemptCount, timing, requestHash,
responseHash, normalizedResponse, acceptanceClaimed, effectLineage}`
(`SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:71-92`;
conformance `:63-80`; declared observation shape
`E:sql/migrations/extend-observation-failure-testimony.sql:55-57`). The
attempt-id convention `<capabilityId>.<attemptId>` is already proposed for
candidates (`SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json:20-25`).

**Tool-call envelope `governed-tool-call.v1`** (one model proposal shaped by a
declared read; no executable member):

```json
{
  "contractId": "governed-tool-call.v1",
  "toolId": "<capabilityId or registered toolId resolved in the tool registry>",
  "input": { "contractId": "<the tool's declared input contract>", "payload": { "…": "model values only" } },
  "conversation": {
    "requestId": "<governed-model-invocation-request.requestId>",
    "requestHash": "sha256:<request hash from the evidence carrier>",
    "responseHash": "sha256:<response hash from the evidence carrier>",
    "attemptNumber": 1,
    "toolCallIndex": 0,
    "effectLineage": ["agent-objective", "obtain-governed-model-response", "visibility:{…}"]
  }
}
```

- `toolId` is a capability id because capabilities are the declared execution
  surface (`E:sql/migrations/declare-agent-capability.sql:39-40,166`); a registry
  entry is an annotation over a selected capability, not a new executable.
- `input` is a contract-identified document; the model supplies values, never SQL,
  procedure names, change ids or privileges.
- `conversation` is the existing invocation/evidence identity; the lineage array is
  the existing `effectLineage` convention (relevance filter `:186`). Multi-turn is
  today a chain of separate governed invocations, so the lineage is the
  conversation ledger and `requestId` is the turn.
- A declared read (the generalized `resolve-proposed-capability`) produces this
  document; nothing executable is added.

**Tool-result envelope `governed-tool-result.v1`**:

```json
{
  "contractId": "governed-tool-result.v1",
  "toolId": "…",
  "callDigest": "sha256:<exact call bytes>",
  "disposition": "TERMINATED | HELD | REFUSED | FAILED",
  "outcome": { "contractId": "<the tool's outcome contract>", "payload": { "…": "…" } },
  "admission": { "readId": "<kind's admission read>", "disposition": "ADMITTED|HELD", "reason": "…" },
  "receipt": { "kind": "<result contract>", "declaredId": "…", "definitionDigest": "sha256:…" },
  "effectLineage": ["…", "<execution id>"]
}
```

- Disposition vocabulary is anchored on existing terms: `terminated`/`completed`
  are the accepted invocations (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:61`);
  `HELD` is the provider/change refusal that installs nothing
  (`SDA:languages/typescript/src/kernel/install/provider-add.mjs:211-215`);
  `REFUSED` is the agent-lane absence outcome
  (`E:sql/migrations/declare-agent-capability.sql:176`).
- `outcome` is the invoked capability's declared outcome document; `receipt` uses
  the receipt member shape already declared for candidates
  (`SDA:kernel/schemas/capability-candidate-receipt.v1.schema.json:115-141`).
- The result never carries `changeId`, `privileges`, `parameterName`,
  `authorityDigest`, `parametersDigest` or `modelId`. Those are produced only by
  `prepare` and consumed only by the lifecycle
  (`SDA:languages/typescript/src/kernel/install/provider-add.mjs:246-260`;
  `SDA:docs/declared-change-family-2026-09-19.md:41-45`).

Outer wire transport when a host or human drives the loop remains the closed
`sfx-command-delivery.v1` envelope `{deliveryType, operation, request}` with the
declared request fields (`SDA:languages/typescript/src/kernel/bootstrap/command-carrier.mjs:58,204-258`;
`SDA:languages/typescript/src/kernel/bootstrap/entry.mjs:269-279,430`), and its
closed result is `{disposition, outcome}` in envelope mode
(`SDA:…/entry.mjs:341-357,443-456`). The tool envelopes above are payload inside
that transport, not a second wire protocol.

**[INFERENCE]** The smallest implementation adds two kernel schemas and one
generalized declared read; it requires no new kernel code path.

---

## 2. Tool registry and admission

### 2.1 What declares a tool today (decomposed)

| Tool facet | Declared source today | Evidence |
| --- | --- | --- |
| tool id | `model.capability.capability_id` under `sidefx:capabilities`; visibility via `CAPABILITY_KEYWORD` / `analysis.capability_relevance` | `E:sql/migrations/declare-agent-relevance-filter.sql:57-134` |
| description | capability envelope `$.semantics.authority` (`name`, `userStory`, `experience`) | `E:sql/schema/authoring-procedures.sql:1722-1773`; `E:sql/migrations/declare-json-authoring-surface.sql:81-230` |
| input/output contracts | scenario input/outcome contracts declared by `declare_scenario`; typed CLI mapping `$.semantics.cli` | `E:sql/schema/declare-scenario.sql:68-251`; `E:sql/migrations/declare-agent-capability.sql:211` |
| effect classification | derived from the capability's selected execution authority operations and the platform-class of each port: transformation/declared-read = none; `sda-generic-llm-connector-port.v1` = model; `sda-governed-http-exchange-port.v1` / `sda-external-credential-reference-binding-port.v1` / `sda-credential-vault-port.v1` = effect | `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:93-104,305-318,412-425`; `SDA:languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:46-50,83-88`; `SDA:languages/typescript/runtimes/node/semantic-execution-graph-effect-provider.mjs:12-16` |
| admission kind | the declared change kind that may install the tool's outputs (none / `capability-candidate` / `provider-binding` / the content kinds) | `E:sql/migrations/declare-change-family-admission.sql:87,98`; `E:sql/migrations/declare-capability-candidate-filing.sql` **[WORKTREE]** |

### 2.2 Registry decision

**Reuse the declared capability as the tool; add one receipt-only `TOOL`
declaration and one declared read `list-tools`.** Do not build a parallel tool
stack: the execution, admission, contract and observation machinery for
capabilities already exists, and the MCP precedent already declares "tools are
declared, not granted" as a capability meaning
(`E:docs/implementation-plan-next-wave.md:16-24,63`).

Minimal declaration:

- `TOOL` semantic object (namespace `sidefx:tools`):
  `{toolId, capabilityId, description, class: read|derive|propose|install|content,
  inputContract, outputContract, effectClassification, admissionKind}`.
  `effectClassification` is derived from the selected authority's operations, not
  free text; `admissionKind` names the admitted change kind (or `none`).
- A declared read `list-tools` (declared-read port, `{statement, resultColumn}`)
  returns the registered tools with their contracts and classes. The model's
  visible set becomes this read; today it is the keyword filter
  (`E:sql/migrations/declare-agent-relevance-filter.sql:114-130`).
- Registration is **declared, not model-written**. v1 registers by trusted
  migration (the same lifecycle as authority changes,
  `E:sql/README.md:33-63`). When a registry change must itself be admitted,
  declare one `tool-registration` change kind following the change-family
  pattern: payload `tool-registration-change.v1`, one admission read, one
  installer granted only the `TOOL`-definition write, one verification. **The
  model tool loop is never granted `tool-registration`.** The model's only route
  to new tool *content* is the `capability-candidate` filing kind, which writes
  a receipt, not a registry entry.

The registry must NOT allow:

- a tool id that does not resolve to a selected `CAPABILITY` (no new executable
  identity through the registry; resolution precedent
  `E:sql/migrations/declare-agent-capability.sql:166`);
- a tool with a missing input or output contract;
- an unknown or free-text effect classification (it is derived from the declared
  authority, `SDA:compiler.js:46-50,83-88`);
- a tool whose declared class exceeds its ports (a `read` tool whose authority
  reaches an effect port, a model port or a procedure);
- duplicate or shadowing tool ids;
- model-authored registry entries, or any in-turn registration route;
- secret-shaped material (the provider-binding admission is the precedent, but
  its name-based denylist misses `x-rapidapi-key`; the registry must add the
  value-shape and `-key|-token|-secret` allowlist refusals,
  `SDA:docs/provider-extraction-flywheel-2026-09-20.md:223-317`);
- any tool whose graph reaches a procedure directly — only the declared-change
  envelope reaches procedures (§4).

---

## 3. Write-path matrix per tool class

Column sources: admitted kinds `E:sql/migrations/declare-change-family-admission.sql:87,98`;
executor `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:29-118,161-202`
and `data-access.mjs:110-121`; lifecycle modes `SDA:run-declared-change.mjs:9-31`;
proposed content kinds `CAP:274-326`; candidate kind `E:sql/migrations/declare-capability-candidate-filing.sql` **[WORKTREE]**.

| Class | Example tool | Execution mechanism | Admission kind | Installer (granted procedure) | Receipt | HELD semantics | Idempotence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| read / derive | visible-set read; resolve-proposed-capability; list-capabilities | declared read (`sda-embodiment-plan-port.v1` → declared-read provider) or authority transformation; no write | none | none (read session only) | declared read result + observation-lane cell shapes (`inputShape`/`outcomeShape`) | read failure throws `DECLARED_READ_AUTHORITY_NOT_COHERENT`; nothing to hold because nothing is written | inherently idempotent (pure) |
| propose | `capability-candidate` filing (bundle) | declared change via `run-declared-change` (`prepare`/`dry-run`/`preflight`/`install`) | `capability-candidate` (declared **[WORKTREE]**; `admit-capability-candidate` returns ADMITTED/HELD with findings) | `model.register_capability_candidate` — writes exactly one `AUTHORITY` receipt under `sidefx:candidates`; never capability/contract/scenario/port/transformation/provider rows | `capability-candidate-filed.v1` (exactly-one-row result) + `capability-candidate-receipt.v1` definition | admission read returns HELD with field-named findings; HELD throws before any guard/installer call (`data-access.mjs:111-118`) | byte-identical replay `already_installed`; revised bytes `CANDIDATE_REVISION_NOT_ADMITTED` (`E:…filing.sql:57-62`) |
| install | provider binding | `sfx provider add` six stages + declared change | `provider-binding` (admitted) | `model.install_provider_binding_change` | `provider-change-installed.v1` (`provider_change_installed\|already_installed` + provider/capability/route ids + `sha256:` endpoint digest) | author stage returns `PROVIDER_CHANGE_HELD` with findings and `installed:false` before any write (`SDA:provider-add.mjs:200-215`) | route's binding port already present in the current authority operations → `already_installed`, writes nothing (`E:sql/migrations/declare-provider-binding-change-install.sql:23,137-142`) |
| content | contracts / scenarios / capability / AST / execution authority / feature / fixtures | declared change; installer reuses the existing authoring procedure | proposed per-altitude kinds `contract-change`, `scenario-authoring`, `capability-authoring`, `transformation-change`, `execution-authority-change`, `feature-binding-change` (`CAP:274-297`) | granted existing procedure: `declare_contract`/`configure_contract`; `declare_scenario`+`add_example`; `declare_capability_document`; `put_semantic_definition`+`normalize_transformation_expression`; authority/port sections; `declare_capability_feature` (`CAP:251-297`) | per-kind result contract + AUTHORITY receipt (scenario precedent `E:sql/schema/install-scenario-change.sql:64-66`) | HELD admission writes nothing; guards are observed/restored only after admission (`declared-change.mjs:127-202`) | byte-identical replay `already_installed`; identity already owned / revision requires an accepted candidate receipt (`CAP:283-292`) |
| evaluate / decide | alignment evaluation; candidate decision | declared change; receipt-only installer | proposed `alignment-evaluation`, `candidate-decision` (`CAP:290-292`) | `model.put_semantic_definition 'ALIGNMENT_EVALUATION'` / `'CANDIDATE_DECISION'` — definitions only; no executable row | `alignment-evaluation.v1` definition (`SDA:kernel/schemas/alignment-evaluation.v1.schema.json` **[WORKTREE]**) + updated receipt decision | transitions are legal or HELD; the evaluation grants no write/install power (schema description) | byte-identical replay; decision transition rules per `CAP:292` |

Notes:

- The candidate filing kind's declared verification is a `capability-invocation`
  over the bundle's capability preflight paths
  (`E:sql/migrations/declare-capability-candidate-filing.sql`, `changeKinds`
  fragment **[WORKTREE]**). Consequence: preflight invokes the claimed capability,
  so the first bundle must name an existing capability (the example does:
  `E:examples/capability-candidate.bundle.json:3,10-27`). A brand-new capability
  is filed only after the executable content kinds exist, or with a verification
  recipe that admits a not-yet-installed capability. This is a design constraint,
  not a defect; record it before using filing as the first write.
- Fixtures ride the content row (`add_example`; scenario fixtures inside
  `install_scenario_change`) rather than a separate class
  (`E:sql/schema/authoring-procedures.sql:749-801`;
  `E:sql/schema/install-scenario-change.sql:46-63`).

---

## 4. Authority separation: the model never holds write authority

The guarantee is mechanical; each item names the code or declaration that
enforces it.

G1 — **Closed install selection.** The only caller-controlled install selection is
`{contractId: "declared-change.v1", changeKind, payload}`; the envelope schema
forbids any other key, and a request cannot supply SQL, privileges, a `changeId`
or parameters (`SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:29-37`;
`declared-change.mjs` `resolveKind` :34-62).

G2 — **Exactly-one grants.** Resolve requires exactly one matching kind, one
`ADMITTED` policy, matching payload contracts, one granted installer procedure and
parameter name, granted guard sets, and a valid verification recipe; unknown
contracts fail `DECLARED_CHANGE_CONTRACT_NOT_DECLARED`
(`declared-change.mjs:14-20,38-62,67-118`).

G3 — **Admission before write.** `admitChange` executes the kind's declared
observation read and requires exactly one recordset with exactly one row whose
`disposition` is `ADMITTED` and a non-empty `reason`; otherwise it throws
`DECLARED_CHANGE_ADMISSION_HELD:<kind>:<reason>` before any guard suspension or
installer call (`SDA:languages/typescript/src/kernel/bootstrap/data-access.mjs:110-119`).
`provider add` returns `PROVIDER_CHANGE_HELD` with `installed:false` and writes
nothing (`SDA:languages/typescript/src/kernel/install/provider-add.mjs:200-215`).

G4 — **Physical scope and guard integrity.** Execution asserts one serializable
transaction (`@@TRANCOUNT=1`, `XACT_STATE()=1`, SERIALIZABLE), observes each
declared guard, disables only declared identities, executes the named procedure
with the payload bound as a driver parameter, validates `returnValue===0` and the
declared result contract, then restores and re-observes every guard; any
divergence prevents commit (`declared-change.mjs:127-202`).

G5 — **The model contributes data only.** The structured-generation schema is
`{capability, input}` (`E:sql/migrations/declare-agent-capability.sql:57`); the
answer is evidence (`normalizedResponse.structuredValue`); a declared read and a
declared route decide; the executed child authority is a fixed `invoke-scenario`
row list no model input can alter
(`E:sql/migrations/declare-agent-capability.sql:166,332-335`). The live route
admits one literal capability and a guard asserts the route expression is
byte-identical (`E:sql/migrations/declare-agent-relevance-guard.sql:48,60-62`).

G6 — **Filing writes receipts only.** `model.register_capability_candidate`
inside its transaction writes exactly one `AUTHORITY` definition (the receipt);
the migration's own header states it never touches capability, contract, scenario,
port, transformation or provider rows
(`E:sql/migrations/declare-capability-candidate-filing.sql:7-11,40-76`).

G7 — **No model-authored measuring stick.** The outcome contract a provider
mapping is graded against is supplied, not inferred, and the model must not author
it (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:205-207`).

G8 — **Resolver-0 boundary.** `provider add` is dispatched before the capability
carrier and is not a declared capability
(`SDA:languages/typescript/src/kernel/bootstrap/entry.mjs:371-379`); a model turn
cannot invoke it as a tool. The declared proposal capability can only produce a
document; the lifecycle driver (operator/loop) runs the stages.

Where a tool would need to return write-capable data, and the constraint:

- **Propose-install tools** return a `provider-binding-change.v1` document. It is
  installable but is not authority: installation re-runs admission and grants, and
  the document carries only `credential.injectionRuleId`/`referenceName`, never a
  credential value (`E:sql/migrations/declare-provider-binding-change-install.sql:111-142`;
  `SDA:provider-extraction-flywheel-2026-09-20.md:290-303`). The installer's one
  parameter is the `document` contract; there is no SQL parameter.
- **Prepare pins** (`authorityDigest`, `parametersDigest`, `modelId`) are produced
  by `prepare` under the pinned authority and re-checked at every stage; drift
  requires re-preparation, so even if a tool result carried them the estate would
  revalidate (`SDA:provider-add.mjs:246-260`;
  `SDA:docs/declared-change-family-2026-09-19.md:41-45`).
- **Content sub-documents** are installable payloads. They carry no change id,
  privilege or pins; each kind's admission read re-validates at install time, and
  Phase 5 adds the ACCEPTED-decision-with-matching-`bundleDigest` gate before any
  executable kind installs (`CAP:574-586`). Result contracts are closed
  (`additionalProperties:false`, exactly one row), so a result cannot smuggle an
  install selection.
- **Residual gaps to close, named honestly:** the provider admission denylist is
  name-based and misses `x-rapidapi-key` and similar spellings
  (`SDA:provider-extraction-flywheel-2026-09-20.md:223-317`); lower-level
  `install` mode does not require a preflight receipt
  (`SDA:docs/declared-change-family-2026-09-19.md:93-100`); and the filing kind's
  verification presumes the claimed capability exists (§3 note). These are phase
  preconditions, not properties the current estate already has.

---

## 5. Metrics and receipts

### 5.1 Observation lane shapes

The observation channel is declared authority, not code: the allowlist is read
through `read-observation-telemetry-authority` and applied at the emission seam
(`SDA:languages/typescript/src/kernel/bootstrap/entry.mjs:328-340`;
`E:sql/migrations/declare-observation-telemetry-authority.sql`). Declared
members (`E:sql/migrations/extend-observation-failure-testimony.sql:53-58`
**[WORKTREE]**):

- `observationFields` include `failureCode`, `failureMessage`, cell/edge identity,
  scenario ids, `cellAltitude`, `logicalOrder`, `providerProfileId`, timings.
- `entryFields`: `status`, `text`, `note`, `admission`, `timing`.
- `objectFields.shapes`: `inputShape`/`outcomeShape`
  `[contractId,payload,payloadRef]`; `requestShape`/`responseShape` for provider
  exchanges; and `modelResponse`
  `[contractId,payload,payloadRef,providerProfileId,lineageId,effectLineage]`.
- Bounds: `payloadByteBound` 4096 (over-bound → `payloadRef` digest), `eventByteBudget`
  65536, `invocationByteBudget` 524288; a 20-member denied list
  (authorization, keys, tokens, credential material, environment).

The previously declared-but-unemitted `modelResponse` is now emitted as its own
event (worktree migration header `:7-9`; `SDA` C# worktree test
`ObservationFailureAndModelResponseTests.cs`), which is what makes the model's
answer and therefore the tool-call sequence observable as testimony rather than a
base64 body blob (`SDA:docs/observability-capability-coverage-2026-09-21/analysis.md:55`;
`run-findings.md:100`). Failure testimony (code + bounded message + cell identity)
closes the other lane gap (`analysis.md:53-54,71-73`).

### 5.2 Receipts

- Candidate: `capability-candidate-receipt.v1` under `sidefx:candidates`, exact
  `bundleDigest`, per-altitude admissions (with `admissionId`, `disposition`,
  `reason`), alignment, install chain, PENDING decision
  (`SDA:kernel/schemas/capability-candidate-receipt.v1.schema.json` **[WORKTREE]**;
  writer `E:sql/migrations/declare-capability-candidate-filing.sql:63-75`).
- Provider install: `provider-change-installed.v1` with `provider_id`,
  `capability_id`, `route_id` and the endpoint authority digest
  (`E:sql/migrations/declare-change-family-admission.sql:87` `changeContracts`;
  six-stage report `SDA:provider-add.mjs:197-314`).
- Scenario install: `scenario-change-installed.v1` plus the retained installed
  document as an `AUTHORITY` receipt keyed `<scenarioId>.change.v1`
  (`E:sql/schema/install-scenario-change.sql:18-28,64-66`).
- Verification: the two declared recipes (`capability-invocation`,
  `capability-fixtures`) executed at preflight and verify
  (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-53,55-78`;
  modes `run-declared-change.mjs:9-31`).
- Every lifecycle stage is reported with disposition, exit code, digests and
  request digest in the `provider add` report (`SDA:provider-add.mjs:197-314`).

### 5.3 Feeding the alignment evaluation

The evaluation contract already exists in the worktree:
`alignment-evaluation.v1` with the ten dimensions (`intent`, `scenario`,
`semantic-altitude`, `estate`, `topology`, `authority`, `provider`, `proof`,
`novelty`, `admission`), dimension dispositions `ALIGNED|REPAIR|UNRESOLVED`,
findings, and integer `convergenceDistance`
(`SDA:kernel/schemas/alignment-evaluation.v1.schema.json` **[WORKTREE]**; dimension
definitions `E:docs/capability-authoring-evaluation-circuit.md:82-129`;
governance profiles `:224-256`; "declared tools only, read-only effects" for the
bounded profile `E:docs/model-evaluation-circuit.md:241-251`).

Tool-call sequence as evaluation evidence, assembled from existing bindings:

1. Each call is identified by `conversation.requestId`/`requestHash`/`responseHash`
   and `toolCallIndex`; each result by `callDigest` and its receipt (§1.2).
2. The candidate bundle's `author.invocationDigest` binds the model invocation to
   the filed content (`SDA:capability-candidate-bundle.v1.schema.json:29-52`).
3. The receipt records one admission per altitude with the read reason; the
   evaluator counts named repairs (repair dimension dispositions + findings) as
   `convergenceDistance` (`E:capability-authoring-evaluation-circuit.md:97-131`).
4. Durable per-call history does not exist yet: the invocation session is
   read-only and rolls back, and the in-loop durable write is the vault
   (`SDA:docs/conveyor-authoring-readiness-2026-09-21/admission-and-input-audit.md:217-219`;
   the governed append request is unfiled,
   `E:docs/implementation-plan-capability-demand-flywheel.md:341-349`). Until a
   `TOOL_CALL`/`TOOL_RESULT` receipt definition or session ledger is declared, the
   evaluation input is the streamed lane plus the filed receipt chain. Phase 5
   makes the receipt chain the durable trace by storing call digests with the
   candidate receipt (`CAP:397-428`).

---

## 6. Phasing (database/declaration work only)

Ordering rule for every phase: the phase's kinds must pass `prepare`, `dry-run`,
uncommitted `preflight`, `install` and byte-identical replay before the next phase
widens the write surface (`CAP:606-609`). All installs go through the existing
trusted lifecycle (`E:sql/README.md:33-63`) or an already admitted declared change.

**Phase 0 — Contracts and registry schema (no new write powers).**
Publish `governed-tool-call.v1`, `governed-tool-result.v1` and
`tool-registration-change.v1` as kernel schemas and as `changeContracts` entries;
publish the worktree candidate/receipt/alignment schemas in the same pass
(`SDA:kernel/schemas/`; authority re-mint precedent
`E:sql/migrations/declare-data-access-provider-change.sql:16-38`).
*Exit:* `prepare` compiles every new contract; the existing kinds and the
authority ground read still verify; nothing executable changed.

**Phase 1 — Tool registry and read/derive loop at altitude 1 (intent).**
Declare `TOOL` and the `list-tools` read; replace the visible-set literal/keyword
list with the registry read; register read/derive tools only. The model placement
and route already exist and are live at this altitude
(`E:sql/migrations/declare-agent-capability.sql:56-99`;
`SDA:…observability…run-findings.md:84`).
*Exit:* a model invocation receives a hash-bound declared tool list (carried in
lineage, relevance-filter precedent `:186`), emits a `governed-tool-call.v1`, a
declared read/transformation executes it, and the lane shows `modelResponse` +
cell shapes; zero new rows.

**Phase 2 — Propose tools: candidate filing (first write).**
Install and verify the worktree `capability-candidate` kind
(`E:sql/migrations/declare-capability-candidate-filing.commit.sql` **[WORKTREE]**),
using an existing-capability bundle first (`E:examples/capability-candidate.bundle.json`).
*Exit:* a model-emitted call files a bundle; the receipt is readable under
`sidefx:candidates`; byte-identical replay returns `already_installed`; a revised
bundle returns `CANDIDATE_REVISION_NOT_ADMITTED`; a HELD admission returns
field-named findings and writes nothing; no executable row changed.

**Phase 3 — Install tools: provider route.**
Declare the proposal capability `{snippet,outcomeContractId} → provider-binding-change.v1`
and chain proposal → `provider add` with a bounded HELD-repair retry
(`SDA:provider-extraction-flywheel-2026-09-20.md:153-167`); publish the provider
change contract as a kernel schema (Gap 2, `:113-121`).
*Exit:* one snippet in, an installed and verified provider route out, or a named
refusal; `provider-change-installed.v1` receipt; the outcome contract was
supplied, never model-authored.

**Phase 4 — First executable content at altitude 4 (contracts), then altitude 1
(feature) and the rest.**
Declare `contract-change` (reuses `declare_contract`/`configure_contract`;
verification `capability-invocation`) as the first executable content kind;
declare `feature-binding-change` (altitude 1, pinning-only until the
feature-parser decision is recorded); then `scenario-authoring`,
`capability-authoring` (new-ID guarded), `transformation-change` and
`execution-authority-change` (`CAP:274-297,533-572`).
*Exit:* one candidate bundle installs a complete non-provider capability whose
declared graph answers `sfx` invocation and whose fixtures pass in preflight, then
verify passes after commit (`CAP:550-552`).

**Phase 5 — Alignment evaluation and the decision gate.**
Install the `alignment-evaluation` and `candidate-decision` kinds; every
executable kind's admission additionally joins the current `ACCEPTED` receipt for
the exact `bundleDigest` (`CAP:574-586`).
*Exit:* installing any executable kind without a matching ACCEPTED receipt is HELD;
every install leaves an altitude receipt chain; the tool-call/result digests ride
the receipt so the evaluation reads a durable sequence.

**Phase 6 — Publication parity.**
Decide the zero-trigger workshop path versus a declared
`validate_model`/`publish_model` BUILDING-generation path; retire the trusted
direct-migration path for authoring (`CAP:588-604`).
*Exit:* guard-bearing estates either re-declare the exact guard identities or
install candidates through a declared publication kind; the direct path remains
bootstrap only for authority/schema changes.

**Smallest first demo (after Phase 1 + Phase 2).** One text objective through
`request-capability-from-objective`; the model emits one tool call to a read/derive
tool (visible in `modelResponse` and cell shapes), then one tool call to the
propose tool; the estate files the bundle and returns the receipt. The first new
database state produced by a model tool call is the `sidefx:candidates` receipt;
no executable row is touched. The provider-install beat (Phase 3) is the second
demo.

---

## Appendix — primary sources

- Agent lane and relevance: `E:sql/migrations/declare-agent-capability.sql`,
  `declare-agent-relevance-filter.sql`, `declare-agent-relevance-guard.sql`;
  `E:docs/agent-lane.md`.
- Model connector: `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs`,
  `generic-llm-connector-port.conformance.test.mjs`;
  `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json`.
- Executor: `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs`,
  `data-access.mjs`, `change-verification.mjs`, `run-declared-change.mjs`,
  `execute-declared-change.mjs`; `SDA:docs/declared-change-family-2026-09-19.md`.
- Installer: `SDA:languages/typescript/src/kernel/install/provider-add.mjs`;
  `E:sql/migrations/declare-change-family-admission.sql`,
  `declare-provider-binding-change-install.sql`,
  `declare-capability-candidate-filing.sql` **[WORKTREE]**;
  `E:sql/schema/install-scenario-change.sql`.
- Graph/provider classes: `SDA:languages/typescript/runtimes/node/semantic-execution-graph/compiler.js`,
  `semantic-execution-graph-declared-read-provider.mjs`,
  `semantic-execution-graph-effect-provider.mjs`,
  `node-mechanic-registry-loader.mjs`.
- Observation/receipts: `E:sql/migrations/extend-observation-telemetry-shapes.sql`,
  `extend-observation-failure-testimony.sql` **[WORKTREE]**,
  `declare-observation-telemetry-authority.sql`;
  `SDA:docs/observability-capability-coverage-2026-09-21/`.
- Prior research: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md`,
  `altitude-model-map.md`; `SDA:docs/conveyor-authoring-readiness-2026-09-21/`;
  `SDA:docs/provider-extraction-flywheel-2026-09-20.md`;
  `E:docs/capability-authoring-evaluation-circuit.md`;
  `E:docs/model-evaluation-circuit.md`;
  `E:docs/implementation-plan-next-wave.md`.
