/* ============================================================================
   Circuit blueprint verification — EXECUTED, not proposed.

   Runner:
     cd C:\lab\repos\sfx-embody
     node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <this file>

   The runner splits on GO, runs each batch on one connection, and prints every
   recordset, naming it from the `result_set` column. All batches below are
   READ ONLY. No batch takes the model-write applock and none writes.

   Every query here was run against the live sidefx estate on 2026-09-21 at
   estate_model_pk = 34, snapshot sha256:1a770ac0795d10665a88166f8d8c968dc5b2d030fdfab2b837aa6071d135f9e9.
   Observed results are recorded in the comment above each batch.

   Schema is lifted from sfx-embody/sql/schema/assemble-execution-declarations.sql
   (the `cap` CTE at :28-34 and the `reachable` CTE at :83-94), not inferred.
   Two structural facts shape everything:
     * operations are JSON, not rows:
         OPENJSON(content_bytes, '$.semantics.authority.operations')
         array order = CAST(op.[key] AS int), 0-based, so last = count - 1
     * some envelopes are not valid JSON, so JSON_VALUE must be guarded by
       CASE WHEN ISJSON(...)=1 — an unguarded call fails the whole batch with
       "JSON text is not properly formatted" (msg 13609).
   ============================================================================ */


/* ---- V0  THE PIN -----------------------------------------------------------
   Anchors every other result. Must equal evidence.snapshotId from
   `sfx capability observe <id> --json`.
   OBSERVED: estate_model_pk 34, snapshot sha256:1a770ac0…  (matches the CLI)
   --------------------------------------------------------------------------- */
SELECT 'V0-pin' AS result_set, m.estate_model_pk,
       'sha256:'+LOWER(CONVERT(varchar(64),s.snapshot_digest,2))         AS snapshot_id,
       'sha256:'+LOWER(CONVERT(varchar(64),m.mapping_manifest_digest,2)) AS projection_digest
FROM source.current_model cm
JOIN source.estate_model    m ON m.estate_model_pk=cm.estate_model_pk
JOIN source.estate_snapshot s ON s.estate_snapshot_pk=m.estate_snapshot_pk
WHERE cm.singleton_id=1;
GO


/* ---- V1  OPERATION-KIND CENSUS ---------------------------------------------
   declared-operation-carrier.mjs:66-92 honours only invoke-port and
   invoke-scenario; anything else throws ESTATE_OPERATION_NOT_SUPPORTED.
   OBSERVED: invoke-port 1811 | invoke-scenario 509 | project-state 5
   ==> 5 declared operations would throw on the bootstrap carrier path.
   --------------------------------------------------------------------------- */
WITH cap AS (
  SELECT ec.estate_model_pk, c.capability_pk,
         c.capability_id COLLATE Latin1_General_100_BIN2 AS capability_id,
         ec.capability_version_pk
  FROM source.current_model cm
  JOIN model.estate_capability ec ON ec.estate_model_pk=cm.estate_model_pk
  JOIN model.capability c ON c.capability_pk=ec.capability_pk
),
ops AS (
  SELECT cap.capability_id, eav.execution_authority_version_pk AS authority_pk,
         CAST(op.[key] AS int) AS position,
         JSON_VALUE(op.value,'$.portId') AS port_id,
         JSON_VALUE(op.value,'$.kind')   AS operation_kind,
         COUNT(*) OVER (PARTITION BY eav.execution_authority_version_pk) AS operation_count
  FROM cap
  JOIN model.capability_scenario cs ON cs.capability_version_pk=cap.capability_version_pk
  JOIN analysis.v_scenario_invocation_closure c ON c.selected_scenario_version_pk=cs.scenario_version_pk
  JOIN model.scenario_event se ON se.scenario_version_pk=c.downstream_scenario_version_pk
  JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk=se.execution_authority_version_pk
  JOIN model.semantic_object_definition d ON d.semantic_object_definition_pk=eav.semantic_object_definition_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
  CROSS APPLY OPENJSON(CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8),'$.semantics.authority.operations') op
)
SELECT 'V1-kind-census' AS result_set, ISNULL(operation_kind,'(null)') AS operation_kind, COUNT(*) AS n
FROM ops GROUP BY operation_kind ORDER BY n DESC;
GO


/* ---- V2  WHICH PORTS OCCUPY THE OUTCOME POSITION ---------------------------
   compiler.js:155-158 — the LAST operation inherits the scenario's outcome
   contract; every earlier one is typed semantic-value.v1 (admits any JSON).
   This is the "who can author a scenario outcome" inventory.
   OBSERVED: 307 distinct ports sit terminal.
             top: model-provider-protocol-projection-port (16, 1 capability)
   --------------------------------------------------------------------------- */
WITH cap AS (
  SELECT ec.estate_model_pk, c.capability_pk,
         c.capability_id COLLATE Latin1_General_100_BIN2 AS capability_id,
         ec.capability_version_pk
  FROM source.current_model cm
  JOIN model.estate_capability ec ON ec.estate_model_pk=cm.estate_model_pk
  JOIN model.capability c ON c.capability_pk=ec.capability_pk
),
ops AS (
  SELECT cap.capability_id, eav.execution_authority_version_pk AS authority_pk,
         CAST(op.[key] AS int) AS position,
         JSON_VALUE(op.value,'$.portId') AS port_id,
         COUNT(*) OVER (PARTITION BY eav.execution_authority_version_pk) AS operation_count
  FROM cap
  JOIN model.capability_scenario cs ON cs.capability_version_pk=cap.capability_version_pk
  JOIN analysis.v_scenario_invocation_closure c ON c.selected_scenario_version_pk=cs.scenario_version_pk
  JOIN model.scenario_event se ON se.scenario_version_pk=c.downstream_scenario_version_pk
  JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk=se.execution_authority_version_pk
  JOIN model.semantic_object_definition d ON d.semantic_object_definition_pk=eav.semantic_object_definition_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
  CROSS APPLY OPENJSON(CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8),'$.semantics.authority.operations') op
)
SELECT 'V2-terminal-by-port' AS result_set, port_id,
       COUNT(*) AS times_terminal, COUNT(DISTINCT capability_id) AS capabilities
FROM ops WHERE position=operation_count-1 AND port_id IS NOT NULL
GROUP BY port_id ORDER BY COUNT(*) DESC;
GO


/* ---- V3  PORT -> PLATFORM CAPABILITY BINDING CENSUS ------------------------
   A declared port is bound to a platform capability by its own semantics
   envelope: { configuration, platformCapabilityId, portId }.
   OBSERVED: 31 platform capabilities bound.
       sda-authority-transformation-port.v1           907 ports
       sda-projected-capability-invocation-port.v2     70
       sda-embodiment-plan-port.v1                     53
       sda-filesystem-artifact-store.v1                17
       sda-governed-repository-observation-port.v1      7
       sda-governed-http-exchange-port.v1               5
       sda-schema-contract-admission.v1                 2
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT d.semantic_object_pk, s.declared_id,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
),
portenv AS (
  SELECT def.declared_id AS port_id,
         CASE WHEN ISJSON(def.envelope)=1 THEN def.envelope END AS envelope
  FROM def JOIN model.port p ON p.semantic_object_pk=def.semantic_object_pk
  WHERE def.rn=1
),
portbind AS (
  SELECT port_id,
         JSON_VALUE(envelope,'$.semantics.platformCapabilityId')      AS platform_capability_id,
         JSON_VALUE(envelope,'$.semantics.configuration.resultMode')  AS result_mode,
         JSON_VALUE(envelope,'$.semantics.configuration.resultPath')  AS result_path,
         JSON_VALUE(envelope,'$.semantics.configuration.lineageMode') AS lineage_mode
  FROM portenv WHERE envelope IS NOT NULL
)
SELECT 'V3-platform-census' AS result_set,
       ISNULL(platform_capability_id,'(none)') AS platform_capability_id, COUNT(*) AS ports
FROM portbind GROUP BY platform_capability_id ORDER BY COUNT(*) DESC;
GO


/* ---- V4  IS THE GENERIC LLM CONNECTOR USED AT ALL? -------------------------
   kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json
   declares sda-generic-llm-connector-port.v1 (kind event-port, ADMITTED).
   OBSERVED: ports_binding_llm_connector = 0
   ==> NO port in this estate binds it. The model is NOT reached through the
       generic LLM connector here. Any finding about
       generic-llm-connector-provider.mjs (e.g. the unread acceptanceClaimed
       field) is about code this estate does not execute.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT d.semantic_object_pk, s.declared_id,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
),
portenv AS (
  SELECT def.declared_id AS port_id,
         CASE WHEN ISJSON(def.envelope)=1 THEN def.envelope END AS envelope
  FROM def JOIN model.port p ON p.semantic_object_pk=def.semantic_object_pk
  WHERE def.rn=1
),
portbind AS (
  SELECT port_id, JSON_VALUE(envelope,'$.semantics.platformCapabilityId') AS platform_capability_id
  FROM portenv WHERE envelope IS NOT NULL
)
SELECT 'V4-llm-bound-count' AS result_set, COUNT(*) AS ports_binding_llm_connector
FROM portbind
WHERE platform_capability_id LIKE '%llm%' OR platform_capability_id LIKE '%cognit%'
   OR platform_capability_id LIKE '%model%';
GO


/* ---- V5  EVERY PORT THAT BINDS ITS RESULT INTO THE OUTCOME -----------------
   resultMode is declared per port. consumer-interface-authority.schema.json:108-146
   admits "bind-outcome" | "replace-carrier".
   OBSERVED: 46 ports declare bind-outcome, ALL via
             sda-projected-capability-invocation-port.v2, ALL retain-nested-execution.
             Three of them bind model evidence:
               obtain-scenario-meaning-testimony          -> modelEvidence
               obtain-scenario-solution-testimony         -> modelEvidence
               obtain-governed-model-response-execution-port -> directExecutionEvidence
   THIS IS THE MODEL-EVAL POPULATION.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT d.semantic_object_pk, s.declared_id,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
),
portenv AS (
  SELECT def.declared_id AS port_id,
         CASE WHEN ISJSON(def.envelope)=1 THEN def.envelope END AS envelope
  FROM def JOIN model.port p ON p.semantic_object_pk=def.semantic_object_pk
  WHERE def.rn=1
),
portbind AS (
  SELECT port_id,
         JSON_VALUE(envelope,'$.semantics.platformCapabilityId')      AS platform_capability_id,
         JSON_VALUE(envelope,'$.semantics.configuration.resultMode')  AS result_mode,
         JSON_VALUE(envelope,'$.semantics.configuration.resultPath')  AS result_path,
         JSON_VALUE(envelope,'$.semantics.configuration.lineageMode') AS lineage_mode
  FROM portenv WHERE envelope IS NOT NULL
)
SELECT 'V5-bind-outcome' AS result_set, port_id, platform_capability_id, result_path, lineage_mode
FROM portbind WHERE result_mode='bind-outcome' ORDER BY result_path, port_id;
GO


/* ---- V6  TESTIMONY PERSISTENCE ---------------------------------------------
   scheduler.js:458-471 builds cell-execution-testimony.v1 with providerProfileId
   and outcomeDigest = sha256(value). Attribution is a digest join, not a field
   on the value — the provider supplies only outcomeValue/outcomeVariant/
   disposition (scheduler.js:27-38) and cannot forge it.
   This batch finds whether that testimony is also stored estate-side.
   --------------------------------------------------------------------------- */
SELECT 'V6-testimony-objects' AS result_set, s.name AS [schema], o.name AS [object], o.type_desc
FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id
WHERE o.type IN ('U','V')
  AND (o.name LIKE '%testimony%' OR o.name LIKE '%evidence%' OR o.name LIKE '%observation%')
ORDER BY s.name, o.name;
