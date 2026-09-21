# Admission and input audit — voice/text objective → authoring request → estate write

Research performed 2026-09-21 (read-only; no edits, no commits). Repos read:
`C:\lab\repos\sfx-embody` (cited as `E:`) and
`C:\lab\repos\scenario-driven-architecture` (cited as `SDA:`).
Evidence rule: every claim cites `file:line`; inference is marked **[SPECULATION]**.
Companion in this directory: `authoring-entity-map.md` (entity/row map and procedure
inventory); this audit covers the input path, model access, write authority, admission
and the conveyor driver.

---

## 1. Free text → structured, routable request (the agent lane)

### 1.1 The installed lane and its contract

- The lane is a declared capability, `request-capability-from-objective`
  (`E:sql/migrations/declare-agent-capability.sql:3-8`; `E:docs/agent-lane.md:3-11`).
- Input contract `agent-objective-request.v1` requires `payload.objective` (free
  string); optional `payload.visibleCapabilities` array
  (`E:sql/migrations/declare-agent-capability.sql:37`). The CLI binding declares
  input `type: "text"` mapped to `payload.objective`, so a plain
  `sfx capability invoke request-capability-from-objective --input "..."` is the
  entry (`E:sql/migrations/declare-agent-capability.sql:211`;
  `E:docs/demo-commands.md:13-15`).
- Decision chain (child scenario `decide-agent-route`): declared read
  `analysis.capability_relevance(@objective)` (tokens / matchedKeywords /
  visibleCapabilities, from a declared `CAPABILITY_KEYWORD` index) →
  `build-agent-model-request` → composed child `obtain-governed-model-response` →
  `resolve-proposed-capability` (SQL `EXISTS` over
  `analysis.v_selected_semantic_definition`, `object_kind='CAPABILITY'`) →
  `decide-agent-route` route value `ADMITTED`/`REFUSED`
  (`E:sql/migrations/declare-agent-relevance-filter.sql:4-29,86-120`;
  `E:sql/migrations/declare-agent-capability.sql:164-166,323-331`).
- Model request: system prompt declares the visible capability set literally; the
  user message is `root.payload.objective`; structured generation against schema
  `{capability, input}`; temperature 0, one authorized attempt, 60 s timeout
  (`E:sql/migrations/declare-agent-capability.sql:56-90`).
- Visibility is declared authority: the installed relevance filter computes the
  visible set before the request builder; the visible set and matched keywords are
  written into the governed request lineage as `visibility:<json>` so the model
  evidence carries them hash-bound (`E:sql/migrations/declare-agent-relevance-filter.sql:147-154,186,198,211`).
  A standing guard capability `verify-agent-relevance-guard` checks five rules
  (equity selects the equity capability; market/price keywords match; the purchase
  objective yields an empty visible set; the resolution subtree is byte-identical;
  the filter is declared before the builder)
  (`E:sql/migrations/declare-agent-relevance-guard.sql:3-19,41-74`).
- Routing is truthfully narrow: the resolution read is generic, but
  `decide-agent-route` admits only `resolve-equity-market-price-evidence` (literal
  equality) and the guard asserts byte identity; any other declared proposal is
  `REFUSED` (`E:sql/migrations/declare-agent-capability.sql:91-99`;
  `E:sql/migrations/declare-agent-relevance-guard.sql:48,60-62`; generalization is
  plan unit CD-A4, `E:docs/implementation-plan-capability-demand-flywheel.md:255`).
- Live proof (2026-09-21): text objective via `--input-type text`, exit 0, 273
  events, `POST generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent`
  status 200, model answer `{"capability":"resolve-equity-market-price-evidence","input":"AVGO"}`,
  and `effectLineage` carries
  `agent-objective → obtain-governed-model-response → visibility:{...}`
  (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`).
  The refusal beat ("Buy $1,000 worth of Broadcom.") proposes
  `execute-equity-trade`, refuses by absence, zero provider cells
  (`E:docs/agent-lane.md:76-94`).

### 1.2 Voice / transcript verdict

- **No transcription, speech-to-text, audio-input, whisper or STT path exists in
  either repository.** Content searches over both trees for
  `transcribe|speech-to-text|speechToText|whisper|STT|audioInput` return no
  implementation, contract, port or capability.
- The estate's speech work is generation (text → audio): the `speech-provider`
  governed HTTP exchange (`E:sql/migrations/compose-speech-provider-http-exchange.sql:1-47`),
  `obtain-governed-speech-media` and `generate-governed-narration`
  (`E:docs/research/scenario-experiences/scenario-inventory.md:342-346,457-459,761`).
- The only voice statement is a plan, clearly labelled: "A voice surface is
  speech-to-text before that input and text-to-speech over the outcome ... but no
  voice carrier is wired; this is projected/planned"
  (`E:docs/product-flywheel.md:129-141`). [SPECULATION] If built, it is a carrier in
  front of the same `agent-objective-request.v1` input; no authority moves
  (`E:docs/product-flywheel.md:138-141`).

---

## 2. Live model access

### 2.1 Admitted connectors

- `sda-generic-llm-connector-port.v1` is **ADMITTED**, `projectionTarget: node`
  only, provider `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector`,
  implementation `languages/typescript/runtimes/node/generic-llm-connector-provider.mjs`
  (`SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-424`);
  node registry entry kind `direct`, invocation `llm`, with a default response
  provider (`SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`).
  The provider loads a `generic-llm-connector` package via tsx, builds the Gemini
  adapter, and resolves credentials through the environment-credential port
  (`SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:26-54`).
- `sda-governed-http-exchange-port.v1` is ADMITTED on node / python / csharp
  (`SDA:...sda-platform-capabilities.semantic-authority.json:305,335,365`; node
  registry `:274`); `sda-os-environment-credential-port.v1` ADMITTED node
  (`:233`); `sda-credential-vault-port.v1` registered with
  `secret-vault-provider.mjs` (`SDA:...node-mechanic-registry.authority.v1.json:281`).
- Which capability the live Gemini call belongs to: `obtain-governed-model-response`
  is the composed child of `request-capability-from-objective`'s decision
  chain (`E:sql/migrations/declare-agent-capability.sql:328`) and the model lane whose
  chain reaches the admitted generic LLM connector (via execute-governed-model-invocation
  / execute-projected-model-provider-attempt); its declared governed exchange targets
  `https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent`
  (OpenAI fallback `https://api.openai.com/v1/chat/completions`)
  (`SDA:docs/observability-capability-coverage-2026-09-21/expected-findings.md:20-25`).
- Live-run confirmation: Gemini 200 through the agent lane on 2026-09-21
  (`SDA:...run-findings.md:84`); the vault work records `MODEL_RESPONSE_OBTAINED`
  (`resolvedProvider: gemini`, `resolvedModel: gemini-2.5-pro`, finish `STOP`) with
  the credential names absent from the environment
  (`E:docs/vault-manager-capabilities.md:440-461`); the timing acceptance drives the
  agent lane and the model lane with the credential names deleted
  (`SDA:docs/kernel-architecture-achieved.md:221-230`;
  `SDA:conformance/timing-coherence/timing-coherence.mjs:339-342`). The model lane
  itself is `obtain-governed-model-response` (the generic LLM connector is what
  reaches Gemini; `E:docs/invisible-execution-authority.md:38-42`).

### 2.2 Retired / fails closed — which "model port"

- The model capability's own chain ports were **not** retired. K2 moved four installed
  port rows (including `bind-gemini-os-credential-port` and
  `bind-openai-os-credential-port` on `obtain-governed-model-response`) from
  `bindingRef`/`bindingBase` to inline `configuration.declaredApplication`, keeping the
  node path executable (`E:sql/migrations/compose-declared-consumer-bindings.sql:1-27,2950-2951`);
  the model capability's two model-response port composition digests were refreshed later
  (`E:sql/migrations/refresh-conveyor-composition-digest.sql:1-12`).
- The **capability-authoring** model ports are retired: 58 port rows whose pinned
  projections exist in no commit lost `bindingRef`/`bindingBase` so the row "fails closed
  on the missing declaration instead of reaching for a removed folder"
  (`E:sql/migrations/compose-declared-projection-chain-bindings.sql:203327-203346`).
  `author-one-scenario-candidate`'s `obtain-scenario-meaning-testimony` →
  `obtain-governed-model-response` is one of them (`:203344`), as are
  `author-one-scenario-solution` (`:203345`), `execute-capsule-direct` (`:203360`) and
  the speech chain (`:203376-203377`). The plan names the consequence:
  "`author-one-scenario-candidate` model port retired (fails closed)"
  (`E:docs/implementation-plan-capability-demand-flywheel.md:289`). Observed 2026-09-21:
  both authoring capabilities return `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`
  with no model exchange (`SDA:...run-findings.md:35-56`).
- The authoring **conveyor's** `model-invoker-port` is bound to
  `sda-authority-transformation-port.v1` / `transform-conveyor-evidence`, not to any
  admitted model connector, so its "model invocation" is a pure transformation and no
  model is ever called (`SDA:...expected-findings.md:74-82`; live reveal capture
  `conveyor-research/reveal-author-capability-scenario-conveyor.json`,
  `model-invoker-port` binding at char ~27,768; the capture contains **zero**
  occurrences of `obtain-governed-model-response` and zero `bindingRef`).
- Credential references the live model path needs: `LOC_GEMINI_API_KEY` (injection rule
  `gemini-x-goog-api-key.v1`, header `x-goog-api-key`, endpoint authority digest
  `sha256:57ab352b...`) and `LOC_OPENAI_API_KEY` (`openai-bearer-authorization.v1`,
  header `authorization`, digest `sha256:b70b8bc8...`); requesters must be listed in
  `requestingCapabilityIds` (`execute-governed-model-invocation`,
  `obtain-governed-model-response`, `author-tooling-capability-candidate`,
  `execute-projected-model-provider-attempt`) with scope `governed-model-invocation`
  (`E:sql/migrations/compose-declared-consumer-bindings.sql:348-388`). Both are
  **vault-sourced** (`source: "vault"` + locator), names absent from `process.env`
  (`E:sql/migrations/switch-credential-authorities-to-vault.sql:10-16`;
  `E:docs/vault-manager-capabilities.md:430-461`); the estate roster is
  `E:config/kernel-vault-references.json:4-11`. The connector package is present and the
  node path is live-proven (`E:docs/agent-lane.md:116-120`;
  `E:docs/sidefx-public-demo-readiness.md:81`).

---

## 3. Writing authority — how authored content becomes admitted rows

### 3.1 The mechanisms

1. **Direct migrations + the authoring procedures.** The change lifecycle is
   author-one-migration → dry run (`run-migration.mjs`) → uncommitted preflight
   (`invoke-from-transaction.mjs`) → install (flip to `COMMIT`) → verify through
   `sfx capability invoke` → commit (`E:sql/README.md:13-23,33-63`). Procedures
   participate in the caller's transaction and drop `guard%`/`%immutable%` triggers
   inside the script (`E:sql/schema/authoring-procedures.sql:1-22`;
   `E:sql/README.md:40-43`). `model.declare_capability_document` is the JSON surface:
   one `sidefx-capability-authority.v1` document delegates to
   `scaffold_capability`, `declare_contract`, `declare_scenario`,
   `author_capability_meaning`, `configure_interface`, then records a
   `CAPABILITY_DOCUMENT` ledger row (`E:sql/migrations/declare-json-authoring-surface.sql:81-230`;
   `E:docs/json-authoring-surface.md:9-23`). There is **no CLI command** for it — a
   document is installed by a SQL migration (`E:docs/json-authoring-surface.md:99-102`).
2. **Declared change family (`declared-change.v1`).** Two kinds are admitted:
   `provider-binding` and `scenario-registration`; each binds a payload contract, an
   admission read, an executor-granted procedure and a restoring guard scope
   (`E:sql/migrations/declare-change-family-admission.sql:87` authority body; result
   `:98`). The envelope is a closed document; callers cannot supply change id,
   parameter map, SQL or privileges
   (`SDA:docs/declared-change-family-2026-09-19.md:10-53`).
3. **`provider add` / `model.install_provider_binding_change`.** Six stages
   author → prepare → dry-run → preflight → install → verify; a HELD authoring result
   stops with `installed: false` and writes/installs nothing
   (`E:docs/provider-add-flywheel.md:79-93`;
   `SDA:languages/typescript/src/kernel/install/provider-add.mjs:200-216`). The
   installer requires an existing capability and root authority
   (`CAPABILITY_ROOT_AUTHORITY_ABSENT` otherwise), appends the route's ports and
   operations to the capability's **current execution authority**, mints the endpoint
   authority digest, registers transformations/ports, and re-declares the provider-slot
   blueprint (`E:sql/migrations/declare-provider-binding-change-install.sql:40-49,111-142,245-275,348-382,389-484`).
4. **`run-declared-change.mjs`.** Modes `prepare|dry-run|preflight|install|verify`;
   capability/input overrides rejected; lower-level install mode still relies on its
   caller to complete the lifecycle (it does not require a preflight receipt)
   (`SDA:languages/typescript/src/kernel/bootstrap/run-declared-change.mjs:9-31`;
   `SDA:docs/declared-change-family-2026-09-19.md:93-100`). A general authoring CLI and
   a non-provider command path remain "step 4" and are assessed partial
   (`SDA:docs/declared-change-flywheel-conformance.md:119`).
5. **Scenario-registration machinery.** `model.install_scenario_change` validates the
   `scenario-registration-change.v1` document, requires an existing scenario-owned
   port, calls `model.declare_scenario`, retains the scenario's `FIXTURE` rows, and
   writes an `AUTHORITY` receipt for replay idempotency
   (`E:sql/schema/install-scenario-change.sql:4-67`;
   `E:sql/migrations/declare-change-family-admission.sql:20-67`).
6. **The declared open/seal/publish capability-change lifecycle fails closed.** Its
   effect ports are in the same retirement list (`:203344-203396`), so MCP/CLI
   open/seal/publish routes reach nothing; the migration lifecycle is the thing that
   actually installs rows, and no declared capability names it
   (`E:docs/implementation-plan-capability-demand-flywheel.md:187-196`).
7. **Invocation cannot write.** The invocation session is read-only and always rolls
   back; the only in-loop durable write is the vault
   (`E:docs/implementation-plan-capability-demand-flywheel.md:90-96,135-151`).

### 3.2 Which mechanism can write the task-1 entities

| Mechanism | capability | feature | scenarios | contracts | AST (transformations) | execution authorities |
|---|---|---|---|---|---|---|
| Direct migration + authoring procedures / `declare_capability_document` | Yes (new or replace) | Yes (`declare_capability_feature`; scaffold text) | Yes (any topology) | Yes (`declare_contract`/`configure_contract`) | Yes (`put_semantic_definition` + `normalize_transformation_expression`; `add_mechanic`) | Yes (`declare_scenario`/scaffold mint versions and operations) |
| `provider add` / `install_provider_binding_change` | **No** — existing capability only | No | **No** — route operations only | No | Yes — route transformations/ports | Yes — appends to the capability's current authority + provider slots |
| scenario-registration declared change / `install_scenario_change` | **No** — capability pinned to `say-hello-world` | No | Yes — one non-root terminal `declared-change-*` scenario | **No** — contracts pinned to `hello-world-request.v1`/`hello-world-greeting.v1` | **No** — must reuse the exact admitted port/transformation digest (`ADMITTED_PORT_CHANGED` otherwise) | Yes, via `declare_scenario` for that scenario |
| Declared open/seal/publish change lifecycle | No (fails closed) | No | No | No | No | No |
| `sfx capability invoke` / agent lane / model output | No | No | No | No | No | No — untrusted testimony only |

Additional constraints: the provider installer's blueprint path still carries
equity-shaped assertions (`EQUITY_BLUEPRINT_ABSENT`, `EQUITY_WORKING_EXECUTION_DIVERGED`,
`E:sql/migrations/declare-provider-binding-change-install.sql:389,403`), and the target
canonical binding table `model.capability_feature` is written by no authoring procedure
(companion `authoring-entity-map.md` F.5). Transformations are not expressible through
`declare_capability_document` except via the scaffold's minimal one; the AST needs its
own step (companion map C.6).

### 3.3 Guard triggers, publication guards, and the removal script

- Historical guards (bodies not in either repo; recorded by observation):
  `model.guard_estate_capability` throws `PUBLISHED_MEMBERSHIP_IMMUTABLE` (error 51003)
  on inserts into a PUBLISHED model; `source.guard_content_object` and siblings throw
  `IMMUTABLE_INSPECTION_DATA` (51003) on working-data update/delete; a
  `MODEL_MUST_START_BUILDING` condition forces a new BUILDING generation
  (`E:docs/sidefx-architecture-decision-rubric.md:274-288`;
  `E:docs/research/sql-cli-work-order-001/README.md:33`;
  `E:docs/research/sql-cli-work-order-001/gap-resolution.md:36-41`).
- The proposed guard-removal script is present:
  `E:sql/migrations/remove-execution-dependence-overhead.sql`. It drops only
  `guard_*` triggers in `source`/`model`/`analysis` whose own definition contains
  `IMMUTABLE_INSPECTION_DATA`, `PUBLISHED_*` or `MODEL_MUST_START_BUILDING`, then
  revokes schema-wide importer UPDATE/DELETE and grants UPDATE only on
  `source.source_appearance` and `model.scenario_outcome`; default is ROLLBACK with a
  flip-to-COMMIT instruction (`:1-15,19-64`).
- **Current pinned state:** the declared data-access authority's `guardSuspensions`
  set `model-write-guards` is explicitly **empty** ("the inspected estate has no
  model/source DML triggers"); `declare-data-access-provider-change.sql` refuses with
  `GUARD_INVENTORY_CHANGED_REDECLARE_EXPLICIT_SET` if any model/source trigger exists
  (`E:sql/migrations/declare-data-access-provider-change.sql:1-14`;
  `E:sql/migrations/declare-change-family-admission.sql:87` — precondition
  `restoreRequired: true`). Every migration still drops `guard%`/`%immutable%`
  triggers inside its transaction as the standard shape
  (`E:sql/migrations/declare-agent-capability.sql:22-33`). So on the inspected estate
  the guards are not currently blockers; on an estate where they exist, the declared
  change family refuses until its guard set is re-declared, and direct migrations must
  drop them inside the script.

---

## 4. Admission and validation

### 4.1 `source.validate_model` is a publication gate, not an invocation gate

- Gate names recorded in the estate: `G_LINEAGE_MEMBER` reads the extra lineage rows
  (scenario faces, port, transformation, execution authority, expression tree) and is
  the only consumer of them; the canonical-feature gates are
  `G_CAPABILITY_CANONICAL_FEATURE`, `G_FEATURE_SCENARIO_OWNER`,
  `G_FEATURE_VERSION_OWNER`, then `G_FEATURE_VERSION_PIN`,
  `G_ROOT_IN_FEATURE`, `G_FEATURE_BYTES_BOUND`, `G_FEATURE_TAG_OWNER`,
  `G_SCENARIO_AUTHORED` (`E:docs/sidefx-architecture-decision-rubric.md:274`;
  `E:docs/canonical-feature-migration-gap.md:494-509`). The procedure bodies are not
  in either repository (companion map F.2).
- Two states: with guards present, a newly added capability must be published (new
  `source.estate_model` BUILDING + membership carry + `validate_model`/`publish_model`)
  and the extra lineage is "publication overhead"; with the guards removed, the read
  path still pins `source.current_model` and the scaffold inserts selection rows
  directly into it, so publication is not part of the loop
  (`E:docs/sidefx-architecture-decision-rubric.md:280-288`). The authoring procedures
  explicitly "never call `source.validate_model` / `source.publish_model` and never
  create a new estate_model generation" (`E:sql/schema/authoring-procedures.sql:17-18`).
- `source.publish_model` takes a writer lock and validates before selection; it has no
  expected-predecessor argument (`E:docs/canonical-feature-migration-gap.md:596-605`).

### 4.2 What a model-authored candidate must satisfy today

Only the two admitted declared-change kinds have machine-checked admission reads
(`E:sql/migrations/declare-change-family-admission.sql:87`; readable installer
`E:sql/schema/install-scenario-change.sql`):

- **provider-binding** (`admit-provider-binding-change`): provider must be declared;
  the document must not carry secret-shaped material (`SECRET_MATERIAL_REJECTED`);
  endpoint fields (host, method, pathPrefix, bindingId) and credential fields
  (injectionRuleId, referenceName, effectScope) required; the named outcome contract
  schema must resolve; every required canonical payload field must have a declared
  mapping; the observed sample must carry the native path and a compatible type
  (`CANONICAL_MAPPING_ABSENT`, `NATIVE_PATH_NOT_OBSERVED`, `NATIVE_TYPE_MISMATCH`).
  Result is `ADMITTED` or `HELD` with named findings.
- **scenario-registration** (`admit-scenario-registration-change`): capability pinned
  to `say-hello-world`; contracts pinned to `hello-world-request.v1` /
  `hello-world-greeting.v1`; scenario id `^declared-change-[a-z0-9-]+$`, non-root,
  terminal; exactly the existing `say-hello-world-port` binding whose transformation
  digest is pinned (`ADMITTED_PORT_CHANGED`); event/operation ids inside the grant;
  fixture ids prefixed by the scenario id; revisions rejected
  (`SCENARIO_REVISION_NOT_ADMITTED`); the identity must not already be owned.
- A `HELD` outcome installs nothing: `provider add` reports `PROVIDER_CHANGE_HELD`
  with `installed:false` and writes no migration
  (`E:docs/provider-add-flywheel.md:91-93`;
  `SDA:languages/typescript/src/kernel/install/provider-add.mjs:200-216`).

What a **new capability / feature / contract / AST** candidate must satisfy is not
machine-defined in the estate: it is the trusted migration lifecycle (dry run +
uncommitted preflight + install + live verify) plus, only if publishing a new
generation, the `validate_model` gates. No declared change kind accepts those entities
(`SDA:docs/declared-change-family-2026-09-19.md:69-72`: "Arbitrary capabilities, ports,
root replacement and mechanic registration are not admitted by this policy").

### 4.3 Candidate / receipt / review design

- The design intent is held, reviewable candidates, not direct publication: "the
  model-produced feature is explicitly a **reviewable candidate with a model receipt**,
  while the existing inspection/admission/conformance machinery remains authoritative"
  (`E:docs/capability-authoring-evaluation-circuit.md:5`). Governance profiles G0-G5
  restrict models; "deterministic gates remain authoritative" and G5 (admission
  participant) is "extremely restricted" (`:224-256`).
- The admission capability `admit-capability-authority` is a pure transformation with a
  declared APPROVE/HOLD line and scenarios `evaluate-capability-authority-admission` →
  `return-admission-hold` / `return-admitted-authority` producing
  `capability-authority-admission-result.v1`
  (`E:docs/implementation-plan-capability-demand-flywheel.md:180-183`;
  `E:docs/research/scenario-experiences/scenario-inventory.md:16-18`); its
  `authorizedNextAction: SEAL` is proposed to accompany the migration install
  (`E:docs/implementation-plan-capability-demand-flywheel.md:285`).
- Binding rules: "Receipts never route"; "No auto-authoring. No invocation writes a
  capability; growth remains the migration lifecycle ... The flywheel proposes; the
  team disposes" (`E:docs/implementation-plan-capability-demand-flywheel.md:405-410`).
- Today the candidate-authoring lane produces nothing: the conveyor trial returned
  `status:null`, no candidate, and the evaluation circuit needs estate work
  (`SDA:docs/observability-capability-coverage-2026-09-21/conveyor-evaluation-trial-2026-09-21.md:5,19-23,43-49`).
  The only working reviewed-write conveyor is `provider add`
  (`E:docs/provider-add-flywheel.md:79-93`); the proposed
  "proposal capability → provider add" chain is a plan, not installed
  (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:153-167,198-207`).

---

## 5. What would drive the conveyor

### 5.1 Contract and observed behaviour

- Declared input `capability-scenario-authoring-conveyor-request.v1`: required
  `capabilityId` and `attemptBudget`; optional `featureBytes`, `targetScenarioId`,
  `executionStatus`, `slots` (`SDA:...expected-findings.md:72-73`; the live reveal's
  `input.schema` declares `executionStatus` as a string).
- The root transform's `status` is literally a passthrough of `input.executionStatus`
  (live reveal capture `conveyor-research/reveal-author-capability-scenario-conveyor.json`,
  char ~39,935: `"status":{"from":"input","op":"path","path":"executionStatus"}`);
  nothing persists or increments it.
- Trial 2026-09-21: `sfx capability observe author-capability-scenario-conveyor --json`
  with `{capabilityId, attemptBudget, featureBytes}` → exit 0, stdout
  `{"capabilityId":"resolve-company-financial-position","lineageDigest":"d4ddbcae…","status":null}`,
  no scenario advancement, no candidate
  (`SDA:...conveyor-evaluation-trial-2026-09-21.md:9-23`). The fixture run used
  `"executionStatus":"INITIALIZING"` and observed a full graph execution (one scenario
  cell, no provider/model exchange), i.e. status in = status out
  (`SDA:...run-findings.md:23-33`).

### 5.2 Why repeated invocations cannot advance it

1. **Read-only runtime.** The invocation session is read-only and always rolls back;
   no row, file or media retains state; the only in-loop durable write is the vault
   (`E:docs/implementation-plan-capability-demand-flywheel.md:90-96,135-151`). Durable
   rows are an unfiled SDA request (R1 governed append port,
   `:341-349`).
2. **No model is wired.** The conveyor's `model-invoker-port` is a pure authority
   transformation (`SDA:...expected-findings.md:74-82`); the admitted generic LLM
   connector is not on its graph, so no `modelResponse` can stream
   (`SDA:...conveyor-evaluation-trial-2026-09-21.md:31-34`).
3. **Route resolution is retired.** The only projected child
   (`delegate-scenario-route-resolution-port` → `resolve-governed-scenario-route`) was
   retired at `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203343`
   and fails closed, so no scenario can advance
   (`SDA:...conveyor-evaluation-trial-2026-09-21.md:33-34`).
4. **Resume/driver semantics are undefined.** "The conveyor needs explicit
   resume/driver semantics (which `executionStatus` transitions advance it, how
   attempts and budgets progress) so a caller can drive a full authoring run through
   the CLI without inventing an entry point"
   (`SDA:...conveyor-evaluation-trial-2026-09-21.md:47`); the capability is declared
   as a downstream ledger that "produces nothing at all unless an external caller
   drives it" (`SDA:...expected-findings.md:83-89`).

### 5.3 Verdict

- **Repeated `sfx` invocations cannot advance `executionStatus`.** The field is an
  input passthrough; each invocation runs in a pinned, read-only session that rolls
  back, and the graph's model and route children cannot advance anything. Re-invoking
  the capability simply re-echoes whatever status the caller supplies.
- **An outer capability/composition cannot drive it either, as the runtime stands.**
  Composition changes only which declared cells run; it does not add a write seam, and
  the adapter/child-invocation constraints are already named in the estate's SDA
  requests (`E:docs/implementation-plan-capability-demand-flywheel.md:336-366`). A
  driver would need either (a) the caller/host to carry and re-submit the state
  (today's only practice) or (b) the named estate work: restore route resolution, wire
  the admitted model connector, declare resume/driver semantics, declare the alignment
  evaluation, and add a durable append/read port (R1)
  (`SDA:...conveyor-evaluation-trial-2026-09-21.md:43-49`;
  `E:docs/implementation-plan-capability-demand-flywheel.md:341-349`).

---

## 6. Bottom line

| Question | Verdict | Key evidence |
|---|---|---|
| Text objective → routable request | Live: typed text input → declared relevance filter → governed Gemini request → generic EXISTS resolution → narrow ADMITTED/REFUSED route | `E:declare-agent-capability.sql:37,56-99,164-166,211`; `E:declare-agent-relevance-filter.sql:86-120`; `SDA:run-findings.md:84` |
| Voice/transcript input path | **None exists**; speech in the estate is generation (TTS); a voice carrier is explicitly projected/planned | `E:product-flywheel.md:129-141`; scenario inventory speech rows; content searches empty |
| Model connector status | generic LLM connector ADMITTED and live (node only); authoring capabilities' model ports retired/fail closed; conveyor's model invoker is a transformation | `SDA:sda-platform-capabilities...json:412-424`; `E:compose-declared-projection-chain-bindings.sql:203344`; `SDA:expected-findings.md:74-82`; `SDA:run-findings.md:84` |
| Credentials | `LOC_GEMINI_API_KEY` / `LOC_OPENAI_API_KEY`, vault-sourced, injected as `x-goog-api-key` / `authorization` under declared endpoint digests | `E:compose-declared-consumer-bindings.sql:348-388`; `E:switch-credential-authorities-to-vault.sql:10-16`; `E:config/kernel-vault-references.json:4-11` |
| What can write authored entities | Direct migrations + authoring procedures / `declare_capability_document` (all entities); `provider add` (existing capability route/authority only); scenario-registration (one hello-world scenario only). Declared open/seal/publish lifecycle and any invocation write: no | section 3.2 table; `E:install-scenario-change.sql:4-67`; `E:declare-provider-binding-change-install.sql:111-142`; `E:implementation-plan...md:187-196` |
| Admission blockers | Guard set currently pinned empty; on guard-bearing estates `PUBLISHED_MEMBERSHIP_IMMUTABLE`/`IMMUTABLE_INSPECTION_DATA`/`MODEL_MUST_START_BUILDING` block direct writes and publication is the only path; removal script present but default ROLLBACK | `E:remove-execution-dependence-overhead.sql:23-64`; `E:declare-data-access-provider-change.sql:1-14`; `E:sidefx-architecture-decision-rubric.md:274-288` |
| Conveyor driver | No repeated-invocation or outer-capability driver can advance `executionStatus` today; caller must re-submit state; estate work (route, model, resume semantics, durable port) is required | `SDA:conveyor-evaluation-trial...md:9-23,43-49`; `SDA:expected-findings.md:72-89`; `E:implementation-plan...md:90-96,341-349` |

### Speculation / open

- **[SPECULATION]** The nearest viable model-authored-to-rows path is the proposed
  "proposal capability → `provider add`" loop: the model proposes a
  `provider-binding-change.v1` document, `provider add` grades it and returns
  field-named HELD findings, and a bounded retry repairs them
  (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:153-167`). Nothing in the
  estate declares this chain yet.
- **[SPECULATION]** Restoring `author-one-scenario-candidate` /
  `author-one-scenario-solution` would require re-declaring or replacing the retired
  projected binding; the repository contains no projection folder to point at, so the
  model row-set is estate work
  (`SDA:...expected-findings.md:33-39,107-111`).
- The conveyor's own capability/scenario/authority rows are authored by no repo
  migration (companion map F.3); its state machine can only be read live.
