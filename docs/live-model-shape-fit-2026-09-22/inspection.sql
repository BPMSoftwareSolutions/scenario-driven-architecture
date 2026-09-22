-- inspection.sql — live-model shape-fit probes (read-only).
--
-- Folder: SDA:docs/live-model-shape-fit-2026-09-22/ (analysis.md §6–§7).
-- estate repo cited E:, SDA repo cited SDA:.
--
-- Read-only contract: this file contains ONLY session settings (LOCK_TIMEOUT,
-- isolation) plus SELECT statements. No EXEC, no INSERT/UPDATE/DELETE, no
-- DDL, no applock, no transaction. Every probe is safe to run against a held
-- estate: the short LOCK_TIMEOUT turns a hung-estate read into fast refusal
-- evidence instead of a second hung session, per the wave-2 probe-timeout
-- lesson (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:74).
--
-- How to run (from the estate checkout; connection per local sql/README):
--   sqlcmd -S <server> -d <estate> -i inspection.sql -o %TEMP%\opencode\live-shape\db-state.out.txt
-- or the SDA migration runner in dry-run form (it splits on GO and reports):
--   node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <this file>
-- (runner pattern at E:sql/migrations/order-model-protocol-transformation-bindings.sql:16.)
--
-- Expected values reference the compact re-point proofs:
--   requestPath=".", invocationCondition removed, credential + endpoint kept,
--   bindingDigest/capabilityAuthorityDigest/lineageMode/resultMode/resultPath kept
--   (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:286-309).
SET NOCOUNT ON;
SET LOCK_TIMEOUT 5000;
SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
GO

-- Probe 1 — open transactions (gate L2). GO value: 0 rows besides this session.
-- Wave signatures: session 52 open_transaction_count=1; session 86 =2
-- (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:81).
SELECT N'1_open_transactions' AS result_set,
  s.session_id, s.host_process_id, s.program_name, s.status,
  s.open_transaction_count, r.wait_type, r.wait_time,
  SUBSTRING(COALESCE(r.command, s.status), 1, 64) AS command
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
WHERE s.is_user_process = 1 AND s.session_id <> @@SPID
  AND s.open_transaction_count > 0;
GO

-- Probe 2 — model-write / content-object locks (gate L3). GO value: 0 rows.
-- Applock resource sidefx:model-write is taken by every migration
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:44-46).
SELECT N'2_model_write_locks' AS result_set,
  l.request_session_id AS session_id, l.resource_type, l.resource_description,
  l.request_mode, l.request_status
FROM sys.dm_tran_locks l
WHERE (l.resource_type = N'APPLICATION' AND l.resource_description LIKE N'%sidefx:model-write%')
   OR (l.request_mode IN (N'X', N'IX') AND l.resource_associated_entity_id IN
        (SELECT p.hobt_id FROM sys.partitions p JOIN sys.objects o ON o.object_id = p.object_id
          JOIN sys.schemas sch ON sch.schema_id = o.schema_id
          WHERE sch.name = N'source' AND o.name = N'content_object'));
GO

-- Probe 3 — live-model port configurations per altitude (gate C, part 1).
-- Pattern: selected PORT definitions in the altitude namespace with
-- configuration members extracted (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:286-298).
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'3_live_model_ports' AS result_set,
  d.declared_id AS port_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') AS request_path,
  CASE WHEN JSON_QUERY(d.definition_json, '$.semantics.configuration.invocationCondition') IS NULL THEN N'REMOVED' ELSE N'KEPT' END AS invocation_condition,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingDigest') AS binding_digest,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.capabilityAuthorityDigest') AS capability_authority_digest,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.lineageMode') AS lineage_mode,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.resultMode') AS result_mode,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.resultPath') AS result_path,
  CASE WHEN d.definition_json LIKE N'%LOC_GEMINI_API_KEY%' THEN N'PRESERVED' ELSE N'LOST' END AS credential_reference,
  CASE WHEN d.definition_json LIKE N'%57ab352b0978dca5e5ce33a28ccd7027c20df96da4138dbc7e8088f7c8fb0c04%' THEN N'PRESERVED' ELSE N'LOST' END AS endpoint_digest,
  CASE WHEN JSON_QUERY(d.definition_json, '$.semantics.configuration.declaredApplication') IS NULL THEN N'MISSING' ELSE N'PRESENT' END AS declared_application
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
  AND d.namespace_id = N'sidefx:capability:authoring-altitude-model-stubs' COLLATE Latin1_General_100_BIN2
  AND d.declared_id LIKE N'%-live-model-port' COLLATE Latin1_General_100_BIN2
ORDER BY d.declared_id;
GO

-- Probe 4 — compose-port bindings per altitude (gate C, part 2).
-- Expectation: 11 rows, each transformationId = compose-altitude-request.v1
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:306-309).
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'4_compose_ports' AS result_set,
  d.declared_id AS port_id,
  JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') AS platform_capability_id,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.transformationId') AS transformation_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate AND d.object_kind = N'PORT'
  AND d.namespace_id = N'sidefx:capability:authoring-altitude-model-stubs' COLLATE Latin1_General_100_BIN2
  AND d.declared_id LIKE N'%-compose-port' COLLATE Latin1_General_100_BIN2
ORDER BY d.declared_id;
GO

-- Probe 5 — relinked operations: ordinal 0 compose + ordinal 1 model per altitude.
-- Pattern: authority -> operations -> port links
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:252-268).
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capability_id nvarchar(400) = N'authoring-altitude-model-stubs';
SELECT N'5_relinked_operations' AS result_set,
  sc.scenario_id AS altitude_id,
  eo0.operation_id AS compose_operation, p0.port_id AS compose_port,
  eo1.operation_id AS model_operation, p1.port_id AS model_port,
  eo1.ordinal AS model_ordinal
FROM model.capability c
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @estate
JOIN model.capability_scenario cs ON cs.capability_version_pk = ec.capability_version_pk
JOIN model.scenario sc ON sc.scenario_pk = cs.scenario_pk
JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
JOIN model.execution_operation eo0 ON eo0.execution_authority_version_pk = se.execution_authority_version_pk AND eo0.ordinal = 0
JOIN model.operation_port_invocation i0 ON i0.execution_operation_pk = eo0.execution_operation_pk
JOIN model.port_version pv0 ON pv0.port_version_pk = i0.port_version_pk
JOIN model.port p0 ON p0.port_pk = pv0.port_pk
LEFT JOIN model.execution_operation eo1 ON eo1.execution_authority_version_pk = se.execution_authority_version_pk AND eo1.ordinal = 1
LEFT JOIN model.operation_port_invocation i1 ON i1.execution_operation_pk = eo1.execution_operation_pk
LEFT JOIN model.port_version pv1 ON pv1.port_version_pk = i1.port_version_pk
LEFT JOIN model.port p1 ON p1.port_pk = pv1.port_pk
WHERE c.capability_id = @capability_id COLLATE Latin1_General_100_BIN2
ORDER BY sc.scenario_id;
GO

-- Probe 6 — placement versions: port_version history per live-model + compose port.
-- History must be retained (no deletion); the compact flip appends one version
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:24-27).
SELECT N'6_placement_versions' AS result_set,
  p.port_id,
  COUNT(*) AS port_versions,
  MIN(pv.port_version_pk) AS first_version_pk,
  MAX(pv.port_version_pk) AS latest_version_pk
FROM model.port p
JOIN model.port_version pv ON pv.port_pk = p.port_pk
WHERE p.port_id LIKE N'%-live-model-port' COLLATE Latin1_General_100_BIN2
   OR p.port_id LIKE N'%-compose-port' COLLATE Latin1_General_100_BIN2
GROUP BY p.port_id
ORDER BY p.port_id;
GO

-- Probe 7 — selected altitude contracts: shared request + 11 outputs + compact
-- request/response + admission receipt. Expectation: 12 altitude rows + 2 new
-- (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:103-109) plus the
-- compact pair (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:83-89).
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'7_altitude_contracts' AS result_set,
  d.declared_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest,
  JSON_VALUE(d.definition_json, '$.semantics.schema_id') AS schema_id,
  JSON_VALUE(d.definition_json, '$.semantics.schema_digest') AS schema_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate AND d.object_kind = N'CONTRACT'
  AND (d.declared_id = N'authoring-altitude-model-stubs-request.v1'
    OR d.declared_id LIKE N'altitude-%-output.v1'
    OR d.declared_id IN (N'altitude-model-request.v1', N'altitude-model-response.v1', N'altitude-request-admission.v1'))
ORDER BY d.declared_id;
GO

-- Probe 8a — shape-conformance, part 1: adapter output members (observed).
-- Pattern: normalized root object fields node members must be exactly the six
-- compact members (E:sql/migrations/compose-altitude-request-transformation.sql:204-213).
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @adapter_id nvarchar(400) = N'compose-altitude-request.v1';
DECLARE @altitude_namespace nvarchar(400) = N'sidefx:capability:authoring-altitude-model-stubs';
SELECT N'8a_adapter_output_members' AS result_set,
  c.member_name AS adapter_member,
  CASE WHEN c.member_name COLLATE Latin1_General_100_BIN2 IN
    (N'altitude', N'toolId', N'objective', N'inputContractId', N'contextRefs', N'contextSlices')
    THEN N'COMPACT' ELSE N'UNEXPECTED' END AS disposition
FROM analysis.v_selected_semantic_definition d
JOIN model.transformation_version tv ON tv.semantic_object_definition_pk = d.semantic_object_definition_pk
JOIN model.transformation_root r ON r.transformation_version_pk = tv.transformation_version_pk
JOIN model.transformation_expression_child f ON f.parent_node_pk = r.expression_node_pk
  AND f.member_name = N'fields' COLLATE Latin1_General_100_BIN2
JOIN model.transformation_expression_child c ON c.parent_node_pk = f.child_node_pk
WHERE d.estate_model_pk = @estate AND d.object_kind = N'TRANSFORMATION'
  AND d.namespace_id = @altitude_namespace COLLATE Latin1_General_100_BIN2
  AND d.declared_id = @adapter_id COLLATE Latin1_General_100_BIN2
ORDER BY c.member_name;
GO

-- Probe 8b — shape-conformance, part 2: altitude-model-request.v1 required
-- members + cap extensions (observed from the selected contract schema).
-- Pattern: schema_json via content_object join on schema_digest
-- (E:sql/migrations/declare-altitude-model-request-contracts.sql:121-126).
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @request_id nvarchar(400) = N'altitude-model-request.v1';
SELECT N'8b_compact_required' AS result_set,
  j.[value] AS required_member,
  JSON_VALUE(sc.schema_json, '$.additionalProperties') AS additional_properties,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-requestCapBytes"') AS cap_bytes,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-embeddedContextRefusal"') AS embedded_refusal,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-guardCapabilityId"') AS guard_capability_id
FROM (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS schema_json
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.schema_digest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @estate AND d.object_kind = N'CONTRACT' AND d.declared_id = @request_id COLLATE Latin1_General_100_BIN2
) sc
CROSS APPLY OPENJSON(sc.schema_json, '$.required') j;
GO

-- Probe 8c — shape-conformance, part 3: child input expectations (observed
-- where the estate declares them; literals record the file-evidence envelope
-- where the schema nests under $defs).
-- Governed request: full carrier shape is proven by build-agent-model-request
-- (E:sql/migrations/declare-agent-capability.sql:58-90) and the live example
-- (E:examples/agent/model-invocation-request.json:2-31); construct reads
-- modelRequest.modelAlias + modelRequest.interaction.messages
-- (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31).
-- Execute input: root contract execute-governed-model-invocation-input.v1
-- (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200678-200682)
-- requires contractId + payload.attemptPlan with 17 attempt members
-- (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201418-201530).
SELECT N'8c_child_expects_compact_provides' AS result_set,
  v.child_contract, v.expected_member, v.compact_provides,
  CASE WHEN v.compact_provides = N'NO' THEN N'MISMATCH' ELSE N'FIT' END AS disposition
FROM (VALUES
  (N'governed-model-invocation-request.v1', N'carrierType', N'NO'),
  (N'governed-model-invocation-request.v1', N'requestId', N'NO'),
  (N'governed-model-invocation-request.v1', N'requestHash', N'NO'),
  (N'governed-model-invocation-request.v1', N'modelRequest.modelAlias', N'NO'),
  (N'governed-model-invocation-request.v1', N'modelRequest.interaction.messages', N'NO'),
  (N'governed-model-invocation-request.v1', N'modelRequest.responsePolicy', N'NO'),
  (N'governed-model-invocation-request.v1', N'requestLineage', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'contractId', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'payload.attemptPlan.contractId', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'payload.attemptPlan.payload.requestId', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'payload.attemptPlan.payload.resolvedModel', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'payload.attemptPlan.payload.credentialReference', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'payload.attemptPlan.payload.endpointUrl', N'NO'),
  (N'execute-governed-model-invocation-input.v1', N'payload.attemptPlan.payload.protocolProjectionRequest', N'NO')
) v(child_contract, expected_member, compact_provides);
GO

-- Probe 8d — shape-conformance, part 4: selected governed/execute contract
-- digests (observed). If either row is missing, the conformance claim rests on
-- file evidence (example + builder + plan schemas) rather than live selection.
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'8d_governed_execute_contracts' AS result_set,
  d.declared_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest,
  JSON_VALUE(d.definition_json, '$.semantics.schema_digest') AS schema_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate AND d.object_kind = N'CONTRACT'
  AND d.declared_id IN (N'governed-model-invocation-request.v1', N'execute-governed-model-invocation-input.v1',
    N'execute-projected-model-provider-attempt-input.v1', N'governed-model-invocation-evidence.v1',
    N'governed-model-response-evidence.v1')
ORDER BY d.declared_id;
GO
