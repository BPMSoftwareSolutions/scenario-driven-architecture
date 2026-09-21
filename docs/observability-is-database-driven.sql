/* ============================================================================
   PROOF: the `capability observe --display` trace is database-driven.

   Runner:
     cd C:\lab\repos\sfx-embody
     node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <this file>

   Every batch below was executed against the live sidefx estate on 2026-09-21
   at estate_model_pk 34, snapshot sha256:1a770ac0…  Observed results are
   recorded above each batch. All batches are READ ONLY.

   THE CLAIM UNDER TEST — this exact output:

     Scenario resolve-equity-market-price-evidence
     ---------------------------------------------
     GIVEN live-equity-price-request  (live-equity-price-request.v1)
     WHEN
       ✓ build-equity-price-binding-request  4.1071 ms
       ... 15 steps ...
     THEN
       ✓ equity-market-price-evidence  (equity-market-price-evidence.v1)

   THE PROOF IS TWO-SIDED. Each element must be PRESENT in the database and
   ABSENT from the renderer. The renderer half is not SQL; it is:

     $ grep -c 'GIVEN\|WHEN\|THEN\|Scenario \|provider \|endpoint \|redacted \|http \|build-equity\|yahoo-finance' \
         languages/csharp/src/ScenarioKernel/bootstrap/DisplayOutput.cs
     0     (all ten, in the 337-line C# renderer that actually ran)

   Chain: capability.semantics.cli.display.transformationId
            -> a declared TRANSFORMATION (16,849 bytes)
            -> reads authority + plan + execution
            -> emits sfx-display-document.v1 blocks
            -> DisplayOutput.cs renders blocks generically
   ============================================================================ */


/* ---- P0  THE CLI DISPLAY DECLARATION --------------------------------------
   OBSERVED: display.transformationId = resolve-equity-market-price-evidence-observe-display.v1
             readings: default=[scenario]  trace=[scenario,mechanic,provider,physical]
   The renderer is never told which capability it is rendering; this row is.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT s.declared_id, d.object_kind,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
)
SELECT 'P0-cli-display-declaration' AS result_set, declared_id,
       JSON_VALUE(envelope,'$.semantics.cli.display.transformationId') AS display_transformation,
       JSON_VALUE(envelope,'$.semantics.cli.display.as')               AS display_as,
       JSON_QUERY(envelope,'$.semantics.cli.readings')                 AS readings
FROM def
WHERE rn=1 AND ISJSON(envelope)=1 AND object_kind='CAPABILITY' AND declared_id='resolve-equity-market-price-evidence';
GO


/* ---- P1  EVERY PRINTED LABEL LIVES IN THE DECLARED TRANSFORMATION ---------
   OBSERVED: all eight YES.
   Paired with the grep above (all zero in the renderer), this is the two-sided
   proof: the vocabulary exists in the database and nowhere in the code.
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT s.declared_id, d.object_kind,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
)
SELECT 'P1-labels-in-database' AS result_set, declared_id, LEN(envelope) AS transformation_bytes,
  CASE WHEN envelope LIKE '%"GIVEN"%'   THEN 'YES' ELSE 'no' END AS lbl_GIVEN,
  CASE WHEN envelope LIKE '%"WHEN"%'    THEN 'YES' ELSE 'no' END AS lbl_WHEN,
  CASE WHEN envelope LIKE '%"THEN"%'    THEN 'YES' ELSE 'no' END AS lbl_THEN,
  CASE WHEN envelope LIKE '%Scenario %' THEN 'YES' ELSE 'no' END AS lbl_Scenario,
  CASE WHEN envelope LIKE '%provider %' THEN 'YES' ELSE 'no' END AS lbl_provider,
  CASE WHEN envelope LIKE '%endpoint %' THEN 'YES' ELSE 'no' END AS lbl_endpoint,
  CASE WHEN envelope LIKE '%redacted %' THEN 'YES' ELSE 'no' END AS lbl_redacted,
  CASE WHEN envelope LIKE '%http %'     THEN 'YES' ELSE 'no' END AS lbl_http
FROM def
WHERE rn=1 AND declared_id='resolve-equity-market-price-evidence-observe-display.v1';
GO


/* ---- P2  THE 15 "WHEN" STEPS ARE THE 15 DECLARED OPERATIONS ---------------
   OBSERVED: 15 rows, positions 0-14, names and order matching the trace
   line for line:
     0 build-equity-price-binding-request      8  observe-fallback-price-exchange
     1 bind-equity-price-provider-credential   9  select-equity-price-route
     2 build-equity-price-exchange-request    10  build-finance15-price-binding-request
     3 observe-equity-price-exchange          11  bind-finance15-price-provider-credential
     4 normalize-equity-price-evidence        12  build-finance15-price-exchange-request
     5 build-fallback-price-binding-request   13  observe-finance15-price-exchange
     6 bind-fallback-price-provider-credential 14 select-finance15-price-route
     7 build-fallback-price-exchange-request
   Position 14 is last, so per compiler.js:155-158 it inherits the scenario
   outcome contract — which P3 shows is equity-market-price-evidence.v1,
   exactly what the trace prints under THEN.
   --------------------------------------------------------------------------- */
WITH cap AS (
  SELECT c.capability_id COLLATE Latin1_General_100_BIN2 AS capability_id, ec.capability_version_pk
  FROM source.current_model cm
  JOIN model.estate_capability ec ON ec.estate_model_pk=cm.estate_model_pk
  JOIN model.capability c ON c.capability_pk=ec.capability_pk
)
SELECT 'P2-when-steps' AS result_set,
       CAST(op.[key] AS int)            AS position,
       JSON_VALUE(op.value,'$.portId')  AS step_printed_in_WHEN,
       JSON_VALUE(op.value,'$.kind')    AS kind
FROM cap
JOIN model.capability_scenario cs ON cs.capability_version_pk=cap.capability_version_pk
JOIN analysis.v_scenario_invocation_closure c ON c.selected_scenario_version_pk=cs.scenario_version_pk
JOIN model.scenario_event se ON se.scenario_version_pk=c.downstream_scenario_version_pk
JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk=se.execution_authority_version_pk
JOIN model.semantic_object_definition d ON d.semantic_object_definition_pk=eav.semantic_object_definition_pk
JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
CROSS APPLY OPENJSON(CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8),'$.semantics.authority.operations') op
WHERE cap.capability_id='resolve-equity-market-price-evidence'
ORDER BY position;
GO


/* ---- P3  GIVEN AND THEN ARE DECLARED CONTRACT ROWS ------------------------
   The fractal is the schema: model.scenario_input is GIVEN,
   model.scenario_event carries the execution authority (WHEN, see P2),
   model.scenario_outcome_contract is THEN.
   OBSERVED: given = live-equity-price-request.v1
             then  = equity-market-price-evidence.v1
   Both match the printed trace exactly.
   --------------------------------------------------------------------------- */
WITH cap AS (
  SELECT c.capability_id COLLATE Latin1_General_100_BIN2 AS capability_id, ec.capability_version_pk
  FROM source.current_model cm
  JOIN model.estate_capability ec ON ec.estate_model_pk=cm.estate_model_pk
  JOIN model.capability c ON c.capability_pk=ec.capability_pk
),
sv AS (
  SELECT cap.capability_id, cs.scenario_version_pk
  FROM cap JOIN model.capability_scenario cs ON cs.capability_version_pk=cap.capability_version_pk
  WHERE cap.capability_id='resolve-equity-market-price-evidence'
)
SELECT 'P3-given-and-then' AS result_set, sv.capability_id,
       ci.contract_id AS given_input_contract,
       co.contract_id AS then_outcome_contract
FROM sv
LEFT JOIN model.scenario_input si  ON si.scenario_version_pk=sv.scenario_version_pk
LEFT JOIN model.contract_version cvi ON cvi.contract_version_pk=si.input_contract_version_pk
LEFT JOIN model.contract ci ON ci.contract_pk=cvi.contract_pk
LEFT JOIN model.scenario_outcome_contract soc ON soc.scenario_version_pk=sv.scenario_version_pk
LEFT JOIN model.contract_version cvo ON cvo.contract_version_pk=soc.contract_version_pk
LEFT JOIN model.contract co ON co.contract_pk=cvo.contract_pk;
GO


/* ---- P4  THE TRACE READING IS DECLARED, NOT CODED -------------------------
   --trace selects altitudes from the capability's declared readings, not from
   a switch in the renderer. Altitudes are the compiled cell altitudes
   (scenario | mechanic | provider | physical, model.d.ts:7).
   --------------------------------------------------------------------------- */
WITH def AS (
  SELECT s.declared_id, d.object_kind,
         CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS envelope,
         ROW_NUMBER() OVER (PARTITION BY d.semantic_object_pk ORDER BY d.semantic_object_definition_pk DESC) AS rn
  FROM model.semantic_object_definition d
  JOIN model.semantic_object s ON s.semantic_object_pk=d.semantic_object_pk
  JOIN source.content_object co ON co.content_object_pk=d.canonical_content_pk
)
SELECT 'P4-declared-readings' AS result_set, def.declared_id,
       JSON_VALUE(r.value,'$.reading')   AS reading,
       JSON_QUERY(r.value,'$.altitudes') AS altitudes
FROM def
CROSS APPLY OPENJSON(JSON_QUERY(def.envelope,'$.semantics.cli.readings')) r
WHERE def.rn=1 AND ISJSON(def.envelope)=1 AND def.object_kind='CAPABILITY'
  AND def.declared_id='resolve-equity-market-price-evidence';
