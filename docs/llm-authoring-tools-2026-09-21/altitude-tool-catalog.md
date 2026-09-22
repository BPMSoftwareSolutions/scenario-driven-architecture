# LLM authoring tool catalog — one standard tool set per authoring altitude

**Date:** 2026-09-21. **Read-only research**; this file is the only artifact created.
**Repos:** `C:\lab\repos\sfx-embody` (`E:`, HEAD `7b31091`, untracked working-tree files noted)
and `C:\lab\repos\scenario-driven-architecture` (`SDA:`, HEAD `61d5f41`).
**Prior research consumed:** `SDA:docs/model-at-each-authoring-altitude-2026-09-21/` (all files),
`SDA:docs/conveyor-authoring-readiness-2026-09-21/`, `SDA:docs/observability-capability-coverage-2026-09-21/`,
`SDA:docs/provider-extraction-flywheel-2026-09-20.md`, `SDA:docs/declared-change-family-2026-09-19.md`,
`SDA:docs/declared-change-flywheel-strategy-2026-09-19.md`, `SDA:docs/single-geometry-execution-graph-implementation-plan.md`,
and the raw probes in `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\altitude-research\` (`T:`).
Every factual claim cites `file:line` or a DB object. Inference is marked **[SPECULATION]**;
anything whose live state could not be re-verified in this pass is marked **[UNVERIFIED]**
with what the prior research found.

**The rule this catalog serves.** The models are staff; tools are standard, repeatable
manufacturing equipment. A tool is either a **declared read** (cannot write), an **admitted
declared change** (writes only what its admission grants, `HELD` writes nothing), or a
**migration-lifecycle** operation (the trusted bootstrap path). No tool gives the model
execution authority: "Models reason only inside a governed declared lane and never hold
execution authority" (`E:README.md:83-84`).

## 0. How to read this catalog

**Classification vocabulary** (grounded in the authoring-disposition branches at
`SDA:docs/single-geometry-execution-graph-implementation-plan.md:838-843`):

| Class | Meaning for a tool |
| --- | --- |
| **REUSE_EXISTING** | The tool exists and is callable; use it as-is. |
| **COMPOSE_EXISTING** | The tool is a wiring of already-declared units (reads, capabilities, connectors); no new payload contract or change kind. |
| **AUTHOR_PROFILE** | The mechanics exist (writer, connector, declared port) but the altitude needs a declared profile: an output contract, a candidate sub-document binding, an overlay binding, or a change-kind admission. No new executable semantics. |
| **AUTHOR_NEW** | Nothing fits; a new executable semantic (procedure, evaluator, repair unit) must be authored. |

**Callable-today** answers "can the LLM invoke this through a declared surface **today**":
`yes` (CLI command or declared change), `partial` (SQL procedure/runner only, or a pinned
special case), `no` (declared unit retired, missing, or not yet admitted). Model placement
A = admitted `sda-generic-llm-connector-port.v1`; B = governed HTTP exchange behind the
projected Gemini child; C = the retired estate projected model children
(`SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md:12-26`).

**Per-altitude pattern.** At every altitude the model first calls the shared tools
(S1–S8): read the inventory, search precedent, read the exact subject, then author one
altitude sub-document and file it with `candidate.file` (S6). Executable installs are a
separate, admitted step (`preflight.run`, S5). This keeps "model proposes; estate disposes"
one uniform shape, copied from the only full-lifecycle precedent, `provider add` (`E:docs/provider-add-flywheel.md:79-93`).

**Line-range note.** Ranges taken from the prior research syntheses rather than re-read
here are marked `[PS]`; ranges read in this pass are unmarked.

---

## 1. The tool-call substrate that exists today

| Surface | What exists | Evidence |
| --- | --- | --- |
| Capability reads | `sfx capability list\|find\|reveal\|invoke\|observe\|circuit\|catalogue\|project` | `E:config/sfx.commands.json:38-148`; `E:docs/capability-command-surface.md:9-17` |
| Provider commands | `sfx provider list\|reveal\|set` (declared operations `providerList/providerReveal/providerSet`, readers `list-providers`/`read-provider-configuration`/`author-provider-configuration-change`) | `E:config/sfx.commands.json:164-200`; `E:sql/migrations/declare-provider-command-operations.sql:6-8,59-63` |
| Provider flywheel | Documented six stages author → render → dry-run → preflight → install → verify; `PROVIDER_CHANGE_HELD` writes nothing | `E:README.md:131-199`; `E:docs/provider-add-flywheel.md:79-93` — **[UNVERIFIED]** the declared mapping at HEAD names `provider set` (author/preflight only, "Installation remains the standard migration lifecycle", `E:config/sfx.commands.json:188-199`); `provider add` is the documented installer-class command |
| Declared change executor | Envelope `{contractId:"declared-change.v1",changeKind,payload}`; modes `prepare\|dry-run\|preflight\|install\|verify`; admission must return exactly one `ADMITTED` row or throws `DECLARED_CHANGE_ADMISSION_HELD` | `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-202`; `run-declared-change.mjs:9-31`; `change-verification.mjs:12-78` |
| Admitted kinds | Exactly `provider-binding`, `scenario-registration`, and (migration prepared in the working tree, untracked) `capability-candidate` | `E:sql/migrations/declare-change-family-admission.sql:87,98`; `E:sql/migrations/declare-capability-candidate-filing.sql:111-120` |
| Migration lifecycle | One `.sql` migration → dry run → from-transaction preflight → `COMMIT` copy → live verify; the only outstanding SDA-checkout dependency | `E:sql/README.md:33-63`; `E:.opencode/sidefx-database-change/SKILL.md:22-49`; `E:README.md:69-74` |
| Declared boot reads | `capability-authority`, `capability-closure`, `mechanic-definitions`, `provider-authority`, `scenario-resolver-map`, `execution-delivery` + the three admission reads | `E:sql/migrations/declare-change-family-admission.sql:87` (authority body); `E:sql/migrations/declare-capability-candidate-filing.sql:84` |
| Candidate filing | Kind `capability-candidate`; admission `admit-capability-candidate`; installer `model.register_capability_candidate`; result `capability-candidate-filed.v1`; receipt under `sidefx:candidates`; kernel schemas authored | `E:sql/migrations/declare-capability-candidate-filing.sql:40-76,111-120`; `SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json`; `SDA:kernel/schemas/capability-candidate-receipt.v1.schema.json`; `E:examples/capability-candidate.bundle.json` (all untracked at the quoted HEADs) **[UNVERIFIED live]** |
| Observation lane | `sfx capability observe --json [--trace] [--observation-altitude]`; declared telemetry authority; failure testimony + `modelResponse` extension prepared in the working tree | `E:docs/capability-command-surface.md:98-148`; `E:sql/migrations/extend-observation-failure-testimony.sql:1-32,53-58` |

---

## 2. Shared tools (used at several altitudes)

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **S1 `inventory.read`** | Read the estate inventory, mechanic catalogue, provider catalogues and one capability's assembled declarations so the model can reuse before inventing | `provider-catalogue-request.v1`→`provider-catalogue-result.v1`; `provider-configuration-request.v1`→`provider-configuration-result.v1` (`E:sql/migrations/declare-provider-command-reads.sql:281-292`); `model.inspect_capability @capability_id` result sets `identity/assembled_declarations/cli_configuration/mechanic/example/unresolved_references` (`E:sql/schema/authoring-procedures.sql:589-668`); boot read `mechanic-definitions` = selected `MECHANIC` definitions as JSON rows (`E:sql/migrations/declare-change-family-admission.sql` authority body) | `sfx capability list`/`reveal`; `sfx provider list\|reveal`; `model.inspect_capability`; declared boot read `mechanic-definitions` | `list-capabilities` read capability (`E:sql/migrations/declare-list-capabilities.sql:99-121`); provider reads (`E:sql/migrations/declare-provider-command-reads.sql:294-317`); inspection SQL §1–§11 (`T:altitude-inspect-sql.md`; validated in `T:10-validation-all-altitudes.sql`) | none | **COMPOSE_EXISTING** — existing readers; only `mechanic-definitions` has no capability wrapper yet (statement-only declared reader needed) **[SPECULATION]** | partial — list/find/reveal + provider list/reveal yes; `inspect_capability` and `mechanic-definitions` via SQL/runner only |
| **S2 `capability.search`** | Find existing capabilities, contracts, scenarios and mechanics matching an intent before authoring (the reuse predicate's input) | `sfx capability find <query>` → rows with `matchedFields`; semantic path returns candidate rows and four precedent classes; no contract declared for the semantic path in the repo | `find` scenario of `list-capabilities` (literal substring); semantic pipeline `resolve-sidefx-semantic-knowledge-request` → `construct-sidefx-semantic-query-plan` → `retrieve-sidefx-semantic-candidates` → `ground-sidefx-semantic-query-results` → `bind-sidefx-semantic-query-receipt` | `list-capabilities` (`E:sql/migrations/declare-list-capabilities.sql:99-121`); `retrieve-sidefx-semantic-candidates`, `resolve-sidefx-capability-precedents`, `sda-semantic-vector-index.v1`, `assemble-sidefx-capability-authoring-context` (packer, not retriever) (`E:docs/implementation-plan-capability-demand-flywheel.md:157-164`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql` retires their projected bindings) | none | **REUSE_EXISTING** for exact/find; **COMPOSE_EXISTING** for the semantic pipeline | partial — exact/find yes but `find "market price"` returns `outcome:null, exit 0` (G1 bug, `E:docs/implementation-plan-capability-demand-flywheel.md:158`); semantic pipeline no (retired projection bindings, frozen 108-unit corpus) |
| **S3 `capability.read`** | Read one capability's declared meaning, scenario authority, installed document and retained circuit | `read-declared-capability-document`: input `read-capability-meaning-request.v1`, output `read-declared-capability-document-result.v1` (`E:examples/json-authoring/read-declared-capability-document.authority.json:9-20`); `sfx capability reveal --as meaning\|circuit` | declared read capabilities `read-capability-meaning`, `read-scenario-authority`, `read-declared-authority`, `read-declared-capability-document`, `read-retained-publication`; CLI `reveal`/`catalogue` | all of the above (`E:sql/migrations/declare-read-capability-meaning.sql`; `declare-read-scenario-authority.sql`; `declare-read-retained-publication.sql`) | none | **REUSE_EXISTING** | yes |
| **S4 `contract.read`** | Resolve a contract id to its version, schema bytes, digest, faces and owner; answer "does this contract already exist?" | `{contractId}` → contract + schema document; **none declared** — the estate has "no declared contract inventory (id + digest + owner)" (`E:docs/implementation-plan-capability-demand-flywheel.md:162`) | proposed declared read capability (statement text in a port binding) over `model.contract`/`contract_version`/`schema_object`/`source.content_object` | validated SQL: altitude-4 inspection (`T:altitude-inspect-sql.md` §4; `T:10-validation-all-altitudes.sql`); reader pattern `read-declared-capability-document`; `count-declared-contracts` capability; platform port `sda-embodiment-plan-port.v1` | none | **AUTHOR_PROFILE** — statement-only reader; no new executable semantics | no as a capability; yes as ad-hoc inspection SQL |
| **S5 `preflight.run`** | Prepare/dry-run/preflight/install/verify a declared change under the kind's declared verification recipe; the proof gate for every altitude | envelope `declared-change.v1` + `declared-change-request.v2`; recipes `capability-invocation` and `capability-fixtures`; dispositions `PREPARED/ROLLED_BACK/COMMITTED/VERIFIED` (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-78`) | `run-declared-change.mjs` modes; `declared-change.mjs` executor (scope assertion, guard disable/restore, result-contract assertion); migration runner `run-migration.mjs` + `invoke-from-transaction.mjs` | executor and recipes live; validation inventory `SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md:457-490` | n/a (preflight always rolls back; install commits) | **REUSE_EXISTING** | yes via the lifecycle scripts (the estate's one permitted SDA-checkout dependency) |
| **S6 `candidate.file`** | File one model-authored capability-candidate bundle as a reviewable receipt with per-altitude admissions, digest and author pins; installs nothing | `capability-candidate-bundle.v1` → `capability-candidate-filed.v1`; admission row `change-admitted.v1`; receipt `capability-candidate-receipt.v1` under `sidefx:candidates` (`SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json:1-184`; `...capability-candidate-receipt.v1.schema.json`; `E:examples/capability-candidate.bundle.json:1-57`) | declared change kind `capability-candidate`; admission read `admit-capability-candidate` (validates envelope, author pins, altitude contracts; writes nothing); installer `model.register_capability_candidate` (writes exactly one AUTHORITY receipt via `put_semantic_definition`) | declared-change family (`E:sql/migrations/declare-change-family-admission.sql:87`); `put_semantic_definition` (`E:sql/schema/declare-scenario.sql:2-35`); reader view `analysis.v_selected_semantic_definition` | kind `capability-candidate`; `HELD` writes nothing; byte-identical replay `already_installed`; revision `CANDIDATE_REVISION_NOT_ADMITTED` (`E:sql/migrations/declare-capability-candidate-filing.sql:57-62`) | **REUSE_EXISTING** — machinery is declared in the prepared migration; no new semantics | **no/partial** **[UNVERIFIED live]** — migration + commit copy exist untracked at `E` HEAD `7b31091`; prior research at `cabb181` listed the kind as not admitted (`SDA:.../candidate-admit-pipeline.md:518-531`) |
| **S7 `candidate.read`** | Read the current candidate receipt, its per-altitude admissions, alignment result and review decision | `{candidateId}` → `capability-candidate-receipt.v1`; **no reader declared** | proposed declared read capability over `analysis.v_selected_semantic_definition` (`object_kind='AUTHORITY'`, `namespace_id='sidefx:candidates'`) — the same view the installer reads (`E:sql/migrations/declare-capability-candidate-filing.sql:54-56`) | receipt shape (`SDA:kernel/schemas/capability-candidate-receipt.v1.schema.json`); reader pattern S3/S4 | none | **AUTHOR_PROFILE** | no |
| **S8 `observation.read`** | Stream or read the invocation's testimony: cell/edge timing, provider exchange request/response, and (prepared) `modelResponse` and failure testimony | declared telemetry authority: `payloadByteBound 4096`, `eventByteBudget 65536`, `invocationByteBudget 524288`, `modelResponse` shape; failure fields `failureCode`/`failureMessage` (`E:sql/migrations/extend-observation-failure-testimony.sql:11-25,53-58`) | `sfx capability observe --json [--trace] [--observation-altitude scenario\|mechanic\|provider\|physical]`; the lane never changes the outcome | live observe lane (`E:docs/capability-command-surface.md:98-148`); declared authority read | none | **REUSE_EXISTING** for observe; **AUTHOR_PROFILE** for the pending failure/modelResponse extension | observe yes; failure + `modelResponse` emission pending migration install **[UNVERIFIED live]** (`SDA:docs/observability-capability-coverage-2026-09-21/analysis.md:53-58`) |
| **S9 `capability.document.install`** | Install a whole capability — meaning, contracts, scenarios/I-E-O, operations/ports, interface — from one document | `sidefx-capability-authority.v1` → capability rows; a replay of identical bytes returns `UNCHANGED`; `@on_unchanged='REAPPLY'` forces re-run (`E:docs/json-authoring-surface.md:27-68`) | `model.declare_capability_document` delegating to `scaffold_capability`, `declare_contract`, `declare_scenario`, `author_capability_meaning`, `configure_interface` | the documented JSON surface (`E:sql/migrations/declare-json-authoring-surface.sql:57-99,128-230`; `E:examples/json-authoring/`); 95 s T0→verified precedent (`E:docs/implementation-plan-capability-demand-flywheel.md:198-203`) | no admitted kind today; proposed `capability-authoring` guarded to a new capability id (`SDA:.../candidate-admit-pipeline.md:284`); today migration lifecycle only | **COMPOSE_EXISTING** (surface exists); admission profile **AUTHOR_PROFILE** | partial — as a migration yes; as a declared change no |

---

## 3. Per-altitude tool sets

### Altitude 1 — Intent / feature parse

Goal: turn a human objective into a structured intent and a canonical feature identity, reusing
the live text lane and the admitted deterministic feature resolver.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`intent.parse`** | Parse free text into a declared intent `{capability,input}` and the capability identity it targets | `agent-objective-request.v1` (`payload.objective`, minLength 1) → structured-generation schema `{capability,input}` (temperature 0, 4096 tokens, 60 s, 1 attempt) | live agent lane `request-capability-from-objective` through the governed Gemini exchange (placement B); or placement A with a connector port binding | `E:sql/migrations/declare-agent-capability.sql:37,56-99,164-166,211` [PS]; relevance filter `E:sql/migrations/declare-agent-relevance-filter.sql:146-187`; connector port `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425` [PS] | none (intent is model output; feature persistence is `feature.pin`) | **REUSE_EXISTING** | yes (`sfx capability invoke request-capability-from-objective`) |
| **`feature.resolve`** | Deterministically resolve a feature reference into canonical `{capabilityId,scenarioId,inputId,inputContractId,eventId,eventAuthorityId,outcomeId,outcomeContractId}` | `capability-feature-authoring-request.v1` → `canonical-capability-feature.v1` | admitted deterministic port `sda-canonical-capability-feature-resolution-port.v1`; configuration `governedRootRefs` | provider `SDA:languages/typescript/runtimes/node/canonical-capability-feature-resolution-provider.mjs:38-120` [PS]; catalog `SDA:...sda-platform-capabilities...:585-597` [PS]; registry `SDA:...node-mechanic-registry.authority.v1.json:396-400` [PS] | none | **AUTHOR_PROFILE** — the port is admitted; its consumer overlay binding is missing (`SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING`) | no — overlay binding missing (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:14`) |
| **`feature.pin`** | Persist parsed feature bytes and the scenario pins they own | parsed feature envelope + `pins[]` → `model.feature_version` (parsed + retained profiles), `feature_scenario`, `estate_capability_feature` rows | `model.declare_capability_feature` | `E:sql/schema/declare-scenario.sql:253-286`; canonical binding gaps (`SDA:docs/conveyor-authoring-readiness-2026-09-21/authoring-entity-map.md:322-334`) [PS] | no admitted kind; proposed `feature-binding-change` with a parse-free claim (`SDA:.../candidate-admit-pipeline.md:289`); today migration DML | **AUTHOR_PROFILE** — writer exists; admission contract does not | no |

### Altitude 2 — Capability identity / meaning

Goal: author the capability envelope's `$.semantics.authority`: name, user story, experience,
observable conditions. The installer is the one-document surface (S9); the model act is one tool.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`meaning.author`** | Author the capability meaning (name, `userStory{actor,intent,outcome}`, `experience{experienceId,actor,promise,observableConditions[]}`) | sibling carrier `bounded-scenario-meaning-request.v1` → `scenario-authoring-outcome.v1`; DB shape `$.semantics.authority` (`E:sql/schema/authoring-procedures.sql:1740-1744` [PS]) | model child (`obtain-scenario-meaning-testimony` → `obtain-governed-model-response`), retired; rebind to placement A/B, then call the writer through S9 | retired child (`E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344`); carriers/outcomes (`E:docs/research/scenario-experiences/scenario-inventory.md:95-99`) [PS]; writer `model.author_capability_meaning` (`E:sql/schema/authoring-procedures.sql:1722-1773` [PS]); document surface (`E:sql/migrations/declare-json-authoring-surface.sql:176-185` [PS]) | proposed `capability-authoring` (S9 path); no admitted kind today; `HELD` = candidate admission `HELD`, installs nothing | **AUTHOR_PROFILE** — carrier + writer + connector exist; only the binding/profile is missing | no (child retired, fails `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`) |

### Altitude 3 — Scenario + Input → Event → Outcome

Goal: author one scenario with declared faces, operations and port bindings. The hinge altitude:
every other altitude's artifacts attach to a scenario version.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`scenario.author`** | Author one scenario version: `{scenarioId,name,inputId,inputContract,eventId,eventAuthority,outcomeId,outcomeContract,terminal,root,given,when,then,variants[]}` + `operations[]` + `portBindings[]` | `bounded-scenario-meaning-invocation.v1` / conveyor's `bounded-scenario-authoring-model-request` → `scenario-authoring-outcome.v1` fragment / proposed `scenario-authoring-change.v1`; DB payload `@scenario` (`E:sql/schema/declare-scenario.sql:80-88,127-155,217-237` [PS]) | model port (retired child or placement A/B) produces the fragment; writer `model.declare_scenario`; document member of S9 | writer `model.declare_scenario` (`E:sql/schema/declare-scenario.sql:68-251`); install `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-67`); outcome-variant classification; routing by hand JSON DML (`E:sql/migrations/declare-two-child-routing-proof.sql:82-117`) [PS] | admitted kind today is `scenario-registration`, pinned to `say-hello-world`, non-root terminal, exact port digest (`E:sql/migrations/declare-change-family-admission.sql:87`; `SDA:.../admission-and-input-audit.md:309-315` [PS]); proposed generalized `scenario-authoring`; `HELD` writes nothing; revision `SCENARIO_CHANGE_REVISION_NOT_ADMITTED` | **AUTHOR_PROFILE** — procedure + kind machinery exist; admission must generalize | partial — install yes for the pinned case; model authoring no (conveyor trial produced no candidate: `SDA:docs/observability-capability-coverage-2026-09-21/conveyor-evaluation-trial-2026-09-21.md:9-23`) |

### Altitude 4 — Contracts / schemas

Goal: author a JSON Schema and its declared id, and validate it before any face points at it.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`contract.author`** | Author one contract `{id, schema}` (JSON Schema 2020-12) | solution carrier `bounded-scenario-solution-invocation.v1` / S9 document member `{id,schema}` (`E:sql/migrations/declare-json-authoring-surface.sql:64,140-154` [PS]) → proposed `contract-change.v1`; DB rows via `declare_contract` | model port (placement A/B) + `model.declare_contract`; revision via `model.configure_contract` | writers `model.declare_contract` (`E:sql/schema/declare-scenario.sql:37-66`), `model.configure_contract` (`E:sql/schema/authoring-procedures.sql:1314-1428` [PS]); schema closure `E:sql/schema/contract-schema-closure.sql` | no admitted kind; proposed `contract-change` (`SDA:.../candidate-admit-pipeline.md:285`); `HELD` installs nothing; migration DML today | **AUTHOR_PROFILE** — writers live; candidate carrier + kind missing | no |
| **`contract.validate`** | Validate that a schema compiles and that a declared face's payload satisfies it | schema bytes + input fixture → admission/refusal | admitted platform capability `sda-schema-contract-admission.v1` (node/python/csharp providers), invoked during graph compilation | `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:427-441` [PS]; python/csharp registries (`SDA:docs/handoff/semantic-execution-graph-compilation-python-csharp.md:13-56` [PS]) | none | **REUSE_EXISTING** | partial — inside `preflight.run` (S5) / graph compilation, not as a standalone command |

### Altitude 5 — Semantic authority envelope (`$.semantics`)

Goal: produce the envelope object itself (`sidefx-semantic-definition.v1`) and write it to the
right object kind. There is no model placement whose output is an envelope yet.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`semantics.author`** | Produce the `$.semantics` object from the model's normalized response and write it for the target kind | governed response `normalizedResponse` (`governed-model-response-evidence.v1`) → `sidefx-semantic-definition.v1` `{address{id,kind,namespace},format,semantics}` (`E:sql/schema/declare-scenario.sql:20-23` [PS]) | model child/connector bound to a thin wrapper procedure that passes the response to `model.put_semantic_definition` | writer `model.put_semantic_definition` (`E:sql/schema/declare-scenario.sql:2-35`); scaffold's hand-built envelopes (`E:sql/schema/authoring-procedures.sql:265-316` [PS]); no apply-model-output procedure exists (`SDA:.../altitude-model-map.md:206-229` [PS]) | proposed per-altitude kinds (`capability-authoring`, `transformation-change`) route the envelope; no admitted kind; `HELD` installs nothing | **AUTHOR_NEW** (thin) — no write-port / apply-model-output mechanism exists; one wrapper procedure must be authored. It adds no semantic law | no |

### Altitude 6 — Transformation AST (`json-expression-tree.v1`)

Goal: author the expression tree, normalize it into the relational tree, and mechanically repair
it on retry. `curate` is identity today.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`ast.author`** | Author one transformation expression (`$.semantics.expression`, profile `json-expression-tree.v1`) | solution carrier `bounded-scenario-solution-invocation.v1` → `solution-authoring-outcome.v2` / proposed `transformation-change.v1` (`E:docs/research/scenario-experiences/scenario-inventory.md:100-103` [PS]) | model port (placement A/B) + `put_semantic_definition 'TRANSFORMATION'` + `normalize_transformation_expression` | `E:sql/schema/authoring-procedures.sql:425-426,1046-1110` [PS]; provider-route transforms `E:sql/migrations/declare-provider-binding-change-install.sql:245-279` | no admitted kind (mechanic registration explicitly excluded: `SDA:docs/declared-change-family-2026-09-19.md:69-72`); proposed `transformation-change` (`SDA:.../candidate-admit-pipeline.md:287`); `HELD` installs nothing | **AUTHOR_PROFILE** — writer + normalizer live; candidate contract/kind missing | no |
| **`ast.normalize`** | Build `transformation_root`/`_expression_node`/`_expression_child` rows from an expression | expression envelope → normalized relational tree | `model.normalize_transformation_expression` | `E:sql/schema/authoring-procedures.sql:1046-1110` [PS] | part of `ast.author`'s install | **REUSE_EXISTING** | partial — procedure via migration/runner |
| **`ast.repair`** | Apply a declared mechanical repair to a normalized tree when the model's first AST fails validation | normalized tree + findings → repaired tree | no unit exists; conveyor `curate` is an identity transformation (`SELECT 1`-style no-op) | nearest pattern: authority-transformation ports `sda-authority-transformation-port.v1`; curate identity (`SDA:docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md:147-149,208` [PS]) | proposed `transformation-change` supersession | **AUTHOR_NEW** — no repair semantics exist anywhere | no |

### Altitude 7 — Execution authorities / operations / ports

Goal: author the execution authority version, its ordered operations, and each operation's port
binding (or nested scenario invocation).

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`authority.author`** | Author the operations and port bindings for a scenario | solution carrier `bounded-scenario-solution-request.v1` → `solution-authoring-outcome.v2` / proposed `execution-authority-change.v1` (`E:docs/research/scenario-experiences/scenario-inventory.md:100-103` [PS]) | model port + `model.declare_scenario` authority/port sections, `model.bind_provider`, `model.scaffold_composed_capability` | `E:sql/schema/declare-scenario.sql:127-155`; `E:sql/schema/authoring-procedures.sql:958-1036,1581-1710,1636-1668` [PS]; port envelopes (`SDA:.../altitude-model-map.md:258-279` [PS]) | no admitted kind; proposed `execution-authority-change` (`SDA:.../candidate-admit-pipeline.md:288`); `HELD` installs nothing | **AUTHOR_PROFILE** — writers live; candidate kind missing | no |
| **`port.bind`** | Bind one port to a platform capability + configuration (or re-point it) | `{portId,platformCapabilityId,configuration}` → `model.port`/`port_version`, `operation_port_invocation` | `model.bind_provider` / `@port_bindings` of `declare_scenario` / S9 document member | `E:sql/schema/declare-scenario.sql:127-155`; `E:sql/schema/authoring-procedures.sql:958-1036` [PS]; provider-binding installer re-points operations (`E:sql/migrations/declare-provider-binding-change-install.sql:350-380` [PS]) | rides `capability-authoring`/`provider-binding`; no standalone kind | **COMPOSE_EXISTING** | partial — via S9 document or migration |

### Altitude 8 — Providers / bindings / overlays

Goal: propose one provider binding change, have the estate grade it field-by-field, and install
only when admitted. This altitude has the only full-lifecycle precedent, so it is the template
for every other altitude.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`provider.author`** | Author and preflight a `provider-binding-change.v1` (endpoint, credential reference, mapping) against the observed sample | `provider-binding-change-request.v1` `{providerId,input}` → `provider-binding-change-result.v1` `{disposition: PROVIDER_CHANGE_AUTHORED\|PROVIDER_CHANGE_HELD, change, canonicalEndpointRecord, endpointAuthorityDigest, findings, lifecycle}` (`E:sql/migrations/declare-provider-command-reads.sql:255-278,289-292`) | declared read capability `author-provider-configuration-change` reached by `sfx provider set`; the documented six-stage `provider add` runs author → render → dry-run → preflight → install → verify | the whole flywheel: `E:docs/provider-add-flywheel.md:79-93`; spec example `E:README.md:139-177`; prose contract `SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29` [PS] | admitted kind `provider-binding` → `model.install_provider_binding_change`; `HELD` returns field-named findings and installs nothing (`PROVIDER_CHANGE_HELD`, `PROVIDER_CHANGE_HELD` no-migration guarantee `E:README.md:190-199`) | **REUSE_EXISTING** | yes for author/preflight; install via the admitted kind or migration lifecycle |
| **`provider.read`** | List declared providers or reveal one provider's endpoints, credentials, templates and bindings | `provider-catalogue-request.v1`→`provider-catalogue-result.v1`; `provider-configuration-request.v1`→`provider-configuration-result.v1` | declared capabilities `list-providers`, `read-provider-configuration` | `E:sql/migrations/declare-provider-command-reads.sql:294-317`; CLI mapping `E:config/sfx.commands.json:164-200` | none | **REUSE_EXISTING** | yes |
| **`overlay.bind`** | Author a target overlay bound to a canonical graph digest (target-specific witness without semantic mutation) | overlay document → overlay rows; **no declared writer**; hand `JSON_MODIFY` pattern | migration DML only | `E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:12-41` [PS]; 41 live overlay rows for `run-declared-graph` (`SDA:observability.../analysis.md` traffic) [PS] | no kind; must not become a semantic second authority (overlay law: `SDA:docs/single-geometry-execution-graph-implementation-plan.md:970` [PS]) | **AUTHOR_PROFILE** — copy existing overlay row shape; writer gap must be declared data, not code | no |

### Altitude 9 — Interface / CLI display

Goal: author the declared CLI/display mapping so a candidate is reviewable and invocable.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`interface.author`** | Author `$.semantics.cli` (`{input:{type,contract,path},display:{select\|transformationId,as},defaults}`) | S9 document member `cli` (`E:sql/migrations/declare-json-authoring-surface.sql:63,191-214` [PS]) → `$.semantics.cli`, assembled into `interfaces.authority.json` | model port (placement A/B) + `model.configure_interface` (digest-guarded) | writer `E:sql/schema/authoring-procedures.sql:677-741`; assembly `E:sql/schema/assemble-execution-declarations.sql:49-51,148-161` [PS]; platform capability `sda-json-cli.v1` | rides `capability-authoring` (S9); no standalone kind; nulls `cli` only on meaning replacement | **AUTHOR_PROFILE** — writer + member live; model unit + candidate member missing | no (via S9 migration only) |

### Altitude 10 — Fixtures / proof

Goal: author fixture inputs and outcome assertions so `preflight.run` (S5) can prove the candidate,
and identify the proof obligations the proposed effect needs.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`fixture.author`** | Author `consumer-capability-fixtures.v1` fixtures: `{fixtureId,input,expected{disposition,terminalScenarioId,scenarioSequence,outcomeAssertions[{conditionId,path,operator,value}]}}` | `consumer-capability-fixtures.v1` (`E:sql/schema/authoring-procedures.sql:124-126`; `E:sql/schema/install-scenario-change.sql:46-63`) → `model.fixture` rows | model port + `model.add_example` / the `$.fixtures` block of `model.install_scenario_change` | writers `E:sql/schema/authoring-procedures.sql:749-801` [PS]; admitted `scenario-registration` fixture block | rides `scenario-authoring` / `capability-authoring`; fixture ids must be scenario-prefixed and unowned; replay-safe | **AUTHOR_PROFILE** — writer + admitted fixture block exist; model output contract/member missing | partial — via the pinned `scenario-registration` kind today |
| **`proof.obligation.author`** | Name the evidence/proof obligations the proposed effect must satisfy (the `proof` alignment dimension's input) | no contract exists; proof awareness is an alignment dimension (`E:docs/capability-authoring-evaluation-circuit.md:93`) | no proof-obligation writer exists (0 rows) | proof capabilities exist for invocation: `verify-capability-scenario-outcomes`, `verify-capability-authoring-lineage`, `verify-admitted-capability-lifecycle`, `determine-execution-conformance` (`E:docs/implementation-plan-capability-demand-flywheel.md:179-183`; the middle two live in repo migrations, the others are DB-side **[UNVERIFIED]**) | none; **DEFERRED** — do not build before the fixture path closes | **AUTHOR_NEW** (deferred) | no |

### Altitude 11 — Alignment evaluation / convergence

Goal: evaluate a filed candidate across the ten declared dimensions, compute convergence distance,
record a review decision, and (for multi-model) run providers concurrently. The contract exists;
no evaluator or writer exists.

| Tool | Purpose | Contracts (in → out) | Mechanism | Reuse (evidence) | Write / HELD | Class | Today |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **`alignment.evaluate`** | Evaluate one candidate bundle across ten dimensions and compute `convergenceDistance` | `alignment-evaluation.v1` `{evaluationId,candidateId,bundleDigest,evaluatorAuthorityId,dimensions{intent,scenario,semantic-altitude,estate,topology,authority,provider,proof,novelty,admission},convergenceDistance,findings[]}` (`SDA:kernel/schemas/alignment-evaluation.v1.schema.json:1-129`) → evaluation receipt; receipt placeholder `alignment` in `capability-candidate-receipt.v1` | proposed evaluator capability + `put_semantic_definition 'ALIGNMENT_EVALUATION'` (new object kind) + receipt writer; concurrent-dispatch broadcast for multi-model | ten dimensions + distance (`E:docs/capability-authoring-evaluation-circuit.md:82-129`); model disposition/roles (`E:docs/model-evaluation-circuit.md:11-63,687-754` [PS]); receipt-only design (`SDA:.../candidate-admit-pipeline.md:291`) | proposed `alignment-evaluation` kind; contract published as `changeContracts` data by the filing migration (no kind uses it) (`E:sql/migrations/declare-capability-candidate-filing.sql:13-14,115`); no writer | **AUTHOR_NEW** — contract is data; evaluator and writer do not exist | no |
| **`candidate.decide`** | Record the review decision `ACCEPTED\|REPAIR\|REJECTED` with reviewer authority and note | proposed `candidate-decision.v1` → decision receipt; legal transition `PENDING → ACCEPTED/REPAIR/REJECTED` | proposed `put_semantic_definition 'CANDIDATE_DECISION'` + acknowledgement; reviewer must differ from the authoring provider | G0–G5 governance profiles (`E:docs/capability-authoring-evaluation-circuit.md:229-256`); approval line `capability-authority-admission-result.v1` (`E:docs/implementation-plan-capability-demand-flywheel.md:180-183`) | proposed `candidate-decision` kind; none admitted | **AUTHOR_NEW** — no decision writer exists | no |
| **`alignment.broadcast`** | Run the same authoring request across several providers and collect one candidate per provider | one request + `dispatchAuthorities{mode:concurrent,maximumActiveBranches}` → N candidates, `all-required` join | declaration-controlled concurrent dispatch (graph v2) | tested mechanism `SDA:languages/typescript/test/conformance/semantic-execution-graph-concurrent-dispatch.test.mjs:1-16,111-158` [PS]; policy `SDA:languages/typescript/runtimes/node/semantic-execution-graph/graph-dispatch-policy.mjs`; estate switch precedent `E:sql/migrations/switch-dispatch-pair-demo-concurrent.sql:1-19,75-89` [PS] | none (execution is data) | **COMPOSE_EXISTING** — dispatch exists; only a capability profile is missing | no (mechanism proven; no authoring broadcast capability declared) |

---

## 4. Tool-count summary

| Classification | Count | Tools |
| --- | ---: | --- |
| REUSE_EXISTING | 10 | S2, S3, S5, S6, S8, `intent.parse`, `contract.validate`, `ast.normalize`, `provider.author`, `provider.read` |
| COMPOSE_EXISTING | 4 | S1, S9, `port.bind`, `alignment.broadcast` |
| AUTHOR_PROFILE | 12 | S4, S7, `feature.resolve`, `feature.pin`, `meaning.author`, `scenario.author`, `contract.author`, `ast.author`, `authority.author`, `overlay.bind`, `interface.author`, `fixture.author` |
| AUTHOR_NEW | 5 | `semantics.author` (thin wrapper), `ast.repair`, `proof.obligation.author` (deferred), `alignment.evaluate`, `candidate.decide` |
| **Total** | **31** | 9 shared + 22 altitude-scoped |

**Callable-today:** ~9 of 31 (S2 exact/find, S3, S5, S8 observe, `intent.parse`, `provider.author`,
`provider.read`, `contract.validate` inside preflight, partial S6) — i.e. reuse covers reads,
preflight and the provider lane; every *authoring write* except `provider-binding` and the pinned
`scenario-registration` is gated behind an AUTHOR_PROFILE step or a migration.

**Composition of the new work:** 12 profile items are almost all one payload contract plus one
admission row per altitude (the shapes are proposed in full at
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md:274-297`) and
reuse already-installed writers. Only 5 tools need genuinely new executable semantics.

## 5. The five highest-leverage tools to build first (most reuse, least new machinery)

1. **S5 `preflight.run`** — already callable; every later altitude's proof runs through the two
   declared recipes. Nothing to build; declare altitude verification expectations as data.
2. **S6 `candidate.file`** — the non-executable filing kind is prepared in the working tree; it
   makes every model altitude reviewable with zero install power and is the gate that keeps
   `AUTHOR_*` work out of the commit path (`E:sql/migrations/declare-capability-candidate-filing.sql:40-76`).
3. **S1 `inventory.read` + S2 `capability.search`** — the reuse predicate's data source. Without a
   reliable inventory/mechanic/precedent read, every model defaults to `AUTHOR_NEW`, which is the
   expensive failure this catalog exists to prevent.
4. **`provider.author` (A8)** — the only full-lifecycle "model proposes; estate disposes"
   precedent and already callable; copy its six-stage shape outward rather than inventing one
   (`E:docs/provider-add-flywheel.md:79-93`).
5. **S9 `capability.document.install` guarded by a proposed `capability-authoring` kind** — one
   document installs altitudes 2, 3, 4 and 9 together; the surface and its procedures are live
   and proven at 95 s T0→verified (`E:docs/implementation-plan-capability-demand-flywheel.md:198-203`).

## 6. Do not rebuild (already exists; re-authoring it is the defect)

| Must not be rebuilt | Why / evidence |
| --- | --- |
| Family authoring procedures: `scaffold_capability`, `declare_contract`, `configure_contract`, `declare_scenario`, `put_semantic_definition`, `normalize_transformation_expression`, `author_capability_meaning`, `configure_interface`, `add_example`, `add_provider`, `configure_provider`, `bind_provider`, `scaffold_composed_capability`, `declare_capability_feature` | Every product altitude already has a live deterministic writer (`E:sql/schema/authoring-procedures.sql:33-1773`; `E:sql/schema/declare-scenario.sql:2-286`) |
| `model.declare_capability_document` JSON authoring surface | One document → all rows; idempotent digest gate; proven (`E:docs/json-authoring-surface.md:11-68`) |
| Declared-change executor and the admitted kinds `provider-binding`, `scenario-registration` (`capability-candidate` prepared) | One kind = one payload contract = one installer = one admission read; do not add a general write path (`SDA:docs/declared-change-flywheel-strategy-2026-09-19.md:375-380` [PS]) |
| Verification recipes (`capability-invocation`, `capability-fixtures`) | Extend by declared data, never by new recipe code (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-53`) |
| Provider flywheel (`author-provider-configuration-change`, `provider set`/`add`, `install_provider_binding_change`) | Provider routing is data; no provider-specific code path exists or should be added (`E:docs/provider-add-flywheel.md:79-93`) |
| Live text→intent lane `request-capability-from-objective` + relevance filter | Do not build a second parser/lane; generalize the existing one (`E:sql/migrations/declare-agent-capability.sql:37-99`; `declare-agent-relevance-filter.sql:146-187` [PS]) |
| Deterministic feature resolver `sda-canonical-capability-feature-resolution-port.v1` | Already admitted; fix its overlay binding instead (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:14`) |
| Declared readers: `list-capabilities`, `read-capability-meaning`, `read-scenario-authority`, `read-declared-authority`, `read-declared-capability-document`, `read-retained-publication`, `list-providers`, `read-provider-configuration` | Reader operations are declared and CLI-wired; add reads, not commands (`E:docs/capability-command-surface.md:9-17,44-55`) |
| Boot reads `capability-authority`, `capability-closure`, `mechanic-definitions`, `provider-authority`, `scenario-resolver-map`, `execution-delivery` | The kernel already resolves them from declared authority; wrap, never re-query tables in code (`E:sql/migrations/declare-change-family-admission.sql:87`) |
| `model.inspect_capability` and the validated per-altitude inspection SQL | The read inventory is complete and validated (`T:10-validation-all-altitudes.sql`; `T:altitude-inspect-sql.md`) |
| Model placements A (`sda-generic-llm-connector-port.v1`) and B (governed HTTP exchange, vault credentials) | Cheapest admitted placement / live lane; bind, do not replace (`SDA:.../altitude-model-map.md:12-26`) |
| Concurrent dispatch graph v2 (`dispatchAuthorities`) | Multi-model evaluation must reuse the tested mechanism (`SDA:.../declaration-controlled-concurrency-design-2026-09-21.md:92-133` [PS]) |
| Candidate bundle/receipt/alignment kernel schemas (authored, untracked) | Already written; install the declarations rather than re-authoring the shapes (`SDA:kernel/schemas/*.schema.json`) |
| Observation telemetry authority + failure/`modelResponse` extension | Budgets, denied members and digest fallback are declared; extend the authority, not the lane code (`E:sql/migrations/extend-observation-failure-testimony.sql:11-25`) |
| `generate-executable-capability-scaffold` derivation engine | Keep the pure derivation, work queue, conditioning proof and `SCAFFOLD_*` dispositions; add the write seam around it, do not rebuild it (`SDA:.../analysis.md:20-26`) |
| The retired hand-authored tooling surface (`tools/**`) and a `prepare` materialization command | ADR-0015 removed it; `prepare` is refused as unknown on purpose (`SDA:docs/decisions/0015-remove-the-hand-authored-tooling-surface.md:26-35`; `E:docs/capability-command-surface.md:19-22,54-55`) |

## 7. Reuse summary

- **The write machinery is done.** Every altitude except alignment has a live writer; the missing
  artifact at 12 of 16 non-reuse tools is a *profile*: one payload contract, one candidate
  sub-document binding, or one admission/kind row. This is why the catalog proposes only 5
  `AUTHOR_NEW` tools.
- **The review machinery is nearly done.** The candidate filing kind, receipt contract, bundle
  schema, alignment contract and failure/modelResponse observation extension are authored as
  working-tree files; the gap is installation and the two receipt-only writers
  (`alignment-evaluate`, `candidate-decision`).
- **The retrieval machinery is half done.** Exact reads and provider reads are live; contract
  inventory, mechanic-definitions-as-capability, semantic precedent search and candidate receipt
  reads are the five reader gaps, all statement-only profiles (S1 partial, S2 partial, S4, S7).
- **The proof machinery is declared.** Two recipes cover invocation and fixtures; altitude 10's
  proof-obligation awareness and altitude 11's ten dimensions need the receipt-only additions.

## 8. Uncertainties and speculation register

1. **[UNVERIFIED live]** `capability-candidate` filing (and the failure/modelResponse observation
   extension, and the scaffold `invoke-return` repair) exist as untracked migrations at
   `E` HEAD `7b31091`; no receipt proving installation was found in `E:evidence/`. Prior research
   at `cabb181`/`7b31091` documented the two original kinds only.
2. **`provider add` vs `provider set`** — the declared command mapping at HEAD offers
   `provider set` (author/preflight, install by migration) while the README and flywheel doc
   describe `sfx provider add` running six stages. Treat `provider set` as the declared contract
   and `provider add` as the documented installer-class wrapper **[SPECULATION]**.
3. **`mechanic-definitions` exposure** — it is a boot read today; a declared read capability
   wrapper is proposed here but not declared. **[SPECULATION]** that this is the intended gap.
4. **Semantic retrieval** (`retrieve-sidefx-semantic-candidates`, `resolve-sidefx-capability-precedents`)
   appears in the estate via the projection chain file, but its projection bindings were retired
   (`E:sql/migrations/compose-declared-projection-chain-bindings.sql`, retire block at the
   `retrieve-sidefx-semantic-candidates` entry) and the corpus is frozen at 108 units
   (`E:docs/implementation-plan-capability-demand-flywheel.md:163-164`); live status **[UNVERIFIED]**.
5. **`sfx provider add` CLI implementation** was not located in either repo (the CLI lives outside
   them; ADR-0015 removed the hand-authored tooling surface). Callability of the six-stage form is
   therefore **[UNVERIFIED]**.
6. **Classification semantics for `AUTHOR_PROFILE`** are this catalog's reading of the
   authoring-disposition branches (`SDA:docs/single-geometry-execution-graph-implementation-plan.md:838-843`);
   prior research used the same four names without a formal tool-build definition.
