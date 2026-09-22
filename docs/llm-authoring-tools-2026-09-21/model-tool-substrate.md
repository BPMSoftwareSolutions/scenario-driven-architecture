# LLM tool/function-calling substrate — what exists today

Read-only research, 2026-09-21. Sources: `C:\lab\repos\sfx-embody` (cited `E:`),
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`), and the external connector package the SDA
provider loads (`C:\lab\repos\generic-llm-conveyor`, cited `CONNECTOR:`) — the same convention the prior
research uses (`SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md:4-5`).
Every claim carries `file:line`. Inference that is not directly evidenced is marked **[SPECULATION]**.

Premise under test: LLMs are staff and need declared tools; the platform executes tools, the model only
proposes. Verdict up front: **the estate has a working "model proposes → platform admits and executes"
precedent, but it is structured generation, not native tool calling. No tool registry exists.**

---

## (A) Connector tool support facts

### A.1 The admitted connector and its request carrier

- The port is admitted: `sda-generic-llm-connector-port.v1`, kind `event-port`, node-only, provider
  `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector`, provides mechanics
  `["event-port-invocation","governed-model-invocation","external-credential-reference","model-execution-lineage"]`
  — `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:411-425`.
- The node registry entry is `kind: "direct"`, `invocation: "llm"`, default response provider
  `obtainGenericModelResponse` — `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`.
- The implementation validates configuration and extracts the carrier request at `modelRequest`:
  required config `["connectorAuthorityRef","requestPath","lineageMode","credentialsMode"]`,
  `lineageMode === "retain-external-execution"`, `credentialsMode === "external-reference-only"`,
  `const request = valueAt(input, configuration.requestPath)` — `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:56-70`.
- Input carrier convention (not a DB contract): `{carrierType:"governed-model-invocation-request.v1",
  requestId, requestHash, modelRequest, requestLineage}` — `E:examples/agent/model-invocation-request.json:2-31`,
  `SDA:languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs:17-23`.
- Output evidence carrier: `governed-model-response-evidence.v1`
  `{requestId,disposition,resolvedProvider,resolvedModel,attemptCount,timing,requestHash,responseHash,normalizedResponse,acceptanceClaimed,effectLineage}`
  — `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:71-92`.
- No SFX SQL row names this port; it is admitted and registered but unbound by any estate scenario. Search
  over `E:` found it only in evidence/research JSON, never in `sql/**` (`E:evidence/capability-wiring-audit-20260919/sda-generic-llm-connector-port.v1.meaning.json`
  exists; zero `.sql` hits). The live production lane runs the same request shape through the projected
  model child instead (§B; `SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md:16-18`).

### A.2 The provider-neutral request shape — no tool declarations

The contract the connector validates against (`CONNECTOR:authority/model-request.schema.v1.json`):

- Root is closed: `"additionalProperties": false` (`:16`).
- `interaction.mode` enum is **only** `["text-generation","structured-generation"]` (`:27-29`);
  `interaction` is closed (`:25`).
- Messages are `{role, content}` where `role` enum is `["system","user","assistant"]` and
  `content` is a non-empty **string** (`:30-43`). There is no `tool` role, no `tool_calls` array, no
  structured content parts.
- `responsePolicy` is `{format:"text"|"json", maximumOutputTokens, temperature?, schema?}` and is closed
  (`:45-60`); when `format:"json"` the declared `schema` is the only output control.
- `executionPolicy` carries `maximumAuthorizedAttempts` and the optional `continuationRule`
  `"continue-while-provider-reports-transient-failure"` — this is provider-retry continuation, not
  conversation continuation (`:61-96`, especially `:77-80`).
- There is **no** `tools`, `functionDeclarations`, `toolConfig`, `tool_choice`, or `parallel_tool_calls`
  member anywhere in the schema. Direct searches for those tokens across both repos return no
  declaration or code hit (only the third-party `node_modules` noise; see §D.1).

### A.3 What the live lane actually sends and receives (Gemini)

The agent lane builds exactly this `modelRequest` (`E:sql/migrations/declare-agent-capability.sql:58-90`;
visibility-rendered variant `E:sql/migrations/declare-agent-relevance-filter.sql:155-187`):

- `"$schema":"../../generic-llm-connector/authority/model-request.schema.v1.json"` (`declare-agent-capability.sql:63`)
- `"providerAuthorityId":"primary-cognitive-provider"`, `"modelAlias":"instruction-capable-model"` (`:65-66`)
- `"interaction":{"mode":"structured-generation","messages":[system,user]}` (`:67-72`)
- `"responsePolicy":{"format":"json","maximumOutputTokens":4096,"temperature":0,"schema":{...}}` (`:73-77`)
  where the schema is the proposal shape `{"type":"object","required":["capability","input"],...}` (`:57`).

The DB-side protocol projection lowers that into the provider wire request
(`E:sql/migrations/order-model-protocol-transformation-bindings.sql:31`, transformation
`construct-projected-model-invocation.v1`): fields `maxTokens`, `messages`, `model`, `responseSchema`,
`systemInstruction`, `temperature`; endpoint is `https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
for `providerKind:"gemini"`, else `https://api.openai.com/v1/chat/completions`; request types are exactly
`project-gemini-text|project-gemini-structured|project-openai-text|project-openai-structured`.

The concrete projected Gemini wire request is in an installed fixture
(`E:sql/migrations/compose-declared-projection-chain-bindings.sql:179264-179280`):

```json
"wireRequest": {
  "contents": [ { "parts": [ { "text": "Hello Gemini" } ], "role": "user" } ],
  "generationConfig": { "maxOutputTokens": 512, "temperature": 0.2 },
  "systemInstruction": "You are a concise assistant."
}
```

and the structured variant asserts `payload.wireRequest.generationConfig.responseMimeType == "application/json"`
with `responseSchema` preserved exactly (`:179297-179305`). Response normalization parses
`candidates[].content.parts` (Gemini) and `choices[].message.content` (OpenAI)
(`:187352`, the `prepare-provider-normalization` binding) and classifies finish reasons including
`MAX_TOKENS, SAFETY, RECITATION, BLOCKLIST, PROHIBITED_CONTENT, SPII, MALFORMED_FUNCTION_CALL, length, content_filter`
(`:180059`).

**Fact:** the connector vocabulary acknowledges Gemini can return `MALFORMED_FUNCTION_CALL`, yet no request
path ever declares a function, and no normalization path reads a `functionCall`/`tool_calls` part.
**Verdict:** the request shape supports **structured prompt/response only** (a JSON schema the model must
satisfy). Native tool/function declarations would require changes in three places at minimum: the
connector request schema (`CONNECTOR:authority/model-request.schema.v1.json:16-44`), the DB protocol
projection transformation (`E:sql/migrations/order-model-protocol-transformation-bindings.sql:31`), and
the connector's provider adapters — plus new conformance and a new `project-*-tools` request type and
route (`E:sql/migrations/declare-model-provider-protocol-routing.sql:18-34` lists the closed request-type
vocabulary, including explicit `reject-unsupported-interaction-mode`).

---

## (B) The propose → execute precedent (working today)

The lane is `request-capability-from-objective` (`E:sql/migrations/declare-agent-capability.sql`, then
re-declared with a real filter by `E:sql/migrations/declare-agent-relevance-filter.sql`).

### B.1 How the visible capability set is computed

1. A curation index exists as semantic rows: one `CAPABILITY_KEYWORD` object per indexed capability
   (`E:sql/migrations/declare-agent-relevance-filter.sql:138-140`) plus tokens derived from
   `model.capability.capability_id`, unioned in view `analysis.v_capability_keyword_index`
   (`:57-83`). A capability with no keyword row is not indexed.
2. `analysis.capability_relevance(@objective)` (declared read, granted to `sidefx_reader`, `:86-135`)
   tokenizes the objective (lower-case, non-alphanumerics to spaces, `STRING_SPLIT`, optional trailing-`s`
   fold) and returns, `WITHOUT_ARRAY_WRAPPER`:
   `{objective, tokens[], visibleCapabilities[{capabilityId,matchedKeywordCount,matchedKeywords[]}],
   matchedKeywords[], visibleCapabilityCount}` (`:112-130`). The agent capability itself is excluded
   (`:111`).

### B.2 How the model selects

3. `build-agent-model-request` renders the filter output into the system prompt (`{visible}`,
   `{keywords}`, `:150,152-153,167`) and writes `visibility:<json>` into the governed request lineage
   (`:154,186`); schema-constrained structured generation is the selection mechanism
   (`responsePolicy.schema {capability,input}`, `:151,170-174`).
4. The decision chain `decide-agent-route` declares the order
   `assemble-agent-relevance-port → build-agent-model-request-port → invoke-scenario obtain-governed-model-response
   → resolve-proposed-capability-port → decide-agent-route-inner-port` (`:269-278`, authority re-minted
   `:299`). The filter-before-builder invariant and byte-identical route logic are asserted by the
   declared guard `verify-agent-relevance-guard` (`E:sql/migrations/declare-agent-relevance-guard.sql:39-81,137-139`).

### B.3 How the platform admits

5. `resolve-proposed-capability-port` is a declared read (`sda-embodiment-plan-port.v1`,
   `configuration.{statement,resultColumn}`): it extracts
   `normalizedResponse.structuredValue.capability|input`, tests declaration existence with
   `EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition WHERE object_kind='CAPABILITY' AND
   declared_id=@proposed)`, and recovers the `visibility:` record from `effectLineage`
   (`E:sql/migrations/declare-agent-relevance-filter.sql:260-268`).
6. `decide-agent-route` is a pure transformation: `route = ADMITTED` **iff** `declared = 1` **and**
   `proposedCapability = 'resolve-equity-market-price-evidence'`, else `REFUSED` (`:191-200`; the equality
   is the hard-coded admitted set — plan unit CD-A4 is to drop it,
   `E:docs/implementation-plan-capability-demand-flywheel.md:255`). The route state carries
   `carried`, `proposal`, `visibility`, `executionRequest` (`live-equity-price-request.v1`).

### B.4 How the platform executes

7. Root routing selects by outcome variant: `ADMITTED → execute-admitted-proposal`,
   `REFUSED → refuse-proposed-capability`, `topologyKind:"selection"`
   (`E:sql/migrations/declare-agent-capability.sql:212`).
8. `execute-admitted-proposal`'s execution authority is
   `[invoke-port shape-equity-execution-request-port, invoke-scenario resolve-equity-market-price-evidence]`
   and its outcome contract is re-pointed to `equity-market-price-evidence.v1`
   (`:168-172,182-192,332-335`). The model never invokes anything; the platform invokes the admitted
   capability.
9. `refuse-proposed-capability` shapes `agent-refusal-evidence.v1` with `CAPABILITY_NOT_FOUND`,
   `resolution.declared=false`, and zero provider effects (`:101-112,174-178`).
10. CLI entry: `"input":{"type":"text","contract":"agent-objective-request.v1","path":"payload.objective"}`
    (`:211`), executed through the standard invoke surface
    (`E:config/sfx.commands.json:79-92`) — the same `sfx capability invoke <id> --input …` path any tool
    would use (`E:docs/deriving-contract-schemas.md:80-99`).
11. Live proof: 2026-09-21 exit 0, Gemini 200,
    `POST generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent`, response
    `{"capability":"resolve-equity-market-price-evidence","input":"AVGO"}` and lineage
    `agent-objective → obtain-governed-model-response → visibility:{…}`
    (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`).

### B.5 A second, older precedent: tool-call adjudication

The live estate catalogue contains `interlock-agent-operation` — a pure-transformation capability
(`shape: PURE_TRANSFORMATION`, platform capability `sda-authority-transformation-port.v1`, 7 scenarios,
6 fixtures, `auditStatus: FIXTURE_MATCH`) whose scenarios are
`adjudicate-covered-agent-tool-call (covered-agent-tool-call.v1 → agent-tool-call-disposition.v1)` and
`hold-untrusted-or-uncovered-agent-operation (untrusted-agent-operation.v1 → governance-hold.v1)`
(`E:docs/research/scenario-experiences/scenario-inventory.md:399-405`;
`E:evidence/capability-wiring-audit-20260919/capability-statuses.json:15944`;
`E:evidence/capability-wiring-audit-20260919/report.md:41,176`). This is the closest existing
"agent-proposed tool call adjudicated against coverage" contract set. Its declaration is **not present in
either repo's SQL** — only in live-estate inventory/audit evidence — so its provenance is
**[SPECULATION]** legacy harness rows. It is the right naming precedent to reuse:
`covered-agent-tool-call` + `agent-tool-call-disposition`.

---

## (C) Reusable tool primitives (reuse-first)

"Callable today" means: reachable by the estate's invoke path (`sfx capability invoke`, or an
`invoke-port|invoke-scenario` operation inside a declared scenario). "LLM-tool-ready" means the model could
be handed it as a declared tool **if** the registry gap in §D were closed; none of them is published as a
model-facing schema today.

| # | Primitive | What it is (evidence) | Callable path today | As an LLM tool |
|---|---|---|---|---|
| C1 | Authority transformations (`sda-authority-transformation-port.v1`) | Admitted event port, `authority-driven-transformation` (`SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:92-104`). Expressions are `json-expression-tree.v1` (`E:sql/migrations/declare-agent-capability.sql:127-143`); graph overlay binds them to the **pure** provider `sda-semantic-value-graph-provider.v1` (`SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:82-89`; `E:sql/migrations/declare-run-declared-graph-capability.sql:27`). | `invoke-port` with `{transformationAuthorityRef, transformationId}` (`E:sql/migrations/declare-agent-capability.sql:160,166`); registered via `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` (`:128,143`). | **Best pure-computation tool class.** Deterministic, effect-free, already the platform's expression engine. Needs only a catalog entry naming name/description/input contract. |
| C2 | Declared reads (`sda-embodiment-plan-port.v1` binding `{statement,resultColumn}`; graph `sda-declared-read-graph-provider.v1`) | Ports whose configuration is SQL text executed under the reader boundary; the migration freeing them from a code provider states it plainly (`E:sql/migrations/free-declared-read-ports.sql:1-5`; reader grants at `declare-agent-relevance-filter.sql:133-135`). The graph engine binds `sda-declared-read-graph-provider.v1` (`effectClassification:"effect"`) to `semantic-execution-graph-declared-read-provider.mjs` (`SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:90-96`; `E:sql/migrations/declare-run-declared-graph-capability.sql:27`). | Any scenario operation; examples: relevance read (`declare-agent-relevance-filter.sql:269-270`), `list-capabilities` (`E:sql/migrations/declare-list-capabilities.sql:99-110`). | **Read-only tool class**, but each useful read must itself be declared as a capability. There is no generic "query" tool exposed; `run-declared-query` exists but resolves a fixed statement (`E:sql/migrations/declare-run-declared-query.sql:23-32`). |
| C3 | Scaffold derivation (`generate-executable-capability-scaffold`) | Declared live capability (catalogue digest `sha256:ea352038…`, root scenario same id — `E:evidence/capability-wiring-audit-20260919/catalogue.json`, entry for `generate-executable-capability-scaffold`). Carrier `executable-scaffold-request.v1` (`E:examples/rapidapi-scaffold.request.json:1-3`). Deterministic: "writes nothing"; artifacts return inside the outcome payload as `result.outcome.authoredArtifacts:[{artifactPath,artifact}]` (`E:docs/deriving-contract-schemas.md:62-66,119-128`). The shell writer `model.scaffold_capability` also exists as a procedure (`E:sql/schema/authoring-procedures.sql:33`). | `sfx capability invoke generate-executable-capability-scaffold --input @examples/rapidapi-scaffold.request.json --json` (`E:docs/deriving-contract-schemas.md:80-83`). Current wiring defect: 2026-09-19 fixture replay failed `UNDECLARED_EDGE_BINDING_MECHANIC` (`E:evidence/capability-wiring-audit-20260919/report.md:163`). | **Pure derivation tool** (plans a native body from the declared authority and returns artifacts). Effects nothing; ideal for an authoring model to call. Repair of its edge binding is prerequisite. |
| C4 | Provider add lifecycle + `install_provider_binding_change` | Six stages author/prepare/dry-run/preflight/install/verify; HELD author stops before anything is written (`SDA:languages/typescript/src/kernel/install/provider-add.mjs:200-215`; `E:docs/provider-add-flywheel.md:79-93`). Change document `provider-binding-change.v1`; install procedure appends one route (request builder, credential binding, exchange request, exchange observation, normalization/selection), mints the endpoint digest, re-declares the slot blueprint (`E:sql/migrations/declare-provider-binding-change-install.sql:3-23,40-76,99-109`). Author-stage refusals are field-named (`CANONICAL_MAPPING_ABSENT`, `NATIVE_PATH_NOT_OBSERVED`, …) in the declared `provider set` read (`E:sql/migrations/declare-provider-command-reads.sql:226-269`). | `sfx provider add` / `sfx capability invoke author-provider-configuration-change` (`E:config/sfx.commands.json:188-199`). Install is the migration lifecycle, not the invocation path. | **The full "model proposes; estate disposes" precedent at lifecycle depth** (`SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md:463-465`). The proposal step is tool-shaped; install deliberately is not callable in-loop. |
| C5 | Candidate filing kind + receipt writer | The non-executable change kind `capability-candidate` is declared in `sda-kernel-boot-data-access.v1` with contracts `capability-candidate-bundle.v1`, `capability-candidate-receipt.v1`, `capability-candidate-filed.v1` (`E:sql/migrations/declare-capability-candidate-filing.sql:3-14,115`). The writer `model.register_capability_candidate @document` validates the bundle, is idempotent on byte-identical replay, refuses revisions (`CANDIDATE_REVISION_NOT_ADMITTED`), and writes exactly one `AUTHORITY` receipt under `sidefx:candidates` — no capability/contract/scenario/port/transformation/provider row (`:40-76`). Schemas: bundle names its `author{providerId,modelId,invocationDigest}` and per-altitude preflights (`SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json:5,29-52,104-182`); receipt records bundleDigest, admissions, optional alignment, install chain, review decision (`SDA:kernel/schemas/capability-candidate-receipt.v1.schema.json:5,29-144`). | `EXEC model.register_capability_candidate` inside the migration transaction (requires `@@TRANCOUNT=1`, `:46`). Not an invocation-path write. | **The declared destination for a model-produced result/candidate.** Explicitly "model-authored, non-executable filing" (`bundle schema :5`). Reuse it as the tool-result envelope destination, not as a mid-conversation call. |
| C6 | Observation lane | Declared reads: `read-observation-projection` (`E:sql/migrations/declare-observation-projection.sql:432-436`), `read-observation-telemetry-authority` (`E:sql/migrations/extend-observation-telemetry-shapes.sql:46-53`), `read-invocation-timing` (`E:sql/migrations/declare-invocation-timing-reading.sql:82`). The telemetry authority declares the closed shape allowlist including `modelResponse:["contractId","payload","payloadRef","providerProfileId","lineageId","effectLineage"]` (`extend-observation-telemetry-shapes.sql:50`). Platform observation ports (repository, external root) are admitted (`SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:380-410`). | `sfx capability observe <id>` / `invoke` (`E:config/sfx.commands.json:93-109`); `--observation-altitude scenario,mechanic,provider,physical`. | **Evidence tool**: lets the model see planned-vs-observed execution and provider testimony. Note `modelResponse` is declared but never emitted by any LLM run; the model answer currently appears base64 in `provider-exchange-shape.v1.responseShape.body` only (`SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md:28-35`). |
| C7 | Tool-call adjudication (`interlock-agent-operation`) | Live pure-transformation capability handling `covered-agent-tool-call.v1 → agent-tool-call-disposition.v1` and `untrusted-agent-operation.v1 → governance-hold.v1` (`E:docs/research/scenario-experiences/scenario-inventory.md:399-405`; `E:evidence/capability-wiring-audit-20260919/report.md:41,176`). | A declared capability, so the standard invoke path applies; source declaration not in either repo (see §B.5). | **Adjudication tool / admission gate** for a proposed tool call. Reuse-first: name the future tool-call intent after `covered-agent-tool-call.v1`. |

---

## (D) The tool registry gap

### D.1 No tool-schema projection exists

- Direct searches across both repos for `functionDeclarations|toolConfig|tool_calls|tool-call|model-tool|tool-catalog|"tools"` return **zero** declarations, code, or docs (the only matches are `node_modules` type files and unrelated "tooling migration" strings). The sfx-embody SQL search for `functionDeclarations|toolConfig|"tools"` returns nothing.
- The visible set handed to the model is `[{capabilityId, matchedKeywordCount, matchedKeywords}]` — no description, no input contract, no schema (`E:sql/migrations/declare-agent-relevance-filter.sql:114-123`).
- Curation is a keyword allowlist (`CAPABILITY_KEYWORD` rows, `:57-83,138-140`), not an eligibility marking with a contract.
- The human catalogue read `list-capabilities` returns `capabilityId, namespaceId, definitionDigest, name, mode, declaredRootCount, declaredRootScenarioId, scenarioCount, userStory{actor,intent,outcome}, promise` (`E:sql/migrations/declare-list-capabilities.sql:62-98`) — rich enough for a description, but it never joins the input contract, never emits a schema, and has no `toolEligible` member.
- The proposal schema is `{capability:string, input:string}` (`E:sql/migrations/declare-agent-capability.sql:57`): a single scalar argument, not a contract-shaped `arguments` object.
- The MCP surface that does exist (`deliver-capability-change-mcp`) is a delivery projection of change-lifecycle ports, not a model-facing schema projection (`E:sql/migrations/compose-declared-projection-chain-bindings.sql:203355-203358`; per `E:docs/implementation-plan-capability-demand-flywheel.md:287` CD-D6, its routing/effect ports were retired and it fails closed — **[SPECULATION]** on current liveness).

### D.2 The minimal declared artifact that closes it

Reuse everything; invent only the catalog object. Concretely:

1. **`model-tool-catalog` authority.** Add curated `MODEL_TOOL` semantic objects in a new namespace
   `sidefx:model-tools`. The storage is kind-free: `model.put_semantic_definition @kind varchar(64)`
   creates whatever namespace/object kind it is given (`E:sql/schema/declare-scenario.sql:2-19`), and the
   selected-definition view is kind-agnostic (`E:sql/schema/select-one-definition-per-declared-id.sql:23-38`),
   so no DDL is needed. Member shape (proposal):
   `{toolId, capabilityId, targetScenarioId, inputContractId, effectClass:"pure"|"effect",
    description, toolEligible:true}` — the eligibility rule stated as data, exactly as
   `CAPABILITY_KEYWORD` does for visibility (`E:sql/migrations/declare-agent-relevance-filter.sql:138-140`).
2. **A declared read `model_tool_catalog(@objective)`**, reusing the `analysis.capability_relevance`
   pattern (`:86-131`) joined to `list-capabilities` (`E:sql/migrations/declare-list-capabilities.sql:62-98`)
   and `model.contract_version`/`schema_object` for the input schema (`E:sql/migrations/declare-scenario.sql:37-66`),
   returning the tool declaration list plus each tool's JSON schema. Wrap it as a capability
   (`read-model-tool-catalog`) via `model.declare_capability_document`, the same surface the relevance
   guard uses (`E:sql/migrations/declare-agent-relevance-guard.sql:82-112`).
3. **Project it into the request.** Two options, in reuse order:
   - **(a) structured proposal (connector-safe today):** extend `build-agent-model-request`'s
     `responsePolicy.schema` to `{tool:string, arguments:object}` and render the catalog into the system
     prompt (`E:sql/migrations/declare-agent-relevance-filter.sql:146-187`). No connector contract change.
   - **(b) native tool declarations (requires connector work):** add `interaction.tools`/`toolConfig` to
     `model-request.schema.v1.json` (`CONNECTOR:authority/model-request.schema.v1.json:16-44`), map to Gemini
     `tools.functionDeclarations` in `construct-projected-model-invocation.v1`
     (`E:sql/migrations/order-model-protocol-transformation-bindings.sql:31`), add a `project-gemini-tools`
     request type and route (`E:sql/migrations/declare-model-provider-protocol-routing.sql:18-34`), and add
     adapter conformance.
   **[SPECULATION]** (b) is the only path that gets true function calling; (a) preserves the platform's
   admit-only-what-is-declared property with zero connector risk and is the recommended first substrate.

No declared authority today performs any of this; the gap is a catalog authority + read + request projection,
not a new execution engine.

---

## (E) The tool-result flow gap

### E.1 Nothing feeds a tool result back into a model conversation

- No conversation identity exists anywhere: searches for `conversationId|conversation_id|toolResult|tool_result|toolCallId|tool_call_id|agent-conversation` across both repos return no matches in SQL, contracts, docs, or code.
- The request schema permits only `system|user|assistant` string messages
  (`CONNECTOR:authority/model-request.schema.v1.json:30-43`); a tool result has no place to go except a
  replayed user/assistant string.
- The lane is one-shot: the executed model answer routes to `execute-admitted-proposal` (terminal equity
  evidence) or `refuse-proposed-capability` (terminal refusal) —
  `E:sql/migrations/declare-agent-capability.sql:168-172,174-178`; there is no second
  `obtain-governed-model-response` invocation in the authority (`:326-331`).
- The only declared continuation is provider-retry (`continuationRule`, `CONNECTOR:authority/model-request.schema.v1.json:77-80`;
  `continue-transient-model-attempt` scenario inside the `execute-governed-model-invocation` plan,
  `E:sql/migrations/compose-declared-projection-chain-bindings.sql:200685`), not
  conversation continuation.
- The repair-loop version of this is **planned, not built**: provider-extraction flywheel Phase 3
  "Chain proposal → `provider add`. On `HELD`, feed the findings back as a bounded retry — the findings are
  already field-named and machine-readable" (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:153-160`).

### E.2 Contracts missing

| Missing contract | Why it is missing | Nearest precedent to reuse |
|---|---|---|
| **Tool-call intent** — `{conversationId, toolCallId, toolId/capabilityId, arguments, declaredSetDigest}` | The proposal today is `{capability,input:string}` with no call identity (`E:sql/migrations/declare-agent-capability.sql:57`) | `covered-agent-tool-call.v1` naming (`E:docs/research/scenario-experiences/scenario-inventory.md:400`); `agent-route.v1` carried state (`E:sql/migrations/declare-agent-capability.sql:39,91-99`) |
| **Tool-result envelope** — `{toolCallId, disposition, outcomeContractId, outcome/payload or payloadRef, digest, effectLineage}` | The executed outcome is terminal equity evidence (`agent-admitted-evidence.v1` is an alias of `equity-market-price-evidence.v1`, `E:sql/migrations/declare-agent-capability.sql:43-44,182-192`); no generic result carrier | `governed-model-response-evidence.v1` shape (`SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:71-92`); `capability-candidate-receipt.v1` (`SDA:kernel/schemas/capability-candidate-receipt.v1.schema.json:5-144`) |
| **Conversation identity** — a first-class id threaded across model calls, tool calls, and results | `modelRequest.requestId` is the literal `"agent-objective"` (`E:sql/migrations/declare-agent-capability.sql:60,64`); `requestLineage` is a string list (`:89`), not a conversation lineage | `requestId`/`requestLineage` carrier fields (`E:examples/agent/model-invocation-request.json:3,31`); message replay in `CONNECTOR:authority/model-request.schema.v1.json:30-43` |
| **A `tool` role or `toolResults` member** in the connector request | The schema is closed with three roles and string content (`CONNECTOR:authority/model-request.schema.v1.json:16,30-43`) | replaying history as `assistant` + `user` messages is connector-valid **today**; native roles require the §D.2(b) connector change |

---

## (F) Minimal substrate to build

Dependency-ordered, reuse-first. Nothing here invents an execution engine; every piece lands in existing
seams (semantic definitions, declared reads, transformation ports, candidate filing).

1. **Declare the tool catalog (data).** `MODEL_TOOL` objects in `sidefx:model-tools` with
   `{toolId, capabilityId, targetScenarioId, inputContractId, effectClass, description, toolEligible}`,
   written by `model.put_semantic_definition` (kind-free, `E:sql/schema/declare-scenario.sql:2-19`).
   No DDL; the selected-definition view is kind-agnostic (`E:sql/schema/select-one-definition-per-declared-id.sql:23-38`).
2. **Declare `read-model-tool-catalog`** — a declared-read capability that emits, per eligible tool, the
   name, description, input JSON schema (from `contract_version`/`schema_object`), and target scenario,
   filtered through `analysis.capability_relevance` semantics
   (`E:sql/migrations/declare-agent-relevance-filter.sql:86-131`) and `list-capabilities` fields
   (`E:sql/migrations/declare-list-capabilities.sql:62-98`). Pattern to copy:
   `E:sql/migrations/declare-agent-relevance-guard.sql:82-112`.
3. **Project the catalog into `build-agent-model-request`** as a `{tool, arguments}` proposal schema first
   (structured-generation; no connector change), with the tool list rendered into the system message and
   hash-bound into `requestLineage` exactly as `visibility:` is today
   (`E:sql/migrations/declare-agent-relevance-filter.sql:146-187`).
4. **Replace the hard-coded admission predicate with a declared tool route.** The equality at
   `E:sql/migrations/declare-agent-capability.sql:94` (and its twin at
   `E:sql/migrations/declare-agent-relevance-filter.sql:194`) becomes a lookup in a declared
   `tool-route` authority `{toolId → targetScenarioId, inputContract, inputShapeTransformationId}`;
   routing DML precedents are `E:sql/migrations/declare-agent-capability.sql:336-343` and
   `E:sql/migrations/emit-declared-routing.sql:3-10`. This is plan unit CD-A4
   (`E:docs/implementation-plan-capability-demand-flywheel.md:255`).
5. **Generalize `execute-admitted-proposal`.** Today its authority hard-codes
   `shape-equity-execution-request-port` + `resolve-equity-market-price-evidence`
   (`E:sql/migrations/declare-agent-capability.sql:332-335`); the routed tool's
   `inputShapeTransformationId` + `targetScenarioId` become the invoked pair. The model never gains an
   invoke path: execution remains a declared operation on a declared authority.
6. **Add the result-flow contract pair and conversation identity.** `tool-call-intent.v1` (with
   `conversationId`, `toolCallId`) and `tool-result.v1` (disposition + outcome/payloadRef + digest +
   effectLineage), carried through `model.declare_contract` (`E:sql/schema/declare-scenario.sql:37-66`).
   First implementation is replay-based: issue a second `obtain-governed-model-response` whose
   `interaction.messages` append the assistant proposal and a user message carrying the tool-result
   envelope — connector-valid today (`CONNECTOR:authority/model-request.schema.v1.json:30-43`). Native `tool` role + response `toolCalls`
   are a later connector change (§D.2b).
7. **Land durable results through candidate filing.** In-invocation sessions are read-only pinned
   sessions (`SDA:docs/conveyor-authoring-readiness-2026-09-21/analysis.md:61`); the declared destination
   for a model-produced artifact/candidate is `capability-candidate-bundle.v1` →
   `model.register_capability_candidate` receipt (`E:sql/migrations/declare-capability-candidate-filing.sql:40-76`;
   `SDA:kernel/schemas/capability-candidate-bundle.v1.schema.json:5`), installed only by the migration
   lifecycle. Tools that must write beyond the vault require that seam first
   (`SDA:docs/conveyor-authoring-readiness-2026-09-21/analysis.md:68`,
   `E:docs/implementation-plan-capability-demand-flywheel.md:405-410`).

**One-line summary:** build a curated `MODEL_TOOL` catalog + `read-model-tool-catalog` declared read,
project it into the existing structured-generation request as `{tool,arguments}`, replace the hard-coded
equity predicate with a declared tool route, and wrap results in a `tool-result.v1` envelope replayed
into a second model turn — reusing the relevance read, authority transformations, declared reads,
candidate filing, and provider-add lifecycle that already exist.

---

## Appendix — absence proofs (searches run 2026-09-21)

- `functionDeclarations|toolConfig|tool_calls|tool-call|model-tool|tool-catalog|"tools"` across
  `C:\lab\repos\sfx-embody` and `C:\lab\repos\scenario-driven-architecture`: no declaration/code hits
  (only `node_modules`, `tooling-migration` false positives).
- `conversationId|conversation_id|toolResult|tool_result|toolCallId|tool_call_id|agent-conversation`
  across both repos: no hits.
- `sda-generic-llm-connector-port` in `E:` SQL: no hits; port is admitted/registered in SDA but unbound
  in the estate database.
- `sda-embodiment-plan-port.v1` appears only in `E:` port bindings and in
  `E:sql/migrations/point-database-query-provider-at-platform.sql:2-4` where it is called "an invented
  platform capability" being replaced; the declared-read binding is nonetheless the working mechanism
  today (`E:sql/migrations/free-declared-read-ports.sql:1-5`).
- The `generate-executable-capability-scaffold` fixture failure
  (`UNDECLARED_EDGE_BINDING_MECHANIC`, `E:evidence/capability-wiring-audit-20260919/report.md:163`) is a
  current wiring defect, not absence of the capability (catalogue entry exists with digest).
