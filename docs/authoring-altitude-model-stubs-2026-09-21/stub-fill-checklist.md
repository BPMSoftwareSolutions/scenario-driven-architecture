# Stub fill-in checklist: declared stubs -> working machinery

**Date:** 2026-09-22. **Read-only research.** One artifact created: this file. No DB writes, no commits,
no edits elsewhere. The write-seam agent's in-flight files (`sql/migrations/*skeleton*`, `*stubs*`,
`*candidate-read*`, `docs/authoring-altitude-model-stubs-2026-09-21/write-seam-skeleton.md`) were neither
read nor modified; where this checklist names a refusal code it is the code the design docs define, and
the skeleton's literal string is authoritative once declared.

**Purpose.** Every stub declared by this wave (six writer kinds, three placement procedures,
`candidate.read`, `select-authoring-tool`, TOOL bindings) plus the eleven declared altitude stubs and
their awaiting swap-in paths is turned into a fill-in work order here: declaration, refusal, exact body
to write, dependencies, verification query + lane event, effort class, and phase/turn. Later turns only
replace bodies.

**Sources.** `docs/authoring-tools-implementation-plan-2026-09-21.md` (phases C0-C7, agents W1-W8);
`docs/estate-mcp-and-database-expressiveness-2026-09-21/crud-operations.md` (C0-C7 validated SQL) and
`revised-tool-plan.md`; `docs/model-at-each-authoring-altitude-2026-09-21/` (`altitude-model-placement-sql.md`
mechanisms A/C/D, `candidate-admit-pipeline.md` §B.2 admission predicates and §C.2 receipt shapes,
`altitude-model-map.md`, `altitude-model-crud.md`, `analysis.md` Appendix A); `docs/llm-authoring-tools-2026-09-21/`
(`tool-to-altitude.v1.json`, `tool-registry-and-write-sql.md`, `tool-execution-and-write-path.md`);
`docs/authoring-altitude-model-stubs-2026-09-21/` (`analysis.md`, `inspection.sql`, `swap-in-plan.md`);
`docs/observability-capability-coverage-2026-09-21/run-findings.md`. Estate citations are `E:` = `C:\lab\repos\sfx-embody`.

**Classification legend** (as in the placement doc): EXISTING PROCEDURE = call a declared `model.*`
procedure; DERIVED DML = cited migration performs the identical write; PROPOSED = no writer exists yet.

**Effort classes:** **S** = one append/re-put + one relink or one small statement; **M** = multi-row loop
or boot-authority re-mint or admission+grant pair; **L** = new installer/placement procedure with a
multi-table write set, guards, and receipts.

**Verify convention.** Every fill-in is proven twice: (a) an inspection query (per-row citations below),
(b) an invocation or lane event through the installed kernel (`run-declared-change` mode output,
`sfx capability invoke/observe`, or the SSE lane at `http://localhost:8787/events`).

---

## 1. Topological build order

Each item is buildable when reached; database installs are serialized by the coordinator (plan §3).

| Order | Item | Depends on |
| ---: | --- | --- |
| P | P-prep: install `extend-observation-failure-testimony`, reinstall/switch kernel; lane shows failure testimony + `modelResponse` | — |
| 0 | C0 withdrawal + boot-authority re-mint; SDA schema deletions; `list-tools` re-pointed to `TOOL` rows | P |
| 1 | Three placement procedures (bodies; no fill-in deps; can be authored in parallel) | 0 (for installs), conventions |
| 2 | TOOL bindings (C1) | 0 |
| 3 | `candidate.read` (C3 read-row half) | 0 |
| 4 | `select-authoring-tool` + lane projection (C2) | 2 |
| 5 | Candidate filing rehearsal (live kind) + `candidate-decision` receipt + ACCEPTED gate (C6 §7.1 pulled to C4) | 3, 4 |
| 6 | `capability-authoring` kind (C4, first executable kind) | 5 |
| 7 | `contract-change`, `scenario-authoring`, `transformation-change`, `execution-authority-change`, `feature-binding-change` (C5) | 6 |
| 8 | Altitude swaps: 1, 8 (admitted today) then 2, 5, 4, 3, 6, 7, 9, 10, then 11 (C6 kinds) | 1, 7 (altitude-dependent), 8 |
| 9 | `alignment-evaluation` + `candidate-decision` installers, convergence read, ACCEPTED-gate hardening (C6); C7 MCP on trigger | 7 |

---

## 2. Wave-declared stubs (to be declared by the write-seam skeleton)

Each row: **declared** = kind/procedure/read/route + contract + refusal codes; **fill-in** = the body to
write and the exact calls, in order. The skeleton declares the rows and refusal strings; fill-in replaces
the body only.

### 2.1 Six writer kinds (C4/C5; declaration template `crud-operations.md` §5.1, predicates
`candidate-admit-pipeline.md` §B.2, installer bodies `crud-operations.md` §5.2)

| # | Kind | Declared (read / contracts / installer / refusals) | Fill-in: admission predicate | Fill-in: installer body (ordered) | Depends on | Verification | Effort | Phase / turn |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `capability-authoring` | `admit-capability-authoring-change`; `capability-authoring-change.v1` + `-installed.v1`; `install-capability-authoring-change` -> `model.install_capability_authoring_change`; guards `CAPABILITY_AUTHORING_TRANSACTION_REQUIRED/_DOCUMENT_REQUIRED`; kernel HELD `DECLARED_CHANGE_ADMISSION_HELD:capability-authoring:<reason>`; gate `CANDIDATE_ACCEPTANCE_REQUIRED` / `CANDIDATE_NOT_ACCEPTED` | capability id unowned (refuse REPLACE unless an ACCEPTED candidate receipt authorizes); >=1 scenario; contracts uniquely identified; every operation bound by a `portBindings[]`; authority/port/contract references resolve; no secret-shaped keys/values (value-shape scan + deny `allowedRequestHeaders` ending `-key/-token/-secret`); `candidateId`+`bundleDigest` match an ACCEPTED receipt | assert `@@TRANCOUNT=1/XACT_STATE()=1`; `JSON_VALUE(@document,'$.contractId')=N'capability-authoring-change.v1'`; new-id guard; no-secret guard; `EXEC model.declare_capability_document @document=@document,@on_unchanged=N'SKIP'` (scaffold -> `declare_contract` xN -> `declare_scenario` xN -> `author_capability_meaning` -> `configure_interface` -> ledger); return `capability_authoring_installed,<capabilityId>` | 5 (receipt + gate), placement procedures only if the authored capability is model-backed | `crud-operations.md` §5 query (`c4_kind`); prepare -> dry-run -> preflight -> install -> verify per kind; lane `change-admitted.v1` + `cell-execution-testimony.v1`; replay `already_installed`; install receipt `capability-authoring-change-installed.v1` | L | C4 / W4a |
| 2 | `contract-change` | `admit-contract-change`; `contract-change.v1` + `-installed.v1`; `model.install_contract_change`; guards `CONTRACT_CHANGE_TRANSACTION_REQUIRED/_DOCUMENT_REQUIRED`; same gate codes | schema compiles and is self-consistent (`$id`, required payload); one contract not declared with two different schemas in one request; no selected face loses a required field without an explicit revision marker; gate | assert transaction/contractId; for each contract `EXEC model.declare_contract` (new) or `model.configure_contract` (revision); re-point `scenario_input.input_contract_version_pk` / `scenario_outcome_contract.contract_version_pk`; return `contract_change_installed,<contractId>` | 5 | §5 query; `capability-invocation` recipe with input fixture; returned schema digest equals written `model.contract_version.definition_digest` (swap-in §A4) | M | C4 fallback / C5, W4b |
| 3 | `scenario-authoring` | `admit-scenario-authoring-change`; `scenario-authoring-change.v1` + `-installed.v1`; `model.install_scenario_authoring_change`; drop the `say-hello-world` pin from `install_scenario_change`; revision refusal `SCENARIO_CHANGE_REVISION_NOT_ADMITTED`; same gate codes | capability selected; contracts selected; every operation has exactly one port binding; `eventAuthority=<scenarioId>.v1`; identity unowned or authorized revision; fixture ids owned by the scenario; gate | assert transaction/contractId; new-id/revision guard; `EXEC model.declare_scenario @capability_id,@scenario,@operations,@port_bindings`; write fixtures (`model.add_example` or `$.fixtures` block); write AUTHORITY receipt `<scenarioId>.authored.v1`; return `scenario_authoring_installed,<scenarioId>` | 5, 7 (authority/port kinds for non-trivial operations) | §5 query; `capability-fixtures` recipe (terminal scenario, sequence, outcome assertions); Appendix A §3 | M | C5 / W4b |
| 4 | `transformation-change` | `admit-transformation-change`; `transformation-change.v1` + `-installed.v1`; `model.install_transformation_change`; same gate codes | expression is a valid JSON expression tree (only the declared operator vocabulary); referenced input paths exist in the owning scenario input contract; output object carries the scenario outcome contractId; mechanic id collides only on authorized revision; gate | assert transaction/contractId; `EXEC model.put_semantic_definition 'TRANSFORMATION'`; insert `model.transformation`/`transformation_version` when new; `EXEC model.normalize_transformation_expression @version`; optional `model.add_mechanic`; return `transformation_change_installed,<transformationId>` | 5 | §5 query; `capability-invocation` recipe with `preflight.input`/`preflight.expected`; Appendix A §6 (version/digest/node counts) | M | C5 / W4b |
| 5 | `execution-authority-change` | `admit-execution-authority-change`; `execution-authority-change.v1` + `-installed.v1`; `model.install_execution_authority_change`; same gate codes | every operation resolves to a declared port or a selected scenario; operation kind in {`invoke-port`,`invoke-scenario`}; effect ports carry a declared `platformCapabilityId`; composition targets selected in the estate; gate | assert transaction/contractId; `model.declare_scenario` authority/port sections or `model.bind_provider` + `put_semantic_definition 'PORT'`; mint `execution_authority_version` + `execution_operation` + `operation_port_invocation` / `operation_scenario_invocation`; `UPDATE model.scenario_event SET execution_authority_version_pk`; return `execution_authority_change_installed,<authorityId>` | 5, 3 (scenarios/ports first) | §5 query; graph compilation must pass in preflight; Appendix A §7 (authority version, operation links, `platformCapabilityId`) | M | C5 / W4b |
| 6 | `feature-binding-change` | `admit-feature-binding-change`; `feature-binding-change.v1` + `-installed.v1`; `model.install_feature_binding_change`; same gate codes | feature bytes decode UTF-8; every tag/pin names a scenario already owned by the capability (no parser exists; the kind must not claim to parse Gherkin); no duplicate canonical pin for the same capability; gate | assert transaction/contractId; `EXEC model.declare_capability_feature` (writes bytes to `source.content_object`, `model.feature_version`, `feature_scenario`, `estate_capability_feature`); return `feature_binding_installed,<capabilityId>` | 5, 3 (scenarios to pin) | §5 query; run the pinned scenarios; canonical binding row exists; Appendix A §1 | S | C5 / W4b |

Shared installer skeleton (all six): `crud-operations.md` §5.2; guards `<K>_TRANSACTION_REQUIRED` /
`<K>_DOCUMENT_REQUIRED`; result must satisfy `<K>-change-installed.v1` or the kernel rejects it
(`declared-change.mjs:177`). The gate additions (`candidateId`/`bundleDigest` in each payload) are a
contract revision done **in the same migration that declares each kind** (`crud-operations.md` §7.2).

### 2.2 Three placement procedures (PROPOSED; `altitude-model-placement-sql.md` §2; failure-review
corrections: never delete invocation rows, never rewrite history, never hard-code the Node provider)

| # | Procedure | Declared (carrier / refusal codes) | Fill-in: body per mechanism | Depends on | Verification | Effort | Phase / turn |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | `model.install_model_placement_change(@document)` | `model-placement.v1` carrier (`altitude-model-crud.md` §canonical pattern); replay -> `already_installed`; conflicting selected port -> `MODEL_PLACEMENT_REVISION_REFUSED`; mechanism B **delegates** to `model.install_provider_binding_change` | **A:** A1 `put_semantic_definition 'PORT'` (`connectorAuthorityRef`, `requestPath`, `lineageMode:retain-external-execution`, `credentialsMode:external-reference-only`, `resultPath`) + A2 `model.port`/`port_version` + A3a `model.declare_scenario` `@operations`/`@port_bindings` or A3b authority re-mint + op link + `scenario_event` re-point + optional A4 slot rows. **C:** C1 `put_semantic_definition 'PORT'` (`bindingDigest`, `capabilityAuthorityDigest`, `lineageMode:retain-nested-execution`, `requestPath`, `resultMode`, `resultPath`, `declaredApplication`) + C2 `port_version` + C3a op link / C3b `operation_scenario_invocation` into the live child + C4 slots. **D:** D1 transformation put + `model.transformation(_version)` + `normalize_transformation_expression`; D2 port envelope (`transformationAuthorityRef`,`transformationId`); D3 op link; D4 optional `add_mechanic`. Read engine pins first (placement doc §C READ) -- never hardcode digests. | B delegate needs an existing capability; C needs live child pins (`obtain-governed-model-response-port` v2836, digest `8c8e99a9...`) | Placement doc §A/§C/§D READ selects; sandbox migration per failure review: install A/C/D, replay A/C -> `already_installed`, replace C, retire D, assert named refusals, ROLLBACK | L | CP (beyond C0-C7; author parallel to C4/C5; installs serialized) |
| 2 | `model.replace_port_configuration(@namespace,@port,@configuration_json)` | same-digest replay -> `already_installed`; revision must be intentional (new version + relink, never in-place) | **A-U(a):** re-put PORT (connector ref/requestPath) + new `port_version` + `UPDATE operation_port_invocation`. **B-U1:** credential rotation `JSON_MODIFY` referenceName/source/storeLocator + injectionRule id/header (`switch-credential-authorities-to-vault.sql:93-132`). **B-U2:** endpoint digest 3 sites (B port `endpointAuthorities[]`, credential port `credentialAuthorities[*].endpointAuthorityDigests[]`, `resolve-model-alias-embodiment.v1`) -- three re-mints. **B-U3:** route revision = new route id via `provider add` (same route is `already_installed`). **C-U(a):** transformation re-put + bindingDigest/authorityDigest refresh (`refresh-model-invocation-composition-digest.sql:43-63`) + port re-mint + relink. **D-U(a):** transformation re-put (port names only the id). | 1 (port must exist) | BEFORE/AFTER mechanism READ (digest + `operation_links`) + invocation proves the new model/endpoint/credential; credential rotation proves vault source | M | CP |
| 3 | `model.retire_model_placement(@namespace,@port,@disposition)` | replay same retirement+reason -> `already_retired`; different reason -> `MODEL_PLACEMENT_RETIREMENT_REVISION_REFUSED`; referenced port -> `PORT_STILL_REFERENCED_BY_SELECTED_ROUTE` | **A-R1/R2:** authority re-mint without the operation / clear `connectorAuthorityRef` + version + relink. **C-R1:** `bindingRef`/`bindingBase` -> NULL + version + relink; runtime then fails closed (`PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING` / `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`). **D-R1:** authority re-mint without the operation. Always: remove op link, `DELETE model.estate_definition` to de-select, slot/port delete only when unreferenced (guard), write retirement receipt (new). | 1, 2 | Placement READ shows binding keys NULL + `operation_links=0`; invocation fails closed with the named code; retirement AUTHORITY receipt exists | M | CP |

### 2.3 `candidate.read`, `select-authoring-tool`, TOOL bindings

| # | Stub | Declared (surface / contract / refusal) | Fill-in work | Depends on | Verification | Effort | Phase / turn |
| ---: | --- | --- | --- | --- | --- | --- | --- |
| 1 | `candidate.read` | declared read, `classification:'observation'`, `sourceKind:'tsql'`, pinned param `estate_model_pk`; reads `analysis.v_selected_semantic_definition` (`object_kind='AUTHORITY'`, `namespace_id='sidefx:candidates'`); no refusal code -- empty result set for an unknown candidate | Append the exact statement from `crud-operations.md` §4.1: `receipt_id, candidate_id, bundle_digest, review_decision, install_disposition, alignment_digest, convergence_distance, receipt_digest`; optional filter `r.declared_id = @input.candidateId + '.receipt.v1'`; then boot-authority re-mint (same append/§1.2 surgery). This is the resolution query for the review loop. | 0 (authority re-mint); live receipts (`capability-candidate` filing is installed) | §4 verification query: read present; >=2 live receipts `PENDING`; filter returns exactly 1; invoked read returns the filed receipt; replay `already_declared` | S | C3 / W3 |
| 2 | `select-authoring-tool` | declared route/read selecting exactly one route from the model's structured proposal; consumes `normalizedResponse.structuredValue.tool/arguments`, joins `TOOL` rows; returns `registryCapability`, `registryInputPath`, `registryRoute` in {`ADMITTED`,`REFUSED`}; unknown/ineligible -> `REFUSED`; call admission `TOOL_NOT_REGISTERED` / `TOOL_INPUT_CONTRACT_MISMATCH` | (a) `build-agent-model-request`: `responsePolicy.schema = {tool,arguments}` + eligible-tools prompt render + `toolcatalog:` lineage hash; (b) `decide-agent-route`: replace the keyword stub (literal equality `resolve-equity-market-price-evidence`, `declare-agent-relevance-filter.sql:194`) with `equals(input.registryRoute,'ADMITTED')` and carry `registryTarget.capabilityId`/`inputPath`; (c) re-declare the read statement per `crud-operations.md` §3.2 and re-mint/relink its port; (d) optional third chain op `decide-agent-route.registry` + authority re-mint. | 2.3/... TOOL bindings; 0 | §3 verification query: `catalog_lineage_declared=1`, `tool_arguments_schema=1`, `hardcoded_equity_predicate=0`; invoke `request-capability-from-objective` -> lane `modelResponse` + `agent-route` ADMITTED + zero writes; non-registered tool -> REFUSED, zero execution cells | M | C2 / W2 |
| 3 | TOOL bindings | 31 `TOOL` definitions under `sidefx:tools`; **0** carry `capabilityId`; `toolEligible` static; `list-tools` resolves input 10/31, output 8/31 | Seed/rebind loop (`crud-operations.md` §2.1): one row per tool with `capabilityId`, target scenario, `inputPath`; derive `toolEligible` = capability selected AND both contracts selected; re-put via `model.put_semantic_definition 'TOOL'` (append-only, no UPDATE); PROPOSED-only tools stay bound NULL + `toolEligible:false`. | 0 (re-pointed `list-tools`); builder-reviewed capability mapping | §2.3 verification queries: 31 tools; every `toolEligible:true` row's capability + both contracts resolve (eligible-unresolved = 0); `admit-tool-call` ADMITTED for a callable tool and HELD `TOOL_NOT_REGISTERED` for an unbound one; `list-tools` returns 31 rows | M | C1 / W2 |

---

## 3. Eleven altitude stubs (declared; awaiting swap-in paths)

Declared per `docs/authoring-altitude-model-stubs-2026-09-21/analysis.md` and `inspection.sql`
`i1_stub_altitudes`: one capability `authoring-altitude-model-stubs`; 11 STUB scenarios, ports,
transformations, execution authorities; 12 contracts (shared request
`authoring-altitude-model-stubs-request.v1` + one output per altitude). Each altitude N>1 consumes
altitude N-1's output contract by equality; the root's outcome is altitude 11's output (drop-in
composition rule). All 11 currently succeed with canned output (122 cells, digest `a7d4d698...`).

**Fill-in = swap the D stub placement for the live mechanism + wire the altitude's output writer kind.**
The stub's id is deliberately not asserted; the swap keys on `$.semantics.platformCapabilityId` +
`configuration` and the operation link.

| # | Altitude (tools) | Declared stub (scenario / port / transform / authority) | Swap target + refusal while unfilled | Fill-in work (mechanism -> writer kind -> calls) | Depends on | Verification (query + lane) | Effort | Phase / turn |
| ---: | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Intent / feature parse (`intent.parse`, `feature.resolve`, `feature.pin`) | root `authoring-altitude-model-stubs`; port `authoring-altitude-model-stubs-port`; transform `...-transform.v1`; authority `...v1`; in `...-request.v1` -> out `altitude-1-feature-parse-output.v1` | Live B text lane already admitted; feature resolver fails `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING`; `feature.pin` has no kind | **B text:** no write. **`feature.resolve`:** declare the consumer overlay binding for `sda-canonical-capability-feature-resolution-port.v1` (DERIVED overlay row) -> contracts `capability-feature-authoring-request.v1` -> `canonical-capability-feature.v1`. **`feature.pin`:** `feature-binding-change` -> `model.declare_capability_feature`. Bind `TOOL.capabilityId`. | TOOL bindings (C1), route (C2); kind 6 | Appendix A §1; `sfx capability invoke request-capability-from-objective --input-type text --input "..." --json`; lane `provider-exchange-shape.v1` POST `gemini-2.5-pro:generateContent` status 200 + `modelResponse` (fallback bounded `responseShape.body`); overlay binding resolves | S (text) + S (kind) | C1/C2 then C5 |
| 2 | Capability meaning (`meaning.author`) | `altitude-2-capability-meaning`; `...-stub-port`; `...-stub-transform.v1`; `altitude-2-capability-meaning.v1`; in A1 out -> out `altitude-2-capability-meaning-output.v1` | Swap stub spot for retired `obtain-scenario-meaning-testimony` (v2842 fails closed `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`); target = live child `obtain-governed-model-response` (C, nests B) | Placement: C re-mint/relink of the stub port (install/replace bodies) onto the live child; request carrier `bounded-scenario-meaning-request.v1` -> `scenario-authoring-outcome.v1`; writer kind `capability-authoring` -> `model.author_capability_meaning` / `model.declare_capability_document` (`meaning` member). | Placement 1/2; kind 1; `modelResponse` revision for the lane proof | Appendix A §2; `sfx capability invoke author-one-scenario-candidate --input @fixture.json --json`; lane nested `provider-exchange-shape.v1` 200 + `modelResponse`; candidate receipt under `sidefx:candidates` | M | C4 + CP |
| 3 | Scenario I/E/O (`scenario.author`) | `altitude-3-scenario-io`; `...-stub-port`; `...-stub-transform.v1`; `altitude-3-scenario-io.v1`; in A2 out -> out `altitude-3-scenario-io-output.v1` | Stub for `obtain-one-scenario-authority-fragment-testimony`; conveyor `model-invoker-port` is D bound to no-op `transform-conveyor-evidence` (v62); `scenario-registration` pinned (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`) | Placement: C onto the live child (or invoke-scenario C3b) replacing the D config; writer kind `scenario-authoring` -> `model.declare_scenario @scenario/@operations/@port_bindings` + fixtures + receipt `<scenarioId>.authored.v1`; contracts `bounded-scenario-authoring-model-request` -> `scenario-authoring-outcome.v1`. | Placement 1/2; kind 3 | Appendix A §3 + `analysis.capability_declared_transitions`; invoke conveyor -> lane nested provider exchange 200 + `modelResponse`; today `transitions: []` | M | C5 + CP |
| 4 | Contracts / schemas (`contract.author`, `contract.validate`) | `altitude-4-contracts-schemas`; `...-stub-port`; `...-stub-transform.v1`; `altitude-4-contracts-schemas.v1`; in A3 out -> out `altitude-4-contracts-schemas-output.v1` | Stub for retired solution child; no `contract-change` kind | Placement: C onto the live child; writer kind `contract-change` -> `model.declare_contract` (new) / `model.configure_contract` (revision); validation via `sda-schema-contract-admission.v1`; declare S4 `contract.read` read row for review. | Placement 1/2; kind 2; S4 read (crud §2.1 S4) | Appendix A §4; invoke -> lane nested 200 + `modelResponse`; returned schema digest equals written `contract_version.definition_digest` | M | C5 + CP |
| 5 | `$.semantics` envelope (`semantics.author`) | `altitude-5-semantic-authority-envelope`; `...-stub-port`; `...-stub-transform.v1`; `altitude-5-semantic-authority-envelope.v1`; in A4 out -> out `altitude-5-semantic-authority-envelope-output.v1` | No model port produces an envelope; parent kinds absent; standalone wrapper = new code (out of scope) | Rides the parent altitude's C/B child: parent kind installer writes the envelope via `model.put_semantic_definition` for the target object kind (`sidefx-semantic-definition.v1`). No standalone fill-in. | Kinds 1-5 (parent) | Appendix A §5 (definition list, selected marker, `$.semantics` keys) + `analysis.v_selected_semantic_definition`; parent invocation's `modelResponse` + new selected digest | S | rides C4/C5 |
| 6 | Transformation AST (`ast.author`, `ast.normalize`, `ast.repair`) | `altitude-6-transformation-ast`; `...-stub-port`; `...-stub-transform.v1`; `altitude-6-transformation-ast.v1`; in A5 out -> out `altitude-6-transformation-ast-output.v1` | Stub for retired solution child; `curate` identity; no `transformation-change`; `ast.repair` absent (deferred: a repair is a new candidate) | Placement: C for generation; writer kind 4 -> `put_semantic_definition 'TRANSFORMATION'` + `transformation`/`_version` + `normalize_transformation_expression` (+ optional `add_mechanic`); D for execution/normalization; model id stays data in `resolve-model-alias-embodiment.v1` (D re-put). | Placement 1/2; kind 4 | Appendix A §6 (version/digest/node counts + recursive tree); nested provider exchange 200 + `modelResponse`; new `transformation_version` digest | M | C5 + CP |
| 7 | Execution authorities / ports (`authority.author`, `port.bind`) | `altitude-7-execution-authorities-ports`; `...-stub-port`; `...-stub-transform.v1`; `altitude-7-execution-authorities-ports.v1`; in A6 out -> out `altitude-7-execution-authorities-ports-output.v1` | Stub for retired solution child; `provider-binding` is append-only (`already_installed` on same route); no `execution-authority-change` | Placement: C onto the live child; writer kind 5 -> `model.declare_scenario` `@operations`/`@port_bindings` + `model.bind_provider` (re-points `operation_port_invocation`) + `model.scaffold_composed_capability` for composition; graph must compile in preflight. | Placement 1/2; kinds 3, 5 | Appendix A §7 (authority/operation/port + `platformCapabilityId`, `operation_links=1`); graph compile preflight passes; nested provider exchange 200 + `modelResponse` | M | C5 + CP |
| 8 | Providers / bindings / overlays (`provider.author`, `provider.read`, `overlay.bind`) | `altitude-8-providers-bindings-overlays`; `...-stub-port`; `...-stub-transform.v1`; `altitude-8-providers-bindings-overlays.v1`; in A7 out -> out `altitude-8-providers-bindings-overlays-output.v1` | Provider-proposal slot absent (`provider set` is resolver-0, cannot commit); route install IS admitted (`provider-binding`) | **Route (admitted):** `sfx provider add --input @spec.json` with provider/capability/binding/endpoint/credential/mapping/preflight/verify (swap-in §2.2; `LOC_GEMINI_API_KEY`, rule `gemini-x-goog-api-key.v1`, header `x-goog-api-key`, digest `57ab352b...c04`; OpenAI fallback `LOC_OPENAI_API_KEY`/`openai-bearer-authorization.v1`). **Model proposal (C6):** publish `provider-binding-change.v1` + declare proposal capability. Overlays stay DERIVED DML (`JSON_MODIFY` row copy). | Existing capability + root authority; C6 for the model half | Placement doc §B READ (injection rule/header/endpoint digest/`operation_links`); `provider-change-installed.v1`; Appendix A §8; invoke target -> lane `provider-exchange-shape.v1` from the new host; replay `already_installed` | S | C2/C6 |
| 9 | Interface / CLI display (`interface.author`) | `altitude-9-interface-cli-display`; `...-stub-port`; `...-stub-transform.v1`; `altitude-9-interface-cli-display.v1`; in A8 out -> out `altitude-9-interface-cli-display-output.v1` | No model unit; standalone port would duplicate the parent call | Rides `capability-authoring`: writer `model.configure_interface` with the CLI document `{"input":{type,contract,path},"display":{select,as},"defaults"}`; delivered by `sda-json-cli.v1`. Optional C placement if a standalone port is kept. | Kind 1 | Appendix A §9 (`$.semantics.cli` + assembled interface authority); invoke `--json`; nested provider exchange 200 + `modelResponse` | S | C4 |
| 10 | Fixtures / proof (`fixture.author`, `proof.obligation.author`) | `altitude-10-fixtures-proof`; `...-stub-port`; `...-stub-transform.v1`; `altitude-10-fixtures-proof.v1`; in A9 out -> out `altitude-10-fixtures-proof-output.v1` | Fixture member pinned today (`scenario-registration` only); proof-obligation writer absent (deferred; alignment dimension only) | Rides kinds 1/3: `model.add_example` or the `$.fixtures` block; contract `consumer-capability-fixtures.v1`; executed by the `capability-fixtures` recipe. No proof-obligation fill-in. | Kind 1/3 | Appendix A §10 + `capability-fixtures` recipe in preflight/verify; `sfx capability observe <cap> --input @fixture.json --json`; nested provider exchange 200 + `modelResponse` | S | C4/C5 |
| 11 | Alignment / convergence (`alignment.evaluate`, `candidate.decide`, `alignment.broadcast`) | `altitude-11-alignment-evaluation`; `...-stub-port`; `...-stub-transform.v1`; `altitude-11-alignment-evaluation.v1`; in A10 out -> out `altitude-11-alignment-evaluation-output.v1` | Evaluator capability absent; no dimensions/distance/receipt; `alignment-evaluation.v1` contract is already live | C6: declare evaluator capability + B route (or C onto the live child); receipt-only kinds `alignment-evaluation` -> `model.record_alignment_evaluation` and `candidate-decision` -> `model.record_candidate_decision` (`put_semantic_definition 'AUTHORITY'` under `sidefx:candidates`); convergence distance as a declared read over the candidate receipt; broadcast via declaration-controlled concurrent dispatch (`mode:"concurrent"`, `maximumActiveBranches`, all-required join). | Kinds 1-6; C6; decision receipts | `candidate.read` returns the evaluation (ten dimensions + `convergenceDistance`); broadcast preflight lane: one `provider-exchange-shape.v1` + `modelResponse` per provider branch; decision receipt readable; installed capability ends with ACCEPTED receipt | L | C6 / W6 |

**Stub-wave proof baselines (unchanged until a swap lands):** `inspection.sql` `i1`-`i5`
(11 scenarios/ports/authorities, 11 port bindings, 12 contract authorities, root 11 operations/10
`invoke-scenario`, 22 declared-read documents); lane `cell:scenario:altitude-*` +
`cell:mechanic:altitude-*.operation.1` cells; invoke stdout = altitude-11 canned output; digest
`a7d4d698...`.

---

## 4. Dependencies (shared and cross-item)

| Dependency | Blocks | Source |
| --- | --- | --- |
| P-prep kernel/telemetry revision (`modelResponse` + failure testimony installed) | every lane proof that reads `modelResponse`; A2-A11 model proofs | plan §4 P-prep, plan §8.1; run-findings §0.4 |
| C0 boot-authority re-mint | TOOL bindings (re-pointed `list-tools`), `candidate.read` append, every kind/route row append, the digest guard | plan C0; `crud-operations.md` §1 |
| Three placement procedures (`install`/`replace`/`retire`) | every altitude port swap except A1-text/A8; `provider-binding` cannot replace a route (`already_installed`) | swap-in-plan §5.1, placement doc §2 |
| TOOL bindings + `select-authoring-tool` | objective -> tool selection; A1's tool surface; candidate filing by a model run | plan C1/C2; `crud-operations.md` §2/§3 |
| ACCEPTED candidate decision + gate | every executable kind install (gate is pulled into C4, not C6) | plan C4; `crud-operations.md` §7.2 |
| Writer kinds 2-5 | altitude swaps 4, 3, 6, 7 | candidate-admit-pipeline §B.2 |
| `attachment`-free first proof: no placement/model needed if the authored capability is deterministic (declared reads/transformation ports only) | keeps the first e2e proof off the placement/procedure critical path | plan C4 exit; candidate-admit-pipeline §E.3 |
| Retired C siblings fail closed (`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`, no projection bytes in any commit) | A2/A3/A4/A6/A7 swap target must be the live child `obtain-governed-model-response`, never a restored sibling | swap-in-plan §5.4 |
| Secret-shape admission is name-based (misses `x-rapidapi-key`) | widen before model-authored documents install; part of each kind's admission predicate | candidate-admit-pipeline §D.2; swap-in-plan §5.6 |
| Convergence distance declared read | A11 receipt fields before any SEJ move | revised-tool-plan §5 C6, open question 5 |

---

## 5. Shortest path to the first end-to-end proof

Objective -> tool stub selected -> candidate filed -> `capability-authoring` body filled -> install -> invoke.

1. **P-prep (coordinator).** Install `extend-observation-failure-testimony` (dry-run -> commit), reinstall/switch
   the kernel; capture one lane run showing failure testimony + `modelResponse`.
2. **C0 (W1).** Withdraw the drift and re-mint `sda-kernel-boot-data-access.v1`: remove
   `tool-registration-change` kind/read/contracts + duplicate `model-tool-catalog.v1`; replace `list-tools`
   with the `TOOL`-row statement (`crud-operations.md` §1.3); replay `already_declared`.
3. **C1 TOOL bindings (W2).** Seed the 31 `TOOL` rows with `capabilityId`/target/`inputPath`; derive
   `toolEligible`; bind the read/derive subset only.
4. **C2 `select-authoring-tool` (W2).** Re-declare `build-agent-model-request` (`{tool,arguments}` + catalog
   + lineage hash) and `decide-agent-route` (registry lookup replaces the literal equity predicate);
   re-declare the registry read statement + relink. Exit proof: one objective call -> `modelResponse` +
   ADMITTED `agent-route`, zero writes, non-registered tool REFUSED with zero cells.
5. **C3 filing (W3).** Declare `candidate.read`; file one bundle through the live `capability-candidate`
   kind; replay `already_installed`; revision `CANDIDATE_REVISION_NOT_ADMITTED`; then record
   `candidate-decision` (`model.record_candidate_decision`, ACCEPTED, matching `bundleDigest`). The
   decision receipt plus the ACCEPTED gate are the C4 prerequisite (gate joins the receipt's
   `review.decision=ACCEPTED` or `<candidateId>.decision.v1`).
6. **C4 `capability-authoring` body.** Declare the kind rows + payload/installed contracts + admission read
   with the gate; fill the installer: new-id guard, no-secret guard, then
   `EXEC model.declare_capability_document`; return `capability_authoring_installed,<capabilityId>`.
7. **Install.** `run-declared-change prepare -> dry-run -> preflight -> install -> verify` with the bundle's
   capability altitude. Preflight applies uncommitted, compiles the graph, runs the `capability-fixtures`
   recipe, rolls back; install commits; replay `already_installed`.
8. **Invoke.** `sfx capability invoke <new-capability> --input @fixture.json --json` (exit 0, declared
   outcome) + `sfx capability observe ... --json`; lane carries cell in/out, `change-admitted.v1`, the
   install receipt; `candidate.read` returns the ACCEPTED receipt for the installed capability.

**Not on this path:** the three placement procedures, C5 kinds, A11 alignment, C7 MCP. If
`capability-authoring` admission is not affordable this wave, fall back to `contract-change` (C4
fallback), which still files, admits, installs, and verifies with `capability-invocation`.

---

## 6. Source index

- Plan/phases/agents: `docs/authoring-tools-implementation-plan-2026-09-21.md` (§3 W1-W8, §4 C0-C7, §6
  acceptance, §8 first wave).
- Wave-stub SQL and predicates: `docs/estate-mcp-and-database-expressiveness-2026-09-21/crud-operations.md`
  (§1 C0, §2 C1, §3 C2, §4 C3, §5 C4/C5, §6 C7, §7 C6, §8 classification/build order);
  `revised-tool-plan.md` (§2 leverage map, §5 C0-C7).
- Kinds' admission conditions and candidate/receipt shapes:
  `docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md` (§A machinery, §B.2 kinds,
  §C bundle/receipt, §D validation gaps, §E phases).
- Placement carriers and mechanism bodies: `.../altitude-model-placement-sql.md` (§0 ground truth, §A-D
  CREATE/READ/UPDATE/RETIRE, §1 admitted table, §2 top-3 missing writers); `altitude-model-crud.md`
  (canonical placement pattern, gap list); `altitude-model-map.md` (per-altitude map);
  `analysis.md` (Appendix A per-altitude inspection SQL); `database-native model-placement-model-failure-review.md`
  (refusal codes and corrections for the three procedures).
- Altitude stubs: `docs/authoring-altitude-model-stubs-2026-09-21/analysis.md` (§1 declaration, §3
  invocation/lane, §4 inspection) and `inspection.sql` (`i1`-`i5`); swap paths:
  `docs/authoring-altitude-model-stubs-2026-09-21/swap-in-plan.md` (§0 ground truth, §2 canonical swaps,
  §3 per-altitude, §4 summary, §5 shared blockers).
- Tools/transport/proof: `docs/llm-authoring-tools-2026-09-21/tool-to-altitude.v1.json` (31 tools,
  altitudes, writers, callable status); `tool-registry-and-write-sql.md` (§2 registry, §4 reads/kinds,
  §5 writers); `tool-execution-and-write-path.md` (§1 transport, §2 admission, §5 observation).
- Live lane evidence: `docs/observability-capability-coverage-2026-09-21/run-findings.md` (Gemini 200,
  `modelResponse` gap).
