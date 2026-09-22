# Model placement SQL: the CRUD operations that place A/B/C/D

Read-only research, 2026-09-21. Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`). No writes were committed; no edits outside this file.
Every table and column used below was checked against INFORMATION_SCHEMA (`E:` live database `sidefx`, estate model 34)
and every READ query was executed through the estate's lifecycle runner in a batch that ends in ROLLBACK
(`SDA:languages/typescript/src/kernel/bootstrap/run-migration.mjs`, probe files `20`-`32` in this folder).

Classification legend:

- **EXISTING PROCEDURE** — a declared `model.*` procedure exists and was called by a real migration; call it.
- **DERIVED DML** — no procedure, but a real migration performs the identical write; the SQL is reduced to placeholders.
- **PROPOSED** — no writer exists anywhere; shape derived from the nearest real convention and marked as needing a new declaration.

---

## 0. Verified ground truth

### 0.1 The placement is rows, not a document

`model-placement.v1` (SDA `docs/model-at-each-authoring-altitude-2026-09-21/analysis.md:2216-2247`) maps to exactly these
persistent objects:

| Carrier member | Rows |
| --- | --- |
| `port.portId`, `port.platformCapabilityId`, `port.configuration` | `model.semantic_object` + `model.semantic_object_definition` (`definition_json` envelope) + `model.estate_definition` + `model.port` + `model.port_version` |
| `credentialAuthorities[]`, `endpointAuthorities[]` | **JSON only** inside `$.semantics.configuration` of the port definition (or of a nested projected child's documents). There is **no** `model.credential_authority` / `model.endpoint_authority` table (INFORMATION_SCHEMA table list, probe `01`); `model.authority`/`model.authority_definition` are the generic authority tables, not credential/endpoint rows. Precedent: the installer builds them as JSON at `E:sql/migrations/declare-provider-binding-change-install.sql:285-298`; rotation edits them with `JSON_MODIFY` at `E:sql/migrations/switch-credential-authorities-to-vault.sql:93-132`; free/retire reads them at `E:sql/migrations/free-contract-admission-ports.sql:45-48`. |
| `request`/`response` | `model.contract` + `model.contract_version` (+ `model.schema_object`), referenced by `scenario_input`, `scenario_outcome_contract`, `port_contract`. |
| operation link | `model.execution_operation` + `model.operation_port_invocation` **or** `model.operation_scenario_invocation` (invoke-scenario child) |
| provider slot / binding | `model.blueprint_version`, `model.blueprint_node`, `model.provider_slot`, `model.slot_port_requirement`, `model.provider_slot_operation`, `model.slot_profile_requirement`, `model.provider_binding_scope`, `model.provider_binding`, `model.provider_port_implementation`, `model.binding_port_implementation` |
| receipt | `<scenarioId>.change.v1` AUTHORITY definition (`E:sql/schema/install-scenario-change.sql:64-65`), `CAPABILITY_DOCUMENT` ledger (`E:sql/migrations/declare-json-authoring-surface.sql:216-223`), or `provider_change_installed` (installer result, `:484`) |

### 0.2 Exact columns used (INFORMATION_SCHEMA, probes `02`, `25`, `26`)

- `source.content_object(content_object_pk, content_digest, content_bytes, byte_length)`
- `model.identity_namespace(namespace_pk, namespace_kind, namespace_id)` — **keyed by (namespace_kind, namespace_id)**. A port
  (`namespace_kind='PORT'`) and a transformation (`namespace_kind='TRANSFORMATION'`) in the same `namespace_id` are two different
  `namespace_pk` rows. Cross-kind resolution must join on `namespace_id`, never on `namespace_pk`. (Verified: probe `31` failed,
  probe `32` succeeded.)
- `model.semantic_object(semantic_object_pk, object_kind, namespace_pk, declared_id)`
- `model.semantic_object_definition(semantic_object_definition_pk, semantic_object_pk, object_kind, definition_digest, canonical_content_pk)`
- `model.estate_definition(estate_model_pk, semantic_object_definition_pk)`
- `model.port(port_pk, namespace_pk, port_id, semantic_object_pk, object_kind)`
- `model.port_version(port_version_pk, port_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, name, port_profile, object_kind, _owner_definition_pk, _canonical_pointer)` — **no `port_id` column**
- `model.execution_operation(execution_operation_pk, execution_authority_version_pk, operation_id, ordinal, operation_kind, _owner_definition_pk, _canonical_pointer)`
- `model.operation_port_invocation(execution_operation_pk, port_version_pk, operation_kind, _owner_definition_pk, _canonical_pointer)`
- `model.operation_scenario_invocation(execution_operation_pk, target_scenario_version_pk, operation_kind, _owner_definition_pk, _canonical_pointer)`
- `model.scenario_event(scenario_version_pk, event_id, execution_authority_version_pk, authority_reference_state, ...)`
- `model.provider(provider_pk, namespace_pk, provider_id, semantic_object_pk, object_kind)`; `model.provider_definition(provider_definition_pk, provider_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, name, declaration_profile, object_kind, _owner_definition_pk, _canonical_pointer)`
- `model.provider_capability_implementation(provider_definition_pk, capability_version_pk, role, _owner_definition_pk, _canonical_pointer)`
- `model.transformation(transformation_pk, namespace_pk, transformation_id, semantic_object_pk, object_kind)`;
  `model.transformation_version(transformation_version_pk, transformation_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, expression_profile, object_kind, ...)`
- Slot tables: `model.blueprint(blueprint_pk, namespace_pk, blueprint_id, semantic_object_pk, object_kind)`;
  `model.blueprint_version(blueprint_version_pk, blueprint_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, capability_pk, capability_version_pk, carrier_profile, source_disposition, object_kind, ...)`;
  `model.blueprint_node(blueprint_node_pk, blueprint_version_pk, node_id, node_kind, altitude, projection_ordinal, semantic_object_definition_pk, expected_semantic_kind, ...)`;
  `model.provider_slot(provider_slot_pk, blueprint_version_pk, slot_id, owner_node_pk, ...)`;
  `model.slot_port_requirement(slot_port_requirement_pk, provider_slot_pk, port_version_pk, ordinal, role, ...)`;
  `model.provider_slot_operation(provider_slot_pk, execution_operation_pk, _owner_definition_pk, _canonical_pointer, _canonical_pointer_key)`;
  `model.slot_profile_requirement(slot_profile_requirement_pk, provider_slot_pk, provider_profile_version_pk, ordinal, role, ...)`;
  `model.provider_binding_scope(provider_binding_scope_pk, provider_slot_pk, binding_context_pk, binding_role, selection_policy, ...)`;
  `model.provider_binding(provider_binding_pk, provider_binding_scope_pk, provider_slot_pk, selection_policy, provider_definition_pk, ordinal, ...)`;
  `model.binding_port_implementation(provider_binding_pk, provider_slot_pk, provider_definition_pk, slot_port_requirement_pk, port_version_pk, provider_port_implementation_pk, ...)`
- `analysis.v_selected_semantic_definition(estate_model_pk, semantic_object_definition_pk, object_kind, namespace_pk, namespace_id, declared_id, definition_digest, definition_json)` — verified column list (probe `26`)

### 0.3 Live state (probes `21`-`29`)

| Mechanism | Live selected port versions | Live placement row | Config keys found (live) |
| --- | --- | --- | --- |
| **A** `sda-generic-llm-connector-port.v1` | **0** | none. The blueprint `obtain-governed-model-response-blueprint.v1` (version 20) declares slot `llm-connector` in `$.semantics.nodes[4].providerSlot` (`{"mode":"projected-capability-invocation","portId":"llm-connector-port"}`) but the slot has no `slot_port_requirement`, no `provider_slot_operation`, no `provider_binding` (probe `25`/`29`). The platform capability (`capability_pk 100391`, version 150544) **and** provider `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector` (`provider_pk 28`, definition 28, `provider_capability_implementation` linked) already exist (probe `27`/`28`) — the prior report's gap 2 is stale on this point. | — |
| **B** `sda-governed-http-exchange-port.v1` | 9 | `observe-governed-http-exchange-port` (namespace `sidefx:capability:observe-governed-http-exchange`, version 508); `observe-equity-price-exchange`; `observe-fallback-price-exchange`; `observe-finance15-price-exchange`; `observe-speech-provider-http-port`; dispatch-pair demo | `$.semantics.configuration.credentialInjectionRules[0].id/headerName`, `$.semantics.configuration.endpointAuthorities[0].endpointAuthorityDigest/urlPrefixes/methods` |
| **C** `sda-projected-capability-invocation-port.v2` | 70 | `obtain-governed-model-response-port` (version 2836), `bind-credential-port`, `observe-http-port`, `project-request-body-port`, `normalize-provider-protocol-port`, `project-provider-protocol-port`, `bind-gemini-os-credential-port`, `bind-openai-os-credential-port`; retired siblings `obtain-scenario-meaning-testimony` / `obtain-scenario-solution-testimony` (`bindingRef` null, no `declaredApplication`) | `bindingDigest`, `capabilityAuthorityDigest`, `requestPath`, `lineageMode` (`retain-nested-execution`), `resultMode`, `resultPath`, `declaredApplication{bindingDocument,executionPlanDocument,fixturesDocument,mechanicalSterilityDocument,nestedApplications}`, legacy `bindingRef`/`bindingBase` |
| **D** `sda-authority-transformation-port.v1` | many (live) | `build-agent-model-request-port` (version 2537), `decide-agent-route-port`, `model-invoker-port` (version 73), `construct-projected-model-invocation-port`, `determine-model-provider-fallback-port` | `$.semantics.configuration.transformationAuthorityRef`, `$.semantics.configuration.transformationId` (the `declare-run-declared-graph-capability.sql:27` form also uses `configuration.providerId` for graph-read ports) |

The live placement chain for the model lane (probe `23`, `29`):
`request-capability-from-objective` / `decide-agent-route` operation ordinals 1-2 are **invoke-scenario** links to
`obtain-governed-model-response` (target version 446); inside that capability, scenario `obtain-governed-provider-testimony`
invokes C ports ordinals 0-11 (authority version 461, all `RESOLVED`, all selected); `execute-projected-model-provider-attempt`
holds the 6-port C child; B's live model-lane port is `observe-governed-http-exchange-port` reached through the child's nested
`observe-governed-http-exchange/projected/application-binding.node.json`.

### 0.4 Admitted writers today (only two, and their limits)

From the selected `sda-kernel-boot-data-access.v1` authority (`E:sql/migrations/declare-change-family-admission.sql:87,98`):

- `provider-binding` (`provider-binding-change.v1`): `model.install_provider_binding_change` (`E:sql/migrations/declare-provider-binding-change-install.sql:40-487`).
  It **creates** provider route transformations (D form), a credential-reference port (`sda-external-credential-reference-binding-port.v1`),
  a **B** exchange port, a D exchange-request port, a D selection port, the authority version/operations/invocations, and the provider-slot
  blueprint. The document cannot choose an arbitrary `platformCapabilityId` (the five IDs are fixed by the installer) and it cannot author A/C ports.
  It is idempotent by route binding name: a same-route document returns `already_installed` and writes nothing
  (`:137-142`), so it cannot revise an installed route.
- `scenario-registration` (`scenario-registration-change.v1`): `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-67`).
  It reuses the selected bytes of one existing port binding (`$.portBindings[0].portId`) and writes scenario/faces/authority/fixtures plus the
  `<scenarioId>.change.v1` AUTHORITY receipt. It cannot revise (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`, `:22-28`) and is pinned to
  `say-hello-world` by the admitted observation read.

Everything else below that uses `model.put_semantic_definition`, `model.declare_scenario`, `model.bind_provider`,
`model.normalize_transformation_expression`, etc. is **procedurally live but migration-only**: no admitted change kind invokes them,
so the write must ride a migration (or an uncommitted preflight) exactly as the cited precedent did.

---

## Mechanism A — `sda-generic-llm-connector-port.v1` (external connector)

Runtime contract (SDA, verified): required config strings `connectorAuthorityRef`, `requestPath`, `lineageMode` (must be
`retain-external-execution`), `credentialsMode` (must be `external-reference-only`); optional `resultPath`.
Evidence: `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:56-99`;
registry entry `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`
(`kind:"direct"`, `invocation:"llm"`, `defaultResponseProvider: obtainGenericModelResponse`);
platform capability `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`.
Credentials are the connector's own `provider-authority.json` + process environment (`CONNECTOR:config/provider-authority.json:3-18`);
there are **no estate credential-authority rows or JSON keys** for A.

### CREATE (ordered)

```sql
-- @estate resolved; @capability_id = scenario capability; @port_id = '<scenarioId>.<purpose>-model-port'
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @capability_id nvarchar(400)=N'@capability_id';
DECLARE @port_id nvarchar(400)=N'@port_id';
DECLARE @namespace nvarchar(400)=N'sidefx:capability:'+@capability_id;

-- A0 (DERIVED — converge-node-consumer-plan.sql:25-32; run only if absent). In this estate the provider row
-- and platform-capability link already exist (probe 27/28), so A0 is a verification, not a write:
SELECT p.provider_pk, pd.provider_definition_pk
FROM model.provider p JOIN model.provider_definition pd ON pd.provider_pk=p.provider_pk
WHERE p.provider_id=N'ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector';
-- If absent, declare the provider catalog row first:
-- EXEC model.put_semantic_definition 'PROVIDER',N'sidefx:providers',N'ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector',
--  N'{"capabilities":[{"capabilityId":"sda-generic-llm-connector-port.v1","conformanceRef":"languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs","implementationRef":"languages/typescript/runtimes/node/generic-llm-connector-provider.mjs","kind":"event-port","projectionTarget":"node","provider":"ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector","providesMechanics":["event-port-invocation","governed-model-invocation","external-credential-reference","model-execution-lineage"],"status":"ADMITTED"}],"catalogType":"sda-platform-capability-catalog.v1"}',
--  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;
-- INSERT model.provider(...); INSERT model.provider_definition(...);
-- INSERT model.provider_capability_implementation(provider_definition_pk,capability_version_pk,'PLATFORM',...)  -- link to 150544

-- A1 (EXISTING PROCEDURE — declare-scenario.sql:2-35): the port envelope carries the whole placement.
DECLARE @semantics nvarchar(max)=N'{"portId":"@port_id","platformCapabilityId":"sda-generic-llm-connector-port.v1",
 "configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json",
 "requestPath":"modelRequest","lineageMode":"retain-external-execution","credentialsMode":"external-reference-only",
 "resultPath":"modelEvidence"}}';
DECLARE @object bigint,@definition bigint,@digest binary(32);
EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;

-- A2 (DERIVED — bind_provider :1027-1028; installer :321-326): port identity + content-addressed version.
DECLARE @port bigint=(SELECT port_pk FROM model.port WHERE semantic_object_pk=@object);
IF @port IS NULL
BEGIN
 INSERT model.port(namespace_pk,port_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,@port_id,@object,'PORT' FROM model.semantic_object WHERE semantic_object_pk=@object;
 SET @port=SCOPE_IDENTITY();
END
DECLARE @port_version bigint=(SELECT port_version_pk FROM model.port_version WHERE semantic_object_definition_pk=@definition);
IF @port_version IS NULL
BEGIN
 INSERT model.port_version(port_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
  port_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@port,@object,@definition,@digest,'consumer-interface-authority.v1','PORT',@definition,N'');
 SET @port_version=SCOPE_IDENTITY();
END

-- A3a (EXISTING PROCEDURE, preferred when the capability has global contracts — declare-scenario.sql:68-251):
EXEC model.declare_scenario
  @capability_id=N'@capability_id',
  @scenario=N'{"scenarioId":"@scenario_id","name":"@name","inputId":"@input_id",
    "inputContract":"@input_contract.v1","eventId":"@event_id","eventAuthority":"@event_authority.v1",
    "outcomeId":"@outcome_id","outcomeContract":"@outcome_contract.v1","given":"@given","when":"@when","then":"@then",
    "terminal":true,"root":true,"variants":["@variant"]}',
  @operations=N'[{"operationId":"@scenario_id.0","kind":"invoke-port","portId":"@port_id"}]',
  @port_bindings=N'[{"portId":"@port_id","platformCapabilityId":"sda-generic-llm-connector-port.v1",
    "configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json",
    "requestPath":"modelRequest","lineageMode":"retain-external-execution","credentialsMode":"external-reference-only",
    "resultPath":"modelEvidence"}}]';
-- declare_scenario re-uses A1's digest (same semantics => same definition) and writes execution_operation +
-- operation_port_invocation at declare-scenario.sql:140-148, then re-points at :150-155.

-- A3b (DERIVED, when the capability's contracts are capability-scoped and declare_scenario cannot resolve them —
-- see add-equity-price-fallback-route.sql:103-106): append the operation and invoke the port on a re-minted authority.
DECLARE @authority_envelope nvarchar(max)=N'{"address":{"id":"@capability_id.v1","kind":"EXECUTION_AUTHORITY",
 "namespace":"'+@namespace+N'"},"format":"sidefx-semantic-definition.v1",
 "semantics":{"authority":{"id":"@capability_id.v1","operations":[
   {"operationId":"@scenario_id.0","kind":"invoke-port","portId":"@port_id"}],
   "owningScenarioId":"@scenario_id"}}}';
-- content-object + semantic_object_definition + estate_definition + execution_authority_version + execution_operation +
-- operation_port_invocation + UPDATE model.scenario_event SET execution_authority_version_pk=...  (verbatim pattern:
-- E:sql/migrations/declare-agent-relevance-filter.sql:299-338; port form E:sql/migrations/add-equity-price-fallback-route.sql:133-180)

-- A4 (DERIVED — declare-equity-provider-slot-requirements.sql:81-93; installer :431-443): provider-slot rows.
-- Only when the placement must be resolvable as a provider slot:
--   INSERT model.blueprint_node(...) VALUES(...,'provider-slot','PROVIDER',@ordinal,@port_definition,'PORT',...);
--   INSERT model.provider_slot(blueprint_version_pk,slot_id,owner_node_pk,...);
--   INSERT model.slot_port_requirement(provider_slot_pk,@port_version,0,N'event-port',...);
--   INSERT model.provider_slot_operation(provider_slot_pk,@execution_operation_pk,...);
-- plus slot_profile_requirement/provider_binding_scope/provider_port_implementation/provider_binding/
-- binding_port_implementation (same file :96-130) and the digest re-mint of model.blueprint_version.
```

### READ (validated; 0 rows today is the correct A state)

```sql
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
SELECT 'read_a' AS result_set,p.port_id,n.namespace_id,
 JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId') AS platform_capability_id,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.connectorAuthorityRef') AS connector_authority_ref,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.requestPath') AS request_path,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.lineageMode') AS lineage_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.credentialsMode') AS credentials_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultPath') AS result_path,
 (SELECT COUNT(*) FROM model.operation_port_invocation i
   JOIN model.port_version v ON v.port_version_pk=i.port_version_pk WHERE v.port_pk=p.port_pk) AS operation_links
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
WHERE JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId')=N'sda-generic-llm-connector-port.v1';
-- plus the slot reference READ (probe 29): READ read_slot returns has_port_requirement/has_operation/has_provider_binding=0
-- for blueprint obtain-governed-model-response-blueprint.v1, slot llm-connector.
```

### UPDATE

- (a) **Model switch** — in-place JSON update per the switch-credential precedent: A's model identity lives in the connector package's
  `provider-authority.json`, not in the estate, so an estate model switch means editing `connectorAuthorityRef`/`requestPath` (or the
  external file). Writer: re-`put_semantic_definition 'PORT'` + new `port_version` + relink (DERIVED `switch-credential-authorities-to-vault.sql:116-132`).
  A model-id switch *inside* A is **PROPOSED** (no estate writer; the connector is external).
- (b) **Credential rotation** — N/A in the estate: the connector reads process env / its own authority (SDA provider `:39-53`). No row, no writer.
- (c) **Endpoint digest change** — N/A in the estate: no `endpointAuthorities[]` for A. The connector owns transport.

### DELETE / RETIRE

```sql
-- A-R1 (DERIVED — declare-agent-relevance-filter.sql:299-338 inverse; add-equity-price-fallback-route.sql:133-180):
-- re-mint the authority without the A operation, then re-point the event.
-- A-R2 (DERIVED — compose-declared-projection-chain-bindings.sql:203419-203432 shape): clear the port's binding keys
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.connectorAuthorityRef',NULL);
--   EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@semantics,...;
--   INSERT model.port_version(...); UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
-- A-R3 (PROPOSED; nearest guard is free-contract-admission-ports.sql:65-72 PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT):
--   delete model.port / model.port_version only when no operation_port_invocation references any version.
-- A-R4 (DERIVED — refresh-os-credential-binding-digest.sql:69-71 AND scaffold_capability REPLACE :209-210):
--   DELETE ed FROM model.estate_definition ed WHERE ed.semantic_object_definition_pk=@superseded;  -- de-select
--   DELETE pv FROM model.port_version pv WHERE ...; DELETE p FROM model.port p WHERE ...;          -- only when unreferenced
```

### Classification / today-vs-needed (A)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE port+version+operation | A1-A3 EXISTING PROCEDURE (`put_semantic_definition`, `declare_scenario`), A2/A4 DERIVED, A0 verification | **migration-only** (no admitted kind invokes them; A is undeclared) |
| READ | SELECTs, validated | any SQL/read surface |
| UPDATE | DERIVED for path/config re-mint; PROPOSED for model-id switch | migration-only |
| RETIRE | DERIVED for operation removal/binding clear; PROPOSED for port delete guard | migration-only |
| Missing writer | A's model-id switch and port-delete guard | see top-3 |

---

## Mechanism B — `sda-governed-http-exchange-port.v1` (governed HTTP)

Runtime contract: the port's `$.semantics.configuration` carries `credentialInjectionRules[]` and
`endpointAuthorities[]` (`{endpointAuthorityDigest,urlPrefixes,methods,allowedRequestHeaders,allowedResponseHeaders}`);
the request/response payload shapes are declared in the route transformations, not in the port. Evidence: installer
`E:sql/migrations/declare-provider-binding-change-install.sql:294-298`; live `observe-governed-http-exchange-port`
(probe `29`, injection `gemini-x-goog-api-key.v1` header `x-goog-api-key`, endpoint digest
`sha256:57ab352b...c04`, prefix `https://generativelanguage.googleapis.com/`).

### CREATE (ordered) — admitted path

```sql
-- B0 (EXISTING PROCEDURE, ADMITTED property-binding): one document installs the whole route.
-- Document shape verified against E:sql/migrations/install-finance15-equity-fallback.sql:43-82 (live installed call).
EXEC model.install_provider_binding_change @document = N'{
 "contractId":"provider-binding-change.v1",
 "providerId":"@provider_id","capabilityId":"@capability_id",
 "outcomeContractId":"@outcome_contract.v1","bindingId":"@binding_id",
 "route":{"routeId":"@route_id","resolvedDisposition":"@RESOLVED_DISPOSITION"},
 "endpoint":{"host":"@host","method":"@METHOD","pathPrefix":"@/path?",
   "requestTemplate":"https://@host/@path?k={value}",
   "safeHeaders":{"@safe-header":"@value"},
   "allowedResponseHeaders":["content-type"],
   "timeoutMilliseconds":15000,"maxResponseBytes":262144},
 "credential":{"referenceName":"@VAULT_REFERENCE","injectionRuleId":"@rule.v1",
   "headerName":"@Header-Name","source":"vault","storeLocator":"%LOCALAPPDATA%\\sfx\\vault",
   "lifetimeMilliseconds":15000},
 "effectScope":"ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
 "nativeShape":"@native.shape",
 "mapping":{"@canonicalField":"@native.shape.@nativeField","@canonicalField2":"request:payload.@field"},
 "observedSample":{...},
 "preflight":{"input":{"contractId":"@input_contract.v1","payload":{...}}},
 "verify":{"capabilityId":"@capability_id","input":{...}}
}';
-- Installer write set when not already_installed (all EXISTING PROCEDURE internals):
--   provider upsert via model.add_provider                       :107-109
--   route transformations + normalize_transformation_expression  :144-279
--   route ports: D build, credential-reference, D exchange-request, B observe, D select  :281-329
--     D port config  {"transformationAuthorityRef":"semantic-transformation.authority.json","transformationId":"..."} :302-306
--     credential port config {"credentialAuthorities":[{...injectionRule...}]}          :285-289
--     B port config  {"credentialInjectionRules":[...],"endpointAuthorities":[...]}     :294-298
--   authority version + operations + operation_port_invocation    :331-380
--   scenario_event re-point                                       :382-383
--   provider-slot blueprint re-declare (nodes/slots/requirements/bindings) :385-481
-- Result: provider_change_installed                               :484
```

```sql
-- B1 (DERIVED, migration-only alternative — add-equity-price-fallback-route.sql:65-180, kept for
-- capabilities whose contracts are capability-scoped and for route data the admitted shape does not carry):
-- 1. declare the route transformations (put_semantic_definition 'TRANSFORMATION' + model.transformation +
--    model.transformation_version + normalize_transformation_expression)  (:65-98)
-- 2. declare every port, including the B port:
--    @binding = {"portId":"@port_id","platformCapabilityId":"sda-governed-http-exchange-port.v1",
--                "configuration":{"credentialInjectionRules":[...],"endpointAuthorities":[...]}};
--    EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@binding,...;  (:100-131)
--    INSERT model.port / model.port_version when new.                                (:114-127)
-- 3. mint the authority: execution_authority_version + execution_operation + operation_port_invocation;
--    UPDATE model.scenario_event SET execution_authority_version_pk=@authority_version.        (:133-180)
-- 4. provider-slot rows: B2 below.

-- B2 (DERIVED — declare-equity-provider-slot-requirements.sql:39-133; same block as installer :422-481):
--    blueprint + blueprint_version + blueprint_node('provider-slot') + provider_slot +
--    slot_port_requirement(role 'event-port') + provider_slot_operation + slot_profile_requirement +
--    provider_binding_scope + provider_port_implementation + provider_binding + binding_port_implementation.

-- B3 credential/endpoint rows: THERE ARE NONE. credentialAuthorities[] and endpointAuthorities[] are JSON keys
-- inside the port definition (or the credential-reference port's definition); verified by table list (probe 01)
-- and by the rotation migration reading/writing them with JSON_VALUE/JSON_MODIFY only.
```

### READ (validated, live rows)

```sql
SELECT 'read_b' AS result_set,p.port_id,n.namespace_id,pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.credentialInjectionRules[0].id') AS injection_rule_id,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.credentialInjectionRules[0].headerName') AS injection_header,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.endpointAuthorities[0].endpointAuthorityDigest') AS endpoint_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.endpointAuthorities[0].urlPrefixes[0]') AS url_prefix,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest,
 (SELECT COUNT(*) FROM model.operation_port_invocation i WHERE i.port_version_pk=pv.port_version_pk) AS operation_links
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
WHERE JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId')=N'sda-governed-http-exchange-port.v1'
  AND p.port_id=N'observe-governed-http-exchange-port';
-- Validated: 1 row, injection gemini-x-goog-api-key.v1 / x-goog-api-key, digest 57ab352b...c04,
-- prefix https://generativelanguage.googleapis.com/, operation_links=1 (capability observe-governed-http-exchange).
-- Credential reference rows for the effect scope are on the credential port, e.g. live:
--   bind-speech-provider-credential-port @$.semantics.configuration.credentialAuthorities (probe 21; version 2290)
```

### UPDATE

```sql
-- U-B1 credential rotation (reference/source/rule) — DERIVED (switch-credential-authorities-to-vault.sql:93-132):
-- read @semantics = $.semantics of the selected credential-reference port definition;
-- for each authority whose referenceName = @reference_name:
--   SET @authorities=JSON_MODIFY(@authorities,N'$['+@i+N'].referenceName',@new_reference);
--   SET @authorities=JSON_MODIFY(@authorities,N'$['+@i+N'].source',N'vault');
--   SET @authorities=JSON_MODIFY(@authorities,N'$['+@i+N'].storeLocator',N'%LOCALAPPDATA%\sfx\vault');
--   -- injection rule change also edits .injectionRule.id / .injectionRule.headerName
-- SET @semantics=JSON_MODIFY(@semantics,'$.configuration.credentialAuthorities',JSON_QUERY(@authorities));
-- EXEC model.put_semantic_definition 'PORT',@ns,@port,@semantics,...;
-- INSERT model.port_version(...); UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
-- In-place JSON update of a selected definition row: NOT POSSIBLE (definitions are append-only; selection is newest/membership).
-- The only in-place path is deleting the superseding estate_definition link (DERIVED refresh-os-...:69-71).

-- U-B2 endpoint digest change — PROPOSED (no single writer; three JSON sites):
--   (1) B port $.semantics.configuration.endpointAuthorities[0].endpointAuthorityDigest (+ urlPrefixes when host/path moves)
--   (2) credential port $.semantics.configuration.credentialAuthorities[*].endpointAuthorityDigests[*]
--   (3) authority transformation provider list: the model lane's provider entries live inside
--       resolve-model-alias-embodiment.v1 (endpointAuthorityDigest per provider) — E:sql/migrations/order-model-protocol-transformation-bindings.sql:26-31
--   Each site is a port/transformation re-mint + version + relink (DERIVED switch-credential-...:116-132; order-model-...:26-31).

-- U-B3 route revision (new host/method/path/template/credential on an installed route) — PROPOSED.
-- Today the same routeId returns already_installed and writes nothing
-- (declare-provider-binding-change-install.sql:137-142). Workaround: install a new bindingId/routeId
-- (append-only fallback chain, add-equity-price-fallback-route.sql:3-11).
```

### DELETE / RETIRE

```sql
-- B-R1 remove the operation link (DERIVED — declare-agent-relevance-filter.sql:299-338 / add-equity-price-fallback-route.sql:133-180):
--   re-mint the authority without the B port's operations; UPDATE model.scenario_event.
-- B-R2 free the port's providerId/estateProvider keys and delete an unreferenced provider
--   (DERIVED — delete-obsolete-estate-provider-ports.sql:41-86):
--   SET @sem=JSON_MODIFY(@sem,'$.configuration.providerId',NULL);
--   SET @sem=JSON_MODIFY(@sem,'$.configuration.estateProvider',NULL);
--   ... put/version/relink ...
--   DECLARE @referencing int=(SELECT COUNT_BIG(*) FROM analysis.v_selected_semantic_definition d
--    WHERE d.estate_model_pk=@estate AND d.object_kind='PORT'
--     AND EXISTS (SELECT 1 FROM @ids i WHERE d.definition_json LIKE N'%'+(i.provider_id COLLATE Latin1_General_100_BIN2_UTF8)+N'%'));
--   IF @referencing>0 THROW 51000,'PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT',1;   -- the one real reference guard
--   DELETE pd FROM model.provider_definition pd JOIN model.provider p ON p.provider_pk=pd.provider_pk WHERE ...;
--   DELETE p FROM model.provider p WHERE ...;
-- B-R3 remove the route from the authority and (only when unreferenced) the port/slot rows —
--   PROPOSED for the slot-delete order; nearest deletion of an unreferenced port chain is scaffold_capability
--   REPLACE (E:sql/schema/authoring-procedures.sql:195-222, deletes operation_port_invocation, execution_operation,
--   execution_authority_version, port_version, port). No dedicated port guard exists (`remove_mechanic` analog absent).
```

### Classification / today-vs-needed (B)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE | EXISTING PROCEDURE (`install_provider_binding_change`) — one admitted document | **admitted today** for a new route on an existing capability (`provider-binding`); B1/B2 DERIVED migration-only alternative |
| READ | SELECTs, validated | any SQL |
| UPDATE credential source/rule | DERIVED migration-only | migration-only |
| UPDATE endpoint digest / route revision | PROPOSED | migration-only (three-site digest edit or a new route id) |
| RETIRE | DERIVED for authority/operation removal and provider delete; PROPOSED for slot rows and port guard | migration-only |

---

## Mechanism C — `sda-projected-capability-invocation-port.v2` (projected model child)

Runtime contract (verified live and SDA): required `bindingDigest`, `capabilityAuthorityDigest`, `requestPath`,
`lineageMode` (must be `retain-nested-execution`); `resultPath` required unless `resultMode:"replace-carrier"`;
either `declaredApplication{bindingDocument,executionPlanDocument,fixturesDocument,mechanicalSterilityDocument,nestedApplications}`
or legacy `bindingRef` (+`bindingBase`); optional `invocationCondition{path,equals,whenFalse:"preserve-carrier"}`.
Evidence: `SDA:languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:54-108`; live
`obtain-governed-model-response-port` (probe `29`). **Credential authorities are not a key of the C port**; in the live
model lane they ride the nested child application documents (and, for other capabilities, a separate
`sda-external-credential-reference-binding-port.v1` port, e.g. `bind-speech-provider-credential-port`).

### CREATE (ordered)

```sql
-- C0 (DERIVED — compose-declared-projection-chain-bindings.sql:203254-203259): the nested application documents.
-- Each document is authored as text, digest-pinned, and embedded as JSON strings:
-- @app_observe_http = '{"bindingDocument":"'+STRING_ESCAPE(@binding_document,'json')+'",
--   "executionPlanDocument":"'+STRING_ESCAPE(@plan_document,'json')+'",
--   "fixturesDocument":"'+STRING_ESCAPE(@fixtures_document,'json')+'",
--   "mechanicalSterilityDocument":"'+STRING_ESCAPE(@sterility_document,'json')+'"}'
-- @app_child = @app_observe_http + ',"nestedApplications":{...}'   (recursion for the credential child)

-- C1 (EXISTING PROCEDURE — put_semantic_definition) + C2 (DERIVED — chain :203307-203317):
DECLARE @semantics nvarchar(max)=N'{"portId":"@port_id","platformCapabilityId":"sda-projected-capability-invocation-port.v2",
 "configuration":{"bindingDigest":"sha256:@binding_digest","capabilityAuthorityDigest":"sha256:@authority_digest",
 "lineageMode":"retain-nested-execution","requestPath":"@request_path","resultMode":"bind-outcome",
 "resultPath":"@result_path","declaredApplication":@app_child}}';
EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
INSERT model.port(namespace_pk,port_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,@port_id,@object,'PORT' FROM model.semantic_object WHERE semantic_object_pk=@object;   -- when new
INSERT model.port_version(port_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
 port_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@port,@object,@definition,@digest,'consumer-interface-authority.v1','PORT',@definition,N'');       -- when new

-- C3a operation link as a port operation (EXISTING PROCEDURE — declare_scenario.sql:68-251, @operations/@port_bindings)
--   or DERIVED authority re-mint + operation_port_invocation (chain :203318).
-- C3b operation link as a child capability (DERIVED — declare-agent-relevance-filter.sql:334-338):
--   INSERT model.operation_scenario_invocation(execution_operation_pk,target_scenario_version_pk,
--     operation_kind,_owner_definition_pk,_canonical_pointer)
--   SELECT eo.execution_operation_pk,@model_target,'invoke-scenario',@authSod,eo._canonical_pointer
--   FROM model.execution_operation eo JOIN OPENJSON(@operations) o ON CONVERT(int,o.[key])=eo.ordinal
--   WHERE eo.execution_authority_version_pk=@eaVer AND JSON_VALUE(o.value,'$.kind')='invoke-scenario';

-- C4 (DERIVED — declare-equity-provider-slot-requirements.sql:81-130; installer :431-481): provider-slot rows as in A4.
-- C5 reshape a legacy bindingRef placement into a declared application (DERIVED — chain :203304-203307):
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.declaredApplication',JSON_QUERY(@application));
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingRef',NULL);
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingBase',NULL);
--   ... put/version/relink ...
```

### READ (validated, live rows)

```sql
SELECT 'read_c' AS result_set,p.port_id,n.namespace_id,pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.bindingDigest') AS binding_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.capabilityAuthorityDigest') AS capability_authority_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.requestPath') AS request_path,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.lineageMode') AS lineage_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultMode') AS result_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultPath') AS result_path,
 CASE WHEN JSON_QUERY(d.definition_json,'$.semantics.configuration.declaredApplication') IS NULL THEN 0 ELSE 1 END AS declared_application,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.bindingRef') AS legacy_binding_ref,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
WHERE p.port_id=N'obtain-governed-model-response-port';
-- Validated: version 2836, bindingDigest 8c8e99a9..., authorityDigest 752b661c..., requestPath
-- currentInvocationRequest, lineage retain-nested-execution, resultMode bind-outcome, resultPath
-- primaryModelEvidence, declared_application=1.
-- Operation link + admission state (validated, probe 29, 12 rows): capability obtain-governed-model-response,
-- scenario obtain-governed-provider-testimony, authority version 461, all authority_reference_state=RESOLVED,
-- authority_is_selected=1 (ordinals 0-11; the C ports at 2/3/5/8 are bind-gemini-os-credential-port,
-- bind-openai-os-credential-port, obtain-governed-model-response-port, obtain-fallback-model-response-port).
-- invoke-scenario link into the child capability (validated): request-capability-from-objective / decide-agent-route
-- ordinals 1-2 -> target obtain-governed-model-response (version 446).
```

### UPDATE

- (a) **Model switch** — the live model ids are data inside `resolve-model-alias-embodiment.v1` (conveyor providers
  `gemini-2.5-pro`/`gemini-2.5-flash`, `gpt-4.1-mini`) and `construct-projected-model-invocation.v1`. Switch =
  re-declare the transformation (**DERIVED** `order-model-protocol-transformation-bindings.sql:25-31`), then refresh the C
  child's `bindingDigest`/`capabilityAuthorityDigest` if the projected plan changed
  (**DERIVED** `refresh-model-invocation-composition-digest.sql:43-63`, same pattern `refresh-conveyor-composition-digest.sql`),
  then re-mint the C port_version and relink (`:52-63` / `switch-credential-...:116-132`).
  There is no writer that switches a model id from a declared procedure: `switch-scenario-author-model-after-declared-failure`
  exists only as a scenario name in evidence/docs, not as a writer (`E:docs/research/scenario-experiences/scenario-inventory.md`);
  the switch is a transformation edit. **PROPOSED** as a single operation.
- (b) **Credential rotation** — for a C port whose credential authority is a *separate* credential-reference port, rotation is the
  B/credential DERIVED pattern (`switch-credential-authorities-to-vault.sql:93-132`). For the model lane's nested child, the
  credential authority is inside the nested documents: rotation edits the nested document JSON and re-mints the child
  `bindingDigest` + the C port. **DERIVED for the separate-port form; PROPOSED for the nested-document form.**
- (c) **Endpoint digest change** — the nested `observe-governed-http-exchange` child carries the B port's endpoint digest;
  changing it re-mints that B child application and the C port's `bindingDigest`. **PROPOSED** (three-site problem, §B-U2).

### DELETE / RETIRE (validated live)

```sql
-- C-R1 fail-closed retire (DERIVED — compose-declared-projection-chain-bindings.sql:203419-203432):
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingRef',NULL);
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingBase',NULL);
--   EXEC model.put_semantic_definition 'PORT',@namespace,@declared,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
--   INSERT model.port_version(...) when new;
--   UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
-- Runtime then throws PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING / fails closed (provider :57-61).
-- Live proof: obtain-scenario-meaning-testimony and obtain-scenario-solution-testimony are version
-- 2842/2843 with bindingRef NULL and no declaredApplication (validated, probe 26).
-- C-R2 remove the operation link: C3a/C3b inverse (DERIVED); invoke-scenario targets are detached/relinked by
--   the FK drop/drop-restore in scaffold_capability REPLACE (authoring-procedures.sql:181-200).
-- C-R3 delete the placement row: as A-R3/A-R4 (PROPOSED guard + DERIVED delete order).
```

### Classification / today-vs-needed (C)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE | C1 EXISTING PROCEDURE, C0/C2/C3/C4/C5 DERIVED | **migration-only**; `scenario-registration` can name an existing C port but cannot create/revise it |
| READ | SELECTs, validated | any SQL; `model.inspect_capability` also returns port configuration |
| UPDATE model | DERIVED (transformation re-put + digest refresh + port re-mint) | migration-only; admitted kind absent |
| UPDATE credential/endpoint | DERIVED (separate credential port) / PROPOSED (nested docs) | migration-only |
| RETIRE | C-R1 DERIVED (fail closed, no receipt); C-R2 DERIVED; C-R3 PROPOSED | migration-only; no receipt |

---

## Mechanism D — `sda-authority-transformation-port.v1` (pure transformation)

Runtime contract: `$.semantics.configuration.transformationAuthorityRef` names the assembled
`semantic-transformation.authority.json` and `transformationId` names an `id` inside it; the assembly
(`E:sql/schema/assemble-execution-declarations.sql:122-130`) emits `$.transformations[]` from every declared
`model.transformation` reachable from the capability, and `analysis.v_capability_graph_source:62-65,86` carries
`semanticTransformations` to the compiler. The port's own `platformCapabilityId` is
`sda-authority-transformation-port.v1`; registry provider `semantic-transformation-evaluator.mjs`, invocation
`transformation` (`SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`).
The `providerId` variant used by graph-read ports is a different form (`E:sql/migrations/declare-run-declared-graph-capability.sql:27`).

### CREATE (ordered)

```sql
-- D1 (EXISTING PROCEDURES + DERIVED — order-model-protocol-transformation-bindings.sql:25-31;
--     installer :246-279; declare-two-child-routing-proof.sql:140-157):
DECLARE @semantics nvarchar(max)=N'{"id":"@transformation_id","expression":@expression_ast}';
EXEC model.put_semantic_definition 'TRANSFORMATION',@namespace,@transformation_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;
DECLARE @transformation bigint=(SELECT transformation_pk FROM model.transformation WHERE semantic_object_pk=@object);
IF @transformation IS NULL
BEGIN
 INSERT model.transformation(namespace_pk,transformation_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,@transformation_id,@object,'TRANSFORMATION' FROM model.semantic_object WHERE semantic_object_pk=@object;
 SET @transformation=SCOPE_IDENTITY();
END
DECLARE @version bigint=(SELECT transformation_version_pk FROM model.transformation_version
 WHERE semantic_object_definition_pk=@definition);
IF @version IS NULL
BEGIN
 INSERT model.transformation_version(transformation_pk,semantic_object_pk,semantic_object_definition_pk,
  definition_digest,expression_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@transformation,@object,@definition,@digest,'json-expression-tree.v1','TRANSFORMATION',@definition,N'');
 SET @version=SCOPE_IDENTITY();
 EXEC model.normalize_transformation_expression @version;           -- EXISTING PROCEDURE :1046-1110
END

-- D2 (DERIVED — installer :300-306 / bind-credential...:175-186): the port envelope + version.
DECLARE @port_binding nvarchar(max)=N'{"portId":"@port_id","platformCapabilityId":"sda-authority-transformation-port.v1",
 "configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json",
 "transformationId":"@transformation_id"}}';
EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@port_binding,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
-- INSERT model.port / model.port_version when new (same block as A2).

-- D3 (EXISTING PROCEDURE or DERIVED): operation link via declare_scenario @operations/@port_bindings
-- (declare-scenario.sql:140-155) or authority re-mint + operation_port_invocation
-- (declare-agent-relevance-filter.sql:299-338; add-equity-price-fallback-route.sql:133-180).

-- D4 optional attachment route (EXISTING PROCEDURE — model.add_mechanic :1121-1215): attach the
-- transformation expression field and rebuild the tree; model.remove_mechanic (:1224-1305) removes it.
```

### READ (validated; corrected join)

```sql
-- NOTE: transformation and port namespaces differ by namespace_kind. Join on namespace_id (probes 31/32).
SELECT 'read_d' AS result_set,p.port_id,n.namespace_id,pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.transformationAuthorityRef') AS transformation_authority_ref,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.transformationId') AS transformation_id,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest,
 tv.transformation_version_pk AS resolved_transformation_version,
 'sha256:'+LOWER(CONVERT(varchar(64),tv.definition_digest,2)) AS transformation_digest,
 CASE WHEN tv.transformation_version_pk=(SELECT MAX(v2.transformation_version_pk)
   FROM model.transformation_version v2 WHERE v2.transformation_pk=t.transformation_pk) THEN 1 ELSE 0 END AS transformation_is_selected
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
LEFT JOIN model.identity_namespace tn
  ON tn.namespace_id=n.namespace_id AND tn.namespace_kind='TRANSFORMATION'
LEFT JOIN model.transformation t ON t.namespace_pk=tn.namespace_pk
 AND t.transformation_id=JSON_VALUE(d.definition_json,'$.semantics.configuration.transformationId')
LEFT JOIN model.transformation_version tv ON tv.transformation_pk=t.transformation_pk
WHERE p.port_id IN (N'build-agent-model-request-port',N'model-invoker-port');
-- Validated: build-agent-model-request-port -> transformation build-agent-model-request (version 1573,
-- digest 8dd922b7..., selected); model-invoker-port -> transform-conveyor-evidence (version 62, selected).
```

### UPDATE

- (a) **Model switch** — not a D-port property. When the model switch is expressed as a D transformation (the live lane:
  `resolve-model-alias-embodiment.v1`), the writer is D1 with the new expression — **DERIVED**
  (`order-model-protocol-transformation-bindings.sql:25-31`), no new port version needed because the port only names the
  transformation id. No precedent in-place updates `$.semantics.configuration.transformationId`; a config change is the
  D2 re-mint + relink (**DERIVED**).
- (b) **Credential rotation** — N/A for pure D ports (`transformationAuthorityRef`/`transformationId` only). If the placement
  needs credentials it is not a D placement (use A/B/C).
- (c) **Endpoint digest change** — N/A for pure D; endpoint digests inside a *model-provider conveyor* transformation are
  expression data, so the change is D1 (transformation re-put).

### DELETE / RETIRE

```sql
-- D-R1 remove the operation link: D3 inverse (DERIVED re-mint without the operation).
-- D-R2 remove a mechanic attachment while keeping the transformation (EXISTING PROCEDURE):
EXEC model.remove_mechanic @capability_id=N'@capability_id',@output_field=N'@output_field';
--   It deletes the superseding attachment definitions only when they carry no source lineage
--   (authoring-procedures.sql:1259-1265) and rebuilds the tree (:1299).
-- D-R3 retire the port: clear configuration.transformationId? There is no binding key to clear; the real
--   retire is operation removal (D-R1) plus, when unreferenced, the port delete order of A-R3/A-R4 (PROPOSED guard).
```

### Classification / today-vs-needed (D)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE transformation/port/operation | D1 EXISTING PROCEDURES + D2/D3 DERIVED | migration-only for a standalone placement; **provider-binding creates D route ports inside a B route** (admitted) |
| READ | SELECTs, validated (namespace_id join required) | any SQL |
| UPDATE model/expression | DERIVED (D1 re-put + normalize) | migration-only |
| RETIRE attachment | EXISTING PROCEDURE (`remove_mechanic`) | migration-only (no admitted kind); port retire DERIVED/PROPOSED |

---

## 1. Which CRUD runs today through an admitted change kind

| Operation | Admitted today | Route |
| --- | --- | --- |
| CREATE B route (+ its D ports, credential port, slots) on an **existing** capability | **yes** | `provider-binding` -> `model.install_provider_binding_change` |
| CREATE a new scenario referencing an **existing** port | **yes, pinned** | `scenario-registration` -> `model.install_scenario_change` (refuses revision; pinned capability/contracts) |
| CREATE A port | no | migration (`put_semantic_definition` + `port_version` + operation link) |
| CREATE C port | no | migration (chain pattern) |
| CREATE standalone D port | no | migration |
| CREATE provider catalog row | no (but A's provider already exists) | migration (provider installer route does it as a side effect) |
| READ placement/config/link/authorities | n/a | SQL, `model.inspect_capability`, declared `provider list/reveal` |
| UPDATE model id (live lane) | no | migration: transformation re-put + digest/port re-mint |
| UPDATE credential reference/rule/source | no | migration (`switch-credential-authorities-to-vault.sql` shape) |
| UPDATE endpoint digest (3 sites) | no | migration, no single writer |
| UPDATE an installed route (same `routeId`) | no (swallowed as `already_installed`) | install a new route id (append-only) |
| RETIRE operation link / binding (fail closed) | no | migration (authority re-mint or `bindingRef:null` re-mint) |
| DELETE provider | no | migration with `PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT` |
| DELETE port/version/slot | no | migration; no port-specific guard exists |

## 2. Top 3 missing SQL writers (minimal new surface)

1. **`model.install_model_placement_change(@document)`** — one admitted installer for `model-placement.v1` that creates A, C, and
   standalone D placements and their operation link: port envelope + `port_version` + `operation_port_invocation`/`operation_scenario_invocation`
   + optional slot rows, with provider/capability resolution and digest pinning. Generalizes `declare_scenario` (procedural) and
   `install_provider_binding_change` (admitted) into one revision-aware installer; new change kind `model-placement` (or
   `placement-binding`) with an observation read that verifies `platformCapabilityId` in {A,B,C,D}, configuration keys against the
   mechanism's runtime contract, and no secret-shaped material.
2. **`model.replace_port_configuration(@namespace,@port,@configuration_json)`** — re-mint the selected port definition, insert the
   `port_version`, re-point every `operation_port_invocation`, and assert the replacement is intentional (revision semantics). Covers
   model switch, credential rotation, endpoint digest change, and the `provider-binding` same-route revision gap. Nearest precedents:
   `switch-credential-authorities-to-vault.sql:93-132`, `refresh-model-invocation-composition-digest.sql:43-63`, `bind_provider:1008-1032`.
3. **`model.retire_model_placement(@namespace,@port,@disposition)`** — clear binding keys/invoke lifecycle for A/C/D, remove the
   operation link, detach membership with `DELETE model.estate_definition` (`refresh-os-credential-binding-digest.sql:69-71`),
   optionally delete slot/binding rows and the port when unreferenced, gated by a port-level guard (analog of
   `PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT`, `free-contract-admission-ports.sql:65-72`) and a receipt (the admitted installers
   write AUTHORITY receipts; retirement today has none).

## 3. Validation log (all ROLLBACK; no COMMIT executed)

| Probe | Result |
| --- | --- |
| `20-placement-probe.sql` | live DB `sidefx`, estate 34; mechanism port counts by `platformCapabilityId` |
| `21/22/23/24` | live A/B/C/D rows and links; B ports 9; C 70; A 0; invoke-scenario links to `obtain-governed-model-response` |
| `25/26` | A slot empty (no port requirement/operation/binding); retired C siblings fail closed; `v_selected_semantic_definition` columns |
| `27/28` | A platform capability 100391/150544 and provider 28 already declared and linked |
| `29-final-read-validation.sql` | all four READ SELECTs execute; B row (digest 57ab352b...), C row (2836, declared app), C links (12, authority 461 RESOLVED selected), D target links, A slot state |
| `30/31/32` | transformation homes; **namespace_pk join fails across `namespace_kind`; namespace_id join is required** |

## 4. Source index

- Writers/procedures: `E:sql/schema/declare-scenario.sql:2,37,68,253`; `E:sql/schema/install-scenario-change.sql:4-67`;
  `E:sql/schema/authoring-procedures.sql:33,505,593,812,893,958,1046,1121,1224,1314,1438,1581,1722`;
  `E:sql/schema/assemble-execution-declarations.sql:122-161`; `E:sql/migrations/declare-json-authoring-surface.sql:81-223`.
- A: `SDA:.../generic-llm-connector-provider.mjs:39-100`; `SDA:.../generic-llm-connector-port.conformance.test.mjs:10-23`;
  `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`;
  `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`;
  `E:sql/migrations/converge-node-consumer-plan.sql:25-47`.
- B: `E:sql/migrations/declare-provider-binding-change-install.sql:40-487`; `E:sql/migrations/install-finance15-equity-fallback.sql:43-146`;
  `E:sql/migrations/add-equity-price-fallback-route.sql:57-209`; `E:sql/migrations/switch-credential-authorities-to-vault.sql:52-168`.
- C: `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203254-203439`;
  `E:sql/migrations/refresh-model-invocation-composition-digest.sql:21-70`; `E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:89-187`;
  `SDA:.../projected-capability-invocation-provider.mjs:54-108`.
- D: `E:sql/migrations/order-model-protocol-transformation-bindings.sql:17-45`;
  `E:sql/migrations/declare-provider-binding-change-install.sql:246-329`; `E:sql/migrations/declare-two-child-routing-proof.sql:140-157`.
- Slots: `E:sql/migrations/declare-equity-provider-slot-requirements.sql:39-133`.
- Retire/guards: `E:sql/migrations/free-contract-admission-ports.sql:46-72`; `E:sql/migrations/delete-obsolete-estate-provider-ports.sql:41-86`;
  `E:sql/migrations/delete-orphaned-estate-read-providers.sql:29-50`; `E:sql/migrations/refresh-os-credential-binding-digest.sql:39-84`.
- Admission: `E:sql/migrations/declare-change-family-admission.sql:9-99`; `E:sql/schema/install-scenario-change.sql:18-28`;
  `E:sql/README.md:33-63`.
- Prior synthesis: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/{altitude-model-crud,analysis}.md`; this folder's
  `altitude-inspect-sql.md`, `altitude-write-sql.md`.
