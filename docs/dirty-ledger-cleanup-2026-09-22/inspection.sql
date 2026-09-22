-- inspection.sql — dirty-ledger bucket confirmation probes (READ-ONLY).
--
-- The executor runs this file FIRST, before any commit or install in
-- commit-ledger.md, and proceeds only if every probe matches the expected
-- value for the current window. All statements are SELECT-only; nothing here
-- writes, locks, or alters estate state.
--
-- How to read the expectations. Windows:
--   W0  = now (before commit 1):  buckets A+B installed, C absent, compact 2/11.
--   W11 = after commit 11 (remaining installed): kind markers 2,3,4,6 + PORT fallback present.
--   W12 = after commit 12 (dispatch installed):  kind markers 2,3,4,6 + TARGET present, PORT gone.
--   W13 = after commit 13 (compact installed):   compact 11/11.
-- Probes P-1..P10 and P12..P13 are window-stable except where noted; P11 is
-- window-aware (each SELECT carries all four expectations in its comment).
--
-- Conventions: E: = C:\lab\repos\sfx-embody. Marker literals are taken from the
-- migration sources cited per probe. Model-table counts use the estate's BIN2
-- collation. Procedure-existence checks use OBJECT_ID (read-only catalog reads);
-- they are grouped in P14 and marked OPTIONAL — the primary signals are the
-- selected-definition view and model-table counts.

SET NOCOUNT ON;
GO

-- ============================ P-1: session hygiene ============================
-- Expect: zero rows. Any row = a foreign open transaction holds the estate
-- (the failure mode that blocked both prior waves); resolve it before running
-- anything else. [DERIVED DML]
SELECT N'P-1_open_model_write_txn' AS probe, s.session_id, s.login_name, s.host_name,
 s.program_name, s.status, t.open_transaction_count AS open_tran_count
FROM sys.dm_exec_sessions s
JOIN sys.dm_tran_session_transactions t ON t.session_id = s.session_id
WHERE s.session_id <> @@SPID AND t.open_transaction_count > 0
 AND s.program_name LIKE N'%node%' ESCAPE N'\';
GO

-- ============================ P0: boot authority ============================
-- Expect (all windows): 1 row; reads 23; kinds 11; context-ref present;
-- authorityDigest self-member sha256:a34639fce305a43c02c4cc5f072a4e3a98c1f1ba90ffb23739d321a9e21a7db3
-- (asserted by E:sql/migrations/implement-remaining-writer-kind-bodies.sql:962 and
-- E:sql/migrations/implement-dynamic-tool-dispatch.sql:448). content_digest is
-- RECORDED, not asserted (each re-mint changes it). [DERIVED DML]
DECLARE @estate bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @boot_body nvarchar(max) = (
 SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM analysis.v_selected_semantic_definition d
 JOIN source.content_object co ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
 WHERE d.estate_model_pk = @estate AND d.object_kind = N'AUTHORITY'
  AND d.declared_id = N'sda-kernel-boot-data-access.v1' COLLATE Latin1_General_100_BIN2);
SELECT N'P0_boot_authority' AS probe,
 (SELECT JSON_VALUE(definition_json, '$.semantics.contentDigest') FROM analysis.v_selected_semantic_definition
   WHERE estate_model_pk = @estate AND object_kind = N'AUTHORITY'
    AND declared_id = N'sda-kernel-boot-data-access.v1' COLLATE Latin1_General_100_BIN2) AS content_digest_record,
 JSON_VALUE(@boot_body, '$.authorityDigest') AS authority_digest_self,
 (SELECT COUNT(*) FROM OPENJSON(@boot_body, '$.reads')) AS read_count_expect_23,
 (SELECT COUNT(*) FROM OPENJSON(@boot_body, '$.changeKinds')) AS kind_count_expect_11,
 (SELECT COUNT(*) FROM OPENJSON(@boot_body, '$.reads') WHERE JSON_VALUE(value, '$.readId') = N'context-ref') AS context_ref_expect_1;
GO

-- ============================ P1: w1-01 placement procedures ============================
-- Expect: sandbox capability selected; its A/C/D ports linked; B-delegation note
-- unexercised (HEAD message). [DERIVED DML]
DECLARE @estate1 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P1a_placement_sandbox' AS probe,
 (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition
   WHERE estate_model_pk = @estate1 AND object_kind = N'CAPABILITY'
    AND declared_id = N'lane3-placement-sandbox' COLLATE Latin1_General_100_BIN2) AS sandbox_selected_expect_1;
SELECT N'P1b_placement_links' AS probe, p.port_id,
 (SELECT COUNT(*) FROM model.port_version pv WHERE pv.port_pk = p.port_pk) AS versions,
 (SELECT COUNT(*) FROM model.port_version pv JOIN model.operation_port_invocation i ON i.port_version_pk = pv.port_version_pk
   WHERE pv.port_pk = p.port_pk) AS links
FROM model.port p
WHERE p.port_id IN (N'lane3-placement-a-port', N'lane3-placement-c-port', N'lane3-placement-d-port');
-- Expect: A linked (links >= 1); C linked to the REPLACED version (requestPath replacementInvocationRequest);
-- D retired (links 0 + retirement receipt present).
SELECT N'P1c_placement_c_replaced' AS probe,
 JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') AS c_request_path_expect_replacementInvocationRequest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate1 AND d.object_kind = N'PORT'
 AND d.namespace_id = N'sidefx:capability:lane3-placement-sandbox' COLLATE Latin1_General_100_BIN2
 AND d.declared_id = N'lane3-placement-c-port' COLLATE Latin1_General_100_BIN2;
SELECT N'P1d_placement_d_retired' AS probe, COUNT(*) AS d_retirement_receipts_expect_1
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate1 AND d.object_kind = N'AUTHORITY'
 AND d.namespace_id = N'sidefx:capability:lane3-placement-sandbox' COLLATE Latin1_General_100_BIN2
 AND d.declared_id = N'lane3-placement-d-port.retired.v1' COLLATE Latin1_General_100_BIN2;
GO

-- ============================ P2: w1-02 candidate-decision receipt ============================
-- Expect: ACCEPTED decision for resolve-equity-market-price-evidence.candidate-1 selected. [DERIVED DML]
DECLARE @estate2 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P2_decision_receipt' AS probe, d.declared_id,
 JSON_VALUE(d.definition_json, '$.semantics.document.decision') AS decision_expect_ACCEPTED,
 JSON_VALUE(d.definition_json, '$.semantics.document.bundleDigest') AS bundle_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate2 AND d.object_kind = N'AUTHORITY'
 AND d.namespace_id = N'sidefx:candidates' COLLATE Latin1_General_100_BIN2
 AND d.declared_id = N'resolve-equity-market-price-evidence.candidate-1.decision.v1' COLLATE Latin1_General_100_BIN2;
GO

-- ============================ P3: w1-04 capability-authoring ============================
-- Expect: real admission predicate selected (superset marker present); proof
-- capability + feature + authored receipt selected. [DERIVED DML]
DECLARE @estate3 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @boot3 nvarchar(max) = (
 SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM analysis.v_selected_semantic_definition d
 JOIN source.content_object co ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
 WHERE d.estate_model_pk = @estate3 AND d.object_kind = N'AUTHORITY'
  AND d.declared_id = N'sda-kernel-boot-data-access.v1' COLLATE Latin1_General_100_BIN2);
SELECT N'P3a_authoring_admission_real' AS probe, COUNT(*) AS real_predicate_expect_1
FROM OPENJSON(@boot3, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
WHERE readId = N'admit-capability-authoring-change'
 AND statement LIKE N'%CAPABILITY_AUTHORITY_CHANGE_DOCUMENT_REQUIRED%';
SELECT N'P3b_authoring_receipt' AS probe, COUNT(*) AS authored_receipts_expect_gte_1
FROM model.semantic_object_definition d
JOIN model.semantic_object o ON o.semantic_object_pk = d.semantic_object_pk
JOIN model.identity_namespace n ON n.namespace_pk = o.namespace_pk
WHERE n.namespace_id = N'sidefx:capability:lane3-authoring-proof'
 AND o.declared_id = N'lane3-authoring-proof.authored.v1';
GO

-- ============================ P4: w1-07 alignment evaluation ============================
-- Expect: alignment receipt for candidate-1 selected (10 dimensions, distance 3
-- per the stub proof). [DERIVED DML]
DECLARE @estate4 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P4_alignment_receipt' AS probe, d.declared_id,
 JSON_VALUE(d.definition_json, '$.semantics.document.convergenceDistance') AS convergence_distance_expect_3
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate4 AND d.object_kind = N'AUTHORITY'
 AND d.namespace_id = N'sidefx:candidates' COLLATE Latin1_General_100_BIN2
 AND d.declared_id = N'resolve-equity-market-price-evidence.candidate-1.alignment.v1' COLLATE Latin1_General_100_BIN2;
GO

-- ============================ P5: w1-08 accepted-candidate gate ============================
-- Expect (all windows): gate read present (1); gated reads 7 (6 admissions +
-- gate read; writer lanes keep the count: they revise 5 of the 6 in place).
-- Install proof showed gated_reads 7 (w1-08-install). [DERIVED DML]
DECLARE @estate5 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @boot5 nvarchar(max) = (
 SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM analysis.v_selected_semantic_definition d
 JOIN source.content_object co ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
 WHERE d.estate_model_pk = @estate5 AND d.object_kind = N'AUTHORITY'
  AND d.declared_id = N'sda-kernel-boot-data-access.v1' COLLATE Latin1_General_100_BIN2);
SELECT N'P5_gate' AS probe,
 (SELECT COUNT(*) FROM OPENJSON(@boot5, '$.reads') WHERE JSON_VALUE(value, '$.readId') = N'admit-candidate-acceptance') AS gate_read_expect_1,
 (SELECT COUNT(*) FROM OPENJSON(@boot5, '$.reads') WITH (statement nvarchar(max) '$.statement')
   WHERE statement LIKE N'%CANDIDATE_NOT_ACCEPTED%') AS gated_reads_expect_7;
GO

-- ============================ P6: L1 altitude contracts ============================
-- Expect: both compact contracts selected with the verifier-observed digests
-- (9b3378a8… / 520007a0…). [DERIVED DML]
DECLARE @estate6 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P6_altitude_contracts' AS probe, d.declared_id,
 LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate6 AND d.object_kind = N'CONTRACT'
 AND d.declared_id IN (N'altitude-model-request.v1', N'altitude-model-response.v1')
ORDER BY d.declared_id;
-- Expect 2 rows: altitude-model-request.v1 9b3378a8…; altitude-model-response.v1 520007a0….
GO

-- ============================ P7: L1 composing adapter ============================
-- Expect: compose-altitude-request.v1 selected in 2 namespaces with the
-- verifier-observed digests (61613160… altitude / ef5bd1c1… probe). [DERIVED DML]
DECLARE @estate7 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P7_adapter' AS probe, d.namespace_id, d.declared_id,
 LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate7 AND d.object_kind = N'TRANSFORMATION'
 AND d.declared_id = N'compose-altitude-request.v1' COLLATE Latin1_General_100_BIN2
ORDER BY d.namespace_id;
-- Expect 2 rows.
GO

-- ============================ P8: L1 cap capability ============================
-- Expect: enforce-altitude-request-cap capability + document + authority selected. [DERIVED DML]
DECLARE @estate8 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P8_cap' AS probe, d.object_kind, d.declared_id
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate8
 AND ((d.object_kind = N'CAPABILITY' AND d.declared_id = N'enforce-altitude-request-cap' COLLATE Latin1_General_100_BIN2)
   OR (d.namespace_id = N'sidefx:capability:enforce-altitude-request-cap' COLLATE Latin1_General_100_BIN2
    AND d.declared_id LIKE N'enforce-altitude-request-cap%' COLLATE Latin1_General_100_BIN2))
ORDER BY d.object_kind, d.declared_id;
-- Expect >= 3 rows (capability + document + execution authority at minimum).
GO

-- ============================ P9: window-2 live-model re-point ============================
-- Expect: 11 live-model ports selected, 11 retirement receipts selected,
-- 0 stub ports selected (the migration's own replay gate, E:sql/migrations/
-- repoint-altitude-stubs-to-live-model.sql:46-56). [DERIVED DML]
DECLARE @estate9 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @ns9 nvarchar(400) = N'sidefx:capability:authoring-altitude-model-stubs';
SELECT N'P9a_live_ports' AS probe, COUNT(*) AS live_model_ports_expect_11
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate9 AND d.object_kind = N'PORT'
 AND d.namespace_id = @ns9 COLLATE Latin1_General_100_BIN2
 AND d.declared_id LIKE N'%-live-model-port';
SELECT N'P9b_retirements' AS probe, COUNT(*) AS retirement_receipts_expect_11
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate9 AND d.object_kind = N'AUTHORITY'
 AND d.namespace_id = @ns9 COLLATE Latin1_General_100_BIN2
 AND d.declared_id LIKE N'%.retired.v1'
 AND d.definition_json LIKE N'%model-placement-retirement-receipt.v1%';
SELECT N'P9c_stub_ports' AS probe, COUNT(*) AS stub_ports_selected_expect_0
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate9 AND d.object_kind = N'PORT'
 AND d.namespace_id = @ns9 COLLATE Latin1_General_100_BIN2
 AND (d.declared_id LIKE N'%-stub-port' OR d.declared_id = N'authoring-altitude-model-stubs-port' COLLATE Latin1_General_100_BIN2);
GO

-- ============================ P10: compact status per altitude ============================
-- Expect W0: exactly alt-2 + alt-3 compact (request_path '.', condition REMOVED,
-- compose Y); the other 8 altitudes + root still envelope
-- (currentInvocationRequest / KEPT / compose N-or-absent). Expect W13: 11/11
-- compact. Any other pattern = STOP (analysis.md §7 risk 5). [DERIVED DML]
DECLARE @estate10 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @ns10 nvarchar(400) = N'sidefx:capability:authoring-altitude-model-stubs';
WITH alt(id) AS (
 SELECT N'altitude-2-capability-meaning' UNION ALL SELECT N'altitude-3-scenario-io' UNION ALL
 SELECT N'altitude-4-contracts-schemas' UNION ALL SELECT N'altitude-5-semantic-authority-envelope' UNION ALL
 SELECT N'altitude-6-transformation-ast' UNION ALL SELECT N'altitude-7-execution-authorities-ports' UNION ALL
 SELECT N'altitude-8-providers-bindings-overlays' UNION ALL SELECT N'altitude-9-interface-cli-display' UNION ALL
 SELECT N'altitude-10-fixtures-proof' UNION ALL SELECT N'altitude-11-alignment-evaluation' UNION ALL
 SELECT N'authoring-altitude-model-stubs')
SELECT N'P10_compact_per_altitude' AS probe, a.id AS altitude_id,
 JSON_VALUE(m.definition_json, '$.semantics.configuration.requestPath') AS request_path,
 CASE WHEN JSON_QUERY(m.definition_json, '$.semantics.configuration.invocationCondition') IS NULL
  THEN N'REMOVED' ELSE N'KEPT' END AS invocation_condition,
 CASE WHEN c.declared_id IS NULL THEN N'N' ELSE N'Y' END AS compose_port,
 CASE WHEN JSON_VALUE(m.definition_json, '$.semantics.configuration.requestPath') = N'.'
   AND JSON_QUERY(m.definition_json, '$.semantics.configuration.invocationCondition') IS NULL
   AND c.declared_id IS NOT NULL THEN N'COMPACT' ELSE N'ENVELOPE' END AS verdict
FROM alt a
LEFT JOIN analysis.v_selected_semantic_definition m ON m.estate_model_pk = @estate10 AND m.object_kind = N'PORT'
 AND m.namespace_id = @ns10 AND m.declared_id = (a.id + N'-live-model-port') COLLATE Latin1_General_100_BIN2
LEFT JOIN analysis.v_selected_semantic_definition c ON c.estate_model_pk = @estate10 AND c.object_kind = N'PORT'
 AND c.namespace_id = @ns10 AND c.declared_id = (a.id + N'-compose-port') COLLATE Latin1_General_100_BIN2
ORDER BY a.id;
GO

-- ============================ P11: writer lanes (window-aware) ============================
-- Marker literals: E:sql/migrations/implement-remaining-writer-kind-bodies.sql:884-898
-- and E:sql/migrations/implement-dynamic-tool-dispatch.sql:312-315.
-- Expect W0: all marker counts 0; resolve port 0; equity-static op still present.
-- Expect W11: base markers 4 (one per kind read 2,3,4,6), PORT marker 1, TARGET 0.
-- Expect W12/W13: base markers 4, PORT 0 (overwritten), TARGET 1, resolve port 1. [DERIVED DML]
DECLARE @estate11 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @boot11 nvarchar(max) = (
 SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM analysis.v_selected_semantic_definition d
 JOIN source.content_object co ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
 WHERE d.estate_model_pk = @estate11 AND d.object_kind = N'AUTHORITY'
  AND d.declared_id = N'sda-kernel-boot-data-access.v1' COLLATE Latin1_General_100_BIN2);
SELECT N'P11a_kind_markers' AS probe,
 (SELECT COUNT(*) FROM OPENJSON(@boot11, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
   WHERE readId = N'admit-contract-change' AND statement LIKE N'%CONTRACT_CHANGE_DUPLICATE_CONTRACT%') AS contract_W0_0_W11p_1,
 (SELECT COUNT(*) FROM OPENJSON(@boot11, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
   WHERE readId = N'admit-scenario-authoring-change' AND statement LIKE N'%SCENARIO_AUTHORING_EVENT_AUTHORITY_INVALID%') AS scenario_W0_0_W11p_1,
 (SELECT COUNT(*) FROM OPENJSON(@boot11, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
   WHERE readId = N'admit-transformation-change' AND statement LIKE N'%TRANSFORMATION_CHANGE_EXPRESSION_INVALID%') AS transformation_W0_0_W11p_1,
 (SELECT COUNT(*) FROM OPENJSON(@boot11, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
   WHERE readId = N'admit-feature-binding-change' AND statement LIKE N'%FEATURE_BINDING_SCENARIO_NOT_OWNED%') AS feature_W0_0_W11p_1,
 (SELECT COUNT(*) FROM OPENJSON(@boot11, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
   WHERE readId = N'admit-execution-authority-change' AND statement LIKE N'%EXECUTION_AUTHORITY_CHANGE_PORT_NOT_RESOLVED%') AS exec_port_W0_0_W11_1_W12p_0,
 (SELECT COUNT(*) FROM OPENJSON(@boot11, '$.reads') WITH (readId nvarchar(400) '$.readId', statement nvarchar(max) '$.statement')
   WHERE readId = N'admit-execution-authority-change' AND statement LIKE N'%EXECUTION_AUTHORITY_CHANGE_TARGET_NOT_DECLARED%') AS exec_target_W0W11_0_W12p_1;
SELECT N'P11b_resolve_port' AS probe, COUNT(*) AS resolve_port_W0W11_0_W12p_1
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate11 AND d.object_kind = N'PORT'
 AND d.declared_id = N'resolve-admitted-tool-port' COLLATE Latin1_General_100_BIN2;
-- P11c (OPTIONAL, catalog read): which kind-5 installer body won. Expect NULL at
-- W0/W11 (no child dispatch) and 1 at W12+ (dispatch body with targetCapabilityId).
SELECT N'P11c_installer_body' AS probe,
 (SELECT COUNT(*) FROM sys.sql_modules m JOIN sys.procedures p ON p.object_id = m.object_id
   JOIN sys.schemas s ON s.schema_id = p.schema_id
   WHERE s.name = N'model' AND p.name = N'install_execution_authority_change'
    AND m.definition LIKE N'%targetCapabilityId%') AS dispatch_body_W0W11_0_W12p_1;
GO

-- ============================ P12: port_version counts per altitude ============================
-- Expect W0: live-model ports carry envelope versions (+1 compact version on
-- alt-2/alt-3 from the pilot); compose ports exist only for alt-2/alt-3.
-- Expect W13: every live-model port +1 version vs W0 (alt-2/3 gain a redundant
-- second compact version — analysis.md §5), 11 compose ports. [DERIVED DML]
SELECT N'P12_port_versions' AS probe, p.port_id,
 (SELECT COUNT(*) FROM model.port_version pv WHERE pv.port_pk = p.port_pk) AS versions,
 (SELECT COUNT(*) FROM model.port_version pv JOIN model.operation_port_invocation i ON i.port_version_pk = pv.port_version_pk
   WHERE pv.port_pk = p.port_pk) AS links
FROM model.port p
WHERE p.port_id LIKE N'%-live-model-port' OR p.port_id LIKE N'%-compose-port'
ORDER BY p.port_id;
GO

-- ============================ P13: contract registry sanity ============================
-- Expect: >= 859 contracts (verifier-observed count after L1); the 14 altitude
-- contracts (request + 11 outputs + 2 compact) all selected. [DERIVED DML]
DECLARE @estate13 bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
SELECT N'P13a_contract_count' AS probe, COUNT(*) AS contracts_expect_gte_859
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate13 AND d.object_kind = N'CONTRACT';
SELECT N'P13b_altitude_contracts' AS probe, d.declared_id,
 LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @estate13 AND d.object_kind = N'CONTRACT'
 AND (d.declared_id = N'authoring-altitude-model-stubs-request.v1' OR d.declared_id LIKE N'altitude-%-output.v1'
  OR d.declared_id IN (N'altitude-model-request.v1', N'altitude-model-response.v1'))
ORDER BY d.declared_id;
-- Expect 14 rows.
GO

-- ============================ P14: procedures (OPTIONAL catalog cross-checks) ============================
-- Read-only OBJECT_ID existence for every installer the ledger claims is (or is
-- not) installed. Primary signals remain P0..P13; these add procedure-level
-- confirmation. Expect installed_flag 1 for w1/L1/w2 rows at W0; writer rows
-- flip 0 -> 1 at W11/W12. [DERIVED DML]
SELECT N'P14_procedures' AS probe, v.procedure_name, v.expect_W0,
 CASE WHEN OBJECT_ID(v.procedure_name, N'P') IS NULL THEN 0 ELSE 1 END AS installed_flag
FROM (VALUES
 (N'model.install_model_placement_change', 1),
 (N'model.record_candidate_decision', 1),
 (N'model.install_capability_authoring_change', 1),
 (N'model.record_alignment_evaluation', 1),
 (N'model.install_contract_change', 0),
 (N'model.install_scenario_authoring_change', 0),
 (N'model.install_transformation_change', 0),
 (N'model.install_execution_authority_change', 0),
 (N'model.install_feature_binding_change', 0)) v(procedure_name, expect_W0)
ORDER BY v.procedure_name;
GO
