# Altitude model map - placing an admitted model provider at each capability-authoring altitude

Read-only research synthesis, 2026-09-21. Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`), plus the sibling connector package
`C:\lab\repos\generic-llm-conveyor` (cited `CONNECTOR:`). Companion prior research (read in full):
`SDA:docs/conveyor-authoring-readiness-2026-09-21/authoring-entity-map.md` (MAP),
`SDA:docs/conveyor-authoring-readiness-2026-09-21/admission-and-input-audit.md` (AUDIT),
`SDA:docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md` (DECL-AUDIT),
`SDA:docs/conveyor-authoring-readiness-2026-09-21/analysis.md` (READINESS).
Every claim cites `file:line`; inference is marked [SPECULATION].

## 0. The three model placements that exist in the estate/kernel

| # | Placement | What it is today | Evidence |
| --- | --- | --- | --- |
| A | Admitted `sda-generic-llm-connector-port.v1` | ADMITTED node-only event port; provider `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector`; node registry entry kind `direct`, invocation `llm`, default response provider `obtainGenericModelResponse`. Loads the external connector package through tsx, builds the Gemini adapter (`createsGeminiAdapter` with fetch/credentials/clock ports). Configuration keys: `connectorAuthorityRef`, `requestPath`, `lineageMode` (`retain-external-execution`), `credentialsMode` (`external-reference-only`), optional `resultPath`. Input carrier `governed-model-invocation-request.v1` (`{carrierType,requestId,requestHash,modelRequest,requestLineage}`); output carrier `governed-model-response-evidence.v1` (`requestId,disposition,resolvedProvider,resolvedModel,attemptCount,timing,requestHash,responseHash,normalizedResponse,acceptanceClaimed,effectLineage`). | `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`; `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`; `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:39-54,56-100`; `SDA:languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs:10-23,33-81`; connector roster `CONNECTOR:config/provider-authority.json:3-18` |
| B | Governed HTTP exchange through a projected model child (the live Gemini lane) | `request-capability-from-objective` -> composed child `obtain-governed-model-response` -> `execute-governed-model-invocation` -> projected child `execute-projected-model-provider-attempt` -> `observe-governed-http-exchange` with vault credential `LOC_GEMINI_API_KEY` (rule `gemini-x-goog-api-key.v1`, header `x-goog-api-key`, endpoint digest `sha256:57ab352b...`) and OpenAI fallback (`LOC_OPENAI_API_KEY`, `openai-bearer-authorization.v1`). Live proof 2026-09-21: `POST generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent` status 200. | `E:sql/migrations/declare-agent-capability.sql:56-90,164-166`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql:14-21,200650-200790`; `E:sql/migrations/order-model-protocol-transformation-bindings.sql:26-31`; `E:sql/migrations/declare-credential-capabilities.sql:308-319`; `E:sql/migrations/switch-credential-authorities-to-vault.sql:1-25`; `E:config/kernel-vault-references.json:4-11`; `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84` |
| C | Estate projected model child (the authoring siblings) | `author-one-scenario-candidate` -> `obtain-scenario-meaning-testimony` -> child `obtain-governed-model-response`; `author-one-scenario-solution` -> `obtain-scenario-solution-testimony` -> same child. Both projections were retired 2026-09-18 and now fail closed with `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`; no model exchange runs. The conveyor's `model-invoker-port` is not a model at all: it is bound to `sda-authority-transformation-port.v1`/`transform-conveyor-evidence`. | `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344-203345,203419-203420`; `SDA:docs/observability-capability-coverage-2026-09-21/expected-findings.md:91-128`; `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:35-56`; `SDA:docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md:150-155`; `E:docs/implementation-plan-capability-demand-flywheel.md:289` |

Machine consequence of A: the graph compiler compiles a port to a provider cell only when its
registry entry has `invocation: "effects"` or it is in `KNOWN_EFFECT_PORT_IDS` (credential-binding,
governed-http, credential-vault). The generic LLM port has `invocation: "llm"`, so it is dispatched
as a mechanic-cell event port, not a provider-exchange cell, and no `provider-exchange-shape.v1`
would stream from it; its output is the evidence carrier bound at `resultPath`.
(`SDA:languages/typescript/runtimes/node/semantic-execution-graph/compiler.js:46-50,83-88,237`;
`SDA:languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:375-380`.)

The declared model-response observation shape exists but is never emitted by any LLM run today:
`modelResponse` = `[contractId,payload,payloadRef,providerProfileId,lineageId,effectLineage]`,
added to the observation authority by `E:sql/migrations/extend-observation-telemetry-shapes.sql:48-50`
(declared in the read statement). Live runs show the model answer only inside
`provider-exchange-shape.v1.responseShape.body` (base64, bounded) with no distinct
model-request/model-response event pair (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:100`).
Bounds: payload 4096 B -> payloadRef; event 65536 B; invocation 524288 B
(`SDA:docs/observability-capability-coverage-2026-09-21/expected-findings.md:193-197`).

## 1. Master map: altitude x model placement x contracts x writer x status x smallest missing declaration

| Altitude | Model placement today | Model consumes -> must produce (contract) | DB writer that turns output into rows | Status | Smallest missing declaration |
| --- | --- | --- | --- | --- | --- |
| 1. Intent / feature parsing | **B live for text** (`declare-agent-capability.sql:56-90,164-166`); deterministic feature resolver admitted (`sda-canonical-capability-feature-resolution-port.v1`); no model feature parser. | Text in `agent-objective-request.v1` `payload.objective` -> `{capability,input}` (structured-generation schema, `declare-agent-capability.sql:56-57`); for features: `capability-feature-authoring-request.v1` -> `canonical-capability-feature.v1` identities block (`SDA:...canonical-capability-feature-resolution-provider.mjs:38-75,82-99`) | `model.declare_capability_document` for the capability doc (`E:sql/migrations/declare-json-authoring-surface.sql:57-99,128-230`); feature bytes only have `model.declare_capability_feature` (pins scenarios, does not parse: MAP F.4, `E:sql/schema/declare-scenario.sql:253-286`) | Text lane live; feature parse absent; conveyor `featureBytes` hashed only (DECL-AUDIT:134-137,204) | Bind the admitted feature-resolution port (fix its missing overlay binding, `SDA:run-findings.md:14`) and declare a feature-resolution unit + migration writer for the parsed feature profile |
| 2. Capability identity / meaning | **C retired** (`author-one-scenario-candidate` child, SQL:203344); A available if bound. | `capabilityMeaning` (`bounded-scenario-meaning-request.v1`, expected-findings:94-96) -> capability envelope `$.semantics.authority.name/userStory/experience` (`E:sql/schema/authoring-procedures.sql:1740-1744`); nearest declared result `scenario-authoring-outcome.v1` | `model.author_capability_meaning` (`E:sql/schema/authoring-procedures.sql:1722-1773`); document surface `declare-json-authoring-surface.sql:176-185` | Dormant (fails `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`, run-findings:38-41) | Re-declare the projected model child (or bind port A) on `obtain-scenario-meaning-testimony`, plus candidate-install writer |
| 3. Scenario + Input->Event->Outcome | **C retired**; conveyor `model-invoker-port` dormant identity (`DECL-AUDIT:150-155`); A available if bound. | `bounded-scenario-meaning-invocation.v1` -> `scenario-meaning-testimony.v1` / `scenario-authoring-outcome.v1` (`E:docs/research/scenario-experiences/scenario-inventory.md:95-99`); conveyor intends `bounded-scenario-authoring-model-request` -> candidate fragment (DECL-AUDIT:102,206) | `model.declare_scenario` (`E:sql/schema/declare-scenario.sql:68-155,169-249`); `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-67`) | Inert (no candidate produced; trial `status:null`, `SDA:...conveyor-evaluation-trial-2026-09-21.md:9-23`) | Bind `obtain-one-scenario-authority-fragment-testimony` (or model-invoker-port) to a live connector and declare the candidate's install path |
| 4. Contracts / schemas | **C retired** (`author-one-scenario-solution` chartered to author authorities/operations/transformations/ports, DECL-AUDIT:148-149,190); A available if bound. | `bounded-scenario-solution-invocation.v1` -> `solution-authoring-outcome.v2` (scenario-inventory:100-103); document form `{id,schema}` (`declare-json-authoring-surface.sql:64,140-154`) | `model.declare_contract` (`E:sql/schema/declare-scenario.sql:37-66`); `model.configure_contract` (`E:sql/schema/authoring-procedures.sql:1314-1428`) | Absent (no unit authors a contract; DECL-AUDIT:145-146,207) | Declare a contract-candidate unit + output schema; writer exists |
| 5. `$.semantics` envelope | **None**; no model port produces an envelope. | `sidefx-semantic-definition.v1` `{address{id,kind,namespace},format,semantics}` (`E:sql/schema/declare-scenario.sql:20-23`) -> same envelope, content-addressed | `model.put_semantic_definition` (`E:sql/schema/declare-scenario.sql:2-35`); hand-built envelopes in `scaffold_capability` (`authoring-procedures.sql:265-316`) | Deterministic writer live; model envelope absent | Declare a model child/connector whose `normalizedResponse` binds to the `@semantics` argument (wrapper procedure or migration DML); no generic apply-model-output procedure exists |
| 6. Transformation AST (`json-expression-tree.v1`) | **C retired** (`obtain-scenario-solution-testimony`, SQL:203345); no live AST model unit; curate is identity (DECL-AUDIT:147-149). | `bounded-scenario-solution-invocation.v1` -> solution outcome carrying operations/transformations (`scenario-inventory:100-103`); expression in `$.semantics.expression`, profile `json-expression-tree.v1` (`authoring-procedures.sql:426`) | `put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` (`authoring-procedures.sql:1046-1110`); `add_mechanic`/`configure_mechanic` (`:1121-1215,:505-585`); provider-route transforms + normalize (`E:sql/migrations/declare-provider-binding-change-install.sql:245-279`) | Absent (AST authoring is nil; DECL-AUDIT:147-149,208) | Re-declare the solution model port or bind A; declare a mechanical-repair unit so `curate` applies a declared repair |
| 7. Execution authorities / operations / ports | **C retired** (same solution child); A available if bound. | `bounded-scenario-solution-request.v1` (carrierType, scenarioCandidate, authoringProfile, vocabularyAuthority, governedModelInvocationProfile) -> `solution-authoring-outcome.v2` (expected-findings:113-120) | `model.declare_scenario` `@operations`/`@port_bindings` (`declare-scenario.sql:127-155`); `model.scaffold_composed_capability` (`authoring-procedures.sql:1636-1668`); provider slots DML (`E:sql/migrations/declare-equity-provider-slot-requirements.sql:85-127`) | Absent (no port/provider authoring unit; DECL-AUDIT:150-155,209) | Re-declare the solution port + candidate install; operations/ports are writable today |
| 8. Providers / bindings / overlays | **None in the loop**: `provider add` is resolver-0 driving declared reads (no model); the proposal capability of the flywheel is not declared. A available if bound. | `provider-binding-change.v1` (providerId, capabilityId, bindingId, route.routeId, nativeShape, endpoint{host,method,pathPrefix,requestTemplate,safeHeaders,allowedResponseHeaders,timeout,maxBytes}, credential{referenceName,injectionRuleId,headerName,source,storeLocator,lifetime}, effectScope, outcomeContractId, mapping, provider{name,operations}) -> HELD/admitted route (`E:sql/migrations/declare-provider-binding-change-install.sql:51-89`; findings `SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29`) | `model.install_provider_binding_change` (`declare-provider-binding-change-install.sql:40-494`); `model.add_provider`/`bind_provider` (`authoring-procedures.sql:812-1036`); overlays by JSON_MODIFY (`E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:12-41`) | Deterministic six-stage flywheel live (`SDA:languages/typescript/src/kernel/install/provider-add.mjs:23-52`); model proposal absent (flywheel Phase 2 not installed, `provider-extraction...md:153-167`) | Publish `provider-binding-change.v1` as a kernel schema (Phase 0) and declare the proposal capability resolved through the Gemini connector (Phase 2) |
| 9. Interface / CLI display | **None**; conveyor preserves UX evidence only (DECL-AUDIT:156-158,210); A available if bound. | `$.semantics.cli` `{input.type,input.contract,input.path,display.select,display.as,defaults}` (`E:sql/schema/authoring-procedures.sql:677-717`; seed `:93`) -> same CLI document | `model.configure_interface` (`authoring-procedures.sql:677-741`); assembled by `analysis.capability_execution_declaration` (`E:sql/schema/assemble-execution-declarations.sql:49-51,148-161`) | Partial (static interface; no authoring unit) | Declare a CLI-document candidate contract + model unit; writer exists (also reachable via `declare_capability_document` `cli` member) |
| 10. Fixtures / proof obligations | **None**; solution feature requires attributable representation findings (`expected-findings:121-124`); proof awareness is an alignment dimension (`E:docs/capability-authoring-evaluation-circuit.md:93`). A available if bound. | `consumer-capability-fixtures.v1` fixtures [{fixtureId,input,expected{disposition,terminalScenarioId,scenarioSequence,outcomeAssertions[{conditionId,path,operator,value}]}}] (`authoring-procedures.sql:124-126`; `E:sql/schema/install-scenario-change.sql:46-63`) -> fixture rows | `model.add_example` (`authoring-procedures.sql:749-801`); `$.fixtures` block of `model.install_scenario_change` (`install-scenario-change.sql:46-63`) | Deterministic writer live; model fixtures absent | Declare a fixture/proof candidate output contract and its install in the candidate write seam |
| 11. Alignment evaluation / convergence distance | **None**. Ten dimensions + convergence distance are conceptual only (`capability-authoring-evaluation-circuit.md:82-129`); multi-model broadcast mechanism exists but no evaluation capability. | Candidate set (one per model/provider) -> alignment result: ten dimensions + convergence distance + receipt (no contract exists) | **No writer.** Nearest receipt pattern: `put_semantic_definition 'AUTHORITY'` receipt (`install-scenario-change.sql:64-65`); durable append port R1 unfiled (`E:docs/implementation-plan-capability-demand-flywheel.md:341-349`) | Absent (no dimensions, no convergence distance, no receipt; READINESS:51; DECL-AUDIT:162,212) | Declare the evaluation capability + result contract + a receipt writer; then wire multi-model broadcast via the concurrent-dispatch work |
## 2. Per-altitude detail

### Altitude 1 - Intent / feature parsing (user text, voice later)

**Consumes / must produce.** The live lane consumes free text in
`agent-objective-request.v1` (`payload.objective`, minLength 1; optional `visibleCapabilities`):
`E:sql/migrations/declare-agent-capability.sql:37`. The model request declares the visible set
literally in the system prompt and a structured-generation JSON schema `{capability,input}`;
temperature 0, 4096 max output tokens, 60 s timeout, one attempt, no substitution:
`declare-agent-capability.sql:56-90` (visibility-rendered variant
`E:sql/migrations/declare-agent-relevance-filter.sql:146-187`). The feature side has no model
contract in either repo: `featureBytes` is hashed only into the conveyor's `lineageDigest`
(DECL-AUDIT:62-64; `expected-findings.md:72-73`), and no feature/Gherkin parser exists in the
estate procedures (MAP F.4: `declare_capability_feature` stores bytes and pins already-declared
scenarios, `declare-scenario.sql:265-283`). The admitted deterministic parser is
`sda-canonical-capability-feature-resolution-port.v1`: carrier `capability-feature-authoring-request.v1`
+ `featureReference`, configuration `governedRootRefs`; output `canonical-capability-feature.v1`
with identities `{capabilityId,scenarioId,inputId,inputContractId,eventId,eventAuthorityId,outcomeId,outcomeContractId}`
(`SDA:languages/typescript/runtimes/node/canonical-capability-feature-resolution-provider.mjs:38-75,82-120`;
catalog `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:585-597`;
registry `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:396-400`).

**Where the model invocation sits.** Text: placement B, live. Voice: no transcription/STT path
exists anywhere; the estate's speech work is generation (TTS) and a voice carrier is
projected/planned with the invariant that the transcript becomes the same objective input
(`E:docs/product-flywheel.md:129-141`; AUDIT section 1.2). Feature parsing: no model; the
deterministic feature-resolution port is admitted but its consumer
(`author-capability-candidate-from-feature-reference`) currently fails with
`SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING` for that port
(`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:14`). To use placement A
here you must declare a scenario port binding `sda-generic-llm-connector-port.v1` with
configuration `{connectorAuthorityRef,requestPath,lineageMode:"retain-external-execution",
credentialsMode:"external-reference-only",resultPath}` (`generic-llm-connector-port.conformance.test.mjs:10-15`)
and fund the connector's credential reference; the connector resolves credentials through its own
environment-credential port, so vault sourcing requires the estate credential authority path
(`E:sql/migrations/declare-credential-capabilities.sql:308-319`;
`E:sql/migrations/switch-credential-authorities-to-vault.sql:1-25`).

**Declared artifacts around it.** Contract + CLI text binding (`declare-agent-capability.sql:37,211`),
authority-transformation port for the request builder, composed child invocation
(`:164-166`), declared read for resolution (`resolve-proposed-capability-port`,
`:166`), routing (`:212`), and the relevance guard asserting the filter precedes the builder
(`E:sql/migrations/declare-agent-relevance-guard.sql:3-19`). Observation: cell in=/out= plus
`provider-exchange-shape.v1` (request/response) for the LLM exchange; no `modelResponse`
(`run-findings.md:84,100`).

**Writer.** `model.declare_capability_document` (one `sidefx-capability-authority.v1` document:
`declare-json-authoring-surface.sql:57-99,128-230`), `model.declare_capability_feature`
(`declare-scenario.sql:253-286`). No writer consumes a parsed feature.

**Status / smallest declaration.** Text lane live, single-target (admits only
`resolve-equity-market-price-evidence`; generalization is plan unit CD-A4,
`E:docs/implementation-plan-capability-demand-flywheel.md:255`). Smallest declaration that makes
model feature parsing real: repoint the retired overlay binding for
`sda-canonical-capability-feature-resolution-port.v1` or bind the feature-resolution unit to
placement A, and add a migration that installs the parsed feature profile through
`declare_capability_feature`/`put_semantic_definition`.

### Altitude 2 - Capability identity and meaning

**Consumes / must produce.** The retired sibling carrier `bounded-scenario-meaning-request.v1`
requires `carrierType`, `scenarioIdentity`, `scenarioIntent`, `capabilityMeaning`,
`declaredConnectors`, `vocabularyAuthority`, `governedModelInvocationProfile`; its scenarios are
`admit-scenario-meaning-boundary` -> `construct-scenario-meaning-request` ->
`obtain-scenario-meaning-testimony` -> `resolve-scenario-candidate-disposition`, with output
`scenario-authoring-outcome.v1` (`expected-findings.md:93-99`;
`E:docs/research/scenario-experiences/scenario-inventory.md:95-99`). The DB meaning shape the model
must eventually produce is the capability envelope `$.semantics.authority`: `name`,
`userStory{actor,intent,outcome}`, `experience{experienceId,actor,promise,observableConditions[]}`
(`authoring-procedures.sql:1740-1744`; scaffold seed `:83-92`).

**Placement.** C, retired: `obtain-scenario-meaning-testimony` -> `obtain-governed-model-response`
was retired at `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344`; live run
returns `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING` with no model exchange
(`run-findings.md:38-41`). Placement A is admitted but unbound by any estate row (no SQL
reference to `sda-generic-llm-connector-port.v1` outside docs). Placement B is live as a child of
the agent lane; the smallest way to use it here is to invoke
`obtain-governed-model-response` as a composed child with a meaning-request contract, mirroring
`declare-agent-capability.sql:164-166`.

**Declared artifacts.** For B reuse: the child's own contracts/authority/ports are declared
(`compose-declared-projection-chain-bindings.sql:14-21`); the parent needs an input contract, a
composed `invoke-scenario` operation, a port binding for any request builder, and a binding of the
child's normalized response. For A: port binding + connector authority reference; no estate
credential-authority row exists for the connector's own `LOC_GEMINI_API_KEY` reference yet (the
roster in `CONNECTOR:config/provider-authority.json:3-18` is the connector package's, not the
estate vault's).

**Writer.** `model.author_capability_meaning` (`authoring-procedures.sql:1722-1773`) rewrites the
CAPABILITY envelope, mints a definition + estate membership, updates the capability version, and
retires scaffold feature profiles. JSON surface calls it (`declare-json-authoring-surface.sql:176-185`).

**Status / smallest declaration.** Dormant. Smallest: re-declare the retired projected child for
`obtain-scenario-meaning-testimony` (or a new meaning contract bound to placement A/B) plus the
candidate-install write (see section 4 dependency order step 0).

### Altitude 3 - Scenario and Input -> Event -> Outcome boundaries

**Consumes / must produce.** Candidate invocation carrier `bounded-scenario-meaning-invocation.v1`
-> `scenario-meaning-testimony.v1` (sibling);
the conveyor's intended identity result is `bounded-scenario-authoring-model-request` produced by
`construct-bounded-scenario-authoring-request`, consumed by
`obtain-one-scenario-authority-fragment-testimony` (DECL-AUDIT:102,141-144,206). The DB row shapes
the model output must eventually become are the `@scenario` JSON of `model.declare_scenario`
(`scenarioId,name,inputId,inputContract,eventId,eventAuthority,outcomeId,outcomeContract,terminal,root,
given,when,then,variants[]`) plus `@operations` (`{operationId,kind,portId|scenarioId}`) and
`@port_bindings` (`{portId,platformCapabilityId,configuration}`)
(`E:sql/schema/declare-scenario.sql:80-88,127-155,217-237`; document form
`declare-json-authoring-surface.sql:65-70,156-174`).

**Placement.** C, retired (same child as altitude 2); the conveyor's `model-invoker-port` is
dormant and bound to the no-op `transform-conveyor-evidence`
(DECL-AUDIT:150-155; `expected-findings.md:74-82`). A available if bound; B live as a child.

**Declared artifacts.** Port bindings for the construct/inspect/admit units; outcome variants and
classification (`declare-scenario.sql:217-237`); routing (`$.semantics.routing`) is hand JSON
DML (`E:sql/migrations/declare-two-child-routing-proof.sql:82-117`;
`E:sql/migrations/emit-declared-routing.sql:5-31`). Observation: cell in=/out= only while the
model is declared through transformations; a nested child produces provider shapes
(`expected-findings.md:78-82`).

**Writer.** `model.declare_scenario` (`declare-scenario.sql:68-251`);
`model.install_scenario_change` (`install-scenario-change.sql:4-67`). Admission for
scenario-registration is pinned to `say-hello-world`, non-root terminal, exact port digest
(AUDIT section 4.2; `E:sql/migrations/declare-change-family-admission.sql:20-83`).

**Status / smallest declaration.** Inert; the trial produced no candidate and `status:null`
(`SDA:docs/observability-capability-coverage-2026-09-21/conveyor-evaluation-trial-2026-09-21.md:9-23`).
Smallest: bind `obtain-one-scenario-authority-fragment-testimony` to placement A (or restore the
B child) and declare an admitted install for the produced scenario (generalize the
scenario-registration kind, or install by migration DML).

### Altitude 4 - Contracts / schemas

**Consumes / must produce.** The solution sibling consumes `bounded-scenario-solution-invocation.v1`
and produces `solution-authoring-outcome.v2` (scenario-inventory:100-103); its charter explicitly
includes authoring artifacts (DECL-AUDIT:148-149,190). The document shape for a DB contract is
`{id, schema}` (`declare-json-authoring-surface.sql:64,140-154`); the model must produce a JSON
Schema 2020-12 document plus its declared id (shape precedent:
`declare-scenario.sql:37-66`; schema closure `E:sql/schema/contract-schema-closure.sql`).

**Placement.** C retired; no unit authors a contract today (DECL-AUDIT:145-146,207). A/B as above.

**Declared artifacts.** `model.declare_contract` requires the schema JSON and mints
`content_object` + `schema_object` + `contract` + `contract_version` with
`$.semantics.schema_digest` (`declare-scenario.sql:37-66`). Revision via
`model.configure_contract` (add/remove payload properties; re-points the face,
`authoring-procedures.sql:1314-1428`). No model-specific outcome contract exists for a
contract candidate.

**Writer / status.** Writers live and deterministic; model authorship absent. Smallest: declare a
contract-candidate carrier/outcome pair and a unit that binds model output into
`declare_contract` (or into a migration).

### Altitude 5 - Semantic authority envelope (`$.semantics`)

**Consumes / must produce.** Everything the database reads is a `sidefx-semantic-definition.v1`
envelope `{address{id,kind,namespace},format,semantics:{...}}` (`declare-scenario.sql:20-23`;
capability hand form `authoring-procedures.sql:265-316`). The capability envelope carries
`authority`, `cli`, `contributions`, `scenario_members` (scaffold), later `routing`, and after
meaning authoring `cli`/`scenario_members` are nulled (`authoring-procedures.sql:1740-1744`; MAP
A.2). The model must produce the `semantics` object; no model contract currently exists at this
altitude.

**Placement.** None. There is no model port whose output is bound into an envelope; the nearest
model children produce testimony outcomes, not envelopes (C). A/B can be bound if a wrapper
procedure takes the model's `normalizedResponse` as the `@semantics` argument.

**Declared artifacts.** Port binding of type `sda-authority-transformation-port.v1` can compose
expressions but cannot write rows; the write must be a procedure/migration call. The
`declare_capability_document` path is the only JSON surface and it delegates to named procedures
(`declare-json-authoring-surface.sql:81-230`); the document never reaches a definition envelope
(MAP B.1; `declare-json-authoring-surface.sql:1-12`).

**Writer / status.** `model.put_semantic_definition` live (`declare-scenario.sql:2-35`); model
envelope absent. Smallest: declare a wrapping writer procedure (or migration DML) that accepts the
model-produced semantics JSON and calls `put_semantic_definition` for the target kind; then bind a
model child/connector to its input.
### Altitude 6 - Transformation AST (`json-expression-tree.v1`)

**Consumes / must produce.** The solution sibling's carrier (`bounded-scenario-solution-request.v1`
with `scenarioCandidate`, `authoringProfile`, `vocabularyAuthority`, `governedModelInvocationProfile`)
-> `solution-authoring-outcome.v2` (expected-findings:113-120); it is chartered to author
operations/transformations/port requirements (DECL-AUDIT:148-149). The DB artifact is the
transformation envelope `$.semantics.expression` under profile `json-expression-tree.v1`
(`authoring-procedures.sql:425-426`; MAP A.1 row 17) plus the normalized
`transformation_root`/`_expression_node`/`_expression_child` rows
(`authoring-procedures.sql:1046-1110`).

**Placement.** C retired (`obtain-scenario-solution-testimony` -> `obtain-governed-model-response`,
SQL:203345); `inspect`/`curate` are identity (DECL-AUDIT:147-149,208). A available if bound:
declare a port binding `sda-generic-llm-connector-port.v1` with `resultPath` inside the candidate
carrier, then a writer that reads the bound evidence and calls
`put_semantic_definition 'TRANSFORMATION'` + `normalize_transformation_expression`.

**Declared artifacts.** Transformation ports/bindings; endpoint/credential irrelevant here;
fixtures are proof at altitude 10. Observation: cell outcome carrying the model evidence (A) or
nested provider shapes (B); AST nodes are not separately observed.

**Writer / status.** `put_semantic_definition 'TRANSFORMATION'` + `normalize_transformation_expression`
(`authoring-procedures.sql:1046-1110`), `add_mechanic`/`configure_mechanic`
(`:1121-1215,:505-585`), provider-route transformation + normalize in the provider installer
(`declare-provider-binding-change-install.sql:245-279`). Model AST authorship absent; no
mechanical repair (curate identity). Smallest: bind the solution model port and declare one
mechanical repair unit.

### Altitude 7 - Execution authorities / operations / ports

**Consumes / must produce.** `bounded-scenario-solution-request.v1` ->
`solution-authoring-outcome.v2` (expected-findings:113-120). The DB artifacts are
`execution_authority` + `execution_authority_version` + `execution_operation` +
`operation_port_invocation` / `operation_scenario_invocation` (`declare-scenario.sql:127-155`;
`authoring-procedures.sql:1636-1668`) and `model.port`+`port_version` envelopes at `$.semantics`
(platform capability id + configuration; MAP A.1 rows 16, 19).

**Placement.** C retired; no live unit (DECL-AUDIT:150-155,209). A/B bindable through the
solution port; the operations JSON is small enough to be model-produced but the write must be
`declare_scenario`/DML.

**Declared artifacts.** `@operations` must cover every operation or `declare_scenario` throws
`SCENARIO_OPERATION_BINDING_NOT_DECLARED` (`declare-scenario.sql:146-148`); provider slots are
retained only as migration DML (`declare-equity-provider-slot-requirements.sql:85-127`; MAP A.1
row 23). Observation: operation/provider cells appear only at mechanic/provider altitude
(`run-findings.md:102`).

**Writer / status.** `model.declare_scenario`, `model.scaffold_composed_capability`
(`authoring-procedures.sql:1581-1710`), `model.bind_provider` (`:958-1036`). Model authorship
absent. Smallest: re-declare the solution port + a candidate install.

### Altitude 8 - Providers / bindings / overlays

**Consumes / must produce.** The change document `provider-binding-change.v1` fields read by the
installer: `providerId`, `capabilityId`, `outcomeContractId`, `bindingId`, `route.routeId`,
`nativeShape`, `endpoint{host,method,pathPrefix,requestTemplate,timeoutMilliseconds,maxResponseBytes,
safeHeaders,allowedResponseHeaders}`, `credential{referenceName,injectionRuleId,headerName,source,
storeLocator,lifetimeMilliseconds}`, `effectScope`, `mapping`, optional `provider{name,operations}`
(`E:sql/migrations/declare-provider-binding-change-install.sql:51-76`). The author stage adds
`observedSample` and `preflight{input,expected}` and refuses with named findings
`CANONICAL_MAPPING_ABSENT`, `NATIVE_PATH_NOT_OBSERVED`, `NATIVE_TYPE_MISMATCH`,
`SECRET_MATERIAL_REJECTED`, `OUTCOME_CONTRACT_SCHEMA_UNRESOLVED`
(`SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29`; AUDIT section 4.2). The model
placement proposed by the flywheel is a declared proposal capability (snippet + outcome contract
-> candidate change document) "resolved through the estate's existing Gemini connector"
(`provider-extraction-flywheel-2026-09-20.md:153-160`).

**Placement.** None today: `provider add` is resolver-0 driving declared reads with no model
(`SDA:languages/typescript/src/kernel/install/provider-add.mjs:1-21,23-52`; AUDIT section 3.1).
A is available (node, admitted) but the estate has no SQL row naming it; B is the live Gemini lane.

**Declared artifacts.** Publish `provider-binding-change.v1` as a kernel schema (flywheel Phase 0,
`provider-extraction-flywheel-2026-09-20.md:136-143`), a proposal capability with that outcome
contract (Phase 2), endpoint/credential injection rules, and the six-stage lifecycle; a HELD
result installs nothing (`E:docs/provider-add-flywheel.md:79-93`;
`provider-add.mjs:200-216`).

**Writer.** `model.install_provider_binding_change` (`declare-provider-binding-change-install.sql:40-494`),
`model.add_provider`/`model.bind_provider` (`authoring-procedures.sql:812-1036`), overlay bindings
by `JSON_MODIFY` (`bind-credential-vault-mechanic-and-realization.sql:12-41`), provider-slot
tables by migration DML (`declare-equity-provider-slot-requirements.sql:85-127`; MAP A.1 row 23).

**Status / smallest declaration.** Deterministic provider flywheel is the only working reviewed
write path (`READINESS:352-353`); model proposal absent and no proposal capability is declared
(flywheel Phase 2). Smallest: Phase 0 schema + Phase 2 capability binding placement A/B, with
Phase 1 ground truth first (one hand-written binding: `provider-extraction-flywheel-2026-09-20.md:145-151`).
### Altitude 9 - Interface / CLI display

**Consumes / must produce.** The declared CLI document is `$.semantics.cli`:
`{"display":{"select","as"},"input":{"type","contract","path"},"defaults":...}` written by
`model.configure_interface` (`authoring-procedures.sql:677-717`), seeded by the scaffold
(`:93`), assembled into `interfaces.authority.json` from `$.semantics.cli`
(`E:sql/schema/assemble-execution-declarations.sql:49-51,148-161`); the document surface carries
the same member as `cli` (`declare-json-authoring-surface.sql:63,191-214`). A model authoring this
altitude must produce that CLI JSON from the capability meaning.

**Placement.** None. The conveyor only preserves presentation evidence
(`preserve-stable-capability-authoring-user-experience`, DECL-AUDIT:120,156-158). A/B bindable like
other altitudes.

**Declared artifacts.** Interface authority + `sda-json-cli.v1` platform capability
(`authoring-procedures.sql:117-120`); display reading declared through the same envelope.
Observation: interface delivery is a delivery phase, not a provider exchange.

**Writer / status.** `model.configure_interface` live (`:677-741`); model authorship absent.
Smallest: declare a CLI candidate member in the candidate document and validate before
`configure_interface` (the `declare_capability_document` path already gates on digest and
uniqueness, `declare-json-authoring-surface.sql:187-214`).

### Altitude 10 - Fixtures / proof obligations

**Consumes / must produce.** Fixture shape `consumer-capability-fixtures.v1`:
`fixtures[{fixtureId,input,expected{disposition,terminalScenarioId,scenarioSequence,
outcomeAssertions[{conditionId,path,operator,value}]}}]`
(`authoring-procedures.sql:124-126`; change document `$.fixtures`
`install-scenario-change.sql:46-63`). Proof awareness is an alignment dimension
(`capability-authoring-evaluation-circuit.md:93`); the solution feature explicitly requires an
attributable representation finding carrying the raw response digest when the provider returns
unadmissible content (`expected-findings.md:121-124`).

**Placement.** None live; model fixtures are not authored today. A/B bindable; observation of a
fixture run is the normal cell/edge testimony (fixtures are inputs, not providers).

**Declared artifacts.** Fixture definition owned by the capability/scenario definition
(`owner_definition_pk`); in the change family, fixture ids must be scenario-prefixed and must not
already be owned (`install-scenario-change.sql:53-55`; AUDIT section 4.2).

**Writer / status.** `model.add_example` (`authoring-procedures.sql:749-801`) and the
`$.fixtures` block of `model.install_scenario_change` (`install-scenario-change.sql:46-63`) are
live; model fixtures absent. Smallest: add the fixture member to the candidate install DML.

### Altitude 11 - Alignment evaluation / convergence distance

**Consumes / must produce.** Nothing declared. The design requires ten dimensions (intent,
scenario, semantic-altitude, estate, topology, authority, provider, proof, novelty, admission)
and a convergence distance computed from repair counts (semantic repairs, unnecessary identities,
missing contracts, topology repairs, proof gaps, human semantic corrections)
(`E:docs/capability-authoring-evaluation-circuit.md:82-129`); governance profiles G0-G5 derive from
authoring evidence (`:229-256`). Multi-model evaluation is a concurrent broadcast of the same
authoring request across providers (`:268-304`); the model-evaluation circuit defines the receipt
and disposition profile (`E:docs/model-evaluation-circuit.md:11-63,687-754`). No contract exists
for any of these.

**Placement.** None. The broadcast mechanism exists: declaration-controlled concurrent dispatch
(graph v2 `dispatchAuthorities` with `mode: concurrent`, `maximumActiveBranches`, `all-required`
join) is implemented and tested (`SDA:languages/typescript/test/conformance/semantic-execution-graph-concurrent-dispatch.test.mjs:1-16,111-158`;
policy `SDA:languages/typescript/runtimes/node/semantic-execution-graph/graph-dispatch-policy.mjs`;
design `SDA:docs/declaration-controlled-concurrency-design-2026-09-21.md:92-133,375-389`) and the
estate has a live serial->concurrent switch unit (`E:sql/migrations/switch-dispatch-pair-demo-concurrent.sql:1-19,75-89`;
declaration `E:sql/migrations/declare-dispatch-pair-demo.sql:199-216`).

**Declared artifacts.** None. Needed: an evaluation capability consuming candidate(s) and producing
the ten dimensions + convergence distance + correction receipt; a result contract; a receipt
writer (nearest pattern `put_semantic_definition 'AUTHORITY'`, `install-scenario-change.sql:64-65`);
the durable append port R1 is an unfiled SDA request (`implementation-plan-capability-demand-flywheel.md:341-349`).

**Writer / status.** No writer; absent (`READINESS:51`; DECL-AUDIT:162,212; trial verdict
`SDA:...conveyor-evaluation-trial-2026-09-21.md:37`). Smallest: declare the evaluation capability +
contract + receipt DML, then broadcast with the concurrent-dispatch profile.

## 3. Reuse inventory (precedents to copy, in dependency order)

| Precedent | What is proven | Reuse at altitudes | Evidence |
| --- | --- | --- | --- |
| `request-capability-from-objective` text -> intent lane | Free text -> declared relevance read -> governed Gemini request -> generic EXISTS resolution -> ADMITTED/REFUSED route; live 2026-09-21 (exit 0, Gemini 200) | 1 (live), and as the template for every "model output -> resolution -> route" unit | `E:sql/migrations/declare-agent-capability.sql:37,56-99,164-166,211`; `E:sql/migrations/declare-agent-relevance-filter.sql:86-120,146-187`; `SDA:...run-findings.md:84` |
| `author-one-scenario-candidate` / `author-one-scenario-solution` | Live model children (structured generation) for scenario meaning and solution artifacts; carriers/outcomes declared; projections retired and failing closed | 2, 3, 4, 6, 7 (contracts, authorities, AST); their carriers are the closest existing contracts | `SDA:...expected-findings.md:91-128`; `E:docs/research/scenario-experiences/scenario-inventory.md:95-103`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344-203345` |
| `generic-llm-connector` (Gemini) | ADMITTED node-only port; direct `llm` invocation with default response provider; request/response schemas (`model-request.schema.v1.json`, `model-response.schema.v1.json`); live-proven package | Any altitude as the cheapest admitted model placement (A); requires only a port binding + connector authority ref | `SDA:...sda-platform-capabilities.semantic-authority.json:412-425`; `SDA:...node-mechanic-registry.authority.v1.json:301-311`; `SDA:...generic-llm-connector-provider.mjs:39-100`; `CONNECTOR:config/provider-authority.json:3-18`; `E:docs/sidefx-public-demo-readiness.md:81` |
| Provider-extraction flywheel | Model proposes `provider-binding-change.v1`; estate grades field-by-field and returns HELD findings; `provider add` six-stage lifecycle creates, preflights and verifies live | 8 (providers) and as the reviewable-candidate template for every altitude ("model proposes; estate disposes") | `SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29,41-65,134-167,198-207`; `SDA:languages/typescript/src/kernel/install/provider-add.mjs:23-52`; `E:docs/provider-add-flywheel.md:79-93` |
| Concurrent-dispatch multi-model broadcast | Graph v2 `dispatchAuthorities` (concurrent, bounded branches), `all-required` join, tested in Node (+Go/C#/Python/Java conformance); estate serial->concurrent switch migration | 11 (multi-model broadcast) and any fan-out authoring; model multiplicity is estate data | `SDA:...semantic-execution-graph-concurrent-dispatch.test.mjs:1-16,111-158`; `SDA:docs/declaration-controlled-concurrency-design-2026-09-21.md:1-19,92-133`; `E:sql/migrations/switch-dispatch-pair-demo-concurrent.sql:1-19,75-89`; `E:sql/migrations/declare-dispatch-pair-demo.sql:199-216` |
| `declare_capability_document` JSON authoring surface | One JSON document -> all rows; idempotent digest gate; proven 95 s T0->verified | 1, 2, 4, 5, 9, 10 as the install shape for model-produced candidates | `E:sql/migrations/declare-json-authoring-surface.sql:57-99,128-230`; `E:docs/implementation-plan-capability-demand-flywheel.md:198-203` |
| Family authoring procedures | Every product altitude has a live deterministic writer (contracts, scenarios, AST, authorities, ports, providers, fixtures, meaning, interface) | 2-10 as writers once a candidate install exists | MAP section B.1 (`authoring-procedures.sql:33-1773`; `declare-scenario.sql:2-286`) |

## 4. Dependency order for wiring altitudes one by one

0. **Admitted write seam (gate for all altitudes).** No invocation writes a capability; growth
   remains the migration lifecycle and no declared change kind admits capability/feature/contract/
   AST candidates (AUDIT section 3.2, 4.2; `implementation-plan-capability-demand-flywheel.md:405-410`).
   Choose: formalize the trusted migration path or add a candidate change kind. This is the one
   architectural decision before wiring anything.
1. **Altitude 1 (text live; feature parse).** Fix the missing overlay binding for
   `sda-canonical-capability-feature-resolution-port.v1` (`run-findings.md:14`) and declare the
   feature-resolution unit on the conveyor (`transform-scenario-request` is unbound,
   DECL-AUDIT:136-137,204).
2. **Altitudes 2-3 (meaning, scenario boundaries).** Re-declare the retired
   `obtain-*-testimony` projected children (or bind A/B) so a candidate exists at all; the
   conveyor trial says no candidate is produced today
   (`conveyor-evaluation-trial-2026-09-21.md:5,21-23`). In parallel restore the conveyor route
   topology (`resolve-governed-scenario-route`, transitions/projection bindings,
   DECL-AUDIT:215-229) if the conveyor is the orchestrator.
3. **Altitudes 4-6 (contracts, envelopes, AST).** Declare candidate output contracts
   (`bounded-scenario-solution-request.v1` is the precedent) and install through
   `declare_contract`/`put_semantic_definition`/`normalize_transformation_expression`.
4. **Altitude 7 (authorities/ports), then 8 (providers/overlays).** Solution authoring first;
   providers second via the extraction flywheel Phases 0-2.
5. **Altitudes 9-10 (interface, fixtures).** Attach to the candidate document so review has a
   display and a proof obligation.
6. **Altitude 11 (alignment).** Last: consumes candidates from 1-10, needs a receipt writer (R1)
   and the concurrent broadcast profile; the trial's "no alignment evidence" is the current
   baseline (`conveyor-evaluation-trial-2026-09-21.md:37,48`).

## 5. Top risks

1. **No write seam / no auto-authoring law.** Invocation sessions are read-only and roll back; the
   only in-loop durable write is the vault (AUDIT section 5.2; `implementation-plan-capability-demand-flywheel.md:90-96,405-410`).
   Without step 0, every wired model still produces testimony, not rows.
2. **Retired projections and fail-closed model ports.** The only authoring model children are
   retired with no projection folder in any commit; live runs prove
   `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING` (SQL:203342-203346,203419-203420;
   `run-findings.md:35-56`; `expected-findings.md:33-39`). Restoring them is estate row work, not
   a path edit.
3. **Observation honesty gap.** `modelResponse` is declared but never emitted; the model answer
   arrives base64 inside `responseShape.body`; mechanic/provider cells are absent unless the
   altitude is requested (`run-findings.md:100-102`). Wiring models without promoting the response
   shape leaves the alignment circuit blind.
4. **Credential exposure and guard blind spots.** The author-stage secret check is a name denylist
   and misses `X-RapidAPI-Key`-shaped headers; the prompt itself is the largest exposure surface;
   the workspace change file persists after the run (`provider-extraction-flywheel-2026-09-20.md:225-316`).
   Vault sourcing is installed (`switch-credential-authorities-to-vault.sql:1-25`;
   `config/kernel-vault-references.json:4-11`), but does not protect secrets pasted into prompts
   or change documents.
5. **Conveyor route topology is empty live.** `transitions: []`, `projectionBindings: []`, 41/71
   transformations unbound; only the root cell executes
   (DECL-AUDIT:24-29,81-83,215-229), so the orchestration skeleton cannot advance without
   re-declaration from database-held bytes.

## 6. Bottom line

- Text -> intent is real and live; every other altitude is dormant, inert, or absent as a model
  placement, while its deterministic DB writer already exists.
- The cheapest admitted placement at any altitude is `sda-generic-llm-connector-port.v1` (node
  only, `llm` invocation, request/response schemas published, Gemini adapter bundled); the live
  production lane is the governed HTTP exchange behind the projected
  `execute-projected-model-provider-attempt` child.
- "Model proposes; estate disposes" has one working precedent at full lifecycle depth:
  `provider add` (altitude 8). Copy it outward altitude by altitude, after declaring the
  candidate-install write seam (step 0).