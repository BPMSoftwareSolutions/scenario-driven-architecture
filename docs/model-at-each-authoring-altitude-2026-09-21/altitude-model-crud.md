# Model-provider placement CRUD at each authoring altitude

Read-only research, 2026-09-21. Sources: `C:\lab\repos\sfx-embody` (`E:`), `C:\lab\repos\scenario-driven-architecture` (`SDA:`),
`C:\lab\repos\generic-llm-conveyor` (`CONNECTOR:`). No writes executed, no commits; this file is the only artifact.

Companion artifacts (read in full): `altitude-inspect-sql.md` (the inspection SQL task, READ side),
`altitude-write-sql.md` (per-altitude write SQL), `altitude-model-map.md`, `candidate-admit-pipeline.md`,
`scaffold-capability-audit.md`; SDA `docs/model-at-each-authoring-altitude-2026-09-21/`.

---

## 0. What a model placement is (the four mechanisms)

| Mech | Platform capability | Who resolves it | Exact placement row | Credentials |
| --- | --- | --- | --- | --- |
| **A. Admitted connector** | `sda-generic-llm-connector-port.v1` (ADMITTED, node-only, registry `invocation:"llm"`, `defaultResponseProvider: obtainGenericModelResponse`) | `generic-llm-connector-provider.mjs` loads the external connector package through `tsx` and builds the Gemini adapter | port envelope `{portId, platformCapabilityId:"sda-generic-llm-connector-port.v1", configuration:{connectorAuthorityRef, requestPath, lineageMode:"retain-external-execution", credentialsMode:"external-reference-only", resultPath?}}` | connector reads its own `provider-authority.json` and process env `LOC_GEMINI_API_KEY` (`CONNECTOR:config/provider-authority.json:3-18`; `CONNECTOR:README.md:51`) — **not** the estate vault |
| **B. Governed HTTP (live Gemini lane)** | `sda-governed-http-exchange-port.v1` + `sda-external-credential-reference-binding-port.v1`, reached through the projected child `sda-projected-capability-invocation-port.v2` → `execute-projected-model-provider-attempt` | node runtime effect ports + projected consumer platform | port envelope for `observe-http-port` / `obtain-governed-model-response-port` with `configuration.declaredApplication{bindingDocument,executionPlanDocument,fixturesDocument,mechanicalSterilityDocument,nestedApplications}`; credential port with `configuration.credentialAuthorities[]` | estate vault: `LOC_GEMINI_API_KEY` rule `gemini-x-goog-api-key.v1` header `x-goog-api-key` digest `sha256:57ab352b…c04`; `LOC_OPENAI_API_KEY` rule `openai-bearer-authorization.v1` digest `sha256:b70b8bc8…109` |
| **C. Projected model child (authoring siblings, retired)** | same v2 projected port | same | same row shape; `bindingRef` removed 2026-09-18 so invocation fails closed | same credential authorities (rows retained) |
| **D. Authority transformation (no model)** | `sda-authority-transformation-port.v1` (identity/pure expressions, `model-invoker-port` is this) | expression evaluator | `configuration:{transformationAuthorityRef, transformationId}` | none |

Evidence: A `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`;
`SDA:…/node-mechanic-registry.authority.v1.json:301-311`; `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:39-99`;
`SDA:languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs:10-23`.
B `E:sql/migrations/declare-credential-capabilities.sql:308-319`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql:201659-201672,203273-203281`;
live proof `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`.
C `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344-203345,203413-203439`.
D `SDA:languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:375-380`; `E:docs/research/scenario-experiences/scenario-bindings.json`.

### 0.1 Admitted change kinds (the only write paths that can commit model/provider rows without a migration)

Exactly two, per the selected `sda-kernel-boot-data-access.v1` authority (digest `sha256:cf0f7bda…750`,
`E:sql/migrations/declare-change-family-admission.sql:14,90,95,98`):

| Kind | Payload contract | Grant (installer) | Admission read / result | Verification recipe |
| --- | --- | --- | --- | --- |
| `provider-binding` | `provider-binding-change.v1` | `model.install_provider_binding_change` | `admit-provider-binding-change` → `change-admitted.v1`; HELD writes nothing (`:87`) | `capability-invocation` (`route.resolvedDisposition`) |
| `scenario-registration` | `scenario-registration-change.v1` | `model.install_scenario_change` | pins capability `say-hello-world`, contracts `hello-world-request.v1`/`hello-world-greeting.v1`, exact port digest (`:87`) | `capability-fixtures` |

Executor facts: exactly-one kind/policy/installer/parameter/guard, serializable transaction assertion,
empty `model-write-guards` set, prepare/dry-run/preflight/install/verify modes (`SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-202`;
`run-declared-change.mjs:9-31`; `E:sql/migrations/declare-change-family-admission.sql:9-11`).
Live committed precedent: `E:sql/migrations/install-finance15-equity-fallback.sql:146,210`.

### 0.2 Writers inventory (all real, cited)

| Writer | Kind | Writes |
| --- | --- | --- |
| `model.declare_capability_document` (`E:sql/migrations/declare-json-authoring-surface.sql:81-223`) | compound | shell, contracts, scenarios/operations/portBindings, meaning, cli, CAPABILITY_DOCUMENT ledger; digest-gated `UNCHANGED` |
| `model.declare_scenario` (`E:sql/schema/declare-scenario.sql:68-251`) | procedure | scenario/version/faces/authority/ports/outcome variants/capability pins |
| `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-83`) | admitted installer | `declare_scenario` + fixtures + `<scenarioId>.change.v1` AUTHORITY receipt; refuses revision |
| `model.install_provider_binding_change` (`E:sql/migrations/declare-provider-binding-change-install.sql:40-487`) | admitted installer | route transformations + ports + credential/endpoint authorities + authority version/ops + provider-slot blueprint; idempotent by route binding name |
| `model.add_provider` / `configure_provider` / `bind_provider` (`E:sql/schema/authoring-procedures.sql:812,893,958`) | procedure | provider identity/impl links; config append; port provider binding + `operation_port_invocation` re-point |
| `model.author_capability_meaning` (`:1722-1773`) | procedure | capability `$.semantics.authority`; moves version pair; retires scaffold feature profiles |
| `model.configure_interface` (`:677-741`) | procedure | `$.semantics.cli` + new capability version pair |
| `model.configure_contract` (`:1314-1428`) | procedure | schema add/remove + face re-point |
| `model.add_example` (`:749-801`) | procedure | fixture rows + envelope |
| `model.put_semantic_definition` (`E:sql/schema/declare-scenario.sql:2-35`) | procedure | new content-addressed definition + estate membership |
| `model.normalize_transformation_expression` (`:1046-1110`) | procedure | rebuilds AST root/node/child from `$.semantics.expression` |
| `model.add_mechanic` / `configure_mechanic` / `remove_mechanic` (`:1121,505,1224`) | procedure | attachment / replacement / **deletion** of transformation attachments |
| derived DML patterns | migration | port re-mint + `port_version` + relink (`switch-credential-authorities-to-vault.sql:116-132`); provider definition append + implementation relink (`converge-node-consumer-plan.sql:25-47`); projection retire (`compose-declared-projection-chain-bindings.sql:203296-203323,203413-203439`); provider delete (`free-contract-admission-ports.sql:46-72`) |

### 0.3 The CRUD template applied to a placement

- **CREATE** = declare the port row (`put_semantic_definition 'PORT'` + `port_version`) and reference it from a scenario operation
  (`declare_scenario` / authority re-mint / `install_provider_binding_change`), plus the request/outcome contracts.
- **READ** = the inspection SQL task's per-altitude queries (`altitude-inspect-sql.md`), keyed by the port's
  `$.semantics.platformCapabilityId` and `$.semantics.configuration`, plus `model.inspect_capability`
  (`E:sql/schema/authoring-procedures.sql:593-668`).
- **UPDATE** = append a new definition, mint a new version, re-point `operation_port_invocation` (derived DML today);
  the only admitted updater is none — `provider-binding` appends a *new* route and treats a same-route document as
  `already_installed` (`declare-provider-binding-change-install.sql:137-142`).
- **DELETE/RETIRE** = clear the binding key (`JSON_MODIFY` to NULL), mint/relink a version, refuse if still referenced,
  or delete definition rows with `remove_mechanic`/provider delete; retired rows fail closed at runtime.

---

## Altitude 1 — feature parse (intent → feature)

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | Placement B is live for the text lane on `request-capability-from-objective`: operation `invoke-scenario → obtain-governed-model-response` inserted into `decide-agent-route.v1`'s authority; response contract `agent-route.v1` + `agent-refusal-evidence.v1`; model request is `governed-model-invocation-request.v1` (`build-agent-model-request` transformation). For feature bytes, the only writer is `model.declare_capability_feature` (stores bytes + pins declared scenarios; **does not parse**); the deterministic parser is `sda-canonical-capability-feature-resolution-port.v1` (not a model). | `E:sql/migrations/declare-agent-capability.sql:115-118,156-166,194-242`; `E:sql/migrations/declare-agent-relevance-filter.sql:269-278,298-340`; `E:sql/schema/declare-scenario.sql:253-286`; `SDA:…canonical-capability-feature-resolution-provider.mjs:38-120` |
| **READ** | Inspection task altitude 1: feature id, both feature versions (`retained-feature-binding.v1` vs `parsed-feature-declaration.v1`), parser envelope, scenario pins, `capability_feature`/`estate_capability_feature` drift. | `altitude-inspect-sql.md:49-103` |
| **UPDATE** | Precedents: re-put `build-agent-model-request` + `decide-agent-route` transformations, re-mint the authority version, re-point `scenario_event` (`declare-agent-relevance-filter.sql:230-251,298-340`); relevance guard asserts filter-before-builder and byte-identical route logic, and self-test refuses install (`declare-agent-relevance-guard.sql:39-81,128-129`). Model switch (`switch-scenario-author-model-after-declared-failure`) is **identity — no provider authority is switched**. | `SDA:docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md:104-106,150-155` |
| **DELETE / retire** | Retire the model operation by re-minting the authority without it; retire a projected binding by clearing `configuration.bindingRef` (row then fails closed); feature profiles are retired by `author_capability_meaning` (`authoring-procedures.sql:1767-1770`). No dedicated feature/profile retire. | `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203305-203306,203419-203421` |
| **What it takes** | Today: text→intent works end-to-end (Gemini 200). Needed: a parsed-feature output contract (`canonical-capability-feature.v1`), a model/feature writer that installs the parsed profile, admission kind `feature-binding-change` (must not claim Gherkin parsing), and funding the port (A config + `connectorAuthorityRef`, or B child + credential authority). | `SDA:…/run-findings.md:14`; `candidate-admit-pipeline.md §B.2 kind 6` |

**Real calls.** CREATE (A, would-be): `EXEC model.declare_scenario … @port_bindings=N'[{"portId":"model-port","platformCapabilityId":"sda-generic-llm-connector-port.v1","configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json","requestPath":"modelRequest","lineageMode":"retain-external-execution","credentialsMode":"external-reference-only","resultPath":"modelEvidence"}}]'` (shape: `generic-llm-connector-port.conformance.test.mjs:10-23`).
DELETE (retire a projected binding): `EXEC model.put_semantic_definition 'PORT',@ns,@port,<semantics with bindingRef null> …; INSERT model.port_version(…); UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver` (`compose-declared-projection-chain-bindings.sql:203419-203432`).

---

## Altitude 2 — capability identity / meaning

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | Placement C retired (`author-one-scenario-candidate` → `obtain-scenario-meaning-testimony` → `obtain-governed-model-response`); A available if bound. Writer for the model's output: `model.author_capability_meaning` (capability envelope `$.semantics.authority.name/userStory/experience`), reachable via `declare_capability_document`'s `meaning` member; shell via `scaffold_capability`. | `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344`; `E:sql/schema/authoring-procedures.sql:1722-1773`; `E:sql/migrations/declare-json-authoring-surface.sql:176-185,128-137` |
| **READ** | Inspection task altitude 2: capability identity/version/selected digest + authority meaning paths + observable conditions. | `altitude-inspect-sql.md:106-160` |
| **UPDATE** | `author_capability_meaning` is itself the update writer: re-mints the envelope, moves the `capability_version` pair with FK drop/restore, re-owns observable conditions, retires scaffold feature profiles. Model switch/rotation not involved; there is no writer that re-points a meaning placement's model. | `authoring-procedures.sql:1738-1770` ; `declare-json-authoring-surface.sql:120-126` (UNCHANGED gate) |
| **DELETE / retire** | No delete for a capability; supersession selects the newest definition; `scaffold_capability @on_exists='REPLACE'` deletes/recreates the whole capability row set (authoring-procedures.sql:159-228). Retired projected child fails closed with `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`. | `authoring-procedures.sql:162-228`; `SDA:…/run-findings.md:38-41` |
| **What it takes** | Today: deterministic writer live; model child dead. Needed: re-declare the projected child (or bind A) on `obtain-scenario-meaning-testimony`, an outcome contract (`scenario-authoring-outcome.v1` exists as sibling), and admission kind `capability-authoring` (new capability id; meaning member). | `altitude-model-map.md` row 2 |

**Real calls.** UPDATE today: `EXEC model.author_capability_meaning @capability_id=N'…', @intent=N'…', @outcome=N'…'` (`authoring-procedures.sql:1722`); compound: `EXEC model.declare_capability_document @document=@doc` (`declare-json-authoring-surface.sql:81`).

---

## Altitude 3 — scenario / Input→Event→Outcome

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.declare_scenario` writes faces, authority, operations, port bindings, variants, capability pins. Admitted path `scenario-registration` is pinned to `say-hello-world`/2 contracts/exact port bytes, and writes fixtures + an AUTHORITY receipt. A placement is declared inside `@port_bindings` (D/B/A) or as a nested `invoke-scenario` operation (C/B child). | `E:sql/schema/declare-scenario.sql:68-251`; `E:sql/schema/install-scenario-change.sql:26-83`; `E:sql/migrations/declare-change-family-admission.sql:87,98` |
| **READ** | Inspection task altitude 3 (faces/contracts/terminal/root/variants) + `analysis.capability_declared_transitions`; runtime graph via 3-arg `analysis.capability_graph_source`. | `altitude-inspect-sql.md:164-222,792-853` |
| **UPDATE** | Admitted kind refuses revision (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`); today only a new `declare_scenario` (new versions) or migration DML updates; `scaffold_capability REPLACE` deletes faces/authority/ports first. | `install-scenario-change.sql:18-28`; `authoring-procedures.sql:195-222` |
| **DELETE / retire** | Delete-by-REPLACE (`scaffold_capability`) or new version supersession; no scenario retire procedure. | `authoring-procedures.sql:195-222` |
| **What it takes** | Today: one pinned admitted registration. Needed: generalized `scenario-authoring` kind (same installer, capability/contracts unpinned; operation↔port coverage gate already throws `SCENARIO_OPERATION_BINDING_NOT_DECLARED`), plus a model candidate carrier and install. | `declare-scenario.sql:146-148`; `candidate-admit-pipeline.md §B.2 kind 3` |

**Real calls.** CREATE (placement inside a scenario): `EXEC model.declare_scenario @capability_id,@scenario,@operations=N'[{"operationId":"…","kind":"invoke-scenario","scenarioId":"obtain-governed-model-response"}]',@port_bindings=…` (`declare-agent-relevance-filter.sql:298-340` appends exactly this invoke-scenario).
DELETE: `scaffold_capability @on_exists='REPLACE'` executes `DELETE FROM model.scenario_input/event/outcome, operation_port_invocation, execution_authority…` (`authoring-procedures.sql:195-218`).

---

## Altitude 4 — contracts / schemas

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.declare_contract @id,@schema` writes schema bytes/`schema_object`/CONTRACT definition/version `RESOLVED`. Model placement: the retired solution child is chartered to author contracts; no live unit. Contract + CLI text precedent: `declare-agent-capability.sql:36-48`. | `E:sql/schema/declare-scenario.sql:37-66`; `SDA:…conveyor-declaration-audit.md:145-146` |
| **READ** | Inspection task altitude 4 (contract version, schema object, envelope `schema_digest`). | `altitude-inspect-sql.md:226-271` |
| **UPDATE** | `model.configure_contract` add/remove payload properties and re-point `scenario_input`/`scenario_outcome_contract`; closed-enum revision with 5-table face re-link is derived DML. | `E:sql/schema/authoring-procedures.sql:1314-1428`; `E:sql/migrations/install-finance15-equity-fallback.sql:105-143` |
| **DELETE / retire** | None; rows are content-addressed and append-only; faces re-point to a newer version. | `authoring-procedures.sql:1399-1423` |
| **What it takes** | Today: both writers live. Needed: contract-candidate carrier/outcome + `contract-change` admission kind (schema compiles; `$id` consistent; no face silently loses a required field). | `candidate-admit-pipeline.md §B.2 kind 2` |

**Real calls.** CREATE: `EXEC model.declare_contract @id=N'@c.v1',@schema=N'{ "$schema":"…2020-12", … }'`; UPDATE: `EXEC model.configure_contract @capability_id,@face=N'OUTCOME',@add_properties_json=N'{"field":{"type":"string"}}',@required=1`.

---

## Altitude 5 — semantic authority envelope (`$.semantics`)

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.put_semantic_definition` writes namespace/object/envelope/definition/membership. No model port produces an envelope; A/B can be bound only behind a wrapper that takes `normalizedResponse` as `@semantics`. | `E:sql/schema/declare-scenario.sql:2-35` |
| **READ** | Inspection task altitude 5: all definitions newest-first, selected marker, `$.semantics` keys; one-row variant `analysis.v_selected_semantic_definition`. | `altitude-inspect-sql.md:275-332` |
| **UPDATE** | Append new definition (newest selected); capability members need the derived re-mint: `JSON_MODIFY($.semantics.<member>)` + `capability_version` + copy `capability_scenario`/`capability_root_scenario` + `estate_capability` update. Real precedents: `declare-two-child-routing-proof.sql:82-117`, `emit-declared-routing.sql:166-202`, `declare-agent-relevance-filter.sql:298-340`. | `E:sql/migrations/declare-two-child-routing-proof.sql:82-117`; `E:sql/migrations/emit-declared-routing.sql:166-202` |
| **DELETE / retire** | Definitions are never deleted (except `remove_mechanic`); de-select by deleting the `estate_definition` link (precedent `refresh-os-credential-binding-digest.sql:69-71`). | `E:sql/migrations/refresh-os-credential-binding-digest.sql:64-72` |
| **What it takes** | Today: generic writer live, model envelope absent. Needed: wrapper procedure (`model.put_capability_member`-style) accepting model output, plus `semantic-definition-change`/`capability-authoring` admission. | `altitude-write-sql.md §12` |

**Real calls.** `EXEC model.put_semantic_definition 'CAPABILITY',N'sidefx:capabilities',@id,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;` — re-mint block in `altitude-write-sql.md` §0.4.
Retire (de-select): `DELETE ed FROM model.estate_definition ed WHERE ed.estate_model_pk=@estate AND ed.semantic_object_definition_pk=@superseded; UPDATE model.operation_port_invocation SET port_version_pk=@canonical …` (`refresh-os-credential-binding-digest.sql:64-71`).

---

## Altitude 6 — transformation AST (`json-expression-tree.v1`)

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `put_semantic_definition 'TRANSFORMATION'` + insert `model.transformation`/`transformation_version` + `normalize_transformation_expression`; attachment via `model.add_mechanic`. Placement C retired (`obtain-scenario-solution-testimony`); A bindable with `resultPath` inside the candidate carrier. | `E:sql/schema/declare-scenario.sql:2`; `E:sql/schema/authoring-procedures.sql:1046-1110,1121-1215`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203345` |
| **READ** | Inspection task altitude 6: per-transformation version/digest/node counts + recursive AST walk (`transformation_root`→`_expression_node`→`_expression_child`). | `altitude-inspect-sql.md:336-407` |
| **UPDATE** | Re-put a new expression + new `transformation_version` + normalize. Real update precedents: `order-model-protocol-transformation-bindings.sql:26-31` (provider conveyor/model list/endpoint digests inside `resolve-model-alias-embodiment.v1`); `declare-agent-relevance-filter.sql:230-251`; provider installer route ASTs (`declare-provider-binding-change-install.sql:256-279`). | cited |
| **DELETE / retire** | `model.remove_mechanic` is the only real deletion: finds versions carrying the attachment, deletes child/root/node/version/estate_definition/definition rows (keeping definitions that still have lineage), rebuilds the tree, lists dependents. | `E:sql/schema/authoring-procedures.sql:1224-1305` |
| **What it takes** | Today: writers live, model AST authorship absent, curate is identity. Needed: restore the solution model port or bind A, declare `transformation-change` admission (valid tree, paths exist in the owning input contract, output carries outcome contract id), and one mechanical-repair unit. | `SDA:…conveyor-declaration-audit.md:147-149`; `candidate-admit-pipeline.md §B.2 kind 4` |

**Real calls.** UPDATE: `EXEC model.put_semantic_definition 'TRANSFORMATION',@ns,@id,N'{"id":"…","expression":{…}}',@object OUTPUT,@definition OUTPUT,@digest OUTPUT; INSERT model.transformation_version(…); EXEC model.normalize_transformation_expression @version;` (`order-model-protocol-transformation-bindings.sql:25-31`).
DELETE: `EXEC model.remove_mechanic @capability_id=N'…', @output_field=N'…'` (`authoring-procedures.sql:1224`).

---

## Altitude 7 — execution authorities / operations / ports

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.declare_scenario` `@operations`/`@port_bindings`; composition via `model.scaffold_composed_capability` (invoke-scenario + `operation_scenario_invocation`); `model.bind_provider` links provider implementation and re-points the port version; the model placement itself is a port or nested invoke-scenario. | `E:sql/schema/declare-scenario.sql:127-155`; `E:sql/schema/authoring-procedures.sql:1581-1710,958-1036` |
| **READ** | Inspection task altitude 7: authority/version/operation/port invocation with `platformCapabilityId`/configuration + `port_contract` members. | `altitude-inspect-sql.md:411-484` |
| **UPDATE** | Re-mint `execution_authority_version` + operations + `operation_port_invocation` and re-point `model.scenario_event` (`declare-agent-relevance-filter.sql:298-340`); `model.bind_provider` re-points the invocation to the new port version (`:1030-1032`); `install_provider_binding_change` **appends** operations only and is a no-op if the route binding already exists. | `E:sql/schema/authoring-procedures.sql:1030-1032`; `E:sql/migrations/declare-provider-binding-change-install.sql:331-348` |
| **DELETE / retire** | No procedure; `scaffold_capability REPLACE` deletes authority/operations/invocations (`authoring-procedures.sql:199-203`); `remove_mechanic` removes transformation attachments. | cited |
| **What it takes** | Today: deterministic writers live; admissions only append to an existing authority. Needed: `execution-authority-change` kind (every operation resolves to a declared port/scenario; effect ports carry a declared `platformCapabilityId`), with graph compilation in preflight. | `candidate-admit-pipeline.md §B.2 kind 5` |

**Real calls.** UPDATE (authority): see `declare-agent-relevance-filter.sql:307-340` (content object → `semantic_object_definition` → `execution_authority_version` → `execution_operation`/`operation_port_invocation`/`operation_scenario_invocation` → `UPDATE model.scenario_event`).

---

## Altitude 8 — providers / bindings / overlays

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | Admitted `provider-binding`: one document declares provider upsert, route transformations, credential/HTTP/authority ports with credential + endpoint authorities, authority version/ops, and provider-slot blueprint. `model.add_provider`/`bind_provider` for manual identity/link; overlay bindings (`$.semantics.configuration.overlayBindings`) via derived DML. For a **model** this is where A's connector capability row and B's `LOC_*` authorities live. | `E:sql/migrations/declare-provider-binding-change-install.sql:40-487`; `E:sql/schema/authoring-procedures.sql:812-1036`; `E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:119-187` |
| **READ** | Inspection task altitude 8 (provider implementation/binding chain, overlay bindings, profiles); plus declared `provider list`/`provider reveal` reads (`list-providers`, `read-provider-configuration`) and `provider set` preflight. | `altitude-inspect-sql.md:488-595`; `E:sql/migrations/declare-provider-command-reads.sql:1-183,280-317` |
| **UPDATE** | `model.configure_provider` appends a new provider definition and copies implementations (no delete); provider replacement is derived DML from `converge-node-consumer-plan.sql:25-47`; `provider set` authors+validates but **installation remains the migration lifecycle** (`declare-provider-command-reads.sql:33-36,276`); same-route provider-binding change is swallowed as `already_installed` (`declare-provider-binding-change-install.sql:137-142`). Projected binding update = `JSON_MODIFY` + new port_version + relink. | cited |
| **DELETE / retire** | Clear `configuration.providerId`/`estateProvider`, relink version, refuse while referenced (`PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT`), then `DELETE model.provider_definition` + `model.provider`. Projected retire = null `bindingRef` (fail closed). Platform-capability delete precedent `delete-platform-capabilities-v1-v2.sql:76`. | `E:sql/migrations/free-contract-admission-ports.sql:46-72`; `delete-platform-capabilities-v1-v2.sql:76`; `compose-declared-projection-chain-bindings.sql:203419-203432` |
| **What it takes** | Today: deterministic create works; **no admitted replace/update** of an installed route (endpoint digest, credential reference/source, model list), and `provider set` cannot commit. Needed: `provider-binding` revision semantics (or a `provider-configuration-change` kind), re-mint of the three digest sites, and a widened secret-shape gate. | `SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29,223-316`; `candidate-admit-pipeline.md §B.2` |

**Real calls.** CREATE (admitted): `EXEC model.install_provider_binding_change @document = N'{"contractId":"provider-binding-change.v1","providerId":…,"capabilityId":…,"bindingId":…,"route":{…},"endpoint":{…},"credential":{…},"effectScope":"ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY","mapping":{…},"preflight":{…}}'` (`install-finance15-equity-fallback.sql:43-146`).
UPDATE route (works today only as a **new** route/binding id): same call with a new `bindingId`/`routeId`; same id → `already_installed` and zero writes (`declare-provider-binding-change-install.sql:137-142`).
DELETE: clear config + relink (`free-contract-admission-ports.sql:46-58`) then `DELETE model.provider_definition …; DELETE model.provider …` (`:70-72`).

---

## Altitude 9 — interface / CLI display

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.configure_interface` writes `$.semantics.cli` + new capability version pair; reachable as the `cli` member of `declare_capability_document`, which computes the would-be cli digest and only calls when absent (the procedure inserts unconditionally). Interfaces are assembled, not rows (`analysis.capability_execution_declaration`). | `E:sql/schema/authoring-procedures.sql:677-741`; `E:sql/migrations/declare-json-authoring-surface.sql:187-214`; `E:sql/schema/assemble-execution-declarations.sql:148-161` |
| **READ** | Inspection task altitude 9: `$.semantics.cli` fields + assembled `interfaces.authority.json` + authority kinds; `model.inspect_capability` `cli_configuration` result set. | `altitude-inspect-sql.md:598-665`; `authoring-procedures.sql:625-627` |
| **UPDATE** | Re-run `configure_interface` (new version pair). Model-authored display switch = same writer, different transformation id in `cli`. | cited |
| **DELETE / retire** | `author_capability_meaning` nulls `$.semantics.cli` (`authoring-procedures.sql:1743`); no dedicated retire. | cited |
| **What it takes** | Today: writer live, digest-guarded surface. Needed: `interface-change` kind (or ride `capability-authoring`), a model CLI-document candidate contract, and a fixture that renders through `sda-json-cli.v1`. | `altitude-model-map.md` row 9 |

---

## Altitude 10 — fixtures / proof obligations

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.add_example` (fixture owned by the capability definition) or the admitted `scenario-registration` fixture block (owned by the scenario definition; refuses an already-owned id). | `E:sql/schema/authoring-procedures.sql:749-801`; `E:sql/schema/install-scenario-change.sql:46-63` |
| **READ** | Inspection task altitude 10: fixtures/cases/assertions/steps/port outcomes + proof obligations; watch `analysis.v_capability_fixture_owner_drift`. | `altitude-inspect-sql.md:669-722` |
| **UPDATE** | Re-declare the fixture (new definition selected); a new capability definition **detaches** old fixtures because ownership is by definition pk. | cited; `altitude-inspect-sql.md:715-718` |
| **DELETE / retire** | No fixture delete; ownership drift is the effective retire; admitted fixture id is refused if already owned. | `install-scenario-change.sql:70-71` |
| **What it takes** | Today: writers live and the admitted kind carries fixtures. Needed: `fixture-change` kind or fixture member in the candidate install; no `proof_obligation` writer exists. | `candidate-admit-pipeline.md §B.2` |

---

## Altitude 11 — alignment evaluation / convergence

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | No writer, table, or object kind. Nearest receipt pattern: `put_semantic_definition 'AUTHORITY'` in the admitted scenario installer; multi-model broadcast exists (declaration-controlled concurrent dispatch, `mode:"concurrent"`, `all-required` join) but no evaluation capability is declared. | `E:sql/schema/install-scenario-change.sql:80-81`; `SDA:languages/typescript/test/conformance/semantic-execution-graph-concurrent-dispatch.test.mjs:111-158`; `E:sql/migrations/switch-dispatch-pair-demo-concurrent.sql:1-19` |
| **READ** | Inspection task altitude 11: lineage and publication (source lineage, current model membership, generation history). No alignment result to read. | `altitude-inspect-sql.md:726-788` |
| **UPDATE** | N/A (append-only receipt semantics would apply once declared). | — |
| **DELETE / retire** | N/A; no rows exist. | — |
| **What it takes** | Evaluation capability + ten-dimension/convergence result contract + receipt writer (`model.register_capability_candidate`-style under `sidefx:candidates`), `alignment-evaluation` + `candidate-decision` kinds, then broadcast with the concurrent profile. | `candidate-admit-pipeline.md §B.2 kinds 8-9, §C.2`; `E:docs/capability-authoring-evaluation-circuit.md:82-129` |

---

## The canonical placement pattern (smallest reusable shape)

```jsonc
{
  "contractId": "model-placement.v1",                  // PROPOSED; one shape, instantiated per altitude
  "placementId": "<scenarioId>.<purpose>-model-port",  // becomes the PORT declared_id
  "altitude": "<1..11>",
  "mechanism": "connector | governed-http | projected-child | authority-transformation",
  "port": {
    "portId": "<placementId>",
    "platformCapabilityId": "<A|B|C|D id from §0>",
    "configuration": { /* A: connectorAuthorityRef/requestPath/lineageMode/credentialsMode/resultPath
                          B/C: bindingDigest/capabilityAuthorityDigest/requestPath/lineageMode/resultMode
                               + declaredApplication{bindingDocument,executionPlanDocument,
                                 fixturesDocument,mechanicalSterilityDocument,nestedApplications}
                          D: transformationAuthorityRef/transformationId */ },
    "credentialAuthorities": [{                        // only for effect placements
      "referenceName": "LOC_GEMINI_API_KEY",
      "injectionRule": { "id": "gemini-x-goog-api-key.v1", "headerName": "x-goog-api-key" },
      "effectScopes": ["governed-model-invocation"],
      "endpointAuthorityDigests": ["sha256:57ab352b…c04"],
      "source": "vault", "storeLocator": "%LOCALAPPDATA%\\sfx\\vault",   // env for A's connector
      "requestingCapabilityIds": ["<requesting capability>"]
    }],
    "endpointAuthorities": [{ "endpointAuthorityDigest": "sha256:…",
      "urlPrefixes": ["https://generativelanguage.googleapis.com/v1beta/models/"],
      "methods": ["POST"] }]
  },
  "request":  { "contractId": "<altitude>-invocation-request.v1", "path": "payload|modelRequest|attemptPlan" },
  "response": { "contractId": "<altitude>-outcome.v1", "resultPath": "…" },   // A carries
                    // governed-model-response-evidence.v1; B carries provider shapes/text
  "install":  { "writer": "model.declare_scenario | put_semantic_definition 'PORT' | install_provider_binding_change",
                "admissionKind": "provider-binding | scenario-registration | <none today>" },
  "receipt":  "<scenarioId>.change.v1 AUTHORITY | provider_change_installed | candidate receipt"
}
```

Instantiated at every altitude, only four things change:

1. **Request/response contracts** (the carrier into `requestPath` and the model response contract bound at `resultPath`).
2. **Writer** that turns the model output into rows for that altitude (`declare_capability_document`, `declare_scenario`, `declare_contract`, `put_semantic_definition`, `put_semantic_definition 'TRANSFORMATION'` + normalize, `add_example`).
3. **Admission kind** (only `provider-binding` and `scenario-registration` exist; 9 others are proposed).
4. **Credential** (A uses the connector package's own env `LOC_GEMINI_API_KEY`; B/C use estate vault authorities `LOC_GEMINI_API_KEY`/`LOC_OPENAI_API_KEY` with injection rules and endpoint digests).

The row that never changes: a PORT envelope (`namespace`, `portId`, `platformCapabilityId`, `configuration`) +
`model.port`/`model.port_version` + an `operation_port_invocation` pointing at the selected version, and a
`credentialAuthorities[]` entry when the placement has an effect. A placement is retired by clearing the binding key
in the envelope, minting a version, and relinking — never by deleting the port.

---

## Gap list (what is needed, ranked by dependency)

1. **Admitted write seam.** Only 2 of ~11 altitudes have an admitted change kind. `provider-binding` cannot replace a route
   (same `routeId` → `already_installed`, zero writes, `declare-provider-binding-change-install.sql:137-142`), and nine
   altitudes have none (`candidate-admit-pipeline.md §B.1`). Every model placement needs a candidate-install writer first.
2. **Placement A is admitted in the kernel but undeclared in the estate.** No SQL row binds `sda-generic-llm-connector-port.v1`
   or declares provider `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector`; CREATE requires a provider catalog row
   (`put_semantic_definition 'PROVIDER'` + capability implementation, precedent `converge-node-consumer-plan.sql:25-47,79`),
   the port binding (config keys §0 A), and funding the credential — which for A is the connector's own environment path,
   not the estate vault.
3. **No model-switch writer.** `switch-scenario-author-model-after-declared-failure` is identity; the live lane's model is data inside
   `resolve-model-alias-embodiment.v1` (`maximumProviderSwitches:1`, `switchRules:[]`) and
   `construct-projected-model-invocation.v1`; editing either is `put_semantic_definition 'TRANSFORMATION'` + `normalize` via migration
   (`order-model-protocol-transformation-bindings.sql:26-31`), not a declared procedure.
4. **No credential-rotation procedure.** Rotation is `switch-credential-authorities-to-vault.sql` (PORT re-put + new `port_version` +
   `UPDATE operation_port_invocation`, `:116-132`) and digest restore (`refresh-os-credential-binding-digest.sql:64-72`) — migration DML only.
   A vault-backed reader injection is a dead seam (`effectContextOverrides` is unconsumed; `E:docs/vault-manager-capabilities.md:122-144`).
5. **Endpoint digest lives in three places** (transformation provider list `endpointAuthorityDigest`, credential authority
   `endpointAuthorityDigests[]`, HTTP port `endpointAuthorities[]`); changing it means re-declaring all three plus re-pinning — no single writer.
6. **Retire is un-receipted.** Retirement = `bindingRef:null`/config-clear + new `port_version` + relink; the old definition/version rows
   remain, execution fails closed (`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`), and no admission event or receipt records the retirement.
7. **`modelResponse` observation is not first-class** — the model answer rides base64 inside `provider-exchange-shape.v1.responseShape.body`,
   so alignment/evaluation cannot read it structurally (`SDA:…/run-findings.md:100`; `E:sql/migrations/extend-observation-telemetry-shapes.sql:48-50`).
8. **Altitude payload contracts are not kernel schemas** — `provider-binding-change.v1` shape is asserted only by author-stage SQL
   (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:113-120`); a model cannot be constrained locally.
9. **Secret-shape admission is a name denylist** and misses `x-rapidapi-key`-shaped headers (`provider-extraction-flywheel…:223-316`);
   candidate/placement admission must scan values and deny `-key/-token/-secret` header names.
10. **Verification recipes are only `capability-invocation` and `capability-fixtures`** (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-53`);
    there is no recipe asserting a governed model response or a placement's resolved provider/model/endpoint digest.

## Today vs needed (one paragraph)

**Today** a placement can be created only for an **existing capability route** (admitted `provider-binding`: provider upsert + route AST +
ports + authority + slots, idempotent but append-only and equity-shaped in the blueprint path) or for one pinned scenario
(`scenario-registration`). READ is solved: the inspection SQL task covers all eleven altitudes, and `model.inspect_capability` plus
declared `provider list/reveal` reads exist. UPDATE exists only as migration DML (transformation re-put, provider definition append +
relink, port re-mint + relink, credential source switch); model switch and endpoint/credential change under an existing route have **no**
writer, and `provider set` is a preflight that cannot install. DELETE/retire exists only as binding-clear + relink (fail-closed) or
`remove_mechanic`/provider-row deletion; no receipts. **Needed** is the candidate write seam: one canonical placement declaration per
altitude, one admitted kind per altitude output (six executable proposals already designed), per-altitude request/response contracts,
a credential/endpoint update kind, retirement receipts, and `modelResponse` promoted to a first-class observation shape.

## Source index (primary)

- Mechanisms and writers: `E:sql/schema/declare-scenario.sql:2,37,68,253`; `E:sql/schema/install-scenario-change.sql:4-83`;
  `E:sql/migrations/declare-provider-binding-change-install.sql:40-487`; `E:sql/schema/authoring-procedures.sql:33,505,593,677,749,812,893,958,1046,1121,1224,1314,1581,1722`;
  `E:sql/migrations/declare-json-authoring-surface.sql:55-223`; `E:sql/migrations/declare-agent-capability.sql:115-166,194-341`;
  `E:sql/migrations/declare-agent-relevance-filter.sql:230-340`; `E:sql/migrations/declare-agent-relevance-guard.sql:39-81`;
  `E:sql/migrations/compose-declared-projection-chain-bindings.sql:201659-201672,203273-203323,203338-203439`;
  `E:sql/migrations/switch-credential-authorities-to-vault.sql:52-168`; `E:sql/migrations/refresh-os-credential-binding-digest.sql:28-84`;
  `E:sql/migrations/declare-provider-command-reads.sql:1-317`; `E:sql/migrations/converge-node-consumer-plan.sql:25-95`;
  `E:sql/migrations/free-contract-admission-ports.sql:46-72`; `E:sql/migrations/delete-platform-capabilities-v1-v2.sql:76`;
  `E:sql/migrations/declare-change-family-admission.sql:9-99`; `E:sql/migrations/declare-credential-capabilities.sql:293-326`;
  `E:sql/migrations/order-model-protocol-transformation-bindings.sql:26-31`; `E:sql/migrations/install-finance15-equity-fallback.sql:43-146`.
- READ side: `%TEMP%\opencode\altitude-research\altitude-inspect-sql.md` (sections 1-11, lines 49-853); `E:docs/vault-manager-capabilities.md:94-112`.
- Kernel side: `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425,600-627`;
  `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`;
  `SDA:kernel/schemas/consumer-interface-authority.schema.json:65-146`;
  `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:39-100`;
  `SDA:languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:52-109`;
  `SDA:languages/typescript/runtimes/node/admitted-consumer-platform.mjs:46-96`;
  `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-202`;
  `CONNECTOR:config/provider-authority.json:3-18`.
- Prior synthesis: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/{altitude-model-map,analysis,candidate-admit-pipeline,scaffold-capability-audit}.md`;
  `SDA:docs/conveyor-authoring-readiness-2026-09-21/{conveyor-declaration-audit,admission-and-input-audit}.md`;
  `SDA:docs/provider-extraction-flywheel-2026-09-20.md`;
  `SDA:docs/observability-capability-coverage-2026-09-21/{expected-findings,run-findings}.md`.
