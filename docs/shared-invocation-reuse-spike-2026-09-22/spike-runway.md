# Shared-invocation reuse spike: runway for the executor lane

One altitude calls the ONE shared `obtain-governed-model-response` scenario via
`invoke-scenario` (the agent-lane pattern) instead of its copied live-model port.
ROLLBACK only. Captures belong in `%TEMP%`; nothing here is committed.

## Recommendation

**Primary: builder transformation + operation relink to `invoke-scenario`.**
The spike mints a new authority version on the root altitude scenario with three
operations — `spike.build` (invoke-port, shapes the governed request),
`invoke-scenario obtain-governed-model-response` (the ONE shared lane),
`spike.shape` (invoke-port, shapes the altitude outcome from the model
evidence). This tests exactly the question asked: can an altitude call the
shared scenario. Precedent: the agent decision chain
`build-agent-model-request → invoke obtain-governed-model-response → resolve →
decide` (E:sql/migrations/declare-agent-capability.sql:326-331,341), installed
and live since 2026-09-17 (E:sql/migrations/declare-agent-capability.sql:433-435).

**Fallback: builder op + retained live-model port with shaped request.** If the
`invoke-scenario` relink fails to compile or execute, keep the two new spike
ports but re-point the third operation at the altitude's existing
`<scenario>-live-model-port` (requestPath `.`, compact-request pattern already
installed per E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:11-16).
That isolates builder correctness from shared-invocation mechanics. The fallback
proves nothing about reuse; it only localizes a failure.

**Why the root altitude scenario** (`authoring-altitude-model-stubs`, altitude 1):
it is the capability root, hence the only altitude scenario directly invocable
via `invoke-from-transaction` / `sfx capability invoke`, which invoke the
capability (root scenario) — see §3. Its faces: input
`authoring-altitude-model-stubs-request.v1`, outcome
`altitude-11-alignment-evaluation-output.v1`
(E:sql/migrations/declare-authoring-altitude-model-stubs.sql:187-188; faces
preserved by both repoints per
E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:15-17 and
E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:90-124).
Leaves 2..11 are cut over after the spike passes; each keeps its own outcome
contract, so their shapes are honest while the root's spike shape carries the
spike marker (see §1, `shapeSource`).

## Step 0 — baseline measurement (DERIVED SELECT; read-only)

Run `inspection.sql` from this folder (companion file) before the spike and keep
the capture. It records graph bytes + digests (altitude, shared, three
baselines), per-port configuration bytes, operation links, the contract chain,
shared faces, port-version counts, the closure, graph counts, and
credential-reference spread.

```powershell
node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\run-migration.mjs ..\scenario-driven-architecture\docs\shared-invocation-reuse-spike-2026-09-22\inspection.sql > %TEMP%\spike-inspection-before.txt
```

(Run from `C:\lab\repos\sfx-embody`.)

## Step 1 — ROLLBACK spike SQL for ONE altitude (full statement)

Save the block below as `%TEMP%\spike-shared-altitude-invocation.sql` and run it
per §3. The executor must not invent anything: faces are discovered from the
selected rows (repoint discovery pattern), transformations follow the agent
builder shape member-for-member, and the authority mint follows the agent/stub
composed-authority pattern.

Per-block classification:

| Block | Class |
| --- | --- |
| guards + applock | DERIVED DML (copied guard from E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:31-36) |
| 0 baseline + root-face discovery | DERIVED SELECT (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:85-175) |
| 1 builder + shaper transformations | EXISTING PROCEDURE (`model.put_semantic_definition`, `model.normalize_transformation_expression`) + DERIVED expression text (PROPOSED expressions, agent-shaped) |
| 2 spike-port carrier declaration | EXISTING PROCEDURE (`model.declare_scenario`) |
| 3 three-operation authority mint | DERIVED DML (E:sql/migrations/declare-agent-capability.sql:344-397; E:sql/migrations/declare-authoring-altitude-model-stubs.sql:250-307) |
| 4 proofs + after-measurements | DERIVED SELECT |

`model.declare_scenario` cannot declare the `invoke-scenario` operation itself:
it throws `SCENARIO_OPERATION_BINDING_NOT_DECLARED` for any non-`invoke-port` op
(E:sql/schema/declare-scenario.sql:146-148). Hence block 2 declares the two
spike ports with a two-port carrier, and block 3 mints the three-operation
authority (build, invoke-scenario, shape) directly — exactly how the agent lane
added its `invoke-scenario` operations after declaring port-only scenarios.

```sql
-- spike-shared-altitude-invocation.sql
--
-- ROLLBACK spike: the root altitude scenario (altitude 1) calls the ONE shared
-- obtain-governed-model-response scenario via invoke-scenario instead of its
-- copied live-model port. New authority version, three operations:
--   0  spike.build   invoke-port     build-altitude-spike-model-request
--   1  (invoke)      invoke-scenario obtain-governed-model-response
--   2  spike.shape   invoke-port     shape-altitude-spike-evidence
-- History stays: prior authority versions, port versions and definitions are
-- never deleted; the transaction rolls back in any case.
SET NOCOUNT ON;
SET XACT_ABORT ON;
BEGIN TRANSACTION;
DECLARE @lock int;
EXEC @lock=sys.sp_getapplock @Resource=N'sidefx:model-write',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=300000;
IF @lock<0 THROW 51000,N'SPIKE_LOCK_FAILED',1;
IF EXISTS(SELECT 1 FROM sys.triggers t JOIN sys.tables p ON p.object_id=t.parent_id JOIN sys.schemas s ON s.schema_id=p.schema_id
  WHERE s.name IN (N'model',N'source')) THROW 51000,N'GUARD_INVENTORY_CHANGED_REDECLARE_EXPLICIT_SET',1;
GO
-- ============================== 0. BASELINE + ROOT DISCOVERY ==============================
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @capability_id nvarchar(400)=N'authoring-altitude-model-stubs';
DECLARE @namespace nvarchar(400)=N'sidefx:capability:'+@capability_id;
DECLARE @scenario_id nvarchar(400)=N'authoring-altitude-model-stubs';
DECLARE @authority_id nvarchar(400)=N'authoring-altitude-model-stubs.v1';
DECLARE @build_port nvarchar(400)=N'authoring-altitude-model-stubs-spike-build-port';
DECLARE @shape_port nvarchar(400)=N'authoring-altitude-model-stubs-spike-shape-port';
DECLARE @build_transformation nvarchar(400)=N'build-altitude-spike-model-request';
DECLARE @shape_transformation nvarchar(400)=N'shape-altitude-spike-evidence';
DECLARE @shared_capability nvarchar(400)=N'obtain-governed-model-response';
DECLARE @shared_scenario nvarchar(400)=N'obtain-governed-model-response';
DECLARE @bytes_before TABLE(capability_id nvarchar(400) COLLATE Latin1_General_100_BIN2 PRIMARY KEY, digest varchar(64), bytes bigint);
INSERT @bytes_before(capability_id, digest, bytes)
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'say-hello-world', 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'resolve-equity-market-price-evidence', 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'route-two-child-proof', 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(@capability_id, 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(@shared_capability, 1, NULL) g;
IF (SELECT COUNT(*) FROM @bytes_before)<>5 THROW 51000,N'SPIKE_BASELINE_MISSING',1;
SELECT N'0_bytes_before' AS result_set, capability_id, digest AS graph_digest_before, bytes AS graph_source_bytes FROM @bytes_before ORDER BY capability_id;
DECLARE @versions_before int=(SELECT COUNT(*) FROM model.port p JOIN model.port_version pv ON pv.port_pk=p.port_pk
  JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk AND n.namespace_id=@namespace
  WHERE p.port_id LIKE N'%-live-model-port' COLLATE Latin1_General_100_BIN2);
-- Root faces, discovered (never invented): the carrier re-declares the same faces.
DECLARE @r_name nvarchar(400), @r_in_id nvarchar(400), @r_in_contract nvarchar(400),
  @r_event_id nvarchar(400), @r_out_id nvarchar(400), @r_out_contract nvarchar(400),
  @r_given nvarchar(max), @r_when nvarchar(max), @r_then nvarchar(max);
SELECT @r_name=sv.name, @r_in_id=si.input_id, @r_in_contract=ci.contract_id,
  @r_event_id=se.event_id, @r_out_id=so.outcome_id, @r_out_contract=co.contract_id,
  @r_given=si.name, @r_when=se.name, @r_then=so.name
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk=c.namespace_pk AND n.namespace_id=N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk=c.capability_pk AND ec.estate_model_pk=@estate
JOIN model.capability_scenario cs ON cs.capability_version_pk=ec.capability_version_pk
JOIN model.scenario s ON s.scenario_pk=cs.scenario_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk=cs.scenario_version_pk
JOIN model.scenario_input si ON si.scenario_version_pk=sv.scenario_version_pk
JOIN model.scenario_event se ON se.scenario_version_pk=sv.scenario_version_pk
JOIN model.scenario_outcome so ON so.scenario_version_pk=sv.scenario_version_pk
JOIN model.scenario_outcome_contract soc ON soc.scenario_version_pk=sv.scenario_version_pk
JOIN model.contract_version cov ON cov.contract_version_pk=soc.contract_version_pk
JOIN model.contract co ON co.contract_pk=cov.contract_pk
JOIN model.contract_version civ ON civ.contract_version_pk=si.input_contract_version_pk
JOIN model.contract ci ON ci.contract_pk=civ.contract_pk
WHERE c.capability_id=@capability_id COLLATE Latin1_General_100_BIN2
  AND s.scenario_id=@scenario_id COLLATE Latin1_General_100_BIN2;
IF @r_in_contract IS NULL OR @r_out_contract IS NULL THROW 51000,N'SPIKE_ROOT_DISCOVERY_INCOMPLETE',1;
IF @r_in_contract<>N'authoring-altitude-model-stubs-request.v1' THROW 51000,N'SPIKE_ROOT_INPUT_CONTRACT_CHANGED',1;
IF @r_out_contract<>N'altitude-11-alignment-evaluation-output.v1' THROW 51000,N'SPIKE_ROOT_OUTCOME_CONTRACT_CHANGED',1;
-- The shared target: the selected scenario_version of the shared root scenario.
DECLARE @shared_target bigint=(
  SELECT cs.scenario_version_pk
  FROM model.capability c JOIN model.estate_capability ec ON ec.capability_pk=c.capability_pk AND ec.estate_model_pk=@estate
  JOIN model.capability_scenario cs ON cs.capability_version_pk=ec.capability_version_pk
  JOIN model.scenario s ON s.scenario_pk=cs.scenario_pk
  WHERE c.capability_id=@shared_capability AND s.scenario_id=@shared_scenario);
IF @shared_target IS NULL THROW 51000,N'SPIKE_SHARED_SCENARIO_NOT_FOUND',1;
-- ============================== 1. SPIKE TRANSFORMATIONS ==============================
-- Builder output shape (governed-model-invocation-request.v1 carrier):
-- {
--   "carrierType": "governed-model-invocation-request.v1",
--   "requestId": "altitude-spike-1",
--   "requestHash": "sha256:0000...0000",
--   "modelRequest": {
--     "$schema": "../../generic-llm-connector/authority/model-request.schema.v1.json",
--     "requestId": "altitude-spike-1",
--     "providerAuthorityId": "primary-cognitive-provider",
--     "modelAlias": "instruction-capable-model",
--     "interaction": {"mode": "structured-generation", "messages": [
--       {"role": "system", "content": "<altitude-1 feature-parse prompt>"},
--       {"role": "user", "content": <root objective>}]},
--     "responsePolicy": {"format": "json", "maximumOutputTokens": 4096,
--       "temperature": 0, "schema": <altitude-1 canned schema>},
--     "executionPolicy": {"timeoutMilliseconds": 60000,
--       "attemptAuthority": {"maximumAuthorizedAttempts": 1},
--       "providerSubstitution": {"allowed": false}},
--     "evidencePolicy": {"captureRequestHash": true, "captureResponseHash": true,
--       "captureResolvedProvider": true, "captureResolvedModel": true,
--       "captureTokenUsage": true, "captureTiming": true}},
--   "requestLineage": ["altitude-spike-1", "obtain-governed-model-response"]
-- }
-- Shaper output shape (altitude-11 envelope with the spike marker; stub:true is
-- required by the output schema const, so the spike stays schema-honest and the
-- marker lives in altitudeName/shapeSource):
-- {
--   "contractId": "altitude-11-alignment-evaluation-output.v1", "altitude": 11,
--   "altitudeId": "altitude-11-alignment-evaluation",
--   "altitudeName": "Alignment evaluation (shared-invocation spike)", "stub": true,
--   "shapeSource": "shared-invocation-reuse-spike-2026-09-22",
--   "canned": {"spikeAltitude": 1,
--     "structuredValue": <model normalizedResponse.structuredValue>,
--     "disposition": <model evidence disposition>,
--     "resolvedProvider": <model evidence resolvedProvider>,
--     "resolvedModel": <model evidence resolvedModel>}}
DECLARE @prompt nvarchar(max)=N'You map one authoring objective to exactly one feature-parse record. Respond only with the declared JSON shape: capability is the capability identity, input is the scalar that capability needs, featureReference is the feature file path, classification is the author profile label.';
DECLARE @proposal_schema nvarchar(max)=N'{"type":"object","required":["capability","input","featureReference","classification"],"properties":{"capability":{"type":"string"},"input":{"type":"string"},"featureReference":{"type":"string"},"classification":{"type":"string"}}}';
DECLARE @build nvarchar(max)=N'{"op":"object","fields":{'
 +N'"carrierType":{"op":"literal","value":"governed-model-invocation-request.v1"},'
 +N'"requestId":{"op":"literal","value":"altitude-spike-1"},'
 +N'"requestHash":{"op":"literal","value":"sha256:0000000000000000000000000000000000000000000000000000000000000000"},'
 +N'"modelRequest":{"op":"object","fields":{'
 +  N'"$schema":{"op":"literal","value":"../../generic-llm-connector/authority/model-request.schema.v1.json"},'
 +  N'"requestId":{"op":"literal","value":"altitude-spike-1"},'
 +  N'"providerAuthorityId":{"op":"literal","value":"primary-cognitive-provider"},'
 +  N'"modelAlias":{"op":"literal","value":"instruction-capable-model"},'
 +  N'"interaction":{"op":"object","fields":{'
 +    N'"mode":{"op":"literal","value":"structured-generation"},'
 +    N'"messages":{"op":"array","items":['
 +      N'{"op":"object","fields":{"role":{"op":"literal","value":"system"},"content":{"op":"literal","value":"'+@prompt+N'"}}},'
 +      N'{"op":"object","fields":{"role":{"op":"literal","value":"user"},"content":{"op":"path","from":"root","path":"objective"}}}'
 +    N']}}},'
 +  N'"responsePolicy":{"op":"object","fields":{'
 +    N'"format":{"op":"literal","value":"json"},'
 +    N'"maximumOutputTokens":{"op":"literal","value":4096},'
 +    N'"temperature":{"op":"literal","value":0},'
 +    N'"schema":{"op":"literal","value":'+@proposal_schema+N'}}},'
 +  N'"executionPolicy":{"op":"object","fields":{'
 +    N'"timeoutMilliseconds":{"op":"literal","value":60000},'
 +    N'"attemptAuthority":{"op":"object","fields":{"maximumAuthorizedAttempts":{"op":"literal","value":1}}},'
 +    N'"providerSubstitution":{"op":"object","fields":{"allowed":{"op":"literal","value":false}}}}},'
 +  N'"evidencePolicy":{"op":"object","fields":{'
 +    N'"captureRequestHash":{"op":"literal","value":true},'
 +    N'"captureResponseHash":{"op":"literal","value":true},'
 +    N'"captureResolvedProvider":{"op":"literal","value":true},'
 +    N'"captureResolvedModel":{"op":"literal","value":true},'
 +    N'"captureTokenUsage":{"op":"literal","value":true},'
 +    N'"captureTiming":{"op":"literal","value":true}}}}},'
 +N'"requestLineage":{"op":"array","items":[{"op":"literal","value":"altitude-spike-1"},{"op":"literal","value":"obtain-governed-model-response"}]}'
 +N'}}';
DECLARE @shape nvarchar(max)=N'{"op":"object","fields":{'
 +N'"contractId":{"op":"literal","value":"altitude-11-alignment-evaluation-output.v1"},'
 +N'"altitude":{"op":"literal","value":11},'
 +N'"altitudeId":{"op":"literal","value":"altitude-11-alignment-evaluation"},'
 +N'"altitudeName":{"op":"literal","value":"Alignment evaluation (shared-invocation spike)"},'
 +N'"stub":{"op":"literal","value":true},'
 +N'"shapeSource":{"op":"literal","value":"shared-invocation-reuse-spike-2026-09-22"},'
 +N'"canned":{"op":"object","fields":{'
 +  N'"spikeAltitude":{"op":"literal","value":1},'
 +  N'"structuredValue":{"op":"path","from":"input","path":"normalizedResponse.structuredValue"},'
 +  N'"disposition":{"op":"path","from":"input","path":"disposition"},'
 +  N'"resolvedProvider":{"op":"path","from":"input","path":"resolvedProvider"},'
 +  N'"resolvedModel":{"op":"path","from":"input","path":"resolvedModel"}}}}}';
DECLARE @spike_transformations TABLE(ordinal int PRIMARY KEY, id nvarchar(400), expression nvarchar(max));
INSERT @spike_transformations VALUES(0, @build_transformation, @build), (1, @shape_transformation, @shape);
DECLARE @t_ordinal int, @t_id nvarchar(400), @t_expression nvarchar(max), @t_semantics nvarchar(max);
DECLARE @t_object bigint, @t_definition bigint, @t_digest binary(32), @t_pk bigint, @t_version bigint;
DECLARE @t_cursor CURSOR;
SET @t_cursor=CURSOR LOCAL FAST_FORWARD FOR SELECT ordinal, id, expression FROM @spike_transformations ORDER BY ordinal;
OPEN @t_cursor;
FETCH NEXT FROM @t_cursor INTO @t_ordinal, @t_id, @t_expression;
WHILE @@FETCH_STATUS=0
BEGIN
  SET @t_semantics=N'{"id":"'+@t_id+N'","expression":'+@t_expression+N'}';
  EXEC model.put_semantic_definition 'TRANSFORMATION', @namespace, @t_id, @t_semantics, @t_object OUTPUT, @t_definition OUTPUT, @t_digest OUTPUT;
  SET @t_pk=(SELECT transformation_pk FROM model.transformation WHERE semantic_object_pk=@t_object);
  IF @t_pk IS NULL
  BEGIN
    INSERT model.transformation(namespace_pk, transformation_id, semantic_object_pk, object_kind)
    SELECT namespace_pk, @t_id, @t_object, 'TRANSFORMATION' FROM model.semantic_object WHERE semantic_object_pk=@t_object;
    SET @t_pk=SCOPE_IDENTITY();
  END
  SET @t_version=(SELECT transformation_version_pk FROM model.transformation_version WHERE semantic_object_definition_pk=@t_definition);
  IF @t_version IS NULL
  BEGIN
    INSERT model.transformation_version(transformation_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest,
      expression_profile, object_kind, _owner_definition_pk, _canonical_pointer)
    VALUES(@t_pk, @t_object, @t_definition, @t_digest, 'json-expression-tree.v1', 'TRANSFORMATION', @t_definition, N'');
    SET @t_version=SCOPE_IDENTITY();
    EXEC model.normalize_transformation_expression @t_version;
  END
  FETCH NEXT FROM @t_cursor INTO @t_ordinal, @t_id, @t_expression;
END
CLOSE @t_cursor; DEALLOCATE @t_cursor;
SELECT N'1_transformations' AS result_set, t.transformation_id
FROM model.transformation t JOIN model.identity_namespace n ON n.namespace_pk=t.namespace_pk
WHERE n.namespace_id=@namespace AND t.transformation_id IN (@build_transformation, @shape_transformation)
ORDER BY t.transformation_id;
IF (SELECT COUNT(*) FROM model.transformation t JOIN model.identity_namespace n ON n.namespace_pk=t.namespace_pk
  WHERE n.namespace_id=@namespace AND t.transformation_id IN (@build_transformation, @shape_transformation))<>2
  THROW 51000,N'SPIKE_TRANSFORMATIONS_MISSING',1;
-- ============================== 2. SPIKE-PORT CARRIER ==============================
-- Operation bindings (the two-port carrier declare_scenario accepts; the
-- invoke-scenario operation is added by the block-3 mint):
-- operations: [{"operationId":"<root>.spike.build","kind":"invoke-port","portId":"<build-port>"},
--              {"operationId":"<root>.spike.shape","kind":"invoke-port","portId":"<shape-port>"}]
-- bindings:   [{"portId":"<build-port>","platformCapabilityId":"sda-authority-transformation-port.v1",
--               "configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json",
--                                "transformationId":"build-altitude-spike-model-request"}},
--              {"portId":"<shape-port>","platformCapabilityId":"sda-authority-transformation-port.v1",
--               "configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json",
--                                "transformationId":"shape-altitude-spike-evidence"}}]
DECLARE @carrier_ops nvarchar(max)=N'[{"operationId":"'+@scenario_id+N'.spike.build","kind":"invoke-port","portId":"'+@build_port+N'"},{"operationId":"'+@scenario_id+N'.spike.shape","kind":"invoke-port","portId":"'+@shape_port+N'"}]';
DECLARE @carrier_bindings nvarchar(max)=N'[{"portId":"'+@build_port+N'","platformCapabilityId":"sda-authority-transformation-port.v1","configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json","transformationId":"'+@build_transformation+N'"}},{"portId":"'+@shape_port+N'","platformCapabilityId":"sda-authority-transformation-port.v1","configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json","transformationId":"'+@shape_transformation+N'"}}]';
DECLARE @carrier_scenario nvarchar(max)=(SELECT @scenario_id AS scenarioId, @r_name AS name, @r_in_id AS inputId, @r_in_contract AS inputContract,
  @r_event_id AS eventId, @authority_id AS eventAuthority, @r_out_id AS outcomeId, @r_out_contract AS outcomeContract,
  @r_given AS given, @r_when AS [when], @r_then AS [then], CONVERT(bit, 1) AS [root], CONVERT(bit, 0) AS [terminal]
  FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
DECLARE @carrier_declared TABLE(declared_scenario nvarchar(400), scenario_version_pk bigint);
INSERT @carrier_declared EXEC model.declare_scenario @capability_id=@capability_id, @scenario=@carrier_scenario,
  @operations=@carrier_ops, @port_bindings=@carrier_bindings;
IF NOT EXISTS(SELECT 1 FROM @carrier_declared) THROW 51000,N'SPIKE_CARRIER_NOT_DECLARED',1;
SELECT N'2_carrier' AS result_set, declared_scenario, scenario_version_pk FROM @carrier_declared;
-- ============================== 3. THREE-OPERATION AUTHORITY MINT ==============================
-- Minted authority operations (the relink under test):
-- [{"operationId":"<root>.spike.build","kind":"invoke-port","portId":"<build-port>"},
--  {"kind":"invoke-scenario","scenarioId":"obtain-governed-model-response"},
--  {"operationId":"<root>.spike.shape","kind":"invoke-port","portId":"<shape-port>"}]
DECLARE @mint_ops nvarchar(max)=N'[{"operationId":"'+@scenario_id+N'.spike.build","kind":"invoke-port","portId":"'+@build_port+N'"},{"kind":"invoke-scenario","scenarioId":"'+@shared_scenario+N'"},{"operationId":"'+@scenario_id+N'.spike.shape","kind":"invoke-port","portId":"'+@shape_port+N'"}]';
DECLARE @ea_pk bigint, @ea_so bigint;
SELECT @ea_pk=ea.execution_authority_pk, @ea_so=ea.semantic_object_pk
FROM model.execution_authority ea
JOIN model.identity_namespace n ON n.namespace_pk=ea.namespace_pk
WHERE n.namespace_id=@namespace AND ea.execution_authority_id=@authority_id;
IF @ea_pk IS NULL THROW 51000,N'SPIKE_AUTHORITY_NOT_FOUND',1;
DECLARE @mint_semantics nvarchar(max)=(SELECT @authority_id AS [authority.id], @scenario_id AS [authority.owningScenarioId],
  JSON_QUERY(@mint_ops) AS [authority.operations] FOR JSON PATH, WITHOUT_ARRAY_WRAPPER);
DECLARE @mint_env nvarchar(max)=N'{"address":{"id":"'+@authority_id+N'","kind":"EXECUTION_AUTHORITY","namespace":"'+@namespace+N'"},"format":"sidefx-semantic-definition.v1","semantics":'+@mint_semantics+'}';
DECLARE @mint_bytes varbinary(max)=CONVERT(varbinary(max), CONVERT(varchar(max), (@mint_env) COLLATE Latin1_General_100_BIN2_UTF8));
DECLARE @mint_digest binary(32)=HASHBYTES('SHA2_256', @mint_bytes);
IF NOT EXISTS(SELECT 1 FROM source.content_object WHERE content_digest=@mint_digest)
  INSERT source.content_object(content_digest, content_bytes, byte_length) VALUES(@mint_digest, @mint_bytes, DATALENGTH(@mint_bytes));
IF NOT EXISTS(SELECT 1 FROM model.semantic_object_definition WHERE semantic_object_pk=@ea_so AND definition_digest=@mint_digest)
  INSERT model.semantic_object_definition(semantic_object_pk, object_kind, definition_digest, canonical_content_pk)
  VALUES(@ea_so, 'EXECUTION_AUTHORITY', @mint_digest, (SELECT content_object_pk FROM source.content_object WHERE content_digest=@mint_digest));
DECLARE @mint_sod bigint=(SELECT semantic_object_definition_pk FROM model.semantic_object_definition
  WHERE semantic_object_pk=@ea_so AND definition_digest=@mint_digest);
IF NOT EXISTS(SELECT 1 FROM model.estate_definition WHERE estate_model_pk=@estate AND semantic_object_definition_pk=@mint_sod)
  INSERT model.estate_definition(estate_model_pk, semantic_object_definition_pk) VALUES(@estate, @mint_sod);
DECLARE @mint_eaver bigint=(SELECT MAX(execution_authority_version_pk) FROM model.execution_authority_version
  WHERE execution_authority_pk=@ea_pk AND definition_digest=@mint_digest);
IF @mint_eaver IS NULL
BEGIN
  INSERT model.execution_authority_version(execution_authority_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest,
    authority_profile, object_kind, _owner_definition_pk, _canonical_pointer)
  VALUES(@ea_pk, @ea_so, @mint_sod, @mint_digest, 'execution-authorities.v1', 'EXECUTION_AUTHORITY', @mint_sod, N'');
  SET @mint_eaver=SCOPE_IDENTITY();
  INSERT model.execution_operation(execution_authority_version_pk, operation_id, ordinal, operation_kind, _owner_definition_pk, _canonical_pointer)
  SELECT @mint_eaver, JSON_VALUE(o.value, '$.operationId'), CONVERT(int, o.[key]), JSON_VALUE(o.value, '$.kind'),
    @mint_sod, N'/semantics/authority/operations/'+o.[key]
  FROM OPENJSON(@mint_ops) o;
  INSERT model.operation_port_invocation(execution_operation_pk, port_version_pk, operation_kind, _owner_definition_pk, _canonical_pointer)
  SELECT eo.execution_operation_pk, pv.port_version_pk, 'invoke-port', @mint_sod, eo._canonical_pointer
  FROM model.execution_operation eo
  JOIN OPENJSON(@mint_ops) o ON CONVERT(int, o.[key])=eo.ordinal
  JOIN model.port p ON p.port_id=JSON_VALUE(o.value, '$.portId')
  JOIN model.identity_namespace pn ON pn.namespace_pk=p.namespace_pk AND pn.namespace_id=@namespace
  JOIN model.port_version pv ON pv.port_pk=p.port_pk
    AND pv.port_version_pk=(SELECT MAX(pv2.port_version_pk) FROM model.port_version pv2 WHERE pv2.port_pk=p.port_pk)
  WHERE eo.execution_authority_version_pk=@mint_eaver;
  INSERT model.operation_scenario_invocation(execution_operation_pk, target_scenario_version_pk, operation_kind, _owner_definition_pk, _canonical_pointer)
  SELECT eo.execution_operation_pk, @shared_target, 'invoke-scenario', @mint_sod, eo._canonical_pointer
  FROM model.execution_operation eo
  JOIN OPENJSON(@mint_ops) o ON CONVERT(int, o.[key])=eo.ordinal
  WHERE eo.execution_authority_version_pk=@mint_eaver AND JSON_VALUE(o.value, '$.kind')='invoke-scenario';
END
UPDATE se SET se.execution_authority_version_pk=@mint_eaver
FROM model.scenario_event se
JOIN model.capability_scenario tcs ON tcs.scenario_version_pk=se.scenario_version_pk
  AND tcs.capability_version_pk=(SELECT capability_version_pk FROM model.estate_capability
    WHERE estate_model_pk=@estate AND capability_pk=(SELECT capability_pk FROM model.capability WHERE capability_id=@capability_id))
JOIN model.scenario tgt ON tgt.scenario_pk=tcs.scenario_pk
WHERE tgt.scenario_id=@scenario_id;
SELECT N'3_minted_authority' AS result_set, eo.ordinal, eo.operation_kind, eo.operation_id, p.port_id, tgt.scenario_id AS target_scenario_id
FROM model.execution_operation eo
LEFT JOIN model.operation_port_invocation opi ON opi.execution_operation_pk=eo.execution_operation_pk
LEFT JOIN model.port_version pv ON pv.port_version_pk=opi.port_version_pk
LEFT JOIN model.port p ON p.port_pk=pv.port_pk
LEFT JOIN model.operation_scenario_invocation osi ON osi.execution_operation_pk=eo.execution_operation_pk
LEFT JOIN model.scenario_version tsv ON tsv.scenario_version_pk=osi.target_scenario_version_pk
LEFT JOIN model.scenario tgt ON tgt.scenario_pk=tsv.scenario_pk
WHERE eo.execution_authority_version_pk=@mint_eaver
ORDER BY eo.ordinal;
IF (SELECT COUNT(*) FROM model.execution_operation WHERE execution_authority_version_pk=@mint_eaver)<>3
  THROW 51000,N'SPIKE_MINT_OPERATION_COUNT_CHANGED',1;
IF (SELECT COUNT(*) FROM model.execution_operation eo
  JOIN model.operation_scenario_invocation osi ON osi.execution_operation_pk=eo.execution_operation_pk
  WHERE eo.execution_authority_version_pk=@mint_eaver AND osi.target_scenario_version_pk=@shared_target)<>1
  THROW 51000,N'SPIKE_SHARED_LINK_MISSING',1;
-- ============================== 4. PROOFS + AFTER-MEASUREMENTS ==============================
SELECT N'4_closure' AS result_set, s.scenario_id, MIN(cl.minimum_depth) AS minimum_depth
FROM analysis.v_scenario_invocation_closure cl
JOIN model.scenario_version sv ON sv.scenario_version_pk=cl.downstream_scenario_version_pk
JOIN model.scenario s ON s.scenario_pk=sv.scenario_pk
WHERE cl.capability_version_pk=(SELECT capability_version_pk FROM model.estate_capability
  WHERE estate_model_pk=@estate AND capability_pk=(SELECT capability_pk FROM model.capability WHERE capability_id=@capability_id))
GROUP BY s.scenario_id
ORDER BY minimum_depth, s.scenario_id;
IF NOT EXISTS(SELECT 1 FROM analysis.v_scenario_invocation_closure cl
  JOIN model.scenario_version sv ON sv.scenario_version_pk=cl.downstream_scenario_version_pk
  JOIN model.scenario s ON s.scenario_pk=sv.scenario_pk
  WHERE cl.capability_version_pk=(SELECT capability_version_pk FROM model.estate_capability
    WHERE estate_model_pk=@estate AND capability_pk=(SELECT capability_pk FROM model.capability WHERE capability_id=@capability_id))
    AND s.scenario_id=@shared_scenario)
  THROW 51000,N'SPIKE_SHARED_SCENARIO_NOT_IN_CLOSURE',1;
DECLARE @graph nvarchar(max)=(SELECT g.graph_source FROM analysis.capability_graph_source(@capability_id, 1, NULL) g);
IF @graph IS NULL THROW 51000,N'SPIKE_GRAPH_NOT_ASSEMBLED',1;
SELECT N'5_graph_counts' AS result_set,
  (SELECT COUNT(*) FROM OPENJSON(@graph, '$.scenarios')) AS scenarios,
  (SELECT COUNT(*) FROM OPENJSON(@graph, '$.executionAuthorities')) AS execution_authorities,
  (SELECT COUNT(*) FROM OPENJSON(@graph, '$.interfaceAuthority.portBindings')) AS port_bindings,
  (SELECT COUNT(*) FROM OPENJSON(@graph, '$.semanticTransformations')) AS transformations,
  DATALENGTH(@graph) AS graph_source_bytes;
DECLARE @bytes_after TABLE(capability_id nvarchar(400) COLLATE Latin1_General_100_BIN2 PRIMARY KEY, digest varchar(64), bytes bigint);
INSERT @bytes_after(capability_id, digest, bytes)
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'say-hello-world', 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'resolve-equity-market-price-evidence', 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'route-two-child-proof', 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(@capability_id, 1, NULL) g
UNION ALL
SELECT g.capability_id, LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
  CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)), DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(@shared_capability, 1, NULL) g;
SELECT N'6_bytes_compare' AS result_set, b.capability_id, b.digest AS before_digest, a.digest AS after_digest,
  b.bytes AS bytes_before, a.bytes AS bytes_after, a.bytes - b.bytes AS byte_delta,
  CASE WHEN b.digest=a.digest THEN N'UNCHANGED' ELSE N'CHANGED' END AS disposition
FROM @bytes_before b JOIN @bytes_after a ON a.capability_id=b.capability_id
ORDER BY b.capability_id;
IF EXISTS(SELECT 1 FROM @bytes_before b JOIN @bytes_after a ON a.capability_id=b.capability_id
  WHERE b.capability_id IN (N'say-hello-world', N'resolve-equity-market-price-evidence', N'route-two-child-proof', N'obtain-governed-model-response')
    AND b.digest<>a.digest)
  THROW 51000,N'SPIKE_UNRELATED_CAPABILITY_CHANGED',1;
SELECT N'7_port_versions' AS result_set,
  @versions_before AS live_model_versions_before,
  (SELECT COUNT(*) FROM model.port p JOIN model.port_version pv ON pv.port_pk=p.port_pk
    JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk AND n.namespace_id=@namespace
    WHERE p.port_id LIKE N'%-live-model-port' COLLATE Latin1_General_100_BIN2) AS live_model_versions_after,
  (SELECT COUNT(*) FROM model.port p JOIN model.port_version pv ON pv.port_pk=p.port_pk
    WHERE p.port_id COLLATE Latin1_General_100_BIN2 IN (@build_port, @shape_port)) AS spike_port_versions;
SELECT N'8_disposition' AS result_set, @capability_id AS capability_id, @scenario_id AS spiked_scenario,
  N'spike_declared' AS disposition, @shared_scenario AS shared_target;
ROLLBACK TRANSACTION;
```

## Step 2 — measurement queries (DERIVED SELECT)

The spike SQL already emits `0_bytes_before`, `5_graph_counts`,
`6_bytes_compare` (graph bytes before/after + delta per capability) and
`7_port_versions` (live-model `port_version` counts before/after must be equal;
spike ports mint exactly 2 versions). Re-run `inspection.sql` (§0) after the
spike only if the executor needs a second capture; the spike is ROLLBACK so a
post-run inspection shows the pre-spike state again.

Expected deltas (pass criteria M1–M4):

- M1: the three unrelated digests and the shared-lane digest are UNCHANGED.
- M2: the altitude graph grows by roughly the shared closure (≈1.1–1.5 MB):
  the shared port, its authorities, transformations and contracts now assemble
  into the altitude graph via the closure — one shared copy referenced, not a
  twelfth copy minted. `5_graph_counts.port_bindings` grows by the shared
  namespace's ports plus 2 spike ports; altitude-namespace live-model ports stay
  11 (verify with `i1_copy_totals` inside the transaction if needed).
- M3: live-model `port_version` counts are identical before/after (the spike
  mints no live-model version); exactly 2 spike port versions exist.
- M4: `4_closure` contains `obtain-governed-model-response` at depth ≥ 1.

## Step 3 — invoke + observation commands

Dry-run the spike SQL first (exit 0, disposition `spike_declared`):

```powershell
node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\run-migration.mjs %TEMP%\spike-shared-altitude-invocation.sql > %TEMP%\spike-dry-run.txt
```

Then preflight the invocation from the uncommitted spike state (EXISTING
harness: SDA:languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs:14-21).
The harness applies every batch before the final `ROLLBACK TRANSACTION;`
(SDA:languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs:71-74),
invokes the capability root through the kernel's declared reads, and prints
`DISPOSITION` + `OUTCOME`
(SDA:languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs:100-107).
Input file `%TEMP%\spike-input.json`:

```json
{"objective": "What is the market price of Broadcom common stock?"}
```

(`objective` is the shared request contract's declared member and `{}` is also
admissible — E:sql/migrations/declare-authoring-altitude-model-stubs.sql:114 —
but a real objective exercises the feature-parse prompt.)

```powershell
node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\invoke-from-transaction.mjs %TEMP%\spike-shared-altitude-invocation.sql authoring-altitude-model-stubs %TEMP%\spike-input.json > %TEMP%\spike-preflight.txt
```

Pass criteria P1–P3:

- P1: `DISPOSITION completed`.
- P2: `OUTCOME.contractId` is `altitude-11-alignment-evaluation-output.v1` with
  `canned.spikeAltitude = 1` and `canned.structuredValue` carrying the four
  feature-parse members (`capability`, `input`, `featureReference`,
  `classification`).
- P3: `canned.disposition` / `resolvedProvider` / `resolvedModel` testify the
  live shared lane executed (provider-attributed, not canned).

Optional bundle capture (5th harness argument writes the resolved authority
bundle for offline inspection):

```powershell
node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\invoke-from-transaction.mjs %TEMP%\spike-shared-altitude-invocation.sql authoring-altitude-model-stubs %TEMP%\spike-input.json "" %TEMP%\spike-bundle.json > %TEMP%\spike-preflight-bundle.txt
```

`sfx capability observe` and the SSE observation lane cannot testify for a
ROLLBACK spike (nothing is installed); they belong to the cutover (§4), where
the stub-era commands apply verbatim
(SDA:docs/authoring-altitude-model-stubs-2026-09-21/analysis.md:86-90).

## Step 4 — cutover plan if the spike passes

C1. Per-altitude builders + shapers (PROPOSED expressions, EXISTING
PROCEDURE install). One builder/shaper pair per altitude (11 pairs), each
builder shaping `governed-model-invocation-request.v1` with that altitude's
prompt and response schema (member list fixed by the spike builder), each shaper
mapping `governed-model-response-evidence.v1` to that altitude's own output
contract. One parameterized builder reading the altitude from the carrier is a
possible follow-up, not the cutover: per-altitude pairs mirror the installed
per-altitude ports and keep each authority legible.

C2. Relink order (DERIVED DML mint per altitude, §1 blocks 2–3 generalized):
altitudes 11 → 2 first (leaves, terminal, lowest blast radius), then the root
(altitude 1) last, so the capability stays invocable throughout and the root
relink is measured against ten already-shared leaves.

C3. Contract decision (PROPOSED, required before cutover install): the eleven
output schemas pin `"stub":{"const":true}`
(E:sql/migrations/declare-authoring-altitude-model-stubs.sql:122). The spike
stays schema-honest with `stub:true` + `shapeSource` marker. The cutover must
either mint new output contract versions admitting live testimony or keep the
marker convention; do not silently emit `stub:false` against the current const.

C4. Retire the eleven copied placements (EXISTING PROCEDURE):
`model.retire_model_placement @namespace, @port, N'RETIRED'` once per
`<scenario>-live-model-port` (E:sql/migrations/implement-model-placement-procedures.sql:248-324),
then the residual membership delete for multi-selected port objects (DERIVED
DML, E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:254-260).
Retire refuses a port still demanded by a selected route
(`PORT_STILL_REFERENCED_BY_SELECTED_ROUTE`,
E:sql/migrations/implement-model-placement-procedures.sql:278-283) and refuses
a revision of a retired disposition — both fail closed. Retire order follows
C2. The compose adapters (`<scenario>-compose-port`) retire with the same
procedure once no authority references them; the 256 KB cap contracts stay.

C5. 12.4 MB remediation proof (DERIVED SELECT): re-run `inspection.sql` and
require `i1_copy_totals.live_model_ports = 0`,
`i8_credential_spread` showing the vault reference in exactly one namespace
(the shared one), altitude graph bytes down ≈11.3 MB versus the §0 baseline
(11 copies out, 1 shared closure in), and the three unrelated digests
UNCHANGED. History is retained by construction: retire de-selects definitions
and removes links but deletes no definition, version, or invocation row
(E:sql/migrations/implement-model-placement-procedures.sql:311-316).
