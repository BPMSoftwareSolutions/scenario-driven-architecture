-- inspection.sql — Lane 5 verifier precondition probes (READ-ONLY)
--
-- Purpose: decide GO vs NO-GO *before* any observe run, so the next verification
-- cannot repeat the two hung-transaction failures (both died pre-graph with
-- SIDEFX_FAILURE "Cannot pin inspection model" after ~30 s and zero graph
-- execution). Every probe is SELECT-only; the file opens one transaction and
-- rolls it back, so it cannot write even by accident.
--
-- How to run (read-only): through the SDA migration runner as authored, which
-- runs the file with no outer transaction:
--   node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\run-migration.mjs docs\altitude-live-verifier-2026-09-22\inspection.sql
-- (Workdir: C:\lab\repos\sfx-embody. Runner: E:AGENTS.md:111. Prior verifier
-- precedent ran inspection.sql through the migration runner:
-- SDA:docs/authoring-altitude-model-stubs-2026-09-21/analysis.md:117-118.)
--
-- Why READ UNCOMMITTED + LOCK_TIMEOUT: wave 2's own graph-source and PORT reads
-- timed out at 60-300 s against the executor's open transaction
-- (SDA:docs/compact-altitude-request-verification-2026-09-22.md:79). These probes
-- must fail fast with refusal evidence instead of becoming a second hung session.
-- SET LOCK_TIMEOUT applies to lock waits; the DMV probes (1-2) never take data
-- locks at all.
--
-- Verdict rule (analysis.md section 3, runbook step A4): GO requires probes 1+2
-- to return ZERO rows AND probes 3+4 to return 11/11 (or an explicit
-- quota-hedge waiver, see analysis.md section 6) AND probes 5-8 to match their
-- GO values. Any NO-GO stops the run: capture the probe output, name the
-- blocking probe, do not observe.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET LOCK_TIMEOUT 20000;
SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;
BEGIN TRANSACTION;

DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capability_id nvarchar(400) = N'authoring-altitude-model-stubs';
DECLARE @namespace nvarchar(400) = N'sidefx:capability:' + @capability_id;

-- ============================== PROBE 0: estate pin ==============================
-- Classification: DERIVED (estate-pk preamble used by every migration).
-- GO: exactly 1 current_model row, non-null estate pk. NO-GO: anything else.
SELECT N'0_estate' AS result_set,
  @estate AS estate_model_pk,
  (SELECT COUNT(*) FROM source.current_model WHERE singleton_id = 1) AS current_rows,
  @@SPID AS verifier_session_id;

-- ============================== PROBE 1: open transactions ==============================
-- Classification: PROPOSED (no estate migration queries DMVs; pattern is new and
-- SELECT-only). Expectation values come from the two failure reports
-- (analysis.md section 2.1; runbook gate L2).
-- GO: 0 rows (no session other than this probe holds an open transaction).
-- NO-GO: >= 1 row. Wave 1 shape: session 52, host_process_id 65688, program
--   node-mssql, status running, open_transaction_count 1, batch age ~570 s.
--   Wave 2 shape: session 86, open_transaction_count 2, PAGEIOLATCH_EX, ~19+ min.
SELECT N'1_open_transactions' AS result_set,
  s.session_id,
  s.host_process_id,
  s.program_name,
  s.login_name,
  s.status,
  s.open_transaction_count,
  r.blocking_session_id,
  r.wait_type,
  r.wait_time AS wait_ms,
  r.total_elapsed_time AS elapsed_ms,
  r.command,
  t.name AS transaction_name,
  t.transaction_begin_time,
  DATEDIFF(SECOND, t.transaction_begin_time, SYSDATETIME()) AS transaction_age_s
FROM sys.dm_exec_sessions s
LEFT JOIN sys.dm_exec_requests r ON r.session_id = s.session_id
LEFT JOIN sys.dm_tran_session_transactions st ON st.session_id = s.session_id AND st.is_user_transaction = 1
LEFT JOIN sys.dm_tran_active_transactions t ON t.transaction_id = st.transaction_id
WHERE s.session_id <> @@SPID
  AND s.is_user_process = 1
  AND (s.open_transaction_count > 0 OR r.session_id IS NOT NULL)
ORDER BY s.open_transaction_count DESC, transaction_age_s DESC;

-- ============================== PROBE 2: model-write / content locks ==============================
-- Classification: PROPOSED (same as probe 1). Every migration takes Exclusive
-- applock on resource sidefx:model-write with owner Transaction
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:44-46).
-- Gate: runbook L3.
-- GO: 0 rows. NO-GO: any Exclusive applock row on sidefx:model-write held by
--   another session, or any X/IX lock on source.content_object (wave 1 held X
--   locks on source.content_object for ~570 s).
SELECT N'2_model_write_locks' AS result_set,
  l.request_session_id AS session_id,
  s.host_process_id,
  s.program_name,
  l.resource_type,
  l.resource_description,
  l.request_mode,
  l.request_status,
  l.request_owner_type,
  OBJECT_SCHEMA_NAME(p.object_id) + N'.' + OBJECT_NAME(p.object_id) AS locked_object
FROM sys.dm_tran_locks l
LEFT JOIN sys.dm_exec_sessions s ON s.session_id = l.request_session_id
LEFT JOIN sys.partitions p ON p.hobt_id = CASE WHEN l.resource_type IN (N'PAGE', N'KEY', N'RID', N'HOBT') THEN l.resource_associated_entity_id END
WHERE l.request_session_id <> @@SPID
  AND (
    (l.resource_type = N'APPLICATION' AND l.resource_description LIKE N'%sidefx:model-write%')
    OR (l.request_mode IN (N'X', N'IX') AND l.resource_type IN (N'OBJECT', N'PAGE', N'KEY', N'RID'))
  )
ORDER BY l.request_session_id;

-- ============================== PROBE 3: compact status per altitude ==============================
-- Classification: DERIVED from the migration's own proof select
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:286-305).
-- Gate: analysis.md gate C; runbook A4 row 3/3b.
-- GO (full-live): 11 rows, every row request_path '.' AND invocation_condition
--   REMOVED AND credential PRESERVED AND endpoint PRESERVED.
-- NO-GO (current pilot): only altitude-2 (v3600) and altitude-3 (v3603) compact;
--   root + other nine show request_path currentInvocationRequest with KEPT.
SELECT N'3_compact_ports' AS result_set,
  CASE WHEN d.declared_id = @capability_id + N'-live-model-port' THEN 1
       ELSE TRY_CONVERT(int, SUBSTRING(d.declared_id, 10, CHARINDEX(N'-', d.declared_id + N'-', 10) - 10)) END AS ordinal,
  d.declared_id AS live_model_port,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') AS request_path,
  CASE WHEN JSON_QUERY(d.definition_json, '$.semantics.configuration.invocationCondition') IS NULL THEN N'REMOVED' ELSE N'KEPT' END AS invocation_condition,
  CASE WHEN d.definition_json LIKE N'%LOC_GEMINI_API_KEY%' THEN N'PRESERVED' ELSE N'LOST' END AS credential_reference,
  CASE WHEN d.definition_json LIKE N'%57ab352b0978dca5e5ce33a28ccd7027c20df96da4138dbc7e8088f7c8fb0c04%' THEN N'PRESERVED' ELSE N'LOST' END AS endpoint_digest,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingDigest') AS binding_digest,
  JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') AS platform_capability_id
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate
  AND d.object_kind = N'PORT'
  AND d.namespace_id = @namespace
  AND d.declared_id LIKE N'%-live-model-port'
ORDER BY ordinal;

-- Compact rollup: the single number gate C reads.
-- GO: compact_ports = 11. NO-GO: compact_ports = 2 (pilot) or any other value.
SELECT N'3b_compact_rollup' AS result_set,
  COUNT(*) AS live_model_ports_selected,
  SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') = N'.'
            AND JSON_QUERY(d.definition_json, '$.semantics.configuration.invocationCondition') IS NULL
           THEN 1 ELSE 0 END) AS compact_ports,
  SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') = N'currentInvocationRequest'
           THEN 1 ELSE 0 END) AS envelope_ports
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate
  AND d.object_kind = N'PORT'
  AND d.namespace_id = @namespace
  AND d.declared_id LIKE N'%-live-model-port';

-- ============================== PROBE 4: operation relinks ==============================
-- Classification: DERIVED from the migration's relink guard
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:259-283):
-- ordinal 0 -> <scenario>-compose-port, ordinal 1 -> <scenario>-live-model-port.
-- Gate: analysis.md gate C; runbook A4 row 4/4b.
-- GO: 11 scenarios each with exactly (compose, live-model) in ordinals (0, 1).
-- NO-GO: only altitude-2/altitude-3 relinked; the other nine link only
--   .stub -> live-model port (versions 3545, 3548-3555 at wave-2 time).
SELECT N'4_operation_links' AS result_set,
  s.scenario_id,
  eo.ordinal,
  eo.operation_id,
  p.port_id,
  pv.port_version_pk
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @estate
JOIN model.capability_scenario cs ON cs.capability_version_pk = ec.capability_version_pk
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
JOIN model.execution_operation eo ON eo.execution_authority_version_pk = se.execution_authority_version_pk
JOIN model.operation_port_invocation i ON i.execution_operation_pk = eo.execution_operation_pk
JOIN model.port_version pv ON pv.port_version_pk = i.port_version_pk
JOIN model.port p ON p.port_pk = pv.port_pk
WHERE c.capability_id = @capability_id COLLATE Latin1_General_100_BIN2
ORDER BY s.scenario_id, eo.ordinal;

-- Relink rollup: scenarios with the full (compose, live-model) pair.
-- GO: relinked_scenarios = 11. NO-GO: 2.
SELECT N'4b_relink_rollup' AS result_set,
  COUNT(*) AS relinked_scenarios
FROM (
  SELECT s.scenario_id
  FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @estate
  JOIN model.capability_scenario cs ON cs.capability_version_pk = ec.capability_version_pk
  JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
  JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
  JOIN model.execution_operation eo0 ON eo0.execution_authority_version_pk = se.execution_authority_version_pk AND eo0.ordinal = 0
  JOIN model.operation_port_invocation i0 ON i0.execution_operation_pk = eo0.execution_operation_pk
  JOIN model.port_version pv0 ON pv0.port_version_pk = i0.port_version_pk
  JOIN model.port p0 ON p0.port_pk = pv0.port_pk AND p0.port_id = (s.scenario_id + N'-compose-port') COLLATE Latin1_General_100_BIN2
  JOIN model.execution_operation eo1 ON eo1.execution_authority_version_pk = se.execution_authority_version_pk AND eo1.ordinal = 1
  JOIN model.operation_port_invocation i1 ON i1.execution_operation_pk = eo1.execution_operation_pk
  JOIN model.port_version pv1 ON pv1.port_version_pk = i1.port_version_pk
  JOIN model.port p1 ON p1.port_pk = pv1.port_pk AND p1.port_id = (s.scenario_id + N'-live-model-port') COLLATE Latin1_General_100_BIN2
  WHERE c.capability_id = @capability_id COLLATE Latin1_General_100_BIN2
  GROUP BY s.scenario_id
) paired;

-- ============================== PROBE 5: placement version counts ==============================
-- Classification: DERIVED from the version-count idiom in both re-points
-- (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:292-294;
-- E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:211-221).
-- Gate: runbook A4 row 5.
-- GO: 11 live-model ports present; each has >= 2 versions after the compact
--   re-point (envelope version retained + compact version appended; history is
--   never deleted). Wave-2 pilot: alt2/alt3 show the compact version on top.
-- NO-GO: any live-model port missing (0 versions) or any port with versions
--   deleted relative to the gate-time baseline (count decreased).
SELECT N'5_port_versions' AS result_set,
  p.port_id,
  COUNT(*) AS versions,
  MIN(pv.port_version_pk) AS first_version,
  MAX(pv.port_version_pk) AS last_version
FROM model.port p
JOIN model.port_version pv ON pv.port_pk = p.port_pk
JOIN model.identity_namespace pn ON pn.namespace_pk = p.namespace_pk AND pn.namespace_id = @namespace
WHERE p.port_id LIKE N'%-live-model-port' COLLATE Latin1_General_100_BIN2
   OR p.port_id LIKE N'%-compose-port' COLLATE Latin1_General_100_BIN2
GROUP BY p.port_id
ORDER BY p.port_id;

-- ============================== PROBE 6: contract presence ==============================
-- Classification: EXISTING PROCEDURE pattern (the migration's own contract
-- selects at E:sql/migrations/declare-altitude-model-request-contracts.sql:102-111
-- and the 14-contract guard at
-- E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:311-324).
-- Gate: runbook A4 row 6/6b; also the B6 post-run compare baseline.
-- GO: 14/14 altitude contracts present (shared request + 11 outputs + the two
--   compact contracts); each definition_digest equals the gate-time baseline.
-- NO-GO: count <> 14, either compact contract missing, or any digest drift.
SELECT N'6_altitude_contracts' AS result_set,
  d.declared_id,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate
  AND d.object_kind = N'CONTRACT'
  AND (d.declared_id = N'authoring-altitude-model-stubs-request.v1'
    OR d.declared_id LIKE N'altitude-%-output.v1'
    OR d.declared_id IN (N'altitude-model-request.v1', N'altitude-model-response.v1'))
ORDER BY d.declared_id;

-- Cap + refusal codes readable from the request contract schema (gate for
-- acceptance item 5). GO: cap_bytes 262144, both refusals named, guard id set.
-- Pattern: E:sql/migrations/declare-altitude-model-request-contracts.sql:113-135.
SELECT N'6b_request_cap_declared' AS result_set,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-requestCapBytes"') AS cap_bytes,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-oversizeRefusal"') AS oversize_refusal,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-embeddedContextRefusal"') AS embedded_context_refusal,
  JSON_VALUE(sc.schema_json, '$."x-sidefx-guardCapabilityId"') AS guard_capability_id,
  (SELECT COUNT(*) FROM OPENJSON(sc.schema_json, '$."x-sidefx-embeddedContextMembers"')) AS embedded_members
FROM (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS schema_json
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.schema_digest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @estate AND d.object_kind = N'CONTRACT' AND d.declared_id = N'altitude-model-request.v1'
) sc;

-- ============================== PROBE 7: selected boot reads count ==============================
-- Classification: DERIVED from the boot-read count idiom
-- (E:sql/migrations/declare-altitude-context-ref-read.sql:69-70 counts
-- OPENJSON(@body,'$.reads'); disposition reports reads_before/after at :189-194;
-- kind/read counts at E:sql/migrations/declare-model-tool-registry.sql:348-349).
-- Gate: runbook A4 row 7.
-- GO: read_count = 23 (22 post-w1 + context-ref; wave 2 observed 23), including
--   readId context-ref; kind_count = 11 (wave-1 w1 final re-mint value).
-- NO-GO: read_count = 22 (L1 context-ref read not installed) or kind drift.
SELECT N'7_boot_reads' AS result_set,
  (SELECT COUNT(*) FROM OPENJSON(body_json.reads_json)) AS read_count,
  (SELECT COUNT(*) FROM OPENJSON(body_json.reads_json) WHERE JSON_VALUE(value, '$.readId') = N'context-ref') AS context_ref_present,
  (SELECT COUNT(*) FROM OPENJSON(body_json.kinds_json)) AS kind_count,
  body_json.content_digest,
  body_json.authority_self_digest
FROM (
  SELECT JSON_VALUE(d.definition_json, '$.semantics.contentDigest') AS content_digest,
    (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
     FROM source.content_object co
     WHERE co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)) AS body_text
  FROM analysis.v_selected_semantic_definition d
  WHERE d.estate_model_pk = @estate AND d.object_kind = N'AUTHORITY'
    AND d.declared_id = N'sda-kernel-boot-data-access.v1'
) auth
CROSS APPLY (
  SELECT JSON_QUERY(auth.body_text, '$.reads') AS reads_json,
    JSON_QUERY(auth.body_text, '$.changeKinds') AS kinds_json,
    auth.content_digest AS content_digest,
    JSON_VALUE(auth.body_text, '$.authorityDigest') AS authority_self_digest
) body_json;

-- ============================== PROBE 8: graph digests (canaries + subject) ==============================
-- Classification: EXISTING PROCEDURE pattern (the migration's own digest compare
-- at E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:326-351).
-- Run at gate time (baseline) and after observation (compare). This probe must
-- complete inside LOCK_TIMEOUT; wave-2 timeouts here (60-300 s) are themselves
-- NO-GO evidence of a held estate. Gate: runbook A4 row 8.
-- GO: all four digests captured (gate-time baseline); the three canaries
--   UNCHANGED between baseline and post; the subject MAY change only if an
--   install landed between the two reads (otherwise UNCHANGED).
SELECT N'8_graph_digests' AS result_set,
  g.capability_id,
  LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
    CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)) AS graph_source_digest,
  DATALENGTH(g.graph_source) AS graph_source_bytes,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.scenarios')) AS scenarios,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.executionAuthorities')) AS authorities
FROM (
  VALUES (N'say-hello-world'), (N'resolve-equity-market-price-evidence'),
         (N'route-two-child-proof'), (N'authoring-altitude-model-stubs')
) x(capability_id)
CROSS APPLY analysis.capability_graph_source(x.capability_id, 1, NULL) g
ORDER BY x.capability_id;

ROLLBACK TRANSACTION;
