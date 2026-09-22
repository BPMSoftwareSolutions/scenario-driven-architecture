# Inspection SQL — MCP capability surface and estate database expressiveness

Read-only research artifact, 2026-09-22. Every statement below was executed live against the
estate (`sidefx` database, current model 34, PUBLISHED) through
`node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs <file>`
from the estate root (`C:\lab\repos\sfx-embody`), each batch inside one transaction ending in
`ROLLBACK`. No row was written. The batch files are under
`%TEMP%\opencode\mcp-expressiveness\` (listed in the validation log); console output was retained
only in that session.

This file is the SQL companion to `mcp-capability-audit.md`, `database-expressiveness-inventory.md`
and `revised-tool-plan.md` in this directory: it shows the live rows behind those documents so the
team can re-check them without re-deriving the schema.

## Shared conventions

- Each query set is self-contained. The default `@capability_id` is
  `N'deliver-capability-change-mcp'`; swap `N'deliver-capsule-estate-mcp'` for the sibling (both
  values were run for areas 1 and 3), or widen the predicate to a `VALUES`/`IN` list for both.
- `@model` is `source.current_model` singleton 1; capability facts are scoped through
  `model.estate_capability` so only the current generation is read.
- The first column of every result set is a `result_set` label; with the lifecycle runner it names
  the printed result set.
- Envelope and schema bytes are UTF-8 in `source.content_object.content_bytes`; the canonical
  decode (same as `altitude-inspect-sql.md`) is
  `CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2`.
- `nvarchar`/`varchar` columns in `model.*` use `Latin1_General_100_BIN2`; mixing them with
  literals in `STRING_AGG` needs `COLLATE DATABASE_DEFAULT` (area 5 does this).
- `JSON_VALUE` returns NULL for values longer than 4,000 characters (read statements): extract long
  values with `OPENJSON(...) WITH (col nvarchar(max) '$.path')`, and JSON objects/arrays with the
  `AS JSON` suffix on the `WITH` column (areas 4–6).
- The boot AUTHORITY body is content-addressed: the selected definition's envelope carries only
  `$.semantics.contentDigest`; the body itself is the `source.content_object` with that digest and
  its root keys are `reads`, `changeKinds`, `changeAdmissions`, `changeOperations`, `changeContracts`
  (`runtimeResolution`, `sourceKinds`, `sessionPolicy`, `guardSuspensions` also live there).
- To reproduce as a lifecycle batch, wrap each query set in `BEGIN TRANSACTION;` … `ROLLBACK TRANSACTION;`
  (or append `GO`-separated `COMMIT` only when intentionally installing — never in this file).

Validation summary (all areas validated live; ROLLBACK each run):

| Area | Statement | Result (default id) |
| --- | --- | --- |
| 1 | capability identity / feature / scenarios / contracts / interface / tool descriptors | validated: 1 identity, 2 feature versions, 4 scenarios, 5 vs 2 contracts, 1 interface (cli), 4 vs 5 descriptors |
| 2 | retired projected bindings live state + capability projection state | validated: 4/4 cap-change fail closed, capsule 0 projected ports, estate-wide `bindingRef` count 0 |
| 3 | contracts-as-rows, closure, contractAuthorities projection, candidate contract homes | validated: 8 rows, 94 closure rows, 2 projections, candidates only in `changeContracts` |
| 4 | boot authority reads/kinds/admissions/operations/contracts + JSON paths | validated: 12 reads, 4 kinds, 4 admissions, 4 operations, 16 contracts, 4 installer procs |
| 5 | read ids → analysis objects, TVF signatures, assembled declaration view | validated: 12 usage rows, 8 parameter rows, 6 declaration entries across the two MCP caps |
| 6 | tool catalog authority, TOOL rows, list-tools/admit-tool-call, registration rows | validated: 31 catalog entries, 31 TOOL rows, live ADMITTED/HELD admission |
| 7 | command verbs, telemetry authority self-test, fixtures, projection authority | validated: 12 verbs, 42/20/5 telemetry facts, 9 MCP fixtures, 3 projection targets |
| 8 | catalog duplication and registration redundancy | validated: 31/31 exact duplicate, 0 mismatches, registration rows all present |

---

## Area 1 — the two MCP capabilities: identity, feature, envelope, interface authority, contracts, scenarios, tool descriptors

**Purpose.** Show, for the capability named by `@capability_id`, its identity and meaning envelope,
its feature identity/profile and pinned scenarios, its scenarios and their contracts, the assembled
`interfaces.authority.json`, and the tool descriptors where they actually live (declared
transformation literals), plus the capsule result-contract constraint that enforces the tool set.

```sql
DECLARE @capability_id nvarchar(400) = N'deliver-capability-change-mcp';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capPk bigint, @capSo bigint, @capVer bigint, @capSod bigint;
SELECT @capPk = c.capability_pk, @capSo = c.semantic_object_pk, @capVer = ec.capability_version_pk, @capSod = ec.semantic_object_definition_pk
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
WHERE c.capability_id = @capability_id;

SELECT 'a1_identity' AS result_set, c.capability_pk, n.namespace_id, c.capability_id, c.object_kind, c.feature_pk,
       ec.capability_version_pk, ec.semantic_object_definition_pk,
       'sha256:' + LOWER(CONVERT(varchar(64), sod.definition_digest, 2)) AS definition_digest,
       'sha256:' + LOWER(CONVERT(varchar(64), co.content_digest, 2)) AS content_digest, co.byte_length,
       JSON_VALUE(dec.source_text, '$.format') AS format,
       JSON_VALUE(dec.source_text, '$.address.namespace') AS address_namespace,
       JSON_VALUE(dec.source_text, '$.semantics.authority.name') AS authority_name,
       JSON_VALUE(dec.source_text, '$.semantics.authority.rootScenarioId') AS root_scenario_id,
       JSON_VALUE(dec.source_text, '$.semantics.authority.userStory.intent') AS user_story_intent,
       CASE WHEN JSON_QUERY(dec.source_text, '$.semantics.cli') IS NULL THEN 0 ELSE 1 END AS has_cli,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.scenario_members')) AS scenario_members
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
JOIN model.semantic_object_definition sod ON sod.semantic_object_definition_pk = ec.semantic_object_definition_pk
JOIN source.content_object co ON co.content_object_pk = sod.canonical_content_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) dec
WHERE c.capability_id = @capability_id;

SELECT 'a1_feature_versions' AS result_set, f.feature_id, fv.feature_version_pk, fv.source_profile, fv.name,
       'sha256:' + LOWER(CONVERT(varchar(64), fv.definition_digest, 2)) AS definition_digest, co.byte_length,
       JSON_VALUE(dec.source_text, '$.address.namespace') AS address_namespace,
       JSON_VALUE(dec.source_text, '$.semantics.name') AS envelope_name,
       JSON_VALUE(dec.source_text, '$.semantics.description') AS envelope_description,
       JSON_VALUE(dec.source_text, '$.semantics.source_path') AS source_path,
       JSON_VALUE(dec.source_text, '$.semantics.content_digest') AS feature_content_digest,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.scenarios')) AS declared_scenarios,
       (SELECT COUNT(*) FROM model.feature_scenario fs WHERE fs.feature_version_pk = fv.feature_version_pk) AS pinned_scenarios
FROM model.feature f
JOIN model.feature_version fv ON fv.feature_pk = f.feature_pk
JOIN model.semantic_object_definition sod ON sod.semantic_object_definition_pk = fv.semantic_object_definition_pk
JOIN source.content_object co ON co.content_object_pk = sod.canonical_content_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) dec
WHERE f.feature_id = @capability_id
ORDER BY fv.feature_version_pk;

SELECT 'a1_scenarios' AS result_set, s.scenario_id, cs.scenario_version_pk, sv.source_profile,
       (SELECT COUNT(*) FROM model.scenario_input si WHERE si.scenario_version_pk = cs.scenario_version_pk) AS inputs,
       (SELECT COUNT(*) FROM model.scenario_event se WHERE se.scenario_version_pk = cs.scenario_version_pk) AS events,
       (SELECT COUNT(*) FROM model.scenario_outcome so WHERE so.scenario_version_pk = cs.scenario_version_pk) AS outcomes,
       CONVERT(bit, CASE WHEN EXISTS (SELECT 1 FROM model.capability_root_scenario rs
         WHERE rs.capability_version_pk = @capVer AND rs.scenario_pk = cs.scenario_pk) THEN 1 ELSE 0 END) AS is_root
FROM model.capability_scenario cs
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk = cs.scenario_version_pk
WHERE cs.capability_version_pk = @capVer
ORDER BY s.scenario_id;

SELECT 'a1_face_contracts' AS result_set, ct.contract_id, cv.contract_version_pk, cv.schema_reference_state,
       so.schema_object_pk, 'sha256:' + LOWER(CONVERT(varchar(64), so.content_digest, 2)) AS schema_digest,
       so.dialect, sco.byte_length AS schema_bytes
FROM model.contract ct
JOIN model.contract_version cv ON cv.contract_pk = ct.contract_pk
LEFT JOIN model.schema_object so ON so.schema_object_pk = cv.schema_object_pk
LEFT JOIN source.content_object sco ON sco.content_object_pk = so.content_object_pk
WHERE cv.contract_version_pk IN (
  SELECT si.input_contract_version_pk FROM model.scenario_input si
  JOIN model.capability_scenario cs ON cs.scenario_version_pk = si.scenario_version_pk
  WHERE cs.capability_version_pk = @capVer AND si.input_contract_version_pk IS NOT NULL
  UNION
  SELECT soc.contract_version_pk FROM model.scenario_outcome_contract soc
  JOIN model.capability_scenario cs ON cs.scenario_version_pk = soc.scenario_version_pk
  WHERE cs.capability_version_pk = @capVer)
ORDER BY ct.contract_id;

SELECT 'a1_interface_authority' AS result_set, vd.entry_id,
       JSON_VALUE(vd.document, '$.interfaceAuthorityType') AS interface_authority_type,
       JSON_VALUE(vd.document, '$.interfaces[0].interfaceId') AS interface_id,
       JSON_VALUE(vd.document, '$.interfaces[0].kind') AS interface_kind,
       JSON_VALUE(vd.document, '$.interfaces[0].platformCapabilityId') AS platform_capability_id,
       (SELECT COUNT(*) FROM OPENJSON(vd.document, '$.portBindings')) AS port_bindings,
       (SELECT COUNT(*) FROM OPENJSON(vd.document, '$.portBindings') pb
        WHERE JSON_VALUE(pb.value, '$.platformCapabilityId') = N'sda-projected-capability-invocation-port.v2') AS projected_invocation_bindings
FROM analysis.capability_execution_declaration(@capability_id, N'sidefx:capabilities', 1) vd
WHERE vd.entry_id = N'interfaces.authority.json';

SELECT 'a1_tool_descriptors_cap_change' AS result_set, d.declared_id AS transformation_id,
       JSON_VALUE(t.value, '$.fields.name.value') AS tool_name,
       JSON_VALUE(t.value, '$.fields.title.value') AS title,
       JSON_VALUE(t.value, '$.fields.boundCapabilityId.value') AS bound_capability_id,
       JSON_VALUE(t.value, '$.fields.inputContract.value') AS input_contract,
       JSON_VALUE(t.value, '$.fields.readOnlyHint.value') AS read_only_hint,
       JSON_VALUE(t.value, '$.fields.destructiveHint.value') AS destructive_hint,
       CASE WHEN JSON_QUERY(t.value, '$.fields.inputSchema') IS NULL THEN 0 ELSE 1 END AS has_input_schema
FROM analysis.v_selected_semantic_definition d
JOIN model.identity_namespace n ON n.namespace_pk = d.namespace_pk
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.expression.value.fields.payload.fields.tools.items')) t
WHERE d.estate_model_pk = @model AND d.object_kind = 'TRANSFORMATION'
  AND n.namespace_id = N'sidefx:capability:' + @capability_id
ORDER BY tool_name;

SELECT 'a1_tool_descriptors_capsule' AS result_set, d.declared_id AS transformation_id,
       JSON_VALUE(t.value, '$.name') AS tool_name,
       JSON_VALUE(t.value, '$.title') AS title,
       JSON_VALUE(t.value, '$.operation') AS operation,
       JSON_VALUE(t.value, '$.capabilityOperation') AS capability_operation,
       JSON_VALUE(t.value, '$.annotations.readOnlyHint') AS read_only_hint,
       JSON_VALUE(t.value, '$.annotations.destructiveHint') AS destructive_hint,
       JSON_VALUE(t.value, '$.inputSchema.type') AS input_schema_type,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(t.value, '$.inputSchema.properties'))) AS input_schema_properties
FROM analysis.v_selected_semantic_definition d
JOIN model.identity_namespace n ON n.namespace_pk = d.namespace_pk
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.expression.fields.mcp.value.tools')) t
WHERE d.estate_model_pk = @model AND d.object_kind = 'TRANSFORMATION'
  AND n.namespace_id = N'sidefx:capability:' + @capability_id
ORDER BY tool_name;

SELECT 'a1_mcp_envelope_capsule' AS result_set, d.declared_id AS transformation_id,
       JSON_VALUE(d.definition_json, '$.semantics.expression.fields.mcp.value.protocolVersion') AS protocol_version,
       JSON_VALUE(d.definition_json, '$.semantics.expression.fields.mcp.value.serverIdentity.name') AS server_name,
       JSON_VALUE(d.definition_json, '$.semantics.expression.fields.mcp.value.serverIdentity.version') AS server_version,
       JSON_VALUE(d.definition_json, '$.semantics.expression.fields.mcp.value.transport') AS transport,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.expression.fields.mcp.value.tools'))) AS tools
FROM analysis.v_selected_semantic_definition d
JOIN model.identity_namespace n ON n.namespace_pk = d.namespace_pk
WHERE d.estate_model_pk = @model AND d.object_kind = 'TRANSFORMATION'
  AND n.namespace_id = N'sidefx:capability:' + @capability_id
  AND JSON_QUERY(d.definition_json, '$.semantics.expression.fields.mcp.value') IS NOT NULL;

SELECT 'a1_capsule_result_contract_tools' AS result_set, ct.contract_id,
       JSON_VALUE(s.schema_text, '$.properties.mcp.properties.tools.minItems') AS min_tools,
       JSON_VALUE(s.schema_text, '$.properties.mcp.properties.tools.maxItems') AS max_tools,
       JSON_VALUE(s.schema_text, '$.properties.mcp.properties.transport.const') AS transport_const,
       JSON_VALUE(s.schema_text, '$.properties.mcp.properties.protocolVersion.const') AS protocol_version_const
FROM model.contract ct
JOIN model.contract_version cv ON cv.contract_pk = ct.contract_pk
JOIN model.schema_object so ON so.schema_object_pk = cv.schema_object_pk
JOIN source.content_object co ON co.content_object_pk = so.content_object_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS schema_text) s
WHERE ct.contract_id = N'capsule-estate-mcp-delivery-result.v1'
  AND cv.contract_version_pk = (SELECT MAX(cv2.contract_version_pk) FROM model.contract_version cv2 WHERE cv2.contract_pk = ct.contract_pk);
```

**Caveats (all observed live).**
- `analysis.capability_execution_declaration` takes `(@capability_id, @namespace_id, @include_documents)` —
  the namespace comes second (the reference `altitude-inspect-sql.md` passes it that way; the
  `capability_graph_source` order is different, see area 5).
- Both capabilities declare interface `kind: "cli"` with `platformCapabilityId: "sda-json-cli.v1"`.
  Neither declares an `mcp` interface; the MCP facts live inside a transformation result literal.
- `deliver-capability-change-mcp` (capability_pk 48, definition 1963, feature_pk 25): 4 scenarios,
  4 descriptors (`sidefx_change_open/seal/publish/status`), no `inputSchema`, no
  protocolVersion/serverIdentity/transport. Contract ids: 5, of which `-failure.v1`,
  `-tool-request.v1` and `-tool-result.v1` share `schema_object_pk 117` (one `$id`,
  `deliver-capability-change-mcp-intermediate.schema.json`) — placeholder contracts.
- `deliver-capsule-estate-mcp` (capability_pk 50, definition 2035, feature_pk 27): 4 scenarios,
  5 descriptors with full `inputSchema` and four hint annotations, `protocolVersion 2025-11-25`,
  `serverIdentity sidefx-capsule-estate 0.1.0`, `transport stdio`. The result contract enforces
  `tools.minItems = maxItems = 5` and `transport.const = "stdio"`; `protocolVersion` is *not* a
  const in the contract (it is a transformation literal).
- Both capabilities have two feature versions (retained `retained-feature-binding.v1` and parsed
  `parsed-feature-declaration.v1`, 4 pinned scenarios each); scenario versions use
  `source_profile = 'managed-feature-tags.v1'`.
- Neither capability has a `model.authority` row in its namespace (no rows returned for that
  namespace filter); the interface is assembled from the envelope + PORT rows.

---

## Area 2 — projected bindings state (retired bindings, fail-closed dispositions)

**Purpose.** Join the retirement list from
`sql/migrations/compose-declared-projection-chain-bindings.sql:203338-203359` against the live
selected PORT definitions to show exactly which projected bindings are missing, what remains
(`bindingDigest`), which scenario operation would invoke them, and the estate-wide residual count.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @retired TABLE (
  namespace_id nvarchar(400) COLLATE Latin1_General_100_BIN2,
  declared_id nvarchar(400) COLLATE Latin1_General_100_BIN2,
  retired_binding_ref nvarchar(400) COLLATE Latin1_General_100_BIN2);
INSERT @retired VALUES
 (N'sidefx:capability:deliver-capability-change-mcp', N'invoke-open-capability-change-port', N'../../open-capability-change/projected/application-binding.node.json'),
 (N'sidefx:capability:deliver-capability-change-mcp', N'invoke-seal-capability-change-port', N'../../seal-capability-change/projected/application-binding.node.json'),
 (N'sidefx:capability:deliver-capability-change-mcp', N'invoke-publish-capability-change-port', N'../../publish-capability-change/projected/application-binding.node.json'),
 (N'sidefx:capability:deliver-capability-change-mcp', N'invoke-observe-capability-change-port', N'../../observe-capability-change/projected/application-binding.node.json'),
 (N'sidefx:capability:deliver-capsule-estate-cli', N'deliver-capsule-estate-cli-port', N'../../operate-capsule-estate/projected/application-binding.node.json');

SELECT 'a2_retired_binding_live_state' AS result_set, r.namespace_id, r.declared_id AS port_id,
       JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') AS platform_capability_id,
       r.retired_binding_ref,
       JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingRef') AS live_binding_ref,
       JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingBase') AS live_binding_base,
       CONVERT(bit, CASE WHEN JSON_QUERY(d.definition_json, '$.semantics.configuration.declaredApplication') IS NULL THEN 0 ELSE 1 END) AS live_declared_application,
       JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingDigest') AS live_binding_digest,
       CASE WHEN d.declared_id IS NULL THEN N'PORT_ROW_MISSING'
            WHEN JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingRef') IS NULL
             AND JSON_QUERY(d.definition_json, '$.semantics.configuration.declaredApplication') IS NULL
             AND JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') = N'sda-projected-capability-invocation-port.v2'
            THEN N'FAIL_CLOSED_PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING'
            WHEN JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingRef') IS NOT NULL THEN N'BOUND'
            ELSE N'OTHER' END AS binding_disposition
FROM @retired r
LEFT JOIN analysis.v_selected_semantic_definition d
  ON d.estate_model_pk = @model AND d.object_kind = 'PORT'
 AND d.namespace_id = r.namespace_id COLLATE DATABASE_DEFAULT
 AND d.declared_id = r.declared_id COLLATE DATABASE_DEFAULT
ORDER BY r.namespace_id, r.declared_id;

SELECT 'a2_capability_projection_state' AS result_set,
       REPLACE(d.namespace_id, N'sidefx:capability:', N'') AS capability_id,
       COUNT(*) AS selected_ports,
       SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') = N'sda-projected-capability-invocation-port.v2' THEN 1 ELSE 0 END) AS projected_invocation_ports,
       SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingRef') IS NOT NULL THEN 1 ELSE 0 END) AS ports_with_binding_ref,
       SUM(CASE WHEN JSON_QUERY(d.definition_json, '$.semantics.configuration.declaredApplication') IS NOT NULL THEN 1 ELSE 0 END) AS ports_with_declared_application,
       SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.platformCapabilityId') = N'sda-projected-capability-invocation-port.v2'
                 AND JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingRef') IS NULL
                 AND JSON_QUERY(d.definition_json, '$.semantics.configuration.declaredApplication') IS NULL THEN 1 ELSE 0 END) AS fail_closed_projected_ports
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = 'PORT'
  AND d.namespace_id IN (N'sidefx:capability:deliver-capability-change-mcp', N'sidefx:capability:deliver-capsule-estate-mcp')
GROUP BY d.namespace_id
ORDER BY capability_id;

SELECT 'a2_retired_binding_invocation_context' AS result_set, r.declared_id AS port_id,
       s.scenario_id, eo.operation_kind, p.port_id AS resolved_port_id
FROM @retired r
JOIN analysis.v_selected_semantic_definition d
  ON d.estate_model_pk = @model AND d.object_kind = 'PORT'
 AND d.namespace_id = r.namespace_id COLLATE DATABASE_DEFAULT
 AND d.declared_id = r.declared_id COLLATE DATABASE_DEFAULT
JOIN model.port_version pv ON pv.semantic_object_definition_pk = d.semantic_object_definition_pk
JOIN model.port p ON p.port_pk = pv.port_pk
JOIN model.operation_port_invocation opi ON opi.port_version_pk = pv.port_version_pk
JOIN model.execution_operation eo ON eo.execution_operation_pk = opi.execution_operation_pk
JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = eo.execution_authority_version_pk
JOIN model.scenario_event se ON se.execution_authority_version_pk = eav.execution_authority_version_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk = se.scenario_version_pk
JOIN model.scenario s ON s.scenario_pk = sv.scenario_pk
ORDER BY r.declared_id, s.scenario_id;

SELECT 'a2_remaining_binding_refs_estate_wide' AS result_set, COUNT(*) AS ports_with_binding_ref
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = 'PORT'
  AND JSON_VALUE(d.definition_json, '$.semantics.configuration.bindingRef') IS NOT NULL;
```

**Caveats (validated live).**
- All four cap-change projected-invocation ports (`sda-projected-capability-invocation-port.v2`)
  have `bindingRef`, `bindingBase` and `declaredApplication` NULL while their
  `bindingDigest`/`capabilityAuthorityDigest` remain — the exact row state that makes the kernel’s
  `ProjectedConsumerPlatform.LoadApplication` throw `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`
  (`SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:179-180`).
- `deliver-capsule-estate-mcp` declares **0** projected-invocation ports (4 authority-transformation
  ports), so it has no bindingRef to miss; the sibling `deliver-capsule-estate-cli` port is in the
  retirement list and shows the same fail-closed shape for context.
- The last query returns 0: the 58-row retirement nulled every remaining selected `bindingRef` in
  the estate (the migration’s own `3_remaining_binding_refs` verification).
- The `@retired` list is a literal copy of the migration inputs, so this query is the join between
  that migration’s declaration and live rows; if the migration is revised, update the literal.

---

## Area 3 — contracts as rows: model.contract / contract_version / schema_object / content_object, closure, contractAuthorities

**Purpose.** Show the contract rows for the MCP faces, a reference-bearing sample
(`model-provider-protocol-route.v1`) with its `$ref` closure, the view selection rule, the runtime
`$.contractAuthorities` projection for both capabilities, and where the candidate change contracts
actually live.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @contract_ids TABLE (contract_id nvarchar(400) PRIMARY KEY);
INSERT @contract_ids VALUES
 (N'model-provider-protocol-route.v1'),
 (N'capability-change-mcp-delivery-request.v1'),
 (N'capability-change-mcp-delivery-result.v1'),
 (N'capability-change-mcp-failure.v1'),
 (N'capability-change-mcp-tool-request.v1'),
 (N'capability-change-mcp-tool-result.v1'),
 (N'capsule-estate-mcp-delivery-request.v1'),
 (N'capsule-estate-mcp-delivery-result.v1'),
 (N'capability-candidate-bundle.v1'),
 (N'capability-candidate-receipt.v1'),
 (N'capability-candidate-filed.v1'),
 (N'alignment-evaluation.v1');

SELECT 'a3_contract_rows' AS result_set, ct.contract_id, n.namespace_id,
       cv.contract_version_pk, cv.schema_reference_state, cv.object_kind,
       'sha256:' + LOWER(CONVERT(varchar(64), cv.definition_digest, 2)) AS contract_definition_digest,
       so.schema_object_pk, so.dialect,
       'sha256:' + LOWER(CONVERT(varchar(64), so.content_digest, 2)) AS schema_digest,
       sco.byte_length AS schema_bytes,
       JSON_VALUE(CONVERT(nvarchar(max), CONVERT(varchar(max), sco.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8), '$."$id"') AS schema_id
FROM @contract_ids ci
JOIN model.contract ct ON ct.contract_id = ci.contract_id COLLATE DATABASE_DEFAULT
JOIN model.identity_namespace n ON n.namespace_pk = ct.namespace_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.estate_model_pk = @model AND d.object_kind = 'CONTRACT' AND d.declared_id = ci.contract_id COLLATE DATABASE_DEFAULT
JOIN model.contract_version cv ON cv.semantic_object_definition_pk = d.semantic_object_definition_pk
JOIN model.schema_object so ON so.schema_object_pk = cv.schema_object_pk
JOIN source.content_object sco ON sco.content_object_pk = so.content_object_pk
ORDER BY ct.contract_id;

SELECT 'a3_contract_version_history' AS result_set, ci.contract_id, COUNT(cv.contract_version_pk) AS contract_versions,
       MIN(cv.contract_version_pk) AS first_version_pk, MAX(cv.contract_version_pk) AS selected_version_pk,
       MAX(CASE WHEN d.semantic_object_definition_pk IS NOT NULL THEN cv.contract_version_pk END) AS selected_by_view
FROM @contract_ids ci
LEFT JOIN model.contract ct ON ct.contract_id = ci.contract_id COLLATE DATABASE_DEFAULT
LEFT JOIN model.contract_version cv ON cv.contract_pk = ct.contract_pk
LEFT JOIN analysis.v_selected_semantic_definition d
  ON d.estate_model_pk = @model AND d.object_kind = 'CONTRACT'
 AND d.semantic_object_definition_pk = cv.semantic_object_definition_pk
GROUP BY ci.contract_id
ORDER BY ci.contract_id;

SELECT 'a3_schema_closure' AS result_set, ct.contract_id, so.schema_object_pk,
       sco.content_object_pk AS schema_content_pk,
       (SELECT COUNT(*) FROM analysis.fn_contract_schema_closure(sco.content_object_pk)) AS closure_members,
       LOWER(CONVERT(varchar(64), closed.content_digest, 2)) AS member_schema_digest,
       JSON_VALUE(CONVERT(nvarchar(max), CONVERT(varchar(max), closed.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8), '$."$id"') AS member_schema_id
FROM model.contract ct
JOIN model.contract_version cv ON cv.contract_pk = ct.contract_pk
JOIN model.schema_object so ON so.schema_object_pk = cv.schema_object_pk
JOIN source.content_object sco ON sco.content_object_pk = so.content_object_pk
CROSS APPLY analysis.fn_contract_schema_closure(sco.content_object_pk) closure
JOIN source.content_object closed ON closed.content_object_pk = closure.schema_content_pk
WHERE ct.contract_id IN (N'model-provider-protocol-route.v1', N'capability-change-mcp-delivery-request.v1', N'capsule-estate-mcp-delivery-result.v1')
  AND cv.contract_version_pk = (SELECT MAX(cv2.contract_version_pk) FROM model.contract_version cv2 WHERE cv2.contract_pk = ct.contract_pk)
ORDER BY ct.contract_id, member_schema_digest;

SELECT 'a3_contract_authorities_projection' AS result_set, v.capability_id, g.estate_model_pk,
       JSON_VALUE(g.graph_source, '$.contractAuthorities.authorityType') AS authority_type,
       COUNT(c.[key]) AS contracts,
       STRING_AGG(c.[key], ', ') WITHIN GROUP (ORDER BY c.[key]) AS contract_ids
FROM (VALUES (N'deliver-capability-change-mcp'), (N'deliver-capsule-estate-mcp')) v(capability_id)
CROSS APPLY analysis.capability_graph_source(v.capability_id, 0, N'sidefx:capabilities') g
CROSS APPLY OPENJSON(g.graph_source, '$.contractAuthorities.contracts') c
GROUP BY v.capability_id, g.estate_model_pk, JSON_VALUE(g.graph_source, '$.contractAuthorities.authorityType')
ORDER BY v.capability_id;

DECLARE @body nvarchar(max) = (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co
    ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'sda-kernel-boot-data-access.v1');

SELECT 'a3_candidate_contract_homes' AS result_set, ci.contract_id,
       CASE WHEN EXISTS (SELECT 1 FROM model.contract ct WHERE ct.contract_id = ci.contract_id COLLATE DATABASE_DEFAULT)
            THEN N'model.contract row' ELSE N'no model.contract row' END AS model_home,
       CASE WHEN EXISTS (SELECT 1 FROM OPENJSON(@body, '$.changeContracts') cc WHERE cc.[key] = ci.contract_id COLLATE DATABASE_DEFAULT)
            THEN N'boot changeContracts key' ELSE N'no changeContracts key' END AS change_contract_home
FROM @contract_ids ci
WHERE ci.contract_id LIKE N'capability-candidate%' OR ci.contract_id = N'alignment-evaluation.v1'
ORDER BY ci.contract_id;
```

**Caveats (validated live).**
- The sample `model-provider-protocol-route.v1` has 1 contract version but a 92-content-object
  `$ref` closure; the MCP contracts have closure 1 (self only). Candidate contracts
  (`capability-candidate-bundle/-filed/-receipt.v1`, `alignment-evaluation.v1`) have **no
  `model.contract` row**; they exist only as boot `changeContracts` keys (0 versions in the
  history query). That is the rows-only contract path.
- The `$id` property needs a quoted path: `'$."$id"'`; `'$.$id'` raises
  “JSON path is not properly formatted”.
- `analysis.fn_contract_schema_closure(@content_pk bigint)` takes the *schema content_object pk*
  (`model.schema_object.content_object_pk`), not the schema_object pk or contract pk.
- The runtime projection is `analysis.capability_graph_source(...) → $.contractAuthorities.contracts`
  (authority type `consumer-contract-authorities.v1`); the estate-wide
  `analysis.v_capability_graph_source` is not the kernel path.
- Contract ids live in namespace `sidefx:contracts` (832 selected contracts); the capability
  namespaces only hold the 2 contracts declared directly on `hello-world` and the 6 on
  `resolve-equity-market-price-evidence`.

---

## Area 4 — change families: the boot AUTHORITY row `sda-kernel-boot-data-access.v1`

**Purpose.** Read the content-addressed boot authority body and print its reads, change kinds,
admissions, operations and change contracts, with the live `provider-binding`,
`scenario-registration`, `capability-candidate` (and P0 `tool-registration-change`) declarations, a
`$.changeContracts` JSON-path proof, and the installer procedures that exist.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @authority_id nvarchar(400) = N'sda-kernel-boot-data-access.v1';
DECLARE @content_digest nvarchar(80) = (
  SELECT JSON_VALUE(definition_json, '$.semantics.contentDigest')
  FROM analysis.v_selected_semantic_definition
  WHERE estate_model_pk = @model AND object_kind = 'AUTHORITY' AND declared_id = @authority_id);
DECLARE @body nvarchar(max) = (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
  FROM source.content_object co
  WHERE co.content_digest = CONVERT(binary(32), REPLACE(@content_digest, 'sha256:', ''), 2));

SELECT 'a4_authority_pointer' AS result_set, @authority_id AS authority_id,
       'sha256:' + LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest,
       @content_digest AS content_digest, co.byte_length,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.reads')) AS reads,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeKinds')) AS kinds,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeAdmissions')) AS admissions,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeOperations')) AS operations,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeContracts')) AS contracts
FROM analysis.v_selected_semantic_definition d
JOIN source.content_object co
  ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = @authority_id;

SELECT 'a4_reads' AS result_set, r.read_id,
       r.classification,
       r.source_kind,
       r.purpose,
       CASE WHEN r.result_mapping IS NULL THEN 0 ELSE 1 END AS has_result_mapping,
       LEFT(REPLACE(REPLACE(r.statement, CHAR(13), ' '), CHAR(10), ' '), 120) AS statement_head
FROM OPENJSON(@body, '$.reads')
  WITH (read_id nvarchar(400) '$.readId', classification nvarchar(100) '$.classification',
        source_kind nvarchar(100) '$.sourceKind', purpose nvarchar(max) '$.purpose',
        statement nvarchar(max) '$.statement', result_mapping nvarchar(max) '$.resultMapping' AS JSON) r
ORDER BY r.read_id;

SELECT 'a4_change_kinds' AS result_set, JSON_VALUE(value, '$.changeKind') AS change_kind,
       JSON_VALUE(value, '$.payloadContract') AS payload_contract,
       JSON_VALUE(value, '$.admissionId') AS admission_id,
       JSON_VALUE(value, '$.install.changeId') AS install_change_id,
       JSON_VALUE(value, '$.install.parameterName') AS install_parameter,
       JSON_VALUE(value, '$.verification.kind') AS verification_recipe
FROM OPENJSON(@body, '$.changeKinds')
WHERE JSON_VALUE(value, '$.changeKind') IN (N'provider-binding', N'scenario-registration', N'capability-candidate', N'tool-registration-change')
ORDER BY change_kind;

SELECT 'a4_change_admissions' AS result_set, JSON_VALUE(value, '$.admissionId') AS admission_id,
       JSON_VALUE(value, '$.lifecycle') AS lifecycle,
       JSON_VALUE(value, '$.changeKind') AS change_kind,
       JSON_VALUE(value, '$.payloadContract') AS payload_contract,
       JSON_VALUE(value, '$.readId') AS admission_read,
       JSON_VALUE(value, '$.changeId') AS change_id,
       JSON_VALUE(value, '$.resultContract') AS result_contract,
       JSON_VALUE(value, '$.privileges.executeProcedure.name') AS installer_procedure,
       JSON_QUERY(value, '$.privileges.suspendGuardSets') AS suspend_guard_sets
FROM OPENJSON(@body, '$.changeAdmissions')
ORDER BY admission_id;

SELECT 'a4_change_operations' AS result_set, JSON_VALUE(value, '$.changeId') AS change_id,
       JSON_VALUE(value, '$.sourceKind') AS source_kind,
       JSON_VALUE(value, '$.classification') AS classification,
       JSON_VALUE(value, '$.operation.kind') AS operation_kind,
       JSON_VALUE(value, '$.operation.name') AS operation_name,
       JSON_VALUE(value, '$.resultContract') AS result_contract,
       JSON_VALUE(value, '$.scope.transaction') AS scope_transaction,
       JSON_VALUE(value, '$.scope.isolation') AS scope_isolation
FROM OPENJSON(@body, '$.changeOperations')
ORDER BY change_id;

SELECT 'a4_change_contracts' AS result_set, [key] AS contract_id,
       JSON_VALUE(value, '$.title') AS title,
       JSON_VALUE(value, '$.type') AS schema_type,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value, '$.required'))) AS required_members
FROM OPENJSON(@body, '$.changeContracts')
ORDER BY contract_id;

SELECT 'a4_change_contract_json_path' AS result_set,
       JSON_VALUE(@body, '$.changeContracts."provider-binding-change.v1".title') AS provider_binding_title,
       JSON_VALUE(@body, '$.changeContracts."scenario-registration-change.v1".title') AS scenario_registration_title,
       JSON_VALUE(@body, '$.changeContracts."capability-candidate-bundle.v1".title') AS candidate_bundle_title,
       JSON_QUERY(@body, '$.changeContracts."capability-candidate-bundle.v1".required') AS candidate_bundle_required,
       JSON_VALUE(@body, '$.changeContracts."model-tool-catalog.v1".title') AS tool_catalog_title;

SELECT 'a4_installer_procedures' AS result_set, p.name AS procedure_name, p.create_date
FROM sys.procedures p JOIN sys.schemas s ON s.schema_id = p.schema_id
WHERE s.name = N'model' AND p.name IN (N'install_provider_binding_change', N'install_scenario_change', N'register_capability_candidate', N'install_tool_registration_change')
ORDER BY p.name;
```

**Caveats (validated live).**
- Live body digest `sha256:d1e731252977992a331696fbf21ee53f59844cddcef5bf2ca41a737d32c7abc7`,
  definition digest `sha256:a4695229…`, 75,717 bytes: 12 reads, 4 change kinds, 4 admissions,
  4 operations, 16 contracts.
- Live kinds: `provider-binding` (payload `provider-binding-change.v1`, admission read
  `admit-provider-binding-change`, installer `model.install_provider_binding_change`, recipe
  `capability-invocation`), `scenario-registration` (payload `scenario-registration-change.v1`,
  read `admit-scenario-registration-change`, installer `model.install_scenario_change`, recipe
  `capability-fixtures`), `capability-candidate` (payload `capability-candidate-bundle.v1`, read
  `admit-capability-candidate`, installer `model.register_capability_candidate`, recipe
  `capability-invocation`), plus the P0 `tool-registration-change`.
- Every admission suspends `model-write-guards` and resolves `change-admitted.v1`; every installer
  is a `model.*` stored procedure and is present in `sys.procedures` (dates shown live).
- `changeContracts` keys are contract ids, quoted in JSON paths
  (`$.changeContracts."capability-candidate-bundle.v1"`); the kind rows name payload/result
  contracts by id, there is no `changeContracts.provider-binding` key.
- `admit-provider-binding-change` and `admit-scenario-registration-change` have no `purpose` field
  (NULL above); all four read statements are >4,000 chars except none — use `OPENJSON … WITH`
  rather than `JSON_VALUE` for `statement`/`resultMapping`.

---

## Area 5 — declared reads, the TVFs/views they name, and how a new read is added

**Purpose.** Enumerate the 12 registered read ids and the `analysis.*` objects their statements
name, print the installed TVF signatures (including the 3-argument
`analysis.capability_graph_source`), the assembled-declaration view columns, and the entry counts
for the two MCP capabilities.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @body nvarchar(max) = (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co
    ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'sda-kernel-boot-data-access.v1');

DECLARE @known TABLE (object_name nvarchar(200) PRIMARY KEY);
INSERT @known VALUES
 (N'analysis.capability_graph_source'),
 (N'analysis.capability_execution_declaration'),
 (N'analysis.fn_contract_schema_closure'),
 (N'analysis.capability_declared_transitions'),
 (N'analysis.v_selected_semantic_definition'),
 (N'analysis.capability_relevance'),
 (N'analysis.v_scenario_invocation_closure'),
 (N'analysis.fn_estate_provider_semantics'),
 (N'analysis.v_capability_execution_declaration');

SELECT 'a5_reads_analysis_usage' AS result_set, r.read_id, r.classification, r.source_kind,
       used.object_name AS analysis_object_named,
       LEN(r.statement) AS statement_chars
FROM OPENJSON(@body, '$.reads')
  WITH (read_id nvarchar(400) '$.readId', classification nvarchar(100) '$.classification',
        source_kind nvarchar(100) '$.sourceKind', statement nvarchar(max) '$.statement') r
CROSS APPLY (SELECT k.object_name FROM @known k
             WHERE r.statement COLLATE DATABASE_DEFAULT LIKE N'%' + k.object_name + N'%') used
ORDER BY r.read_id, analysis_object_named;

SELECT 'a5_tvf_signatures' AS result_set, o.name AS object_name, o.type_desc, p.parameter_id,
       p.name AS parameter_name, t.name AS type_name, p.max_length, p.has_default_value
FROM sys.objects o
JOIN sys.schemas s ON s.schema_id = o.schema_id
JOIN sys.parameters p ON p.object_id = o.object_id
JOIN sys.types t ON t.user_type_id = p.user_type_id
WHERE s.name = 'analysis' AND o.name IN (N'capability_graph_source', N'capability_execution_declaration', N'fn_contract_schema_closure', N'capability_declared_transitions')
ORDER BY o.name, p.parameter_id;

SELECT 'a5_analysis_objects' AS result_set,
       (SELECT STRING_AGG(o.name, ', ') WITHIN GROUP (ORDER BY o.name)
        FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE s.name = 'analysis' AND o.type = 'V') AS views,
       (SELECT STRING_AGG(o.name, ', ') WITHIN GROUP (ORDER BY o.name)
        FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE s.name = 'analysis' AND o.type IN ('IF','TF','FN')) AS functions;

SELECT 'a5_capability_authority_read' AS result_set, r.read_id, r.source_kind,
       LEFT(REPLACE(REPLACE(r.statement, CHAR(13), ' '), CHAR(10), ' '), 300) AS statement_head,
       SUBSTRING(r.statement, CHARINDEX(N'analysis.capability_graph_source', r.statement), 120) AS graph_source_call
FROM OPENJSON(@body, '$.reads')
  WITH (read_id nvarchar(400) '$.readId', source_kind nvarchar(100) '$.sourceKind', statement nvarchar(max) '$.statement') r
WHERE r.read_id = N'capability-authority';

SELECT 'a5_assembled_declaration_view_columns' AS result_set, c.column_id, c.name AS column_name, ty.name AS type_name
FROM sys.columns c JOIN sys.types ty ON ty.user_type_id = c.user_type_id
WHERE c.object_id = OBJECT_ID(N'analysis.v_capability_execution_declaration')
ORDER BY c.column_id;

SELECT 'a5_mcp_declaration_entries' AS result_set, capability_id, COUNT(*) AS entries
FROM analysis.v_capability_execution_declaration
WHERE capability_id IN (N'deliver-capability-change-mcp', N'deliver-capsule-estate-mcp')
GROUP BY capability_id
ORDER BY capability_id;
```

**Caveats (validated live).**
- `analysis.capability_graph_source` is `(@capability_id, @include_documents, @namespace_id)` — all
  three required (`has_default_value = 0`); the single-argument form fails with error 313.
  `analysis.capability_execution_declaration` is `(@capability_id, @namespace_id, @include_documents)`.
  Watch the swapped positions when copying between them.
- Read ids live in the boot authority, not a `model` table: the 12 ids are
  `admit-capability-candidate`, `admit-provider-binding-change`,
  `admit-scenario-registration-change`, `admit-tool-call`, `admit-tool-registration-change`,
  `capability-authority`, `capability-closure`, `execution-delivery`, `list-tools`,
  `mechanic-definitions`, `provider-authority`, `scenario-resolver-map`.
- `capability-authority` calls the 3-argument graph TVF; `capability-closure` and
  `scenario-resolver-map` name `analysis.v_scenario_invocation_closure`; the admission reads all
  name `analysis.v_selected_semantic_definition` (usage rows above).
- Adding a new read is: (a) `CREATE OR ALTER` the underlying view/TVF in a migration, (b) append a
  read object (`readId`, `purpose`, `classification`, `sourceKind: tsql`, `statement`,
  optional `parameters`/`resultMapping`) to the boot authority body and re-declare the AUTHORITY row
  with a new `$.semantics.contentDigest` and digest-guard rebase — the P0 tool registry
  (`declare-model-tool-registry.sql:223-245,280-304`) and list-tools read are the worked template.
- The assembled declaration view columns are `estate_model_pk, capability_id, source_path, entry_id,
  document`; the two MCP capabilities have 14 and 11 entries.

---

## Area 6 — tool registry rows from the recent tool work

**Purpose.** Show the `model-tool-catalog.v1` authority, the 31 `TOOL` definitions (with the
missing `capabilityId` binding), the `list-tools` / `admit-tool-call` /
`admit-tool-registration-change` read declarations, the `tool-registration-change` kind rows, and
live admission outcomes for a registered and an unknown tool.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @body nvarchar(max) = (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co
    ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'sda-kernel-boot-data-access.v1');

SELECT 'a6_catalog_authority' AS result_set, d.namespace_id, d.declared_id, d.object_kind,
       JSON_VALUE(d.definition_json, '$.semantics.catalogType') AS catalog_type,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.entries'))) AS catalog_entries,
       JSON_VALUE(d.definition_json, '$.semantics.entries[0].toolId') AS first_entry_tool_id,
       'sha256:' + LOWER(CONVERT(varchar(64), d.definition_digest, 2)) AS definition_digest
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'model-tool-catalog.v1';

SELECT 'a6_tool_definition_summary' AS result_set, COUNT(*) AS tool_definitions,
       SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.toolEligible') = N'true' THEN 1 ELSE 0 END) AS tool_eligible,
       SUM(CASE WHEN JSON_VALUE(d.definition_json, '$.semantics.capabilityId') IS NULL THEN 1 ELSE 0 END) AS without_capability_binding,
       COUNT(DISTINCT JSON_VALUE(d.definition_json, '$.semantics.inputContract')) AS distinct_input_contracts
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = N'TOOL';

SELECT 'a6_tool_definitions' AS result_set, d.declared_id AS tool_id,
       JSON_VALUE(d.definition_json, '$.semantics.altitude') AS altitude,
       JSON_VALUE(d.definition_json, '$.semantics.class') AS class,
       JSON_VALUE(d.definition_json, '$.semantics.capabilityId') AS capability_id,
       JSON_VALUE(d.definition_json, '$.semantics.inputContract') AS input_contract,
       JSON_VALUE(d.definition_json, '$.semantics.outputContract') AS output_contract,
       JSON_VALUE(d.definition_json, '$.semantics.admissionKind') AS admission_kind,
       JSON_VALUE(d.definition_json, '$.semantics.toolEligible') AS tool_eligible
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = N'TOOL'
ORDER BY d.declared_id;

SELECT 'a6_list_tools_read' AS result_set, r.read_id, r.classification, r.source_kind, r.purpose,
       r.parameters, r.result_mapping,
       LEFT(REPLACE(REPLACE(r.statement, CHAR(13), ' '), CHAR(10), ' '), 200) AS statement_head
FROM OPENJSON(@body, '$.reads')
  WITH (read_id nvarchar(400) '$.readId', classification nvarchar(100) '$.classification',
        source_kind nvarchar(100) '$.sourceKind', purpose nvarchar(max) '$.purpose',
        statement nvarchar(max) '$.statement', parameters nvarchar(max) '$.parameters' AS JSON,
        result_mapping nvarchar(max) '$.resultMapping' AS JSON) r
WHERE r.read_id IN (N'list-tools', N'admit-tool-call', N'admit-tool-registration-change')
ORDER BY r.read_id;

SELECT 'a6_tool_registration_rows' AS result_set, JSON_VALUE(k.value, '$.changeKind') AS change_kind,
       JSON_VALUE(k.value, '$.payloadContract') AS payload_contract,
       JSON_VALUE(a.value, '$.admissionId') AS admission_id,
       JSON_VALUE(a.value, '$.readId') AS admission_read,
       JSON_VALUE(a.value, '$.privileges.executeProcedure.name') AS installer_procedure,
       JSON_VALUE(o.value, '$.changeId') AS change_id,
       JSON_VALUE(o.value, '$.operation.name') AS operation_name,
       JSON_VALUE(o.value, '$.resultContract') AS result_contract
FROM OPENJSON(@body, '$.changeKinds') k
CROSS JOIN OPENJSON(@body, '$.changeAdmissions') a
CROSS JOIN OPENJSON(@body, '$.changeOperations') o
WHERE JSON_VALUE(k.value, '$.changeKind') = N'tool-registration-change'
  AND JSON_VALUE(a.value, '$.changeKind') = N'tool-registration-change'
  AND JSON_VALUE(o.value, '$.changeId') = N'install-tool-registration-change';

SELECT 'a6_tool_registration_contracts' AS result_set, [key] AS contract_id,
       JSON_VALUE(value, '$.title') AS title
FROM OPENJSON(@body, '$.changeContracts')
WHERE [key] LIKE N'tool-registration%' OR [key] IN (N'governed-tool-call.v1', N'governed-tool-result.v1', N'model-tool-catalog.v1')
ORDER BY contract_id;

DECLARE @admit_stmt nvarchar(max) = (
  SELECT r.statement FROM OPENJSON(@body, '$.reads')
    WITH (read_id nvarchar(400) '$.readId', statement nvarchar(max) '$.statement') r
  WHERE r.read_id = N'admit-tool-call');
DECLARE @call nvarchar(max) = N'{"contractId":"governed-tool-call.v1","toolId":"capability.search","input":{"contractId":"list-capabilities-request.v1","payload":{}},"conversation":{"requestId":"expressiveness-inspection","requestHash":"sha256:0000000000000000000000000000000000000000000000000000000000000000","responseHash":"sha256:0000000000000000000000000000000000000000000000000000000000000000","attemptNumber":1,"toolCallIndex":0,"effectLineage":["expressiveness-inspection"]}}';
DECLARE @call_unknown nvarchar(max) = N'{"contractId":"governed-tool-call.v1","toolId":"no-such-tool","input":{"contractId":"list-capabilities-request.v1","payload":{}}}';
DECLARE @admit_result TABLE (disposition nvarchar(20), reason nvarchar(max));
INSERT @admit_result EXEC sp_executesql @admit_stmt, N'@input nvarchar(max), @estate_model_pk bigint', @input = @call, @estate_model_pk = @model;
SELECT 'a6_admit_tool_call_registered' AS result_set, * FROM @admit_result;
DELETE @admit_result;
INSERT @admit_result EXEC sp_executesql @admit_stmt, N'@input nvarchar(max), @estate_model_pk bigint', @input = @call_unknown, @estate_model_pk = @model;
SELECT 'a6_admit_tool_call_unknown' AS result_set, * FROM @admit_result;
```

**Caveats (validated live).**
- Catalog authority: `sidefx:tools / model-tool-catalog.v1`, digest
  `sha256:6481ab4542be8c0a4371106a2eb7fbd50ffb2654c6005739ddb11cc0396cad7c`, 31 entries.
- TOOL definitions: 31, all `toolEligible = true`, **31 without `capabilityId`** (0 bound), 30
  distinct input contracts. `effectClassification` is not present on the seeded rows. This is the
  live form of the revised-tool-plan correction (§3): a tool that cannot resolve to a selected
  capability cannot be routed.
- `list-tools` reads the AUTHORITY catalog entries, not the TOOL rows; it joins TOOL rows only for
  the `registered` column. Its declared `parameters` (`pinned-session estate_model_pk`) and
  `resultMapping` (14 columns) are shown; the other two reads have no resultMapping (they return
  `disposition`/`reason`).
- The live admission run proves the mechanism: registered tool + matching contract → `ADMITTED`;
  unknown tool → `HELD` with `TOOL_NOT_REGISTERED` and `TOOL_INPUT_CONTRACT_MISMATCH` findings.
- The `model.install_tool_registration_change` procedure exists (create_date 2026-09-22); the
  `tool-registration-change` kind row, admission, operation, read and two contracts are all live —
  the rows the C0 re-mint withdraws (area 8).

---

## Area 7 — operational vocabularies as rows: command verbs, telemetry, fixtures, projection authority

**Purpose.** Print the command-operation vocabulary (`sda-node-command-operations.v1`), execute the
declared telemetry-authority statement and show its field allowlist, denied members, shapes and
budgets, list the fixtures owned by the two MCP capabilities, and show the registered projection
authority and its three targets.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @body nvarchar(max) = (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co
    ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'sda-node-command-operations.v1');

SELECT 'a7_command_operations' AS result_set, [key] AS operation_key,
       JSON_VALUE(value, '$.object') AS object_name,
       JSON_VALUE(value, '$.verb') AS verb,
       JSON_VALUE(value, '$.subject') AS subject,
       JSON_VALUE(value, '$.input') AS input_mode,
       JSON_VALUE(value, '$.reader') AS reader
FROM OPENJSON(@body, '$.operations')
ORDER BY operation_key;

DECLARE @telemetry_stmt nvarchar(max) = (
  SELECT p.statement
  FROM analysis.v_selected_semantic_definition d
  CROSS APPLY OPENJSON(d.definition_json) WITH (statement nvarchar(max) '$.semantics.configuration.statement') p
  WHERE d.estate_model_pk = @model AND d.object_kind = 'PORT'
    AND d.namespace_id = N'sidefx:capability:read-observation-telemetry-authority'
    AND d.declared_id = N'read-observation-telemetry-authority-port');
IF @telemetry_stmt IS NULL THROW 51000, 'TELEMETRY_PORT_STATEMENT_NOT_DECLARED', 1;
DECLARE @authority TABLE (value nvarchar(max));
INSERT @authority EXEC sp_executesql @telemetry_stmt;
SELECT 'a7_telemetry_authority' AS result_set, JSON_VALUE(value, '$.authorityType') AS authority_type,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value, '$.observationFields'))) AS observation_fields,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value, '$.entryFields'))) AS entry_fields,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value, '$.objectFields.providerEvidence'))) AS provider_evidence_fields,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value, '$.objectFields.deniedMembers'))) AS denied_members,
       (SELECT STRING_AGG(member.value, ', ') FROM OPENJSON(JSON_QUERY(value, '$.objectFields.deniedMembers')) member) AS denied_member_names,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(value, '$.objectFields.shapes'))) AS shapes,
       (SELECT STRING_AGG(s.[key], ', ') FROM OPENJSON(JSON_QUERY(value, '$.objectFields.shapes')) s) AS shape_names,
       JSON_VALUE(value, '$.objectFields.payloadByteBound') AS payload_byte_bound,
       JSON_VALUE(value, '$.objectFields.eventByteBudget') AS event_byte_budget,
       JSON_VALUE(value, '$.objectFields.invocationByteBudget') AS invocation_byte_budget
FROM @authority;

SELECT 'a7_mcp_fixtures' AS result_set, c.capability_id, f.fixture_id, f.fixture_profile,
       'sha256:' + LOWER(CONVERT(varchar(64), f.definition_digest, 2)) AS fixture_definition_digest,
       (SELECT COUNT(*) FROM model.fixture_case fc WHERE fc.fixture_pk = f.fixture_pk) AS cases,
       (SELECT COUNT(*) FROM model.fixture_assertion fa
        JOIN model.fixture_case fc2 ON fc2.fixture_case_pk = fa.fixture_case_pk
        WHERE fc2.fixture_pk = f.fixture_pk) AS assertions
FROM model.capability c
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
JOIN model.fixture f ON f.owner_definition_pk = ec.semantic_object_definition_pk
WHERE c.capability_id IN (N'deliver-capability-change-mcp', N'deliver-capsule-estate-mcp')
ORDER BY c.capability_id, f.fixture_id;

SELECT 'a7_fixture_profile_totals' AS result_set, f.fixture_profile, COUNT(*) AS fixtures,
       COUNT(DISTINCT f.owner_definition_pk) AS owner_definitions
FROM model.fixture f
GROUP BY f.fixture_profile
ORDER BY f.fixture_profile;

SELECT 'a7_projection_authority' AS result_set, d.namespace_id, d.declared_id,
       (SELECT COUNT(*) FROM OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.projectionAuthorities'))) AS targets
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'registered-projection-authority-set.v1';

SELECT 'a7_projection_authority_targets' AS result_set, t.target, t.providerId, t.providerProfileId
FROM analysis.v_selected_semantic_definition d
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.projectionAuthorities'))
  WITH (target nvarchar(100) '$.target', providerId nvarchar(400) '$.providerId',
        providerProfileId nvarchar(400) '$.providerProfileId') t
WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'registered-projection-authority-set.v1'
ORDER BY t.target;
```

**Caveats (validated live).**
- The command vocabulary body is content-addressed the same way as the boot authority and has 12
  operations: capability `list`/`find`/`catalogue`/`reveal`/`circuit`/`invoke`/`observe`, media
  `artifact`, provider `list`/`reveal`/`set`, kernel `acceptance-suite`. Only the provider rows and
  the kernel row carry an explicit `verb`; the others are carried by the key. A new entity is a row,
  not a grammar branch.
- The telemetry authority is **not an AUTHORITY row**: it is the declared statement on the PORT
  `sidefx:capability:read-observation-telemetry-authority / read-observation-telemetry-authority-port`
  under `$.semantics.configuration.statement` (resultColumn `value`). Executing that statement live
  returned: 42 observation fields, 5 entry fields, 5 provider-evidence fields, **20 denied members**
  (`authorization`, `x-api-key`, `password`, `token`, `credentialReference`, `privateKey`,
  `vaultKeyHandle`, `environment`, …), 5 shapes (`inputShape`, `outcomeShape`, `requestShape`,
  `responseShape`, `modelResponse`), `payloadByteBound 4096`, `eventByteBudget 65536`,
  `invocationByteBudget 524288`.
- The two MCP capabilities own 3 and 6 fixtures (all `consumer-capability-fixtures.v1`, one case
  each, 2–3 assertions); estate total 1,159 fixtures across 220 owner definitions.
- `registered-projection-authority-set.v1` is an AUTHORITY row in `sidefx:authorities` with 3
  targets (`csharp`, `node`, `python`). Note the same declared id also exists in
  `sidefx:contracts` as a CONTRACT definition with no projection members — filter
  `object_kind = 'AUTHORITY'` (done above) or the result doubles.

---

## Area 8 — duplication check (planned re-mint evidence)

**Purpose.** Prove the catalog is declared twice (authority entries + TOOL definitions, exactly
identical) and that the second registration route (`tool-registration-change` kind, admission,
operation, read, contracts, installer) is fully live and therefore a re-mint target.

```sql
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @body nvarchar(max) = (
  SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
  FROM analysis.v_selected_semantic_definition d
  JOIN source.content_object co
    ON co.content_digest = CONVERT(binary(32), REPLACE(JSON_VALUE(d.definition_json, '$.semantics.contentDigest'), 'sha256:', ''), 2)
  WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'sda-kernel-boot-data-access.v1');

DECLARE @catalog TABLE (tool_id nvarchar(400) COLLATE Latin1_General_100_BIN2 PRIMARY KEY, altitude nvarchar(20), input_contract nvarchar(400), output_contract nvarchar(400));
INSERT @catalog (tool_id, altitude, input_contract, output_contract)
SELECT JSON_VALUE(value, '$.toolId'), JSON_VALUE(value, '$.altitude'),
       JSON_VALUE(value, '$.inputContractId'), JSON_VALUE(value, '$.outputContractId')
FROM analysis.v_selected_semantic_definition d
CROSS APPLY OPENJSON(JSON_QUERY(d.definition_json, '$.semantics.entries'))
WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'model-tool-catalog.v1';

DECLARE @tools TABLE (tool_id nvarchar(400) COLLATE Latin1_General_100_BIN2 PRIMARY KEY, capability_id nvarchar(400), input_contract nvarchar(400));
INSERT @tools (tool_id, capability_id, input_contract)
SELECT d.declared_id,
       JSON_VALUE(d.definition_json, '$.semantics.capabilityId'),
       JSON_VALUE(d.definition_json, '$.semantics.inputContract')
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk = @model AND d.object_kind = N'TOOL';

SELECT 'a8_catalog_vs_tool_definitions_summary' AS result_set,
       (SELECT COUNT(*) FROM @catalog) AS catalog_entries,
       (SELECT COUNT(*) FROM @tools) AS tool_definitions,
       (SELECT COUNT(*) FROM @catalog c JOIN @tools t ON t.tool_id = c.tool_id) AS matched_by_tool_id,
       (SELECT COUNT(*) FROM @catalog c WHERE NOT EXISTS (SELECT 1 FROM @tools t WHERE t.tool_id = c.tool_id)) AS only_in_catalog,
       (SELECT COUNT(*) FROM @tools t WHERE NOT EXISTS (SELECT 1 FROM @catalog c WHERE c.tool_id = t.tool_id)) AS only_in_tool_definitions,
       (SELECT COUNT(*) FROM @catalog c JOIN @tools t ON t.tool_id = c.tool_id
        WHERE ISNULL(c.input_contract, N'') <> ISNULL(t.input_contract, N'')) AS contract_divergences;

SELECT 'a8_catalog_vs_tool_definition_mismatches' AS result_set,
       ISNULL(c.tool_id, t.tool_id) AS tool_id,
       CASE WHEN c.tool_id IS NULL THEN 0 ELSE 1 END AS in_catalog,
       CASE WHEN t.tool_id IS NULL THEN 0 ELSE 1 END AS in_tool_definitions,
       c.input_contract AS catalog_input_contract, t.input_contract AS tool_input_contract
FROM @catalog c
FULL OUTER JOIN @tools t ON t.tool_id = c.tool_id
WHERE c.tool_id IS NULL OR t.tool_id IS NULL
   OR ISNULL(c.input_contract, N'') <> ISNULL(t.input_contract, N'')
ORDER BY tool_id;

SELECT 'a8_catalog_definition_homes' AS result_set,
       CASE WHEN EXISTS (SELECT 1 FROM analysis.v_selected_semantic_definition d
         WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.namespace_id = N'sidefx:tools' AND d.declared_id = N'model-tool-catalog.v1')
         THEN N'authority definition present' ELSE N'absent' END AS authority_home,
       CASE WHEN EXISTS (SELECT 1 FROM OPENJSON(@body, '$.changeContracts') cc WHERE cc.[key] = N'model-tool-catalog.v1')
         THEN N'changeContracts key present' ELSE N'absent' END AS change_contract_home,
       (SELECT COUNT(*) FROM @tools) AS tool_rows_home,
       (SELECT 'sha256:' + LOWER(CONVERT(varchar(64), d.definition_digest, 2))
        FROM analysis.v_selected_semantic_definition d
        WHERE d.estate_model_pk = @model AND d.object_kind = 'AUTHORITY' AND d.declared_id = N'model-tool-catalog.v1') AS authority_definition_digest;

SELECT 'a8_registration_redundancy' AS result_set,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeKinds') k WHERE JSON_VALUE(k.value, '$.changeKind') = N'tool-registration-change') AS kind_rows,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeAdmissions') a WHERE JSON_VALUE(a.value, '$.changeKind') = N'tool-registration-change') AS admission_rows,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeOperations') o WHERE JSON_VALUE(o.value, '$.changeId') = N'install-tool-registration-change') AS operation_rows,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.reads') r2 WHERE JSON_VALUE(r2.value, '$.readId') = N'admit-tool-registration-change') AS admission_read_rows,
       (SELECT COUNT(*) FROM OPENJSON(@body, '$.changeContracts') cc2 WHERE cc2.[key] LIKE N'tool-registration%') AS registration_contract_keys,
       CASE WHEN OBJECT_ID(N'model.install_tool_registration_change') IS NULL THEN N'absent' ELSE N'present' END AS installer_procedure;
```

**Caveats / result (validated live).**
- The summary row is the duplication proof: `catalog_entries = 31`, `tool_definitions = 31`,
  `matched_by_tool_id = 31`, `only_in_catalog = 0`, `only_in_tool_definitions = 0`,
  `contract_divergences = 0`. The mismatch query returns **0 rows** (empty result set), i.e. the
  authority catalog entries and the TOOL definitions are an exact duplicate by `toolId` *and* by
  input contract. The catalog data therefore sits in one place too many — the AUTHORITY
  `sidefx:tools/model-tool-catalog.v1` (digest `sha256:6481ab45…`) duplicates the 31 `TOOL` rows;
  its `changeContracts."model-tool-catalog.v1"` schema key is a third home for the same id.
- The registration route is fully live, not inert: 1 kind row, 1 admission row, 1 operation row,
  1 admission read, 2 `tool-registration-change*` contracts, and the
  `model.install_tool_registration_change` procedure present — the exact rows the revised plan
  withdraws by re-minting the boot authority.
- The TOOL rows all lack `capabilityId` (area 6 summary), so the duplicate catalog is also
  non-routable under either home; the re-mint keeps `TOOL` rows + `list-tools` + `admit-tool-call`
  and drops the authority definition, the registration kind/read/operation/contracts (per
  `revised-tool-plan.md` §1 items 5–6).

---

## Findings that affect the queries (assumptions corrected)

1. **TVF argument orders differ.** `analysis.capability_graph_source(@capability_id, @include_documents, @namespace_id)`;
   `analysis.capability_execution_declaration(@capability_id, @namespace_id, @include_documents)`.
   `analysis.fn_contract_schema_closure(@content_pk bigint)` takes a schema *content_object* pk.
2. **No `mcp` interface kind is declared.** Both capabilities assemble `kind: "cli"` with
   `sda-json-cli.v1`; MCP lives in transformation literals and (capsule only) the result contract.
3. **No `model.authority` rows for the MCP namespaces.** The interface authority comes from the
   assembled declaration TVF; authority kinds present estate-wide are `DECLARED`,
   `MECHANIC_REGISTRY`, `MECHANIC_VOCABULARY`, `PROJECTION`.
4. **`model.scenario_event` joins via `scenario_version_pk`** (there is no `scenario_pk` column);
   the invocation context join needs `scenario_version` to reach `scenario`.
5. **`JSON_VALUE` truncates at 4,000 chars** (returns NULL above), and `OPENJSON … WITH` needs
   `AS JSON` for object/array columns (`parameters`, `resultMapping`, `changeContracts` schemas).
   The boot authority body must be read through `$.semantics.contentDigest` →
   `source.content_object.content_digest`.
6. **`$id` in JSON paths needs quoting** (`'$."$id"'`); column lists were verified against
   `sys.columns`/`sys.parameters` before writing (area 5 prints them as evidence).
7. **Candidate change contracts are not `model.contract` rows.** They exist only as
   `changeContracts` keys in the boot authority; the MCP placeholder contracts
   (`-failure`, `-tool-request`, `-tool-result`) share one schema object and one `$id`.
8. **The projection-authority id exists twice** (`sidefx:authorities` AUTHORITY with 3 targets and
   `sidefx:contracts` CONTRACT with none); filter `object_kind = 'AUTHORITY'`.
9. **The catalog TOOL rows carry no `capabilityId`** (31/31), which is why the `list-tools`
   registered flag is not the same as routability — exactly the gap the revised tool plan C1 phase
   re-seeds.

## Validation log

Each file below was run from `C:\lab\repos\sfx-embody` with
`node ..\scenario-driven-architecture\languages\typescript\src\kernel\bootstrap\run-migration.mjs <file>`;
every run printed `MIGRATION ROLLBACK COMPLETE` (no writes, no commits).

| Validation file (`%TEMP%\opencode\mcp-expressiveness\`) | Area(s) |
| --- | --- |
| `00-smoke.sql` | live access / current model 34 PUBLISHED |
| `01-discovery-analysis-objects.sql`, `02-discovery-analysis-views.sql`, `03-discovery-columns.sql`, `04-discovery-shapes.sql` | schema/column/parameter discovery used to ground the queries |
| `05-discovery-mcp.sql`, `06-discovery-contracts.sql`, `07-discovery-tools-vocab.sql`, `08-discovery-feature-authority.sql`, `16-probe-read-keys.sql` | live probes for MCP, contracts, tools, vocabularies, read keys |
| `10-area1.sql`, `10-area1-capsule.sql` | area 1 (both `@capability_id` values) |
| `11-area2.sql` | area 2 |
| `12-area3.sql` | area 3 |
| `13-area4.sql` | area 4 |
| `14-area5.sql` | area 5 |
| `15-area6.sql` | area 6 |
| `17-area7.sql` | area 7 |
| `18-area8.sql` | area 8 |
