# Swap-in plan: authoring-altitude model stubs -> live model providers

**Date:** 2026-09-22. **Read-only research.** One artifact created: this file. No DB writes, no commits,
no edits outside this file; the other agent's in-flight stub files were not read.

**Goal:** for each of the eleven authoring altitudes, the exact path from its stub model provider to a
LIVE model provider, using existing declared mechanisms (database rows; no new code). Where no existing
mechanism admits the write, the blocker is named instead of invented.

**Sources reused (read in full):**

- `../model-at-each-authoring-altitude-2026-09-21/` — `analysis.md` (Appendix A inspection SQL,
  §6 placement CRUD), `altitude-model-map.md` (A/B/C/D placements per altitude),
  `altitude-model-placement-sql.md` (mechanism A/B/C/D CREATE/READ/UPDATE/RETIRE SQL),
  `altitude-model-crud.md` (per-altitude CRUD and gap list), `candidate-admit-pipeline.md` (missing kinds).
- `../llm-authoring-tools-2026-09-21/` — `tool-to-altitude.v1.json` (31 tools, altitude tags, contracts,
  writers, callable status), `tool-registry-and-write-sql.md` (writer codes, kind row shapes),
  `tool-execution-and-write-path.md` (transport, proof, write matrix).
- `../estate-mcp-and-database-expressiveness-2026-09-21/` — `crud-operations.md` (§C0-C7 phases and every
  classified statement: EXISTING PROCEDURE / DERIVED DML / PROPOSED), `revised-tool-plan.md` (C2 lane,
  C4/C5 kinds, C6 alignment).
- Estate (`C:\lab\repos\sfx-embody`): `sql/migrations/declare-provider-binding-change-install.sql`,
  `declare-credential-capabilities.sql`, `order-model-protocol-transformation-bindings.sql`,
  `compose-declared-projection-chain-bindings.sql`, `switch-credential-authorities-to-vault.sql`,
  `config/kernel-vault-references.json`; live proof `../observability-capability-coverage-2026-09-21/run-findings.md`.

**Stub identity note.** The stub provider rows were not read (the other agent's in-flight files). The stub
is identified from `tool-to-altitude.v1.json` and the altitude names as the auto-authoring tool's model
placement at that altitude; the exact declared stub id is deliberately not asserted. Every swap below keys
on the two fields that identify a placement regardless of the stub's name — the port's
`$.semantics.platformCapabilityId` + `$.semantics.configuration`, and its
`operation_port_invocation` / `operation_scenario_invocation` link — so the plan applies whether the stub is
a port, a composed child, or a provider route.

---

## 0. Ground truth (what can carry a live swap today)

### 0.1 The four mechanisms (from `altitude-model-placement-sql.md` §0.3, §A-D)

| Mech | Platform capability | Live estate state | Credentials | Lane event |
| --- | --- | --- | --- | --- |
| **A** connector | `sda-generic-llm-connector-port.v1` | ADMITTED in SDA; **0** selected port rows in the estate; provider row `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector` (pk 28) already declared/linked | connector package `provider-authority.json` + process env `LOC_GEMINI_API_KEY`; **no** estate vault rows | mechanic-cell evidence carrier (`governed-model-response-evidence.v1`); **no** `provider-exchange-shape.v1`, no `modelResponse` |
| **B** governed HTTP | `sda-governed-http-exchange-port.v1` | **live**: `observe-governed-http-exchange-port` version 508; credential rule `gemini-x-goog-api-key.v1` header `x-goog-api-key`, endpoint digest `sha256:57ab352b…c04`, prefix `https://generativelanguage.googleapis.com/`; 9 B ports selected | estate vault `LOC_GEMINI_API_KEY` / `LOC_OPENAI_API_KEY`; storeLocator `%LOCALAPPDATA%\sfx\vault` | `provider-exchange-shape.v1` (request/response, status, bounded body, hashes) + `model-response-shape.v1` (`modelResponse`) |
| **C** projected-v2 child | `sda-projected-capability-invocation-port.v2` | **live**: the model child `obtain-governed-model-response` (target version 446) with `obtain-governed-model-response-port` version 2836 (`bindingDigest 8c8e99a9…`, `capabilityAuthorityDigest 752b661c…`, `requestPath currentInvocationRequest`, `lineageMode retain-nested-execution`, `resultMode bind-outcome`, `resultPath primaryModelEvidence`, `declaredApplication` present); retired siblings `obtain-scenario-meaning-testimony` / `obtain-scenario-solution-testimony` fail closed (`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`) | nested credential child ports `bind-gemini-os-credential-port` / `bind-openai-os-credential-port` (vault refs as B) | provider shapes from the nested B exchange + `modelResponse` |
| **D** authority transformation | `sda-authority-transformation-port.v1` | live (request builders, route selector, `model-invoker-port`, `resolve-model-alias-embodiment.v1`) | none | none — D is not a model call; it is where the model id / endpoint digests are data |

Mechanism choice rule used below: **B** where a provider route install is the mechanism; **C** where the
existing live model child is reused (it nests B, so the proof is a real provider exchange); **A** is the
admitted fallback only when no provider-exchange proof is required; **D** never carries the model (it
carries model ids/endpoints inside transformations).

### 0.2 Admitted change kinds and writers (today)

- **`provider-binding`** → `model.install_provider_binding_change` — creates a *new* B route (with its D
  request/select ports, credential-reference port, authority version/operations, provider-slot blueprint)
  on an **existing** capability. Idempotent by binding/route name: the same route returns
  `already_installed` and writes nothing, so it cannot revise a stub route in place.
- **`scenario-registration`** → `model.install_scenario_change` — one pinned non-root scenario
  (`say-hello-world`, fixed contracts/port digest, refuses revision).
- **`capability-candidate`** → `model.register_capability_candidate` — one AUTHORITY receipt under
  `sidefx:candidates`, no executable rows; the admitted propose step at every altitude.
- Everything else (`declare_scenario`, `declare_contract`, `declare_capability_document`,
  `author_capability_meaning`, `configure_interface`, `put_semantic_definition`,
  `normalize_transformation_expression`, `add_example`, `bind_provider`) is **PROCEDURALLY live but
  migration-only**: no admitted kind invokes it. `provider set` is a preflight that cannot install.

### 0.3 The credentials/endpoints a live swap references

| Reference | Rule id | Header | Endpoint digest | Models |
| --- | --- | --- | --- | --- |
| `LOC_GEMINI_API_KEY` | `gemini-x-goog-api-key.v1` | `x-goog-api-key` | `sha256:57ab352b0978dca5e5ce33a28ccd7027c20df96da4138dbc7e8088f7c8fb0c04` | `gemini-2.5-pro`, `gemini-2.5-flash` |
| `LOC_OPENAI_API_KEY` | `openai-bearer-authorization.v1` | `authorization` | `sha256:b70b8bc81f93ef949d7ae6cabbf71a56b4af2440c5489c5c4037923b534f0109` | `gpt-4.1-mini` |

Both reference names are in the estate vault roster (`E:config/kernel-vault-references.json:5-11`) and the
vault-backed injection is installed (`switch-credential-authorities-to-vault.sql:1-25,93-132`). Live model
ids are data in `resolve-model-alias-embodiment.v1` (D).

### 0.4 The proof event pair

- `provider-exchange-shape.v1` — cell-attributed request/response (`POST generativelanguage.googleapis.com/…`
  `status 200`, bounded body, `bodyHash`); live precedent `run-findings.md:84`.
- `model-response-shape.v1` carrying `modelResponse` (`contractId,payload,payloadRef,providerProfileId,
  lineageId,effectLineage`) — emission landed with `E:f9abee3` / `SDA:170a11e`
  (`languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:312-315`); the installed
  kernel observed on 2026-09-21 emitted only the base64 `responseShape.body` (`run-findings.md:100`), so the
  proof accepts the provider-exchange body as the fallback until that revision is in the running kernel.

Stream the lane with `curl.exe -N http://localhost:8787/events` while invoking through `sfx`.

---

## 1. Stub identity per altitude (inferred from `tool-to-altitude.v1.json`)

| # | Altitude name | Tool(s) at this altitude (catalogRef) | Inferred stub placement (the swap target's shape) | Live landing |
| --- | --- | --- | --- | --- |
| 1 | Intent / feature parsing | `intent.parse` (A1), `feature.resolve`, `feature.pin` | stub model port for the intent/feature unit | live lane `request-capability-from-objective`; deterministic port for `feature.resolve` |
| 2 | Capability identity / meaning | `meaning.author` | stub bound in place of retired `obtain-scenario-meaning-testimony` | live child `obtain-governed-model-response` (C) |
| 3 | Scenario + I/E/O | `scenario.author` | stub for `obtain-one-scenario-authority-fragment-testimony` / conveyor `model-invoker-port` | live child (C/B) |
| 4 | Contracts / schemas | `contract.author`, `contract.validate` | stub bound in place of the retired solution child | live child (C/B) |
| 5 | `$.semantics` envelope | `semantics.author` | stub port that must become a writer input (no port exists today) | parent C/B call + parent kind installer |
| 6 | Transformation AST | `ast.author`, `ast.normalize`, `ast.repair` | stub for the retired solution model child | live child (C/B); D for normalize/execution |
| 7 | Execution authorities / ports | `authority.author`, `port.bind` | stub for the retired solution child / conveyor `model-invoker-port` | live child (C/B) |
| 8 | Providers / bindings / overlays | `provider.author`, `provider.read`, `overlay.bind` | stub in the provider-proposal slot (proposal capability absent) | `sfx provider add` / `provider-binding` (B) |
| 9 | Interface / CLI display | `interface.author` | stub port for the CLI member (no port exists today) | parent C/B call + `capability-authoring` |
| 10 | Fixtures / proof obligations | `fixture.author`, `proof.obligation.author` | stub port for the fixture member | parent C/B call + `scenario-authoring`/`capability-authoring` (today pinned) |
| 11 | Alignment / convergence | `alignment.evaluate`, `candidate.decide`, `alignment.broadcast` | stub for the (absent) evaluator capability | new evaluator capability with a B route + C/B child (B) |

The swap does not depend on the stub's declared id: every altitude section changes only
`platformCapabilityId`/`configuration` on the stub port, its operation link, the output writer's rows, and
(when relevant) the published contracts.

---

## 2. Canonical swap operations

### 2.1 Swap a stub port onto the live model child (C; altitudes 2-4, 6-7, 9-10)

Read the live child's exact pins first (validated; `altitude-model-placement-sql.md` §C READ):

```sql
-- READ: live child pins (use the returned digests; do not hardcode)
SELECT p.port_id, pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.bindingDigest') AS binding_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.capabilityAuthorityDigest') AS authority_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.requestPath') AS request_path,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultMode') AS result_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultPath') AS result_path,
 JSON_VALUE(definition_json,'$.semantics.configuration.lineageMode') AS lineage_mode
FROM model.port p
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk
WHERE p.port_id=N'obtain-governed-model-response-port';
```

Replace the stub's placement (C form; `altitude-model-placement-sql.md` §C1-C3; classification: C1
EXISTING PROCEDURE, C2/C3 DERIVED DML):

```sql
DECLARE @semantics nvarchar(max)=N'{"portId":"<stub-port-id>",
 "platformCapabilityId":"sda-projected-capability-invocation-port.v2",
 "configuration":{"bindingDigest":"<binding_digest>","capabilityAuthorityDigest":"<authority_digest>",
  "lineageMode":"retain-nested-execution","requestPath":"<request_path>",
  "resultMode":"bind-outcome","resultPath":"<result_path>","declaredApplication":<declaredApplication>}}';
EXEC model.put_semantic_definition 'PORT',N'<namespace>',N'<stub-port-id>',@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;              -- EXISTING PROCEDURE
IF NOT EXISTS(SELECT 1 FROM model.port_version WHERE semantic_object_definition_pk=@definition)
 INSERT model.port_version(port_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
  port_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 SELECT p.port_pk,@object,@definition,@digest,'consumer-interface-authority.v1','PORT',@definition,N''
 FROM model.port p WHERE p.semantic_object_pk=@object;            -- DERIVED DML
UPDATE model.operation_port_invocation SET port_version_pk=@definition_version
 WHERE port_version_pk=@prev_version;                              -- DERIVED DML (relink)
```

Or, when the stub is a composed child: re-point the operation to the live child capability
(`altitude-model-placement-sql.md` §C3b; classification DERIVED):

```sql
INSERT model.operation_scenario_invocation(execution_operation_pk,target_scenario_version_pk,
  operation_kind,_owner_definition_pk,_canonical_pointer)
SELECT eo.execution_operation_pk,@live_child_version,'invoke-scenario',@authSod,eo._canonical_pointer
FROM model.execution_operation eo
WHERE eo.execution_authority_version_pk=@eaVer AND eo.ordinal=@ordinal;   -- DERIVED DML
UPDATE model.scenario_event SET execution_authority_version_pk=@eaVer WHERE scenario_version_pk=@sv; -- DERIVED
```

### 2.2 Install a live B route (`sfx provider add`; altitudes 8, 11, and any new model route)

Document fields read by the admitted installer (`declare-provider-binding-change-install.sql:51-89`;
classification EXISTING PROCEDURE via the `provider-binding` kind):

```jsonc
{
  "contractId": "provider-binding-change.v1",
  "providerId": "<provider-id>", "capabilityId": "<existing capability>",
  "outcomeContractId": "<outcome contract id>", "bindingId": "<new binding/route name>",
  "route": { "routeId": "<new route id>", "resolvedDisposition": "<disposition>" },
  "endpoint": {
    "host": "generativelanguage.googleapis.com", "method": "POST",
    "pathPrefix": "/v1beta/models/gemini-2.5-pro:generateContent",
    "requestTemplate": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
    "safeHeaders": { "content-type": "application/json" },
    "allowedResponseHeaders": ["content-type"],
    "timeoutMilliseconds": 60000, "maxResponseBytes": 524288 },
  "credential": {
    "referenceName": "LOC_GEMINI_API_KEY", "injectionRuleId": "gemini-x-goog-api-key.v1",
    "headerName": "x-goog-api-key", "source": "vault",
    "storeLocator": "%LOCALAPPDATA%\\sfx\\vault", "lifetimeMilliseconds": 60000 },
  "effectScope": "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
  "nativeShape": "<native response shape>",
  "mapping": { "<canonicalField>": "<native.path>" },
  "observedSample": { "...": "..." },
  "preflight": { "input": { "contractId": "<input contract>", "payload": { } } },
  "verify": { "capabilityId": "<capability>", "input": { } }
}
```

OpenAI fallback: same shape with `referenceName: "LOC_OPENAI_API_KEY"`,
`injectionRuleId: "openai-bearer-authorization.v1"`, `headerName: "authorization"`, host/path
`api.openai.com/v1/chat/completions`, endpoint digest `sha256:b70b8bc8…109`.

Command/lifecycle (the model never invokes this; resolver-0):

```powershell
sfx provider add --input <spec.json> --dry-run    # author -> render -> dry-run -> preflight, ROLLED_BACK
sfx provider add --input <spec.json>              # install -> verify, COMMITTED
```

The installer is append-only: same `bindingId`/`routeId` returns `already_installed`; a stub route is
replaced by installing a **new** route id, then relinking per §2.1 (relink is migration-only).

### 2.3 Mechanism A fallback (only when no provider exchange is required)

Port envelope (A form; `altitude-model-placement-sql.md` §A1; classification EXISTING PROCEDURE +
DERIVED), backed by the already-declared provider pk 28:

```sql
{"portId":"<stub-port-id>","platformCapabilityId":"sda-generic-llm-connector-port.v1",
 "configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json",
  "requestPath":"modelRequest","lineageMode":"retain-external-execution",
  "credentialsMode":"external-reference-only","resultPath":"modelEvidence"}}
```

No estate credential rows; the connector reads process env `LOC_GEMINI_API_KEY`. **Not chosen below**:
A cannot emit `provider-exchange-shape.v1`/`modelResponse`, and its port create is migration-only.

### 2.4 Mechanism D (model identity, not a model call)

A model switch inside a live lane is a transformation re-put, not a port swap:
`model.put_semantic_definition 'TRANSFORMATION'` + `model.transformation_version` +
`model.normalize_transformation_expression` (EXISTING PROCEDURES; precedent
`order-model-protocol-transformation-bindings.sql:25-31`). The provider list (models, endpoint digests,
credential refs) lives inside `resolve-model-alias-embodiment.v1`
(`maximumProviderSwitches:1`, `switchRules:[]` today). Apply this at any C/B altitude when the swap is
"same route, different model id".

### 2.5 Contract rows

- Payload/result contracts are `changeContracts` entries in `sda-kernel-boot-data-access.v1` (boot-authority
  re-mint, DERIVED; template `crud-operations.md` §1.2 / §5.1) and, when the model must be constrained
  locally, kernel schema files (PROPOSED; Phase 0 of both plans).
- The candidate transport is live: `capability-candidate-bundle.v1` (altitude members, author pins,
  `preflight`), filed by `model.register_capability_candidate`; receipt
  `capability-candidate-receipt.v1` under `sidefx:candidates`; `capability-candidate-filed.v1` result.

### 2.6 Verification queries (per altitude)

- Placement state: `altitude-model-placement-sql.md` §A/§B/§C/§D READ selects (all validated), plus
  `model.inspect_capability` (`authoring-procedures.sql:593-668`).
- Altitude state: `analysis.md` Appendix A inspection SQL sections 1-11 (validated against the live estate).
- Candidate receipt: `crud-operations.md` §4.2 read; `TOOL` rows/eligibility: §1.3/§2.1.

---

## 3. Per-altitude swap plans

### Altitude 1 - Intent / feature parsing (`intent.parse`, `feature.resolve`, `feature.pin`)

- **Stub (inferred).** The stub model port for the intent/feature unit in the authoring capability; the
  live lane (`request-capability-from-objective`) already exists, so the text half is a no-op swap.
- **Live mechanism: B (already live), plus the deterministic feature-resolution port.** Justification:
  text -> intent is the only altitude with a live end-to-end provider exchange (Gemini 200, exit 0); the
  feature parser is explicitly deterministic (`sda-canonical-capability-feature-resolution-port.v1`), not
  a model. A/C/D add nothing here; D only builds the request (`build-agent-model-request`).
- **Swap CRUD.**
  - Intent: nothing to install. If the stub port exists, swap it onto the live lane per §2.1 (C) or
    re-point the operation to the live `obtain-governed-model-response` child (C3b).
  - `feature.resolve`: declare the missing consumer overlay binding for
    `sda-canonical-capability-feature-resolution-port.v1` (the current failure is
    `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING`; DERIVED overlay row), contracts
    `capability-feature-authoring-request.v1` -> `canonical-capability-feature.v1` (EXISTING).
  - `feature.pin`: `model.declare_capability_feature` (EXISTING writer) rides a PROPOSED
    `feature-binding-change` kind (`crud-operations.md` §5.2 row 6).
  - Credentials/endpoints: none for the existing route; if a new route is installed, §2.2 with
    `LOC_GEMINI_API_KEY`.
  - Verification: Appendix A §1 feature query; §C READ for a swapped port.
- **Admitted today?** **Yes** for text (live; no write). Overlay fix = DERIVED row through the trusted
  migration path. **Blocked:** `feature.pin` (`feature-binding-change` kind; no parser).
- **Smallest proof.** `sfx capability invoke request-capability-from-objective --input-type text --input
  "What is Broadcom's current market price?" --json`; lane: `provider-exchange-shape.v1`
  `POST generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent` status 200
  (live precedent) + `model-response-shape.v1` `modelResponse` (fallback: bounded `responseShape.body`).

### Altitude 2 - Capability identity / meaning (`meaning.author`)

- **Stub (inferred).** The stub bound where `obtain-scenario-meaning-testimony` was retired (C-R1
  `bindingRef:null`; version 2842 fails closed).
- **Live mechanism: C (nested B) - bind the stub onto the live child `obtain-governed-model-response`.**
  Justification: the live child already carries the governed exchange and structured generation; restoring
  the retired sibling needs projection bytes that exist in no commit, while the live child is installed.
  A is undeclared and proof-blind; D cannot model.
- **Swap CRUD.** §2.1 port re-mint/relink (or C3b invoke-scenario into the live child) with the meaning
  request carrier `bounded-scenario-meaning-request.v1` -> `scenario-authoring-outcome.v1` (EXISTING);
  output writer `model.author_capability_meaning` (EXISTING) or the `meaning` member of
  `model.declare_capability_document`; writer rides a PROPOSED `capability-authoring` kind.
  Verification: Appendix A §2; candidate receipt under `sidefx:candidates`.
- **Admitted today?** **No.** Blockers: (1) placement relink needs
  `model.install_model_placement_change` / `model.replace_port_configuration` (PROPOSED,
  `altitude-model-placement-sql.md` §2); (2) output writer needs `capability-authoring` (PROPOSED);
  (3) the retired child fails closed - prefer the live child. The propose step (`capability-candidate`
  filing) **is** admitted today.
- **Smallest proof.** `sfx capability invoke author-one-scenario-candidate --input @fixture.json --json`
  after the swap; lane: cell `in=`/`out=` shapes, nested `provider-exchange-shape.v1` 200, and
  `modelResponse`; today the same invocation shows two cells then
  `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING` (`run-findings.md:35-44`).

### Altitude 3 - Scenario + Input -> Event -> Outcome (`scenario.author`)

- **Stub (inferred).** The stub for `obtain-one-scenario-authority-fragment-testimony`; the conveyor's
  `model-invoker-port` is currently D bound to the no-op `transform-conveyor-evidence` (version 62).
- **Live mechanism: C (nested B)** onto the live child; D only routes/branches. Justification: same as
  altitude 2; the conveyor trial produces no candidate today, so a live child is the shortest real model.
- **Swap CRUD.** Replace `model-invoker-port` D config with the C placement / invoke-scenario child
  (§2.1); writer `model.declare_scenario` (EXISTING) with `@scenario`/`@operations`/`@port_bindings`;
  fixtures via `model.add_example`/fixture block; contracts `bounded-scenario-authoring-model-request` ->
  `scenario-authoring-outcome`; PROPOSED payload `scenario-authoring-change.v1`
  (`tool-to-altitude.v1.json` `scenario.author`; `crud-operations.md` §5.2 row 3). Verification:
  Appendix A §3 + `analysis.capability_declared_transitions`.
- **Admitted today?** **Pinned only.** `scenario-registration` is admitted but pinned to `say-hello-world`,
  two contracts and the exact port digest, and refuses revision (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`).
  General swap blocked on `scenario-authoring` + placement relink.
- **Smallest proof.** `sfx capability invoke author-capability-scenario-conveyor --input @fixture.json
  --json` (or the hosting authoring capability); lane: scenario cell shapes, nested provider exchange 200,
  `modelResponse`; today: `transitions: []`, zero provider shapes.

### Altitude 4 - Contracts / schemas (`contract.author`, `contract.validate`)

- **Stub (inferred).** The stub bound in place of the retired solution model child (solution carrier is
  chartered to author contracts).
- **Live mechanism: C (nested B)** onto the live child. Justification: contracts are structured JSON the
  child's structured generation can produce; A cannot prove an exchange; D can only transform.
- **Swap CRUD.** §2.1 placement onto the live child; output writer `model.declare_contract` (new) or
  `model.configure_contract` (revision) (EXISTING); validation via the admitted
  `sda-schema-contract-admission.v1`; PROPOSED `contract-change` kind + payload
  `contract-change.v1` (`crud-operations.md` §5.2; `tool-registry-and-write-sql.md` §4.4) and the S4
  `contract.read` declared read (PROPOSED, `revised-tool-plan.md` §2.1 S4).
  Verification: Appendix A §4; candidate receipt.
- **Admitted today?** **No.** Blockers: `contract-change` kind; placement relink; S4 read row for review.
  Writers exist (`declare_contract`, `configure_contract`), so only admission + relink are missing.
- **Smallest proof.** `sfx capability invoke author-one-scenario-solution --input @fixture.json --json`;
  lane: 2 cells (as today) + nested provider exchange 200 + `modelResponse`; verify with the §4 query
  that the returned schema digest equals the written `model.contract_version.definition_digest`.

### Altitude 5 - `$.semantics` envelope (`semantics.author`)

- **Stub (inferred).** A stub port whose output must become an envelope; no model port produces an
  envelope today.
- **Live mechanism: B/C rides the parent altitude; no standalone placement.** Justification: the revised
  plan records that a thin `put_semantic_definition` wrapper accepting `normalizedResponse` is
  unnecessary - the per-altitude kind installers (`capability-authoring`, `transformation-change`,
  `contract-change`) already call `put_semantic_definition`. A standalone model port would still need a
  new wrapper procedure (new code), so it is out of scope here.
- **Swap CRUD.** Parent altitude's C/B child produces `normalizedResponse`; the parent kind's installer
  writes the envelope (`model.put_semantic_definition`, EXISTING) for the target object kind
  (`sidefx-semantic-definition.v1` envelope bytes; `proposed wrapper` classification PROPOSED only if a
  standalone swap is forced). Verification: Appendix A §5 (definition list, selected marker,
  `$.semantics` keys); `analysis.v_selected_semantic_definition`.
- **Admitted today?** **No.** Blockers: the parent kinds are PROPOSED; there is no standalone writer, and
  the standalone wrapper would be new code. The propose step (`capability-candidate`) is admitted.
- **Smallest proof.** Invoke the parent altitude (meaning/AST/contract) after its swap; read the parent
  invocation's `modelResponse` and the newly selected definition digest from the §5 query.

### Altitude 6 - Transformation AST (`ast.author`, `ast.normalize`, `ast.repair`)

- **Stub (inferred).** The stub for the retired solution model child; `curate` is an identity no-op.
- **Live mechanism: C (nested B) for the model, D for execution/normalization.** Justification: the AST
  is model output (C); `normalize_transformation_expression` and `remove_mechanic` are EXISTING
  procedures (D-side); the model id itself is D data in `resolve-model-alias-embodiment.v1`.
- **Swap CRUD.** §2.1 placement onto the live child; writer `model.put_semantic_definition 'TRANSFORMATION'`
  + `model.transformation`/`transformation_version` + `model.normalize_transformation_expression`
  (`altitude-model-placement-sql.md` §D1); optional `model.add_mechanic`; retire via `model.remove_mechanic`;
  PROPOSED `transformation-change` kind and `transformation-change.v1`
  (`crud-operations.md` §5.2; `tool-to-altitude.v1.json` `ast.author`). Verification: Appendix A §6
  (version/digest/node counts + recursive tree).
- **Admitted today?** **No.** Blockers: `transformation-change` kind; placement relink;
  `ast.repair`/mechanical-repair unit absent (PROPOSED, `tool-to-altitude.v1.json` `ast.repair`).
- **Smallest proof.** `sfx capability invoke author-one-scenario-solution --input @fixture.json --json`;
  lane: nested provider exchange 200 + `modelResponse`; then the §6 query shows the new
  `transformation_version` digest and normalized node/child counts. Today: `provider-exchange-shape.v1`: 0.

### Altitude 7 - Execution authorities / operations / ports (`authority.author`, `port.bind`)

- **Stub (inferred).** Stub for the retired solution child; `model-invoker-port` D no-op.
- **Live mechanism: C (nested B)** onto the live child. Justification: operations/port JSON is small and
  structured; the writers exist; A/D cannot perform generation.
- **Swap CRUD.** §2.1 placement; writers `model.declare_scenario` `@operations`/`@port_bindings` and
  `model.bind_provider` (re-points `operation_port_invocation`; EXISTING), composition via
  `model.scaffold_composed_capability`; PROPOSED `execution-authority-change` kind + payload
  `execution-authority-change.v1` (`crud-operations.md` §5.2; `tool-to-altitude.v1.json` `authority.author`,
  `port.bind`). Verification: Appendix A §7 (authority/operation/port + `platformCapabilityId`).
- **Admitted today?** **Append-only.** `provider-binding` appends to an existing authority, but the
  general authority/port revision and model placement are blocked on `execution-authority-change` +
  placement relink (`provider-binding` is a no-op when the route exists).
- **Smallest proof.** Invoke the authoring capability after the swap; lane: nested provider exchange 200 +
  `modelResponse`; then §7 query shows the new authority version and `operation_port_invocation` pointing
  at the C/B port with `operation_links=1`; graph compilation must pass in preflight.

### Altitude 8 - Providers / bindings / overlays (`provider.author`, `provider.read`, `overlay.bind`)

- **Stub (inferred).** The stub in the provider-proposal slot; no model proposal capability is declared
  today (`provider set` is resolver-0 declared reads, no model).
- **Live mechanism: B.** Justification: this is the one altitude whose full lifecycle already exists -
  `sfx provider set` authors/preflights against an observed sample, the admitted `provider-binding` kind
  installs a real route through `model.install_provider_binding_change`, and `provider add` drives the six
  stages. A/C would only wrap this; D is for the route expressions the installer writes.
- **Swap CRUD.**
  - Install/replace a live route: §2.2 document fields via `sfx provider add` (`provider-binding` kind;
    EXISTING installer). New route id only; the same route is `already_installed`.
  - Model proposal (the model authors the document): PROPOSED - publish `provider-binding-change.v1` as a
    kernel schema + `changeContracts` entry (Phase 0) and declare a proposal capability whose port is
    bound to C/B with outcome `provider-binding-change.v1` (Phase 2,
    `provider-extraction-flywheel-2026-09-20.md:134-167`).
  - Overlays: DERIVED DML only (`JSON_MODIFY` row copy,
    `bind-credential-vault-mechanic-and-realization.sql:12-41`); no writer, no kind (`overlay.bind`
    stays target data, not a second authority).
  - Credentials: `LOC_GEMINI_API_KEY`/`gemini-x-goog-api-key.v1`/`x-goog-api-key`/digest `57ab352b…c04`,
    fallback `LOC_OPENAI_API_KEY`/`openai-bearer-authorization.v1`/`authorization`/digest `b70b8bc8…109`,
    `storeLocator %LOCALAPPDATA%\sfx\vault`.
  - Verification: §B READ (injection rule/header/endpoint digest/operation links); `provider-change-installed.v1`
    receipt; Appendix A §8.
- **Admitted today?** **Yes for the route install** (`provider-binding`; new route on an existing
  capability). **Blocked for the model proposal** (proposal capability + published contract) and for
  in-place route revision (endpoint digest/credential/model - PROPOSED; `provider set` cannot commit).
- **Smallest proof.** `sfx provider add --input @spec.json --dry-run` (expect `ROLLED_BACK` + preflight
  testimony), then install; invoke the target capability and assert `provider-exchange-shape.v1` status
  from the new host + `provider-change-installed.v1`; replay returns `already_installed`.

### Altitude 9 - Interface / CLI display (`interface.author`)

- **Stub (inferred).** A stub port for the CLI member; no model unit or candidate member is admitted today.
- **Live mechanism: C (nested B) rides the parent capability** (`capability-authoring`). Justification:
  `model.configure_interface` is live and digest-guarded and is already a member of the one-document
  surface; a standalone model port would duplicate the parent call. A cannot model; D only renders.
- **Swap CRUD.** Parent §2.1 placement; writer `model.configure_interface` (EXISTING) with the CLI document
  `{"input":{"type","contract","path"},"display":{"select","as"},"defaults"}`; delivered by the admitted
  `sda-json-cli.v1` platform capability; PROPOSED `interface-change.v1` (or ride `capability-authoring`;
  `tool-to-altitude.v1.json` `interface.author`). Verification: Appendix A §9 (`$.semantics.cli` +
  assembled interface authority).
- **Admitted today?** **No.** Blockers: rides PROPOSED `capability-authoring`; placement relink if a
  standalone port is used.
- **Smallest proof.** Invoke the capability after swap with `--json` (and `--display` when the launcher
  allows, noting the live `OPTION_NOT_APPLICABLE` caveat); lane: nested provider exchange 200 +
  `modelResponse`; read `$.semantics.cli` and the interface authority from §9.

### Altitude 10 - Fixtures / proof obligations (`fixture.author`, `proof.obligation.author`)

- **Stub (inferred).** A stub port for the fixture member; model fixtures are absent today.
- **Live mechanism: C (nested B) rides the parent capability** (`scenario-authoring` /
  `capability-authoring`), with the fixture writer already live. Justification: `model.add_example` and
  the `$.fixtures` block are EXISTING writers and are the proof input for every other altitude; no
  standalone model port is needed. A/D cannot author fixtures.
- **Swap CRUD.** Parent §2.1 placement; writer `model.add_example` (EXISTING) or the `$.fixtures` block of
  `model.install_scenario_change` (EXISTING installer, today pinned to `scenario-registration`); contract
  `consumer-capability-fixtures.v1` (EXISTING); PROPOSED `fixture-change.v1` or fixture member in the
  candidate install; proof-obligation writer does **not exist** (deferred; alignment dimension only,
  `tool-to-altitude.v1.json` `proof.obligation.author`). Verification: Appendix A §10 fixture/assertion
  query + the `capability-fixtures` recipe in preflight/verify.
- **Admitted today?** **Pinned only.** `scenario-registration` carries fixtures but only for
  `say-hello-world`; general fixture authoring is blocked on `scenario-authoring`/`capability-authoring`.
- **Smallest proof.** `run-declared-change` preflight with the candidate's fixtures (recipe
  `capability-fixtures`: terminal scenario, sequence, outcome assertions) and, after install,
  `sfx capability observe <capability> --input @fixture.json --json`; the model half shows nested
  provider exchange 200 + `modelResponse`.

### Altitude 11 - Alignment evaluation / convergence (`alignment.evaluate`, `candidate.decide`, `alignment.broadcast`)

- **Stub (inferred).** The stub for the (absent) evaluator capability; no dimensions, distance or receipt
  exist today.
- **Live mechanism: B (new evaluator capability with a governed route), reusing the C/B child for
  generation.** Justification: an evaluation is a model call over the candidate bundle; `alignment-evaluation.v1`
  is already a live `changeContracts` entry, and a receipt writer exists at the storage level
  (`put_semantic_definition 'AUTHORITY'`), so the only new rows are the evaluator capability, its route
  (admitted `provider-binding` **once the capability exists**), the two receipt-only kinds and the
  ACCEPTED gate. A could carry the call but is proof-blind; D cannot evaluate.
- **Swap CRUD.**
  - Declare the evaluator capability + B port (C form onto the live child, or §2.2 route); its
    `outcomeContractId` is `alignment-evaluation.v1` (EXISTING).
  - Receipt writer: `model.put_semantic_definition 'AUTHORITY', N'sidefx:candidates',
    '<candidateId>.alignment.v1'` (EXISTING storage; `tool-registry-and-write-sql.md` §4.5) plus the
    PROPOSED `record_candidate_decision` (`crud-operations.md` §7.1) and the two PROPOSED kinds
    (`alignment-evaluation`, `candidate-decision`, `crud-operations.md` §7).
  - ACCEPTED-receipt gate in every executable kind's admission (`crud-operations.md` §7.2; PROPOSED).
  - Multi-model broadcast: declaration-controlled concurrent dispatch (`mode:"concurrent"`,
    `maximumActiveBranches`, all-required join) - data, no code
    (`switch-dispatch-pair-demo-concurrent.sql:1-19`; conformance test).
  - Verification: `candidate.read` (PROPOSED; ad-hoc `analysis.v_selected_semantic_definition` today);
    `alignment-evaluation.v1` required members (ten dimensions + `convergenceDistance`).
- **Admitted today?** **No.** Blockers: evaluator capability + placement; `alignment-evaluation` and
  `candidate-decision` kinds; ACCEPTED gate. The `capability-candidate` filing (receipt with
  `review.decision=PENDING`, `alignment=null`) is admitted today as the propose half.
- **Smallest proof.** Run the broadcast `declared-change` prepare/dry-run/preflight/install/verify with
  the evaluator payload; lane: one `provider-exchange-shape.v1` + `model-response-shape.v1` per provider
  branch (concurrent dispatch); then read the evaluation receipt under `sidefx:candidates` and assert
  `convergenceDistance` is present and the ten dimensions resolve.

---

## 4. Summary table

| # | Stub (inferred) | Live mechanism | Admitted today? | Blocker | Proof command |
| --- | --- | --- | --- | --- | --- |
| 1 | `intent.parse` stub port | **B** (live lane) | **Yes** (text live) | `feature-binding-change` for `feature.pin`; overlay row for `feature.resolve` | `sfx capability invoke request-capability-from-objective --input-type text --input "…" --json` |
| 2 | `meaning.author` stub / retired `obtain-scenario-meaning-testimony` | **C** (nested B, live child) | No | `capability-authoring` + placement relink | `sfx capability invoke author-one-scenario-candidate --input @fixture.json --json` |
| 3 | `scenario.author` stub / `model-invoker-port` | **C** (nested B) | Pinned only | `scenario-authoring` + placement relink | `sfx capability invoke author-capability-scenario-conveyor --input @fixture.json --json` |
| 4 | `contract.author` stub / retired solution child | **C** (nested B) | No | `contract-change` + placement relink | `sfx capability invoke author-one-scenario-solution --input @fixture.json --json` |
| 5 | `semantics.author` stub | **B/C rides parent** | No | parent kinds; no standalone writer | parent invocation + Appendix A §5 |
| 6 | `ast.author` stub / retired solution child | **C** (nested B); D normalize | No | `transformation-change`; `ast.repair` absent | `sfx capability invoke author-one-scenario-solution --input @fixture.json --json` + Appendix A §6 |
| 7 | `authority.author` stub / retired solution child | **C** (nested B) | Append-only | `execution-authority-change` + placement relink | invoke authoring capability + Appendix A §7 |
| 8 | `provider.author` stub / proposal slot | **B** (`provider add`) | **Yes** (route install) | model proposal capability + `provider-binding-change.v1` publication; in-place revision PROPOSED | `sfx provider add --input @spec.json --dry-run` then live invoke |
| 9 | `interface.author` stub | **C** (nested B) rides parent | No | `capability-authoring` | invoke capability `--json` + Appendix A §9 |
| 10 | `fixture.author` stub | **C** (nested B) rides parent | Pinned only | `scenario-authoring`/`capability-authoring`; proof-obligation writer absent | preflight `capability-fixtures` + `sfx capability observe <cap> --input @fixture --json` |
| 11 | `alignment.evaluate` stub | **B** (evaluator + route) + concurrent dispatch | No | evaluator capability; `alignment-evaluation`/`candidate-decision` kinds; ACCEPTED gate | broadcast declared-change preflight + `provider-exchange-shape.v1`/`modelResponse` per branch |

---

## 5. Admitted count, shared blockers, bottom line

**Admitted today: 2 of 11** have an admitted commit path for their live mechanism - altitude 1 (the live
B text lane already is the live provider; only `feature.pin` is blocked) and altitude 8 (the
`provider-binding` route install; only the model proposal is blocked). Altitudes 3 and 10 have a pinned
admitted kind (`scenario-registration`) that cannot install arbitrary authoring. The remaining nine swaps
are blocked.

**Shared blockers (in dependency order):**

1. **No placement writer.** Every stub->live swap needs a port re-mint + `port_version` + operation
   relink; that is DERIVED migration DML with no admitted kind. `provider-binding` is append-only and
   returns `already_installed` for an existing route; it cannot revise endpoint/credential/model. Missing:
   `model.install_model_placement_change` / `model.replace_port_configuration`
   (`altitude-model-placement-sql.md` §2).
2. **No output-writer kinds.** A2-A7 and A9-A10 need `capability-authoring`, `contract-change`,
   `scenario-authoring`, `transformation-change`, `execution-authority-change`; A11 needs
   `alignment-evaluation` + `candidate-decision`; A1 needs `feature-binding-change`. Naming a blocker here
   means one boot-authority kind row (payload contract + admission read + granted existing procedure +
   verification recipe; `crud-operations.md` §5.1) plus, where the grant must be a document wrapper, one
   PROPOSED installer procedure.
3. **Placement A is undeclared in the estate** (0 selected ports) and emits no
   `provider-exchange-shape.v1`/`modelResponse`, so it cannot satisfy the proof requirement.
4. **Retired C siblings fail closed** with no projection bytes in any commit; the plan therefore lands on
   the live child `obtain-governed-model-response` instead of restoring them.
5. **`modelResponse` emission is revision-dependent.** The dedicated event exists in the current worktree
   (`E:f9abee3`, `SDA:170a11e`, C# `GovernedEffectPorts.cs:312-315`); the kernel observed 2026-09-21
   emitted only the bounded base64 `responseShape.body`. Until that revision is installed in the running
   kernel, the honest proof is the `provider-exchange-shape.v1` body + hash plus the receipt chain.
6. **Secret-shape admission is name-based** and misses `x-rapidapi-key`-shaped headers; candidate/placement
   admission must widen before model-authored documents are installed (`crud-operations.md` §7 gate notes;
   `provider-extraction-flywheel-2026-09-20.md:223-317`).

**Bottom line.** There is exactly one live model mechanism worth swapping onto at every altitude: the
governed HTTP exchange behind the projected child `obtain-governed-model-response` (C nesting B), plus
`provider add` for new provider routes (A8/A11). The model halves are already installed and live for the
route; the missing work is rows: a placement writer for the stub port/operation relink and one admitted
kind per altitude output. Two swaps are admitted end-to-end today (A1, A8); nine are blocked on those two
shared writers, not on the model.

---

## 6. Source index

- Placement mechanisms and SQL: `../model-at-each-authoring-altitude-2026-09-21/altitude-model-placement-sql.md`
  (§0.3 live state, §A-D CREATE/READ/UPDATE/RETIRE, §1 admitted-today table, §2 missing writers);
  `altitude-model-crud.md` (§0 mechanisms, gap list); `analysis.md` (Appendix A altitude queries, §6
  placement CRUD); `altitude-model-map.md` (per-altitude placements).
- Missing kinds and candidate seam: `candidate-admit-pipeline.md` (§B.2 kinds, §C bundle/receipt, §E phases).
- Tools, contracts, writers, proof: `../llm-authoring-tools-2026-09-21/tool-to-altitude.v1.json`;
  `tool-registry-and-write-sql.md` (§4.5 alignment, §5 per-tool writers);
  `tool-execution-and-write-path.md` (§1 transport, §3 matrix, §5 observation).
- Admitted-kind CRUD and phases: `../estate-mcp-and-database-expressiveness-2026-09-21/crud-operations.md`
  (§1.2 boot re-mint, §2 TOOL registry, §3 lane projection, §4 candidate filing, §5 kinds, §7 alignment);
  `revised-tool-plan.md` (§2 leverage map, §5 C-phases).
- Estate rows and live proof: `C:\lab\repos\sfx-embody\sql\migrations\` (files cited inline);
  `C:\lab\repos\sfx-embody\config\kernel-vault-references.json`;
  `../observability-capability-coverage-2026-09-21/run-findings.md` (control B live Gemini 200; modelResponse gap).
