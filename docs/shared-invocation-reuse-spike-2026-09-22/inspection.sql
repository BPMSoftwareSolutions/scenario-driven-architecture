-- inspection.sql — read-only SELECT probes for the shared-invocation reuse spike.
--
-- What it measures: per-altitude copied live-model port configuration byte sizes
-- (quantifying the copies), operation links, the contract chain per altitude, the
-- shared scenario's input contract identity, and graph-source byte counts per
-- capability. No transaction is opened, no row is written; every statement is a
-- bare SELECT in the proof style of the repoint migration.
--
-- Run from the estate repo (captures belong in %TEMP%, never in docs/):
--   node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\run-migration.mjs <path-to-this-file> > %TEMP%\spike-inspection-before.txt
SET NOCOUNT ON;
-- i0. Graph-source bytes + digests: the altitude subject, the shared model lane,
-- and the three unrelated baselines. Precedent: the DATALENGTH+HASHBYTES recipe
-- in E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:86-101.
SELECT N'i0_graph_bytes' AS result_set, g.capability_id,
  LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
    CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)) AS graph_digest,
  DATALENGTH(g.graph_source) AS graph_source_bytes
FROM analysis.capability_graph_source(N'authoring-altitude-model-stubs', 1, NULL) g
UNION ALL
SELECT N'i0_graph_bytes', g.capability_id,
  LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
    CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)),
  DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'obtain-governed-model-response', 1, NULL) g
UNION ALL
SELECT N'i0_graph_bytes', g.capability_id,
  LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
    CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)),
  DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'say-hello-world', 1, NULL) g
UNION ALL
SELECT N'i0_graph_bytes', g.capability_id,
  LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
    CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)),
  DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'resolve-equity-market-price-evidence', 1, NULL) g
UNION ALL
SELECT N'i0_graph_bytes', g.capability_id,
  LOWER(CONVERT(varchar(64), HASHBYTES('SHA2_256',
    CONVERT(varbinary(max), CONVERT(varchar(max), g.graph_source) COLLATE Latin1_General_100_BIN2_UTF8)), 2)),
  DATALENGTH(g.graph_source)
FROM analysis.capability_graph_source(N'route-two-child-proof', 1, NULL) g
ORDER BY capability_id;
GO
-- i1. Per-altitude port configuration byte sizes: the eleven copied live-model
-- envelopes plus the eleven compose adapters, and the ONE shared live-model
-- envelope they were copied from. DATALENGTH over nvarchar counts UTF-16 bytes
-- (2 per character); the configuration column is the copied member verbatim
-- (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:207-210).
SELECT N'i1_altitude_port_config_bytes' AS result_set, d.declared_id AS port_id,
  JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') AS platform_capability_id,
  DATALENGTH(JSON_QUERY(d.definition_json, '$.semantics.configuration')) AS configuration_bytes_utf16,
  DATALENGTH(d.definition_json) AS definition_bytes_utf16,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') AS request_path,
  CASE WHEN JSON_QUERY(d.definition_json, '$.semantics.configuration.invocationCondition') IS NULL THEN N'ABSENT' ELSE N'PRESENT' END AS invocation_condition,
  CASE WHEN d.definition_json LIKE N'%LOC_GEMINI_API_KEY%' THEN N'PRESENT' ELSE N'ABSENT' END AS credential_reference,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
  AND d.object_kind = N'PORT'
  AND d.namespace_id = N'sidefx:capability:authoring-altitude-model-stubs'
ORDER BY d.declared_id;
GO
SELECT N'i1_copy_totals' AS result_set,
  SUM(CASE WHEN d.declared_id LIKE N'%-live-model-port' THEN DATALENGTH(JSON_QUERY(d.definition_json, '$.semantics.configuration')) ELSE 0 END) AS live_model_config_bytes_utf16,
  SUM(CASE WHEN d.declared_id LIKE N'%-live-model-port' THEN 1 ELSE 0 END) AS live_model_ports,
  SUM(CASE WHEN d.declared_id LIKE N'%-compose-port' THEN 1 ELSE 0 END) AS compose_ports,
  SUM(CASE WHEN d.definition_json LIKE N'%LOC_GEMINI_API_KEY%' THEN 1 ELSE 0 END) AS credential_reference_ports
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
  AND d.object_kind = N'PORT'
  AND d.namespace_id = N'sidefx:capability:authoring-altitude-model-stubs';
GO
SELECT N'i1_shared_port_config_bytes' AS result_set, d.declared_id AS port_id,
  DATALENGTH(JSON_QUERY(d.definition_json, '$.semantics.configuration')) AS configuration_bytes_utf16,
  DATALENGTH(d.definition_json) AS definition_bytes_utf16,
  JSON_VALUE(d.definition_json, '$.semantics.configuration.requestPath') AS request_path,
  LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
  AND d.object_kind = N'PORT'
  AND d.namespace_id = N'sidefx:capability:obtain-governed-model-response'
  AND d.declared_id = N'obtain-governed-model-response-port';
GO
-- i2. Operation links per altitude authority: which port (or scenario) each
-- operation invokes. Precedent: E:sql/migrations/declare-agent-capability.sql:398-412.
SELECT N'i2_altitude_operation_links' AS result_set, s.scenario_id,
  eo.ordinal, eo.operation_kind, eo.operation_id, p.port_id,
  target.scenario_id AS target_scenario_id,
  JSON_VALUE(ea_env.definition_json, '$.semantics.configuration.requestPath') AS linked_port_request_path
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk
  AND ec.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
JOIN model.capability_scenario cs ON cs.capability_version_pk = ec.capability_version_pk
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
JOIN model.execution_operation eo ON eo.execution_authority_version_pk = eav.execution_authority_version_pk
LEFT JOIN model.operation_port_invocation opi ON opi.execution_operation_pk = eo.execution_operation_pk
LEFT JOIN model.port_version pv ON pv.port_version_pk = opi.port_version_pk
LEFT JOIN model.port p ON p.port_pk = pv.port_pk
LEFT JOIN model.operation_scenario_invocation osi ON osi.execution_operation_pk = eo.execution_operation_pk
LEFT JOIN model.scenario_version tsv ON tsv.scenario_version_pk = osi.target_scenario_version_pk
LEFT JOIN model.scenario target ON target.scenario_pk = tsv.scenario_pk
LEFT JOIN analysis.v_selected_semantic_definition ea_env
  ON ea_env.estate_model_pk = ec.estate_model_pk AND ea_env.object_kind = N'PORT'
  AND ea_env.namespace_id = N'sidefx:capability:authoring-altitude-model-stubs'
  AND ea_env.declared_id = p.port_id COLLATE Latin1_General_100_BIN2
WHERE c.capability_id = N'authoring-altitude-model-stubs'
ORDER BY s.scenario_id, eo.ordinal;
GO
-- i3. Contract chain per altitude: input/output contracts, root/terminal flags.
-- Precedent: E:sql/migrations/declare-authoring-altitude-model-stubs.sql:364-380.
SELECT N'i3_altitude_contract_chain' AS result_set, s.scenario_id,
  si.input_id, cti.contract_id AS input_contract,
  so.outcome_id, cto.contract_id AS outcome_contract,
  CONVERT(bit, so.terminal) AS terminal,
  CASE WHEN crs.scenario_pk IS NULL THEN CONVERT(bit, 0) ELSE CONVERT(bit, 1) END AS is_root,
  ea.execution_authority_id AS event_authority_id
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk
  AND ec.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
JOIN model.capability_scenario cs ON cs.capability_version_pk = ec.capability_version_pk
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.scenario_input si ON si.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.contract_version cvi ON cvi.contract_version_pk = si.input_contract_version_pk
LEFT JOIN model.contract cti ON cti.contract_pk = cvi.contract_pk
LEFT JOIN model.scenario_outcome so ON so.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.scenario_outcome_contract soc ON soc.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.contract_version cvo ON cvo.contract_version_pk = soc.contract_version_pk
LEFT JOIN model.contract cto ON cto.contract_pk = cvo.contract_pk
LEFT JOIN model.scenario_event se ON se.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
LEFT JOIN model.execution_authority ea ON ea.execution_authority_pk = eav.execution_authority_pk
LEFT JOIN model.capability_root_scenario crs ON crs.capability_version_pk = ec.capability_version_pk AND crs.scenario_pk = s.scenario_pk
WHERE c.capability_id = N'authoring-altitude-model-stubs'
ORDER BY s.scenario_id;
GO
-- i4. Shared-scenario faces: the input contract identity the spike builder must
-- shape, and the outcome contract identity the spike shaper must consume.
SELECT N'i4_shared_scenario_faces' AS result_set, s.scenario_id,
  si.input_id, cti.contract_id AS input_contract,
  so.outcome_id, cto.contract_id AS outcome_contract,
  CONVERT(bit, so.terminal) AS terminal
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk
  AND ec.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
JOIN model.capability_scenario cs ON cs.capability_version_pk = ec.capability_version_pk
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.scenario_input si ON si.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.contract_version cvi ON cvi.contract_version_pk = si.input_contract_version_pk
LEFT JOIN model.contract cti ON cti.contract_pk = cvi.contract_pk
LEFT JOIN model.scenario_outcome so ON so.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.scenario_outcome_contract soc ON soc.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.contract_version cvo ON cvo.contract_version_pk = soc.contract_version_pk
LEFT JOIN model.contract cto ON cto.contract_pk = cvo.contract_pk
WHERE c.capability_id = N'obtain-governed-model-response'
ORDER BY s.scenario_id;
GO
-- i5. Port-version counts per port: copies multiply versions; the shared port
-- versions once. Precedent: E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:211-221.
SELECT N'i5_port_version_counts' AS result_set, pn.namespace_id, p.port_id,
  COUNT(pv.port_version_pk) AS port_versions,
  MAX(pv.port_version_pk) AS latest_port_version_pk
FROM model.port p
JOIN model.identity_namespace pn ON pn.namespace_pk = p.namespace_pk
LEFT JOIN model.port_version pv ON pv.port_pk = p.port_pk
WHERE pn.namespace_id IN (N'sidefx:capability:authoring-altitude-model-stubs', N'sidefx:capability:obtain-governed-model-response')
GROUP BY pn.namespace_id, p.port_id
ORDER BY pn.namespace_id, p.port_id;
GO
-- i6. Invocation closure of the altitude capability version: own scenarios only
-- before the spike; the shared scenario (and its downstream) after the relink.
-- Precedent: E:sql/migrations/declare-agent-capability.sql:413-418.
SELECT N'i6_altitude_closure' AS result_set, s.scenario_id AS downstream_scenario_id,
  MIN(cl.minimum_depth) AS minimum_depth,
  cti.contract_id AS downstream_input_contract,
  cto.contract_id AS downstream_outcome_contract
FROM model.capability c
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk
  AND ec.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
JOIN analysis.v_scenario_invocation_closure cl ON cl.capability_version_pk = ec.capability_version_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk = cl.downstream_scenario_version_pk
JOIN model.scenario s ON s.scenario_pk = sv.scenario_pk
LEFT JOIN model.scenario_input si ON si.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.contract_version cvi ON cvi.contract_version_pk = si.input_contract_version_pk
LEFT JOIN model.contract cti ON cti.contract_pk = cvi.contract_pk
LEFT JOIN model.scenario_outcome_contract soc ON soc.scenario_version_pk = sv.scenario_version_pk
LEFT JOIN model.contract_version cvo ON cvo.contract_version_pk = soc.contract_version_pk
LEFT JOIN model.contract cto ON cto.contract_pk = cvo.contract_pk
WHERE c.capability_id = N'authoring-altitude-model-stubs'
GROUP BY s.scenario_id, cti.contract_id, cto.contract_id
ORDER BY minimum_depth, downstream_scenario_id;
GO
-- i7. Assembled graph counts for the altitude capability: scenarios, authorities,
-- port bindings, transformations, contract authorities. Precedent:
-- SDA:docs/authoring-altitude-model-stubs-2026-09-21/analysis.md:120-127.
SELECT N'i7_graph_counts' AS result_set,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.scenarios')) AS scenarios,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.executionAuthorities')) AS execution_authorities,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.interfaceAuthority.portBindings')) AS port_bindings,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.semanticTransformations')) AS transformations,
  (SELECT COUNT(*) FROM OPENJSON(g.graph_source, '$.contractAuthorities.contracts')) AS contract_authorities,
  JSON_VALUE(g.graph_source, '$.rootScenarioId') AS root_scenario_id,
  DATALENGTH(g.graph_source) AS graph_source_bytes
FROM analysis.capability_graph_source(N'authoring-altitude-model-stubs', 1, NULL) g;
GO
-- i8. Credential-reference spread: how many selected port definitions embed the
-- vault reference today (eleven copies + the one shared original).
SELECT N'i8_credential_spread' AS result_set, d.namespace_id,
  COUNT(*) AS ports_with_credential_reference
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1)
  AND d.object_kind = N'PORT'
  AND d.definition_json LIKE N'%LOC_GEMINI_API_KEY%'
GROUP BY d.namespace_id
ORDER BY d.namespace_id;
