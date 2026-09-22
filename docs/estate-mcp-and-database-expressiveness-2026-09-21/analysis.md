# Estate MCP and database expressiveness — synthesis

**Date:** 2026-09-21
**Status:** Research record; uncommitted. Settles whether "database-only" is limiting and how the existing MCP capabilities change the tool plan.

## Documents

- [`mcp-capability-audit.md`](mcp-capability-audit.md) — the two MCP capabilities, their tools, states, and absence of any server.
- [`database-expressiveness-inventory.md`](database-expressiveness-inventory.md) — what the estate can declare as rows, how it is validated, and when code is genuinely required.
- [`revised-tool-plan.md`](revised-tool-plan.md) — leverage-first tool plan, withdrawal list, altitude mapping, phases.

## What the research settled

**1. MCP exists, but as installed database rows only.**
`deliver-capability-change-mcp` exposes the change envelope (`sidefx_change_open/seal/publish/status`) and is currently **fail-closed** — four projected-invocation bindings were retired (`compose-declared-projection-chain-bindings.sql:203326,203355-203358`). `deliver-capsule-estate-mcp` exposes verify/list/inspect/test/invoke with full input schemas; its `observe` path works but wraps caller-supplied `payload.toolResult`, and `operate-capsule-estate` has no port bound. Both declare interface `kind: cli`, not `mcp`; there is **no MCP server or host in either repo** — kernel support is only the `mcp` enum in the interface-binding schemas. The whole MCP vocabulary lives in database rows and gitignored captures; it is not replayable from the repository.

**2. Contracts already are rows — file contracts were the wrong instinct.**
`model.declare_contract` stores schema bytes in `source.content_object` and registers `model.schema_object` / `model.contract(_version)`; runtime validation pivots those rows into `contractAuthorities` and AJV-compiles them with digest checks in the installed kernel. Change payload contracts live as `changeContracts` JSON Schemas inside the boot AUTHORITY row and are AJV-compiled at admission. So: new contracts are declared as rows and validated by an already-admitted mechanism. Nothing about the tool/candidate/alignment program requires kernel JSON files.

**3. Database-only is more expressive than I claimed.** With zero code the estate can: declare a **whole new change family** (kind, payload/result contracts, admission read, installer operation, guard suspension); add **new reads and derivations** via `CREATE OR ALTER` TVFs/views plus a new read id in the boot authority; and declare **operational vocabularies as rows** (command verbs, tool descriptors, telemetry allowlists, fixtures, projection authorities, even ingesting SDA authority JSON as content-addressed rows). Code is genuinely required only for new platform mechanics/transports, new `sourceKind` resolvers, new SEJ operators, new projection-target providers, and kernel ground-read changes.

**4. Corrected plan.** Withdraw the kernel-side artifacts: delete the untracked `governed-tool-call.v1`, `governed-tool-result.v1`, `model-tool-catalog.v1`; `git rm` the committed candidate/receipt/alignment schemas (their shapes already exist as live authority `changeContracts` rows). Re-mint to avoid a duplicate catalog definition and redundant registration kind if the rows already cover it, and never declare tool-call/result wrappers in the kernel. Keep what is estate-side and working: TOOL rows, `list-tools`, `admit-tool-call`, observation emission. Tool surface recommendation: the **structured-generation propose→execute lane** that is live today (`sfx capability invoke request-capability-from-objective`); MCP is a fail-closed delivery projection and external clients can come later on a trigger.

**5. Altitude mapping** (existing mechanism → row to declare): A1 lane + relevance read + resolution port (fix overlay binding, bind TOOL.capabilityId); A2 `author_capability_meaning` (`capability-authoring` kind); A3 `declare_scenario` (`scenario-authoring`); A4 `declare_contract` + schema admission (`contract-change`); A5 rides the kind installers (no standalone); A6 transformation put + normalize (`transformation-change`); A7 `declare_scenario` + `bind_provider` (`execution-authority-change`); A8 provider add (proposal capability only); A9 `configure_interface` (rides `capability-authoring`); A10 `add_example` + fixture block; A11 alignment/candidate receipts last.

**6. Phases:** C0 withdraw the kernel artifacts + re-mint; C1 bind/re-eligibility of TOOL rows; C2 project `list-tools` into the lane and add the registry route; C3 candidate filing + `candidate.read`; C4 first executable kind (`capability-authoring`, fallback `contract-change`) with the ACCEPTED gate; C5 scenario/transformation/authority kinds on demand; C6 provider proposal + alignment; C7 external MCP on trigger.

## Open decisions for the builder (genuine)

1. Withdrawal scope: delete vs re-mint the committed candidate/receipt/alignment schemas.
2. First executable kind: `capability-authoring` or `contract-change`.
3. Tool↔capability binding: how eligibility is projected from capability rows.
4. ACCEPTED-gate timing: before first kind or after all kinds exist.
5. Alignment home: declared read, SEJ authority, or defer.

## Bottom line

The estate declares; the kernel resolves. Contracts, tool vocabularies, change families, reads, and MCP descriptors all already live as database rows, validated by admitted mechanisms. The correction is to withdraw the kernel-side schemas and express the tool program as rows, reusing the existing lane, provider-add lifecycle, candidate filing, and MCP tool vocabularies where they are live. No new SDA artifacts.


---

# Appendix A — Inspection SQL (validated live, 8 areas)

# Inspection SQL â€” MCP capability surface and estate database expressiveness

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
  `AS JSON` suffix on the `WITH` column (areas 4â€“6).
- The boot AUTHORITY body is content-addressed: the selected definition's envelope carries only
  `$.semantics.contentDigest`; the body itself is the `source.content_object` with that digest and
  its root keys are `reads`, `changeKinds`, `changeAdmissions`, `changeOperations`, `changeContracts`
  (`runtimeResolution`, `sourceKinds`, `sessionPolicy`, `guardSuspensions` also live there).
- To reproduce as a lifecycle batch, wrap each query set in `BEGIN TRANSACTION;` â€¦ `ROLLBACK TRANSACTION;`
  (or append `GO`-separated `COMMIT` only when intentionally installing â€” never in this file).

Validation summary (all areas validated live; ROLLBACK each run):

| Area | Statement | Result (default id) |
| --- | --- | --- |
| 1 | capability identity / feature / scenarios / contracts / interface / tool descriptors | validated: 1 identity, 2 feature versions, 4 scenarios, 5 vs 2 contracts, 1 interface (cli), 4 vs 5 descriptors |
| 2 | retired projected bindings live state + capability projection state | validated: 4/4 cap-change fail closed, capsule 0 projected ports, estate-wide `bindingRef` count 0 |
| 3 | contracts-as-rows, closure, contractAuthorities projection, candidate contract homes | validated: 8 rows, 94 closure rows, 2 projections, candidates only in `changeContracts` |
| 4 | boot authority reads/kinds/admissions/operations/contracts + JSON paths | validated: 12 reads, 4 kinds, 4 admissions, 4 operations, 16 contracts, 4 installer procs |
| 5 | read ids â†’ analysis objects, TVF signatures, assembled declaration view | validated: 12 usage rows, 8 parameter rows, 6 declaration entries across the two MCP caps |
| 6 | tool catalog authority, TOOL rows, list-tools/admit-tool-call, registration rows | validated: 31 catalog entries, 31 TOOL rows, live ADMITTED/HELD admission |
| 7 | command verbs, telemetry authority self-test, fixtures, projection authority | validated: 12 verbs, 42/20/5 telemetry facts, 9 MCP fixtures, 3 projection targets |
| 8 | catalog duplication and registration redundancy | validated: 31/31 exact duplicate, 0 mismatches, registration rows all present |

---

## Area 1 â€” the two MCP capabilities: identity, feature, envelope, interface authority, contracts, scenarios, tool descriptors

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
- `analysis.capability_execution_declaration` takes `(@capability_id, @namespace_id, @include_documents)` â€”
  the namespace comes second (the reference `altitude-inspect-sql.md` passes it that way; the
  `capability_graph_source` order is different, see area 5).
- Both capabilities declare interface `kind: "cli"` with `platformCapabilityId: "sda-json-cli.v1"`.
  Neither declares an `mcp` interface; the MCP facts live inside a transformation result literal.
- `deliver-capability-change-mcp` (capability_pk 48, definition 1963, feature_pk 25): 4 scenarios,
  4 descriptors (`sidefx_change_open/seal/publish/status`), no `inputSchema`, no
  protocolVersion/serverIdentity/transport. Contract ids: 5, of which `-failure.v1`,
  `-tool-request.v1` and `-tool-result.v1` share `schema_object_pk 117` (one `$id`,
  `deliver-capability-change-mcp-intermediate.schema.json`) â€” placeholder contracts.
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

## Area 2 â€” projected bindings state (retired bindings, fail-closed dispositions)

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
  `bindingDigest`/`capabilityAuthorityDigest` remain â€” the exact row state that makes the kernelâ€™s
  `ProjectedConsumerPlatform.LoadApplication` throw `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`
  (`SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:179-180`).
- `deliver-capsule-estate-mcp` declares **0** projected-invocation ports (4 authority-transformation
  ports), so it has no bindingRef to miss; the sibling `deliver-capsule-estate-cli` port is in the
  retirement list and shows the same fail-closed shape for context.
- The last query returns 0: the 58-row retirement nulled every remaining selected `bindingRef` in
  the estate (the migrationâ€™s own `3_remaining_binding_refs` verification).
- The `@retired` list is a literal copy of the migration inputs, so this query is the join between
  that migrationâ€™s declaration and live rows; if the migration is revised, update the literal.

---

## Area 3 â€” contracts as rows: model.contract / contract_version / schema_object / content_object, closure, contractAuthorities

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
  â€œJSON path is not properly formattedâ€.
- `analysis.fn_contract_schema_closure(@content_pk bigint)` takes the *schema content_object pk*
  (`model.schema_object.content_object_pk`), not the schema_object pk or contract pk.
- The runtime projection is `analysis.capability_graph_source(...) â†’ $.contractAuthorities.contracts`
  (authority type `consumer-contract-authorities.v1`); the estate-wide
  `analysis.v_capability_graph_source` is not the kernel path.
- Contract ids live in namespace `sidefx:contracts` (832 selected contracts); the capability
  namespaces only hold the 2 contracts declared directly on `hello-world` and the 6 on
  `resolve-equity-market-price-evidence`.

---

## Area 4 â€” change families: the boot AUTHORITY row `sda-kernel-boot-data-access.v1`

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
  definition digest `sha256:a4695229â€¦`, 75,717 bytes: 12 reads, 4 change kinds, 4 admissions,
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
  (NULL above); all four read statements are >4,000 chars except none â€” use `OPENJSON â€¦ WITH`
  rather than `JSON_VALUE` for `statement`/`resultMapping`.

---

## Area 5 â€” declared reads, the TVFs/views they name, and how a new read is added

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
- `analysis.capability_graph_source` is `(@capability_id, @include_documents, @namespace_id)` â€” all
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
  with a new `$.semantics.contentDigest` and digest-guard rebase â€” the P0 tool registry
  (`declare-model-tool-registry.sql:223-245,280-304`) and list-tools read are the worked template.
- The assembled declaration view columns are `estate_model_pk, capability_id, source_path, entry_id,
  document`; the two MCP capabilities have 14 and 11 entries.

---

## Area 6 â€” tool registry rows from the recent tool work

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
  live form of the revised-tool-plan correction (Â§3): a tool that cannot resolve to a selected
  capability cannot be routed.
- `list-tools` reads the AUTHORITY catalog entries, not the TOOL rows; it joins TOOL rows only for
  the `registered` column. Its declared `parameters` (`pinned-session estate_model_pk`) and
  `resultMapping` (14 columns) are shown; the other two reads have no resultMapping (they return
  `disposition`/`reason`).
- The live admission run proves the mechanism: registered tool + matching contract â†’ `ADMITTED`;
  unknown tool â†’ `HELD` with `TOOL_NOT_REGISTERED` and `TOOL_INPUT_CONTRACT_MISMATCH` findings.
- The `model.install_tool_registration_change` procedure exists (create_date 2026-09-22); the
  `tool-registration-change` kind row, admission, operation, read and two contracts are all live â€”
  the rows the C0 re-mint withdraws (area 8).

---

## Area 7 â€” operational vocabularies as rows: command verbs, telemetry, fixtures, projection authority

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
  `vaultKeyHandle`, `environment`, â€¦), 5 shapes (`inputShape`, `outcomeShape`, `requestShape`,
  `responseShape`, `modelResponse`), `payloadByteBound 4096`, `eventByteBudget 65536`,
  `invocationByteBudget 524288`.
- The two MCP capabilities own 3 and 6 fixtures (all `consumer-capability-fixtures.v1`, one case
  each, 2â€“3 assertions); estate total 1,159 fixtures across 220 owner definitions.
- `registered-projection-authority-set.v1` is an AUTHORITY row in `sidefx:authorities` with 3
  targets (`csharp`, `node`, `python`). Note the same declared id also exists in
  `sidefx:contracts` as a CONTRACT definition with no projection members â€” filter
  `object_kind = 'AUTHORITY'` (done above) or the result doubles.

---

## Area 8 â€” duplication check (planned re-mint evidence)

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
  input contract. The catalog data therefore sits in one place too many â€” the AUTHORITY
  `sidefx:tools/model-tool-catalog.v1` (digest `sha256:6481ab45â€¦`) duplicates the 31 `TOOL` rows;
  its `changeContracts."model-tool-catalog.v1"` schema key is a third home for the same id.
- The registration route is fully live, not inert: 1 kind row, 1 admission row, 1 operation row,
  1 admission read, 2 `tool-registration-change*` contracts, and the
  `model.install_tool_registration_change` procedure present â€” the exact rows the revised plan
  withdraws by re-minting the boot authority.
- The TOOL rows all lack `capabilityId` (area 6 summary), so the duplicate catalog is also
  non-routable under either home; the re-mint keeps `TOOL` rows + `list-tools` + `admit-tool-call`
  and drops the authority definition, the registration kind/read/operation/contracts (per
  `revised-tool-plan.md` Â§1 items 5â€“6).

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
5. **`JSON_VALUE` truncates at 4,000 chars** (returns NULL above), and `OPENJSON â€¦ WITH` needs
   `AS JSON` for object/array columns (`parameters`, `resultMapping`, `changeContracts` schemas).
   The boot authority body must be read through `$.semantics.contentDigest` â†’
   `source.content_object.content_digest`.
6. **`$id` in JSON paths needs quoting** (`'$."$id"'`); column lists were verified against
   `sys.columns`/`sys.parameters` before writing (area 5 prints them as evidence).
7. **Candidate change contracts are not `model.contract` rows.** They exist only as
   `changeContracts` keys in the boot authority; the MCP placeholder contracts
   (`-failure`, `-tool-request`, `-tool-result`) share one schema object and one `$id`.
8. **The projection-authority id exists twice** (`sidefx:authorities` AUTHORITY with 3 targets and
   `sidefx:contracts` CONTRACT with none); filter `object_kind = 'AUTHORITY'`.
9. **The catalog TOOL rows carry no `capabilityId`** (31/31), which is why the `list-tools`
   registered flag is not the same as routability â€” exactly the gap the revised tool plan C1 phase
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



---

# Appendix B — CRUD operations for the build-out (phases C0–C7)

# CRUD operations for the MCP/expressiveness backlog

Read-only research, 2026-09-22. Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`). No DB writes, no commits; this file is the only artifact
created. Every table/column below was verified against live `INFORMATION_SCHEMA` on database `sidefx`, estate model 34,
through the kernel's own boot credential and ground read (`SDA:languages/typescript/src/kernel/bootstrap/data-access.mjs:15-23`);
all probes were `SELECT`-only. Repository facts come from the migrations cited inline.

Companion plan: [`revised-tool-plan.md`](revised-tool-plan.md) (phases C0-C7). Pattern reference:
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-placement-sql.md`.

Classification legend (same as the placement doc):

- **EXISTING PROCEDURE** â€” a declared `model.*` procedure exists and was called by a real migration; call it.
- **DERIVED DML** â€” no procedure for this exact operation, but a real migration performs the identical write set
  (boot-authority body surgery, transformation/port re-mint, de-selection); reduced to placeholders.
- **PROPOSED** â€” no writer exists anywhere; shape derived from the nearest real convention and marked as needing a new
  declaration.

Every item also carries: gate notes (what must be true before the write commits) and a verification query. All
migration-shaped writes end in `ROLLBACK` for the dry run; the `.commit.sql` copy replaces it with `COMMIT`
(`E:sql/migrations/declare-model-tool-registry.commit.sql` is the model pair). All kind-shaped writes go through
`prepare -> dry-run -> preflight -> install -> verify` (`SDA:languages/typescript/src/kernel/bootstrap/run-declared-change.mjs:9-31`).

---

## 0. Verified ground truth (live `sidefx`, estate 34)

| Fact | Live value (queried 2026-09-22, SELECT-only) |
| --- | --- |
| Boot authority | `sidefx:authorities/sda-kernel-boot-data-access.v1`, content digest `sha256:d1e731252977992a331696fbf21ee53f59844cddcef5bf2ca41a737d32c7abc7` |
| Authority body | 12 reads, 4 changeKinds, 4 changeAdmissions, 4 changeOperations, 16 changeContracts; `$.authorityDigest = sha256:a34639fce305a43c02c4cc5f072a4e3a98c1f1ba90ffb23739d321a9e21a7db3` (carried forward since the candidate-filing migration) |
| Live reads | `admit-capability-candidate`, `admit-provider-binding-change`, `admit-scenario-registration-change`, `admit-tool-call`, `admit-tool-registration-change`, `capability-authority`, `capability-closure`, `execution-delivery`, `list-tools`, `mechanic-definitions`, `provider-authority`, `scenario-resolver-map` |
| Live kinds | `capability-candidate`, `provider-binding`, `scenario-registration`, `tool-registration-change` |
| Live contracts (relevant) | `model-tool-catalog.v1`, `tool-registration-change.v1`, `tool-registration-change-installed.v1`, `governed-tool-call.v1`, `governed-tool-result.v1`, `capability-candidate-bundle.v1`, `capability-candidate-receipt.v1`, `capability-candidate-filed.v1`, `alignment-evaluation.v1`, `change-admitted.v1` |
| `TOOL` rows | 31 selected under `sidefx:tools`; **0** carry `capabilityId`; all 31 `toolEligible:true`; `list-tools` resolves input contracts 10/31, output 8/31 (21/23 NULL) |
| Catalog AUTHORITY | `sidefx:tools/model-tool-catalog.v1`, 31 entries, definition digest `6481ab45...cad7c` |
| Candidate receipts | 2 AUTHORITY rows under `sidefx:candidates`, both `review.decision=PENDING`, `alignment=null`; `candidate.read` does **not** exist |
| MCP cap-change ports | `invoke-open|seal|publish|observe-capability-change-port` are selected `sda-projected-capability-invocation-port.v2` with `bindingRef=NULL`, `bindingBase=NULL`, `declaredApplication` absent (fail closed) |
| MCP capsule ports | all four are `sda-authority-transformation-port.v1`; no projected-invocation port exists, so `operate-capsule-estate` is never bound |
| Executable counts | capabilities 324, contracts 831, scenarios 958, ports 1140, transformations 1022 |

**Ground-read pattern used in every verification query below** (the kernel's own read; `SDA:data-access.mjs:15-23`):

```sql
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @body nvarchar(max)=(
 SELECT CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM analysis.v_selected_semantic_definition d
 JOIN source.content_object co
   ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
 WHERE d.estate_model_pk=@estate AND d.object_kind='AUTHORITY' AND d.declared_id=N'sda-kernel-boot-data-access.v1');
```

Boot content identity is the hash of the body bytes (`co.content_digest`) and `$.semantics.contentDigest`; `$.authorityDigest`
is a self-digest member the kernel does **not** verify at boot (`SDA:data-access.mjs:64-77` verifies only the content hash;
the declared-change plan digest is recomputed at runtime, `SDA:declared-change.mjs:8-11,117`). Carry it forward unless a
builder chooses to recompute it host-side.

---

## 1. Withdrawal of the P0 drift (C0)

**Purpose.** Remove the duplicated `model-tool-catalog.v1` AUTHORITY definition (one source becomes `TOOL` rows), the
`tool-registration-change` kind/admission/operation, the `admit-tool-registration-change` read, the three duplicated
`changeContracts` keys, and the installer, by re-minting the boot authority; delete the six SDA kernel schema files.
**Phase:** C0 (`revised-tool-plan.md:152-161`).

### 1.1 SDA file deletions (non-SQL build steps)

```powershell
# untracked (working tree, SDA HEAD c095941): delete
Remove-Item kernel/schemas/governed-tool-call.v1.schema.json
Remove-Item kernel/schemas/governed-tool-result.v1.schema.json
Remove-Item kernel/schemas/model-tool-catalog.v1.schema.json
# committed in SDA:170a11e: withdraw from the kernel plane
git rm kernel/schemas/capability-candidate-bundle.v1.schema.json
git rm kernel/schemas/capability-candidate-receipt.v1.schema.json
git rm kernel/schemas/alignment-evaluation.v1.schema.json
```

Gate: `git status` in SDA shows only the docs folder and nothing under `kernel/schemas/`; `git ls-files kernel/schemas`
no longer lists the three candidate/alignment files. Nothing in SDA source imports these paths (kernel compiles change
contracts from the authority, `SDA:declared-change.mjs:14-20`).

### 1.2 Boot-authority re-mint (DERIVED)

Precedent: `E:sql/migrations/declare-model-tool-registry.sql:101-304` (body read, JSON_MODIFY append, content-address,
re-put) and `E:sql/migrations/declare-capability-candidate-filing.sql:78-121` (replay guard). This is the append pattern
inverted into a filtered rewrite.

```sql
-- C0-withdraw-model-tool-registry.sql  (dry run ends in ROLLBACK)
SET NOCOUNT ON; SET XACT_ABORT ON;
BEGIN TRANSACTION;
DECLARE @lock int;
EXEC @lock=sys.sp_getapplock @Resource=N'sidefx:model-write',@LockMode=N'Exclusive',@LockOwner=N'Transaction',@LockTimeout=30000;
IF @lock<0 THROW 51000,N'MODEL_TOOL_REGISTRY_WITHDRAWAL_LOCK_FAILED',1;
IF EXISTS(SELECT 1 FROM sys.triggers t JOIN sys.tables p ON p.object_id=t.parent_id JOIN sys.schemas s ON s.schema_id=p.schema_id
 WHERE s.name IN (N'model',N'source')) THROW 51000,N'GUARD_INVENTORY_CHANGED_REDECLARE_EXPLICIT_SET',1;
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @authority_id nvarchar(400)=N'sda-kernel-boot-data-access.v1' COLLATE Latin1_General_100_BIN2;
DECLARE @prior_content nvarchar(80)=N'sha256:d1e731252977992a331696fbf21ee53f59844cddcef5bf2ca41a737d32c7abc7';  -- live
DECLARE @selected nvarchar(80)=(SELECT JSON_VALUE(definition_json,'$.semantics.contentDigest')
 FROM analysis.v_selected_semantic_definition
 WHERE estate_model_pk=@estate AND object_kind='AUTHORITY' AND declared_id=@authority_id);
IF @selected IS NULL THROW 51000,N'KERNEL_BOOT_AUTHORITY_NOT_SELECTED',1;

DECLARE @body nvarchar(max)=(
 SELECT CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM source.content_object co
 WHERE co.content_digest=CONVERT(binary(32),REPLACE(@selected,N'sha256:',''),2));
IF @body IS NULL THROW 51000,N'KERNEL_BOOT_AUTHORITY_BODY_MISSING',1;
IF JSON_VALUE(@body,'$.authorityId')<>@authority_id THROW 51000,N'KERNEL_BOOT_AUTHORITY_IDENTITY_DIVERGED',1;

-- Idempotent replay: withdrawal already applied when the registration kind is absent.
DECLARE @withdrawn bit=CASE WHEN NOT EXISTS(SELECT 1 FROM OPENJSON(@body,'$.changeKinds')
   WHERE JSON_VALUE(value,'$.changeKind')=N'tool-registration-change') THEN 1 ELSE 0 END;
IF @withdrawn=0 AND @selected<>@prior_content THROW 51000,N'KERNEL_BOOT_AUTHORITY_CHANGED_REBASE_DECLARATION',1;

IF @withdrawn=0
BEGIN
 -- (a) reads: drop admit-tool-registration-change, replace list-tools with the TOOL-row statement (1.3)
 DECLARE @new_list_tools_read nvarchar(max)=( /* see 1.3 */ );
 DECLARE @reads nvarchar(max)=(
  SELECT CASE WHEN JSON_VALUE(value,'$.readId')=N'list-tools' THEN JSON_QUERY(@new_list_tools_read)
              ELSE JSON_QUERY(value) END
  FROM OPENJSON(@body,'$.reads')
  WHERE JSON_VALUE(value,'$.readId')<>N'admit-tool-registration-change'
  FOR JSON PATH);
 SET @body=JSON_MODIFY(@body,'$.reads',JSON_QUERY(@reads));
 -- (b) changeKinds / changeAdmissions / changeOperations
 SET @body=JSON_MODIFY(@body,'$.changeKinds',JSON_QUERY((
   SELECT JSON_QUERY(value) FROM OPENJSON(@body,'$.changeKinds')
   WHERE JSON_VALUE(value,'$.changeKind')<>N'tool-registration-change' FOR JSON PATH)));
 SET @body=JSON_MODIFY(@body,'$.changeAdmissions',JSON_QUERY((
   SELECT JSON_QUERY(value) FROM OPENJSON(@body,'$.changeAdmissions')
   WHERE JSON_VALUE(value,'$.readId')<>N'admit-tool-registration-change' FOR JSON PATH)));
 SET @body=JSON_MODIFY(@body,'$.changeOperations',JSON_QUERY((
   SELECT JSON_QUERY(value) FROM OPENJSON(@body,'$.changeOperations')
   WHERE JSON_VALUE(value,'$.changeId')<>N'install-tool-registration-change' FOR JSON PATH)));
 -- (c) contracts: three duplicated keys go; governed-tool-call/result stay (P0 keeps them)
 SET @body=JSON_MODIFY(@body,'$.changeContracts."tool-registration-change.v1"',NULL);
 SET @body=JSON_MODIFY(@body,'$.changeContracts."tool-registration-change-installed.v1"',NULL);
 SET @body=JSON_MODIFY(@body,'$.changeContracts."model-tool-catalog.v1"',NULL);

 DECLARE @bytes varbinary(max)=CONVERT(varbinary(max),CONVERT(varchar(max),@body COLLATE Latin1_General_100_BIN2_UTF8));
 DECLARE @content binary(32)=HASHBYTES('SHA2_256',@bytes);
 DECLARE @new_content nvarchar(80)=N'sha256:'+LOWER(CONVERT(varchar(64),@content,2));
 IF NOT EXISTS(SELECT 1 FROM source.content_object WHERE content_digest=@content)
  INSERT source.content_object(content_digest,content_bytes,byte_length) VALUES(@content,@bytes,DATALENGTH(@bytes));
 IF (SELECT content_bytes FROM source.content_object WHERE content_digest=@content)<>@bytes
  THROW 51000,N'MODEL_TOOL_REGISTRY_WITHDRAWAL_CONTENT_DIVERGED',1;
 DECLARE @semantics nvarchar(max)=(SELECT JSON_QUERY(definition_json,'$.semantics')
  FROM analysis.v_selected_semantic_definition
  WHERE estate_model_pk=@estate AND object_kind='AUTHORITY' AND declared_id=@authority_id);
 SET @semantics=JSON_MODIFY(@semantics,'$.contentDigest',@new_content);
 DECLARE @object bigint,@definition bigint,@digest binary(32);
 EXEC model.put_semantic_definition 'AUTHORITY',N'sidefx:authorities',@authority_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;
END

-- (d) de-select the duplicate catalog AUTHORITY definition (DERIVED: refresh-os-credential-binding-digest.sql:69-71)
DECLARE @catalog_sod bigint=(SELECT d.semantic_object_definition_pk
 FROM analysis.v_selected_semantic_definition d
 WHERE d.estate_model_pk=@estate AND d.object_kind='AUTHORITY'
  AND d.namespace_id=N'sidefx:tools' AND d.declared_id=N'model-tool-catalog.v1');
IF @catalog_sod IS NOT NULL
 DELETE ed FROM model.estate_definition ed
 WHERE ed.estate_model_pk=@estate AND ed.semantic_object_definition_pk=@catalog_sod;

-- preflight on the exact selected body (declare-capability-candidate-filing.sql:100-116 pattern)
DECLARE @declared nvarchar(max)=(SELECT CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM analysis.v_selected_semantic_definition d JOIN source.content_object co
  ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
 WHERE d.estate_model_pk=@estate AND d.object_kind='AUTHORITY' AND d.declared_id=@authority_id);
IF (SELECT COUNT(*) FROM OPENJSON(@declared,'$.changeKinds') WHERE JSON_VALUE(value,'$.changeKind')=N'tool-registration-change')<>0
 OR (SELECT COUNT(*) FROM OPENJSON(@declared,'$.reads') WHERE JSON_VALUE(value,'$.readId')=N'admit-tool-registration-change')<>0
 OR (SELECT COUNT(*) FROM OPENJSON(@declared,'$.changeContracts') WHERE [key] IN (N'tool-registration-change.v1',N'tool-registration-change-installed.v1',N'model-tool-catalog.v1'))<>0
 OR (SELECT COUNT(*) FROM OPENJSON(@declared,'$.reads') WHERE JSON_VALUE(value,'$.readId')=N'list-tools')<>1
 OR JSON_VALUE(@declared,'$.authorityDigest')<>N'sha256:a34639fce305a43c02c4cc5f072a4e3a98c1f1ba90ffb23739d321a9e21a7db3'
 THROW 51000,N'MODEL_TOOL_REGISTRY_WITHDRAWAL_DECLARATION_DIVERGED',1;
DECLARE @tools_now int=(SELECT COUNT(*) FROM analysis.v_selected_semantic_definition
 WHERE estate_model_pk=@estate AND object_kind='TOOL' AND namespace_id='sidefx:tools');
IF @tools_now<>31 THROW 51000,N'MODEL_TOOL_REGISTRY_WITHDRAWAL_TOOL_COUNT_DIVERGED',1;
SELECT N'model_tool_registry_withdrawn' AS result_set,
 CASE WHEN @withdrawn=1 THEN N'already_declared' WHEN @selected=@prior_content THEN N'redeclared' ELSE N'reconciled' END AS disposition,
 (SELECT COUNT(*) FROM OPENJSON(@declared,'$.reads')) AS read_count,
 (SELECT COUNT(*) FROM OPENJSON(@declared,'$.changeKinds')) AS kind_count,
 (SELECT COUNT(*) FROM OPENJSON(@declared,'$.changeContracts')) AS contract_count;
ROLLBACK TRANSACTION;
```

`$.authorityDigest` is carried forward (see Â§0); the fixed-point guard above is the one the plan calls out â€” it is now
the post-withdrawal content digest plus the inherited self-digest, not the P0 constants.

### 1.3 The re-pointed `list-tools` read (DERIVED; kept by C0, consumed by C1)

The catalog definition is de-selected, so the read must resolve `TOOL` rows. The replacement keeps the P0 column names
(`E:sql/migrations/declare-model-tool-registry.sql:125-152`) and makes `tool_eligible` derived:

```sql
SELECT JSON_VALUE(t.definition_json,'$.semantics.toolId') AS tool_id,
       JSON_VALUE(t.definition_json,'$.semantics.altitude') AS altitude,
       JSON_VALUE(t.definition_json,'$.semantics.description') AS description,
       JSON_VALUE(t.definition_json,'$.semantics.inputContract') AS input_contract,
       JSON_VALUE(t.definition_json,'$.semantics.outputContract') AS output_contract,
       JSON_VALUE(t.definition_json,'$.semantics.class') AS write_class,
       JSON_VALUE(t.definition_json,'$.semantics.implementation.mechanism') AS implementation_mechanism,
       JSON_VALUE(t.definition_json,'$.semantics.admission.kind') AS admission_kind,
       JSON_VALUE(t.definition_json,'$.semantics.admission.installer') AS admission_installer,
       JSON_VALUE(t.definition_json,'$.semantics.admission.receipt') AS admission_receipt,
       CASE WHEN ISNULL(LOWER(JSON_VALUE(t.definition_json,'$.semantics.toolEligible')),'false')='true'
             AND cap.declared_id IS NOT NULL AND ic.declared_id IS NOT NULL AND oc.declared_id IS NOT NULL
            THEN N'true' ELSE N'false' END AS tool_eligible,
       JSON_VALUE(ic.definition_json,'$.semantics.schema_digest') AS input_schema_digest,
       JSON_VALUE(oc.definition_json,'$.semantics.schema_digest') AS output_schema_digest,
       1 AS registered
FROM analysis.v_selected_semantic_definition t
LEFT JOIN analysis.v_selected_semantic_definition ic
  ON ic.estate_model_pk=t.estate_model_pk AND ic.object_kind=N'CONTRACT'
 AND ic.declared_id=JSON_VALUE(t.definition_json,'$.semantics.inputContract')
LEFT JOIN analysis.v_selected_semantic_definition oc
  ON oc.estate_model_pk=t.estate_model_pk AND oc.object_kind=N'CONTRACT'
 AND oc.declared_id=JSON_VALUE(t.definition_json,'$.semantics.outputContract')
LEFT JOIN analysis.v_selected_semantic_definition cap
  ON cap.estate_model_pk=t.estate_model_pk AND cap.object_kind=N'CAPABILITY'
 AND cap.namespace_id=N'sidefx:capabilities'
 AND cap.declared_id=JSON_VALUE(t.definition_json,'$.semantics.capabilityId')
WHERE t.estate_model_pk=@estate_model_pk AND t.object_kind=N'TOOL' AND t.namespace_id=N'sidefx:tools'
ORDER BY tool_id;
```

Build it as a read row exactly like P0 (`declare-model-tool-registry.sql:223-231`: `readId`, `purpose`,
`classification:'observation'`, `sourceKind:'tsql'`, `statement`, pinned `parameters`, `resultMapping.recordsets` with
the same 14-column mapping). In C0 the `implementation`/`admission`/`capabilityId` semantics are still absent on the
`TOOL` rows, so those columns come back NULL and every `tool_eligible` is `false`; C1 makes them complete.

### 1.4 Drop the installer (PROPOSED DDL, optional)

```sql
-- (PROPOSED) DROP PROCEDURE IF EXISTS model.install_tool_registration_change;
```

Gate: dropping is preferred (the plan says "drop the installer (or leave unreachable if drop cost is high)"); leaving it
is safe because the kind/admission/operation rows that reached it are gone (kernel refuses undeclared kinds,
`SDA:declared-change.mjs:38`). The migration test at `E:sql/migrations/declare-model-tool-registry.sql:333` proved the
procedure exists; C0's own preflight should assert it is either dropped or unreachable.

### Gate notes (C0)

- Empty `model`/`source` trigger inventory, applock, single transaction, `@prior_content` equality.
- `TOOL` count is 31 before and after; the withdrawal touches no capability/contract/scenario/port/transformation.
- `admit-tool-call` and `governed-tool-call/result` remain (model call admission is P0's kept surface).
- `model-tool-catalog.v1` `changeContracts` key and the AUTHORITY definition leave together; stopping one without the
  other leaves `list-tools` empty.
- Byte-identical replay returns `already_declared` and re-declares nothing.

### Verification query (run in-transaction before ROLLBACK)

```sql
SELECT 'c0_reads' AS result_set, JSON_VALUE(value,'$.readId') AS read_id
FROM OPENJSON(@declared,'$.reads') WHERE JSON_VALUE(value,'$.readId') LIKE N'%tool%';
SELECT 'c0_kinds' AS result_set, JSON_VALUE(value,'$.changeKind') AS kind FROM OPENJSON(@declared,'$.changeKinds');
SELECT 'c0_contracts' AS result_set, [key] AS contract_id FROM OPENJSON(@declared,'$.changeContracts')
WHERE [key] IN (N'tool-registration-change.v1',N'tool-registration-change-installed.v1',N'model-tool-catalog.v1');
SELECT 'c0_catalog_selected' AS result_set, COUNT(*) AS still_selected
FROM analysis.v_selected_semantic_definition
WHERE estate_model_pk=@estate AND object_kind='AUTHORITY' AND namespace_id=N'sidefx:tools' AND declared_id=N'model-tool-catalog.v1';
-- run the new statement through EXEC sp_executesql with @estate_model_pk=@estate
-- expected: read_id LIKE '%tool%' -> only list-tools; kinds -> 3; contracts -> 0; still_selected -> 0;
--           the statement returns 31 rows (matches the live baseline in Â§0).
```

---

## 2. TOOL eligibility binding (C1)

**Purpose.** Bind each `TOOL` row to its owning capability (`TOOL.capabilityId`) and route target, derive
`toolEligible` from resolution, and read the result through the re-pointed `list-tools`/`admit-tool-call`.
**Phase:** C1 (`revised-tool-plan.md:163-169`).

### 2.1 Seed/rebind the 31 TOOL definitions (EXISTING PROCEDURE + DERIVED loop)

Precedent for the loop: `E:sql/migrations/declare-model-tool-registry.sql:307-332`; the writer is
`model.put_semantic_definition` (`E:sql/schema/declare-scenario.sql:2-35`, digest-idempotent, supersedes by newest
definition). Definitions are append-only; a rebind is a re-put, never an `UPDATE`.

```sql
-- C1-reseed-model-tool-registry.sql (dry run ends in ROLLBACK)
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
-- Builder-reviewed mapping: one row per catalog entry. capabilityId NULL marks a PROPOSED tool that has no
-- selected capability yet (stays toolEligible:false). Grounded examples (all live capabilities):
DECLARE @seed TABLE(tool_id nvarchar(400) COLLATE Latin1_General_100_BIN2,
                    capability_id nvarchar(400) COLLATE Latin1_General_100_BIN2,
                    target_scenario nvarchar(400), input_path nvarchar(200));
INSERT @seed(tool_id,capability_id,target_scenario,input_path) VALUES
 (N'inventory.read',    N'list-capabilities',           N'list-all',      N'payload'),
 (N'capability.search', N'list-capabilities',           N'find',          N'payload.query'),
 (N'capability.read',   N'read-capability-meaning',     N'read-capability-meaning', N'payload'),
 (N'provider.list',     N'list-providers',              N'list-providers', N'payload'),
 -- ... 31 rows; PROPOSED-only tools keep capability_id NULL until their S-read/capability is declared
 (N'contract.read',     NULL, NULL, NULL),
 (N'candidate.file',    NULL, NULL, NULL);

DECLARE @tool_id nvarchar(400),@capability_id nvarchar(400),@semantics nvarchar(max);
DECLARE tool_cursor CURSOR LOCAL FAST_FORWARD FOR
 SELECT s.tool_id,s.capability_id FROM @seed s ORDER BY s.tool_id;
OPEN tool_cursor;
FETCH NEXT FROM tool_cursor INTO @tool_id,@capability_id;
WHILE @@FETCH_STATUS=0
BEGIN
 -- carry the P0 semantics forward and add the binding + derived eligibility (new keys are PROPOSED)
 SET @semantics=(
  SELECT JSON_VALUE(t.definition_json,'$.semantics.toolId') AS toolId,
   NULLIF(@capability_id,'') COLLATE Latin1_General_100_BIN2 AS capabilityId,      -- PROPOSED key
   JSON_VALUE(t.definition_json,'$.semantics.altitude') AS altitude,
   JSON_VALUE(t.definition_json,'$.semantics.class') AS class,
   JSON_VALUE(t.definition_json,'$.semantics.description') AS description,
   JSON_VALUE(t.definition_json,'$.semantics.inputContract') AS inputContract,
   JSON_VALUE(t.definition_json,'$.semantics.outputContract') AS outputContract,
   JSON_VALUE(t.definition_json,'$.semantics.admissionKind') AS admissionKind,
   JSON_VALUE(t.definition_json,'$.semantics.implementation.mechanism') AS implementation_mechanism,
   (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition c
     WHERE c.estate_model_pk=@estate AND c.object_kind=N'CONTRACT'
      AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.inputContract')) AS input_resolves,
   (SELECT COUNT(*) FROM analysis.v_selected_semantic_definition c
     WHERE c.estate_model_pk=@estate AND c.object_kind=N'CONTRACT'
      AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.outputContract')) AS output_resolves,
   CASE WHEN @capability_id IS NOT NULL
         AND EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
           WHERE c.estate_model_pk=@estate AND c.object_kind=N'CAPABILITY'
            AND c.namespace_id=N'sidefx:capabilities' AND c.declared_id=@capability_id)
         AND EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
           WHERE c.estate_model_pk=@estate AND c.object_kind=N'CONTRACT'
            AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.inputContract'))
         AND EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
           WHERE c.estate_model_pk=@estate AND c.object_kind=N'CONTRACT'
            AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.outputContract'))
        THEN CONVERT(bit,1) ELSE CONVERT(bit,0) END AS toolEligible
  FROM analysis.v_selected_semantic_definition t
  WHERE t.estate_model_pk=@estate AND t.object_kind=N'TOOL' AND t.namespace_id=N'sidefx:tools'
    AND t.declared_id=@tool_id
  FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 DECLARE @object bigint,@definition bigint,@digest binary(32);
 EXEC model.put_semantic_definition 'TOOL',N'sidefx:tools',@tool_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;
 FETCH NEXT FROM tool_cursor INTO @tool_id,@capability_id;
END
CLOSE tool_cursor; DEALLOCATE tool_cursor;
```

`implementation_mechanism` and the admission fields are lifted from the old catalog entry body (the withdrawn
AUTHORITY definition remains readable as unselected history until its `estate_definition` link is deleted in C0; capture
it into the seed before running C0's de-select, or carry it in the builder-authored seed literal).

### 2.2 Eligibility update/withdraw (DERIVED)

- Re-bind or mark ineligible: re-put the same `TOOL` with `capabilityId` changed / `toolEligible:false`. No `UPDATE`.
- Remove a tool from the catalog entirely: de-select its definition, `DELETE model.estate_definition` for that
  `semantic_object_definition_pk` (DERIVED, `refresh-os-credential-binding-digest.sql:69-71`); `admit-tool-call` then
  HELDs it (`TOOL_NOT_REGISTERED`, `declare-model-tool-registry.sql:164-169`).
- Eligibility is **reported** by `list-tools` (1.3) and **enforced** by `admit-tool-call` at call time; no separate
  write is needed when a contract/capability is later selected or renamed except re-running the seed.

### Gate notes (C1)

- The mapping is builder-reviewed; every `capabilityId` must resolve to a selected `CAPABILITY` under
  `sidefx:capabilities`, and both contracts must resolve, or the row must be seeded `toolEligible:false`.
- Keep the 31-row count; no capability/contract/scenario/port rows change.
- Replay: `put_semantic_definition` is digest-idempotent; the seed run twice declares nothing new.
- Enforce the plan's correction: a tool that cannot resolve must never be `toolEligible:true`
  (`revised-tool-plan.md:110-114`).

### Verification query

```sql
SELECT 'c1_binding' AS result_set, COUNT(*) AS tools,
 SUM(CASE WHEN JSON_VALUE(definition_json,'$.semantics.capabilityId') IS NOT NULL THEN 1 ELSE 0 END) AS bound_capability,
 SUM(CASE WHEN ISNULL(LOWER(JSON_VALUE(definition_json,'$.semantics.toolEligible')),'false')='true' THEN 1 ELSE 0 END) AS eligible
FROM analysis.v_selected_semantic_definition
WHERE estate_model_pk=@estate AND object_kind='TOOL' AND namespace_id=N'sidefx:tools';
-- expected: 31 tools; eligible = the resolvable subset; every eligible row's capabilityId resolves
SELECT 'c1_eligible_unresolved' AS result_set, t.declared_id
FROM analysis.v_selected_semantic_definition t
WHERE t.estate_model_pk=@estate AND t.object_kind='TOOL' AND t.namespace_id=N'sidefx:tools'
 AND ISNULL(LOWER(JSON_VALUE(t.definition_json,'$.semantics.toolEligible')),'false')='true'
 AND (NOT EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
       WHERE c.estate_model_pk=@estate AND c.object_kind='CAPABILITY'
        AND c.namespace_id=N'sidefx:capabilities'
        AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.capabilityId'))
   OR NOT EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
       WHERE c.estate_model_pk=@estate AND c.object_kind='CONTRACT'
        AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.inputContract'))
   OR NOT EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
       WHERE c.estate_model_pk=@estate AND c.object_kind='CONTRACT'
        AND c.declared_id=JSON_VALUE(t.definition_json,'$.semantics.outputContract')));
-- expected: 0 rows.
-- plus run admit-tool-call on a registerable tool (ADMITTED) and a PROPOSED/unbound one (HELD, TOOL_NOT_REGISTERED).
```

---

## 3. Registry/lane projection and route (C2)

**Purpose.** Project the eligible catalog into the structured-generation lane: `build-agent-model-request` renders the
tool catalog and declares the `{tool,arguments}` response schema; `decide-agent-route` stops naming
`resolve-equity-market-price-evidence` and resolves the proposed tool through the registry.
**Phase:** C2 (`revised-tool-plan.md:171-178`).

### 3.1 Re-declare the two lane transformations (EXISTING PROCEDURE + DERIVED)

Exact loop precedent: `E:sql/migrations/declare-agent-relevance-filter.sql:221-250` (put + `model.transformation` +
`model.transformation_version` + `model.normalize_transformation_expression`). Live selected targets:
`build-agent-model-request` (version 1573, digest `8dd922b7...`) and `decide-agent-route` (version 1574).

```sql
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @namespace nvarchar(400)=N'sidefx:capability:request-capability-from-objective';
-- @build / @decision are the new expressions (built below); the write is byte-for-byte the relevance-filter loop.
DECLARE @semantics nvarchar(max)=N'{"id":"build-agent-model-request","expression":'+@build+N'}';
DECLARE @object bigint,@definition bigint,@digest binary(32),@transformation bigint,@version bigint;
EXEC model.put_semantic_definition 'TRANSFORMATION',@namespace,N'build-agent-model-request',@semantics,
 @object OUTPUT,@definition OUTPUT,@digest OUTPUT;                                  -- EXISTING PROCEDURE
SET @transformation=(SELECT transformation_pk FROM model.transformation WHERE semantic_object_pk=@object);
IF @transformation IS NULL
 INSERT model.transformation(namespace_pk,transformation_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,N'build-agent-model-request',@object,'TRANSFORMATION'
 FROM model.semantic_object WHERE semantic_object_pk=@object;                        -- DERIVED
SET @version=(SELECT transformation_version_pk FROM model.transformation_version
 WHERE semantic_object_definition_pk=@definition);
IF @version IS NULL BEGIN
 INSERT model.transformation_version(transformation_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
  expression_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@transformation,@object,@definition,@digest,'json-expression-tree.v1','TRANSFORMATION',@definition,N''); -- DERIVED
 SET @version=SCOPE_IDENTITY();
 EXEC model.normalize_transformation_expression @version;                           -- EXISTING PROCEDURE (:1046)
END
-- repeat identically for decide-agent-route.
```

`@build` content changes (PROPOSED expression; grounded on the relevance-filter builder `:150-187`):

- `responsePolicy.schema` becomes a literal `{"type":"object","required":["tool","arguments"],"properties":{"tool":{"type":"string"},"arguments":{"type":"object"}}}`;
- the system prompt renders the eligible tool list from a declared read's output (`input.registry.eligibleTools`)
  and the catalog hash, using the same `format`/`map`/`json-stringify` operators;
- `requestLineage` gains a second filter record: `{"op":"format","template":"toolcatalog:{json}","values":{"json":{"op":"json-stringify","value":{"op":"path","from":"input","path":"registry"}}}}` (relevance pattern `:154`).

`@decision` content changes (PROPOSED expression): replace the literal equality
`equals(proposedCapability,'resolve-equity-market-price-evidence')` (`declare-agent-relevance-filter.sql:194`) with
`equals(input.registryRoute,'ADMITTED')` and carry `registryTarget.capabilityId` / `registryTarget.inputPath` into
`executionRequest`.

### 3.2 The registry read and its route (DERIVED)

The lookup itself cannot live in the SEJ expression; it is a declared read, exactly as the relevance filter is a
declared read on `sda-embodiment-plan-port.v1` (`declare-agent-relevance-filter.sql:256-273`). Re-declare
`resolve-proposed-capability-port`'s statement so it consumes `normalizedResponse.structuredValue.tool/arguments`,
joins `TOOL` rows, and returns the route:

```sql
DECLARE @registry_statement nvarchar(max)=N'
DECLARE @tool nvarchar(400)=JSON_VALUE(@input,''$.normalizedResponse.structuredValue.tool'');
DECLARE @args nvarchar(max)=JSON_QUERY(@input,''$.normalizedResponse.structuredValue.arguments'');
DECLARE @route nvarchar(20)=N''REFUSED''; DECLARE @capability nvarchar(400),@input_path nvarchar(200);
SELECT @capability=JSON_VALUE(t.definition_json,''$.semantics.capabilityId''),
       @input_path=JSON_VALUE(t.definition_json,''$.semantics.inputPath''),
       @route=CASE WHEN ISNULL(LOWER(JSON_VALUE(t.definition_json,''$.semantics.toolEligible'')),''false'')=''true''
                    AND EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition c
                      WHERE c.estate_model_pk=@estate_model_pk AND c.object_kind=''CAPABILITY''
                       AND c.namespace_id=N''sidefx:capabilities''
                       AND c.declared_id=JSON_VALUE(t.definition_json,''$.semantics.capabilityId''))
                   THEN N''ADMITTED'' ELSE N''REFUSED'' END
FROM analysis.v_selected_semantic_definition t
WHERE t.estate_model_pk=@estate_model_pk AND t.object_kind=''TOOL'' AND t.namespace_id=N''sidefx:tools''
 AND JSON_VALUE(t.definition_json,''$.semantics.toolId'')=@tool;
SELECT (SELECT JSON_QUERY(@input) AS carried,@tool AS proposedTool,@args AS proposedArguments,
  @capability AS registryCapability,@input_path AS registryInputPath,@route AS registryRoute
  FOR JSON PATH,WITHOUT_ARRAY_WRAPPER) AS value';
-- DERIVED: port re-mint + version + relink, chain pattern compose-declared-projection-chain-bindings.sql:203307-203318
UPDATE model.operation_port_invocation SET port_version_pk=@new_version WHERE port_version_pk=@prev_version;
```

The port keeps `platformCapabilityId='sda-embodiment-plan-port.v1'` and `resultColumn='value'`. Live
`resolve-proposed-capability-port` version is 2922; the relink uses the live `prevver` join (join on
`semantic_object_definition_pk`, never a constant).

### 3.3 Project the catalog into the system prompt (DERIVED)

If the eligible list is rendered from a new read (recommended: reuse the C1 `list-tools` statement's result as
`input.registry`), declare a third chain operation `decide-agent-route.registry` on
`sda-embodiment-plan-port.v1`, exactly as `decide-agent-route.relevance` was added
(`declare-agent-relevance-filter.sql:269-278` scenario re-declare), then re-mint the chain authority
(`execution_authority_version` + `execution_operation` + `operation_port_invocation` +
`operation_scenario_invocation` + `scenario_event` re-point, `:280-340`). If the read is folded into the existing
resolve statement, only 3.1/3.2 run and the authority is untouched.

### Gate notes (C2)

- No writes during the invocation; the lane is read-only until a kind installs
  (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84` is the live proof of the lane).
- A non-registered tool must route REFUSED with zero execution cells; the catalog hash must appear in the model
  request lineage (`visibility:` pattern, `declare-agent-relevance-filter.sql:265-267`).
- Scenario operation order is `relevance, [registry,] build, model child, resolve/decide`; the decision chain
  authority is re-minted only when an operation is added.
- `normalize_transformation_expression` accepts only the declared operator vocabulary; the new expressions use
  `literal`, `path`, `object`, `array`, `if`, `equals`, `format`, `join`, `map`, `json-stringify` only.

### Verification query

```sql
SELECT 'c2_transformations' AS result_set, d.declared_id,
 CASE WHEN d.definition_json LIKE N'%toolcatalog:%' THEN 1 ELSE 0 END AS catalog_lineage_declared,
 CASE WHEN d.definition_json LIKE N'%"tool"%' AND d.definition_json LIKE N'%arguments%' THEN 1 ELSE 0 END AS tool_arguments_schema,
 CASE WHEN d.definition_json LIKE N'%resolve-equity-market-price-evidence%' THEN 1 ELSE 0 END AS hardcoded_equity_predicate
FROM analysis.v_selected_semantic_definition d
WHERE d.estate_model_pk=@estate AND d.namespace_id=N'sidefx:capability:request-capability-from-objective'
 AND d.object_kind=N'TRANSFORMATION' AND d.declared_id IN (N'build-agent-model-request',N'decide-agent-route');
-- expected: catalog_lineage_declared=1, tool_arguments_schema=1, hardcoded_equity_predicate=0
-- then, outside SQL: sfx capability invoke request-capability-from-objective --input ... --json
--   (one model call selects a registered read tool; sfx capability observe shows modelResponse; zero writes)
```

---

## 4. Candidate filer read (C3)

**Purpose.** Make the propose path readable. `candidate.read` does **not** exist (verified: the 12 live reads do not
include it); filing already exists. **Phase:** C3 (`revised-tool-plan.md:180-184`).

### 4.1 Declare `candidate.read` (DERIVED read-row append)

Model: `list-tools` read-row construction (`declare-model-tool-registry.sql:223-231`) plus the authority re-mint
(`:280-303`). The S7 statement reads receipts under `sidefx:candidates`:

```sql
DECLARE @candidate_read_statement nvarchar(max)=N'
SELECT r.declared_id AS receipt_id,
       JSON_VALUE(r.definition_json,''$.semantics.document.candidateId'') AS candidate_id,
       JSON_VALUE(r.definition_json,''$.semantics.document.bundleDigest'') AS bundle_digest,
       JSON_VALUE(r.definition_json,''$.semantics.document.review.decision'') AS review_decision,
       JSON_VALUE(r.definition_json,''$.semantics.document.install.disposition'') AS install_disposition,
       JSON_VALUE(r.definition_json,''$.semantics.document.alignment.evaluationDigest'') AS alignment_digest,
       JSON_VALUE(r.definition_json,''$.semantics.document.alignment.convergenceDistance'') AS convergence_distance,
       LOWER(CONVERT(varchar(64),r.definition_digest,2)) AS receipt_digest
FROM analysis.v_selected_semantic_definition r
WHERE r.estate_model_pk=@estate_model_pk AND r.object_kind=''AUTHORITY''
 AND r.namespace_id=N''sidefx:candidates''
 AND (@input IS NULL OR JSON_VALUE(@input,''$.candidateId'') IS NULL
      OR r.declared_id=JSON_VALUE(@input,''$.candidateId'')+N''.receipt.v1'')
ORDER BY r.declared_id';
DECLARE @candidate_read nvarchar(max)=(
 SELECT N'candidate.read' AS readId,
  N'Read filed capability candidates: receipt identity, bundle digest, admissions summary, review decision and alignment facts. Writes nothing.' AS purpose,
  N'observation' AS classification, N'tsql' AS sourceKind, @candidate_read_statement AS statement,
  JSON_QUERY(N'[{"parameter":"estate_model_pk","kind":"pinned-session"}]') AS parameters
 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
-- boot-authority re-mint (DERIVED; same block as 1.2/declare-model-tool-registry.sql:280-303)
SET @body=JSON_MODIFY(@body,'append $.reads',JSON_QUERY(@candidate_read));
-- recompute content digest, insert source.content_object, re-put the AUTHORITY with the new $.semantics.contentDigest
```

### 4.2 Filing (EXISTING PROCEDURE)

Live kind `capability-candidate` -> admission `capability-candidate-admission.v1` -> operation
`file-capability-candidate` -> `EXEC model.register_capability_candidate @document` (declared
`E:sql/migrations/declare-capability-candidate-filing.sql:40-76`; kernel path `SDA:data-access.mjs:110-121`).
Migration-shape equivalent for a fixture file (uncommitted preflight only):

```sql
-- @document = capability-candidate-bundle.v1 bytes from file
EXEC model.register_capability_candidate @document=@document;   -- exactly one AUTHORITY receipt; writes nothing else
-- byte-identical replay returns already_installed; a revised bundle throws CANDIDATE_REVISION_NOT_ADMITTED
```

### Gate notes (C3)

- Bundle requires `contractId`,`candidateId`,`sourceDigest`,`author`,`altitudes`,`receiptRef`
  (live `capability-candidate-bundle.v1` `required`; verified).
- The receipt is the only write: `capability-candidate-receipt.v1` under `sidefx:candidates`;
  `review.decision=PENDING`, `alignment=null` (live receipts match).
- Read row: `classification:'observation'`, no `resultMapping` needed (free-form receipt set).
- Replay must be `already_declared`; the read must return both existing receipts (2 live).

### Verification query

```sql
SELECT 'c3_read' AS result_set, JSON_VALUE(value,'$.readId') AS read_id
FROM OPENJSON(@declared,'$.reads') WHERE JSON_VALUE(value,'$.readId')=N'candidate.read';
SELECT 'c3_receipts' AS result_set, r.declared_id, JSON_VALUE(r.definition_json,'$.semantics.document.review.decision') AS decision
FROM analysis.v_selected_semantic_definition r
WHERE r.estate_model_pk=@estate AND r.object_kind='AUTHORITY' AND r.namespace_id=N'sidefx:candidates'
ORDER BY r.declared_id;
-- expected: read present; receipts >= 2 with decision PENDING until C6 decisions land.
-- then EXEC the read statement with @input=N'{"candidateId":"resolve-equity-market-price-evidence.candidate-2"}'
--   and @estate_model_pk=@estate: exactly 1 row.
```

---

## 5. Executable change kinds (C4/C5)

**Purpose.** Declare six executable kinds whose installers reuse the existing authoring procedures. Kind, admission,
operation, contracts and read are boot-authority rows (DERIVED, template
`E:sql/migrations/declare-capability-candidate-filing.sql:59-116` and
`E:sql/migrations/declare-model-tool-registry.sql:246-292`); the installer procedures are PROPOSED wrappers around
writers that already exist.

### 5.1 Shared declaration template (DERIVED)

For each kind `<K>` with payload contract `<K>-change.v1`, installer `model.install_<K>_change`, admission read
`admit-<K>-change`:

```sql
DECLARE @kind nvarchar(max)=(
 SELECT N'<K>' AS changeKind, N'<K>-change.v1' AS payloadContract, N'<K>-admission.v1' AS admissionId,
  JSON_QUERY(N'{"changeId":"install-<K>-change","parameterName":"document"}') AS install,
  JSON_QUERY(N'{"kind":"capability-fixtures","capabilityPath":"preflight.capabilityId","scenarioPath":"preflight.scenarioId","fixturesPath":"preflight.fixtures"}') AS verification
 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
DECLARE @admission nvarchar(max)=(
 SELECT N'<K>-admission.v1' AS admissionId, N'ADMITTED' AS lifecycle, N'<K>' AS changeKind,
  N'<K>-change.v1' AS payloadContract, N'<K>-change.v1' AS payloadAdmissionContract,
  N'install-<K>-change' AS changeId, N'document' AS parameterName,
  N'admit-<K>-change' AS readId, N'change-admitted.v1' AS resultContract,
  JSON_QUERY(N'{"executeProcedure":{"sourceKind":"tsql","name":"model.install_<K>_change"},"suspendGuardSets":["model-write-guards"]}') AS privileges
 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
DECLARE @operation nvarchar(max)=(
 SELECT N'install-<K>-change' AS changeId, N'tsql' AS sourceKind, N'effect' AS classification,
  JSON_QUERY(N'{"kind":"procedure","name":"model.install_<K>_change"}') AS operation,
  JSON_QUERY(N'[{"name":"document","contract":"<K>-change.v1","binding":"parameter","encoding":"json"}]') AS parameters,
  N'<K>-change-installed.v1' AS resultContract,
  JSON_QUERY(N'{"transaction":"required","isolation":"serializable"}') AS scope,
  JSON_QUERY(N'[{"declaredGuardSuspension":"model-write-guards","restoreRequired":true}]') AS preconditions
 FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
DECLARE @payload_contract nvarchar(max)=N'{ ... JSON Schema for <K>-change.v1 (payload) ... }';
DECLARE @installed_contract nvarchar(max)=N'{ ... JSON Schema for <K>-change-installed.v1 (result_set + installed identity) ... }';
SET @body=JSON_MODIFY(@body,'append $.changeKinds',JSON_QUERY(@kind));
SET @body=JSON_MODIFY(@body,'append $.changeAdmissions',JSON_QUERY(@admission));
SET @body=JSON_MODIFY(@body,'append $.changeOperations',JSON_QUERY(@operation));
SET @body=JSON_MODIFY(@body,'$.changeContracts."<K>-change.v1"',JSON_QUERY(@payload_contract));
SET @body=JSON_MODIFY(@body,'$.changeContracts."<K>-change-installed.v1"',JSON_QUERY(@installed_contract));
SET @body=JSON_MODIFY(@body,'append $.reads',JSON_QUERY(@admit_read));     -- observation read, findings table -> ADMITTED/HELD
-- recompute digest, insert content_object, re-put AUTHORITY (declare-model-tool-registry.sql:293-303)
```

`changeAdmitted.v1` (`change-admitted.v1`) must already be in `changeContracts` (it is; live count 16). The live
`model-write-guards` set is declared with `guards: []` (verified), so the grant is nominal today.

### 5.2 Per-kind installer writes (PROPOSED wrapper; EXISTING PROCEDURE bodies)

| Kind (C4/C5) | Installer procedure (new) | Existing writer(s) it calls / rows it writes |
| --- | --- | --- |
| `capability-authoring` (C4, A2/A3/A4/A9) | `model.install_capability_authoring_change(@document)` | `model.declare_capability_document` (`E:sql/migrations/declare-json-authoring-surface.sql:81-230`: scaffold, contracts, scenarios, meaning, interface, ledger); guard = new capability id + no secret-shaped values |
| `contract-change` (C4 fallback) | `model.install_contract_change(@document)` | `model.declare_contract` (`E:sql/schema/declare-scenario.sql:37-66`) per contract; optional `model.configure_contract` (`E:sql/schema/authoring-procedures.sql:1314`) |
| `scenario-authoring` (C5, A3) | `model.install_scenario_authoring_change(@document)` | `model.declare_scenario` (`declare-scenario.sql:68-251`) + fixtures insert; generalization of `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-67`, drops the `say-hello-world` pin) |
| `transformation-change` (C5, A6) | `model.install_transformation_change(@document)` | `model.put_semantic_definition 'TRANSFORMATION'` + `model.transformation`/`_version` + `model.normalize_transformation_expression` (`authoring-procedures.sql:1046-1110`) |
| `execution-authority-change` (C5, A7) | `model.install_execution_authority_change(@document)` | `model.declare_scenario` authority/port sections + `model.bind_provider` (`authoring-procedures.sql:958-1032`) |
| `feature-binding-change` (C5, A1) | `model.install_feature_binding_change(@document)` | `model.declare_capability_feature` (`declare-scenario.sql:253-286`) |

Installer skeleton (all six; write-set citations above):

```sql
CREATE OR ALTER PROCEDURE model.install_capability_authoring_change @document nvarchar(max)
WITH EXECUTE AS OWNER
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT<>1 OR XACT_STATE()<>1 THROW 51000,'CAPABILITY_AUTHORING_TRANSACTION_REQUIRED',1;   -- candidate-filing.sql:46
 IF ISJSON(@document)<>1 OR JSON_VALUE(@document,'$.contractId')<>N'capability-authoring-change.v1'
  THROW 51000,'CAPABILITY_AUTHORING_DOCUMENT_REQUIRED',1;
 -- PROPOSED admission precondition: an ACCEPTED candidate receipt for this document (see Â§7)
 -- new-id guard, referenced-contract guard, no-secret-shaped-values guard
 DECLARE @result_contract nvarchar(400)=JSON_VALUE(@document,'$.capabilityId');
 EXEC model.declare_capability_document @document=@document,@on_unchanged=N'SKIP';                -- EXISTING PROCEDURE
 SELECT N'capability_authoring_installed' AS result_set,@result_contract AS capability_id;         -- matches <K>-change-installed.v1
END;
```

### Gate notes (C4/C5)

- Each installer must validate `@@TRANCOUNT/XACT_STATE`, the `contractId`, new-id/reference resolution, and
  no-secret-shaped values before any writer call; result must satisfy `<K>-change-installed.v1` or the kernel rejects
  it (`SDA:declared-change.mjs:177`).
- Add the ACCEPTED-receipt gate to each admission read **at C4 time** (Â§7.2), or the first kind installs without a
  reviewer decision.
- Verification recipe: `capability-fixtures` (terminal scenario + sequence + outcome assertions,
  `change-verification.mjs:33-52`) is required for capability/scenario authoring; `capability-invocation` for
  transformation/authority/feature changes where fixtures are not declared.
- The kind must be reachable only through the declared operation; no `executeProcedure` other than the named installer
  (`SDA:declared-change.mjs:75-77`).

### Verification query

```sql
SELECT 'c4_kind' AS result_set, JSON_VALUE(k.value,'$.changeKind') AS kind,
 JSON_VALUE(k.value,'$.install.changeId') AS install_id,
 JSON_VALUE(a.value,'$.readId') AS admission_read,
 JSON_VALUE(a.value,'$.privileges.executeProcedure.name') AS procedure_name,
 JSON_VALUE(o.value,'$.scope.isolation') AS isolation
FROM OPENJSON(@declared,'$.changeKinds') k
JOIN OPENJSON(@declared,'$.changeAdmissions') a ON JSON_VALUE(a.value,'$.changeKind')=JSON_VALUE(k.value,'$.changeKind')
JOIN OPENJSON(@declared,'$.changeOperations') o ON JSON_VALUE(o.value,'$.changeId')=JSON_VALUE(k.value,'$.install.changeId')
WHERE JSON_VALUE(k.value,'$.changeKind') IN (N'capability-authoring',N'contract-change',N'scenario-authoring',
 N'transformation-change',N'execution-authority-change',N'feature-binding-change')
ORDER BY kind;
-- expected: one row per declared kind with its read, procedure and serializable scope.
-- then per kind: run-declared-change prepare -> dry-run -> preflight -> install -> verify with the kind's request JSON.
```

---

## 6. MCP repair and `operate-capsule-estate` binding (C7 trigger)

**Purpose.** Re-declare the four retired projected bindings of `deliver-capability-change-mcp` and bind
`operate-capsule-estate` into `deliver-capsule-estate-mcp`, so their declared tool descriptors execute again.
**Phase:** C7, trigger-only (`revised-tool-plan.md:211-215`); no host exists in either repo.

### 6.1 Cap-change: restore the four projected bindings (DERIVED)

Inverse of the retirement at `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203419-203432`; the
application assembly pattern is `:203254-203259`. Live targets (all verified, `bindingRef/bindingBase NULL`,
`declaredApplication` absent):

| Port | prevver | `invocationCondition.equals` | pinned `bindingDigest` | pinned `capabilityAuthorityDigest` | retired `bindingRef` (`:203355-358`) |
| --- | --- | --- | --- | --- | --- |
| `invoke-open-capability-change-port` | 2854 | `OPEN` | `sha256:c24aa52a...fbc4` | `sha256:901e978e...99e6` | `../../open-capability-change/projected/application-binding.node.json` |
| `invoke-seal-capability-change-port` | 2856 | `SEAL` | `sha256:15ba0f7d...10fc` | `sha256:ee003122...d6f2` | `../../seal-capability-change/projected/application-binding.node.json` |
| `invoke-publish-capability-change-port` | 2855 | `PUBLISH` | `sha256:17e415e2...cc68` | `sha256:4d3dd66c...c43b` | `../../publish-capability-change/projected/application-binding.node.json` |
| `invoke-observe-capability-change-port` | 2853 | `STATUS` | `sha256:eabe4d95...71f2` | `sha256:118b8d40...f4ee` | `../../observe-capability-change/projected/application-binding.node.json` |

```sql
-- C7-repair-capability-change-mcp.sql (dry run ends in ROLLBACK)
DECLARE @repair TABLE(namespace_id nvarchar(400) COLLATE Latin1_General_100_BIN2,
 declared_id nvarchar(400) COLLATE Latin1_General_100_BIN2, application nvarchar(max));
-- @app_open/@app_seal/@app_publish/@app_observe built as in compose-...:203254-203259:
--   {"bindingDocument":..,"executionPlanDocument":..,"fixturesDocument":..,"mechanicalSterilityDocument":..,"nestedApplications":{...}}
INSERT @repair VALUES
 (N'sidefx:capability:deliver-capability-change-mcp',N'invoke-open-capability-change-port',@app_open),
 (N'sidefx:capability:deliver-capability-change-mcp',N'invoke-seal-capability-change-port',@app_seal),
 (N'sidefx:capability:deliver-capability-change-mcp',N'invoke-publish-capability-change-port',@app_publish),
 (N'sidefx:capability:deliver-capability-change-mcp',N'invoke-observe-capability-change-port',@app_observe);

DECLARE @namespace nvarchar(400),@declared nvarchar(400),@semantics nvarchar(max),@prevver bigint,
 @object bigint,@definition bigint,@digest binary(32),@version bigint,@portpk bigint;
DECLARE repair_cursor CURSOR LOCAL FAST_FORWARD FOR
 SELECT r.namespace_id,r.declared_id,JSON_QUERY(d.definition_json,'$.semantics'),
   (SELECT pv.port_version_pk FROM model.port_version pv WHERE pv.semantic_object_definition_pk=d.semantic_object_definition_pk)
 FROM @repair r
 JOIN analysis.v_selected_semantic_definition d
  ON d.estate_model_pk=@estate AND d.object_kind='PORT'
 AND d.namespace_id=r.namespace_id COLLATE Latin1_General_100_BIN2
 AND d.declared_id=r.declared_id COLLATE Latin1_General_100_BIN2
 JOIN model.port p ON p.semantic_object_pk=d.semantic_object_pk;   -- selected per-port definition
OPEN repair_cursor;
FETCH NEXT FROM repair_cursor INTO @namespace,@declared,@semantics,@prevver;
WHILE @@FETCH_STATUS=0 BEGIN
 SET @semantics=JSON_MODIFY(@semantics,'$.configuration.declaredApplication',
   JSON_QUERY((SELECT r.application FROM @repair r WHERE r.namespace_id=@namespace COLLATE Latin1_General_100_BIN2
     AND r.declared_id=@declared COLLATE Latin1_General_100_BIN2)));      -- the restore: bindingRef/bindingBase stay NULL
 EXEC model.put_semantic_definition 'PORT',@namespace,@declared,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
 SET @portpk=(SELECT port_pk FROM model.port WHERE semantic_object_pk=@object);
 SET @version=(SELECT port_version_pk FROM model.port_version WHERE semantic_object_definition_pk=@definition);
 IF @version IS NULL BEGIN
  INSERT model.port_version(port_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
    port_profile,object_kind,_owner_definition_pk,_canonical_pointer)
  VALUES(@portpk,@object,@definition,@digest,'consumer-interface-authority.v1','PORT',@definition,N'');
  SET @version=SCOPE_IDENTITY();
 END
 UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
 FETCH NEXT FROM repair_cursor INTO @namespace,@declared,@semantics,@prevver;
END
CLOSE repair_cursor; DEALLOCATE repair_cursor;
```

JSON paths changed: `$.configuration.declaredApplication` (set), `$.configuration.bindingRef`/`bindingBase` (stay
NULL), `$.configuration.bindingDigest`/`capabilityAuthorityDigest` (re-pin only if the projected documents are
regenerated), `$.configuration.invocationCondition`, `requestPath`, `resultPath`, `lineageMode` (unchanged).

### 6.2 Capsule: bind `operate-capsule-estate` (DERIVED / one PROPOSED port identity)

`deliver-capsule-estate-mcp` declares no projected port; `invoke-capsule-estate-mcp-tool-port` is an
authority-transformation (`invoke-capsule-estate-mcp-tool.v1`, prevver 244). Two shapes:

- **Re-point the existing port (fewer rows):** re-put `invoke-capsule-estate-mcp-tool-port` as
  `sda-projected-capability-invocation-port.v2` with `configuration.declaredApplication` = the
  `operate-capsule-estate` projection, `requestPath:'payload.operationRequest'`,
  `resultMode:'bind-outcome'`, `resultPath:'payload.operationResult'`, `lineageMode:'retain-nested-execution'`,
  `invocationCondition` on `payload.route.operation` (same form as Â§6.1) â€” then version + relink prevver 244.
- **New port (if the tool-formatter port must stay):** declare
  `deliver-capsule-estate-mcp-operate-port` (PROPOSED id) and add it as an operation in
  `invoke-capsule-estate-mcp-tool.v1` by re-minting that authority's
  `execution_authority_version`/`execution_operation`/`operation_port_invocation` and re-pointing its
  `scenario_event` (DERIVED, `declare-agent-relevance-filter.sql:299-340`).

The retired `deliver-capsule-estate-cli` sibling used the same projection
(`compose-...:203359`, `deliver-capsule-estate-cli-port` -> `../../operate-capsule-estate/projected/application-binding.node.json`),
which confirms the application identity to bind.

### Gate notes (C7)

- Trigger precondition: an external MCP client is admitted; otherwise record the surface deferred. No MCP host exists
  in either repo (`mcp-capability-audit.md` Â§B/C), so restoring bindings makes the declared rows executable but does
  not create a server.
- The `declaredApplication` documents must be produced by the projection/capsule materialization; the pinned
  `bindingDigest`/`capabilityAuthorityDigest` must match the bytes, or the provider fails closed
  (`projected-capability-invocation-provider.mjs:54-108`). These bytes exist in no commit today â€” that is the trigger
  gate.
- Do not touch the four working capsule ports; the cap-change repair is data-only (no capability/contract/scenario
  writes).

### Verification query

```sql
SELECT 'c7_mcp_ports' AS result_set, n.namespace_id, p.port_id, pv.port_version_pk AS version,
 JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId') AS platform,
 CASE WHEN JSON_QUERY(d.definition_json,'$.semantics.configuration.declaredApplication') IS NULL THEN 0 ELSE 1 END AS has_app,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.invocationCondition.equals') AS condition
FROM model.port p
JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN model.semantic_object_definition sd ON sd.semantic_object_definition_pk=pv.semantic_object_definition_pk
JOIN analysis.v_selected_semantic_definition d ON d.semantic_object_definition_pk=sd.semantic_object_definition_pk
 AND d.estate_model_pk=@estate
WHERE n.namespace_id IN (N'sidefx:capability:deliver-capability-change-mcp',N'sidefx:capability:deliver-capsule-estate-mcp')
 AND pv.port_version_pk=(SELECT MAX(v.port_version_pk) FROM model.port_version v WHERE v.port_pk=p.port_pk)
ORDER BY n.namespace_id, p.port_id;
-- expected: the four cap-change invocation ports have has_app=1 (conditions OPEN/SEAL/PUBLISH/STATUS);
--           capsule has exactly one projected-invocation port with has_app=1.
-- then: sfx capability observe deliver-capability-change-mcp --input @input.json --json
--   expected: a delivery result, not {"code":"CELL_EXECUTION_FAILED","message":"PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING"}.
```

---

## 7. Alignment and candidate decision (C6)

**Purpose.** Declare the two receipt-only kinds (`alignment-evaluation`, `candidate-decision`) and the
ACCEPTED-receipt digest gate that executable kinds' admissions join. **Phase:** C6
(`revised-tool-plan.md:203-209`), with the gate pulled into C4.

### 7.1 Receipt-only kinds (kind rows DERIVED; payload contract + installer PROPOSED)

`alignment-evaluation.v1` is already a live `changeContracts` entry (verified; ten dimensions +
`convergenceDistance` + `findings`). `candidate-decision.v1` is PROPOSED:

```sql
-- payload contract (PROPOSED; append to changeContracts)
DECLARE @c_decision nvarchar(max)=N'{"title":"Candidate decision","type":"object","additionalProperties":false,
 "required":["contractId","candidateId","bundleDigest","decision","reviewerAuthorityId","decidedAt"],
 "properties":{"contractId":{"const":"candidate-decision.v1"},
  "candidateId":{"type":"string","minLength":1,"maxLength":400},
  "bundleDigest":{"type":"string","pattern":"^sha256:[0-9a-f]{64}$"},
  "decision":{"enum":["ACCEPTED","REPAIR","REJECTED"]},
  "reviewerAuthorityId":{"type":"string","minLength":1,"maxLength":400},
  "decidedAt":{"type":"string","minLength":1,"maxLength":40}}}';
SET @body=JSON_MODIFY(@body,'$.changeContracts."candidate-decision.v1"',JSON_QUERY(@c_decision));

-- kind + admission + operation: the Â§5.1 template with kind rows:
--   changeKind 'candidate-decision', payload candidate-decision.v1, admission candidate-decision-admission.v1,
--   install { changeId:'record-candidate-decision', parameterName:'document' },
--   verification { kind:'capability-invocation', capabilityPath:'preflight.capabilityId',
--                  inputPath:'preflight.input', expectedPath:'preflight.expected', dispositionPath:'preflight.disposition' }
--   privileges.executeProcedure.name 'model.record_candidate_decision', suspendGuardSets ['model-write-guards']
--   operation parameters [{name:'document',contract:'candidate-decision.v1',binding:'parameter',encoding:'json'}],
--   resultContract 'candidate-decision-recorded.v1'
-- installer (PROPOSED): writes exactly one AUTHORITY receipt under sidefx:candidates, like register_capability_candidate
CREATE OR ALTER PROCEDURE model.record_candidate_decision @document nvarchar(max)
WITH EXECUTE AS OWNER
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT<>1 OR XACT_STATE()<>1 THROW 51000,'CANDIDATE_DECISION_TRANSACTION_REQUIRED',1;
 IF ISJSON(@document)<>1 OR JSON_VALUE(@document,'$.contractId')<>N'candidate-decision.v1'
  THROW 51000,'CANDIDATE_DECISION_DOCUMENT_REQUIRED',1;
 DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
 DECLARE @candidate nvarchar(400)=JSON_VALUE(@document,'$.candidateId');
 DECLARE @receipt_id nvarchar(400)=@candidate+N'.decision.v1';
 DECLARE @digest nvarchar(100)=N'sha256:'+LOWER(CONVERT(varchar(64),HASHBYTES('SHA2_256',
   CONVERT(varbinary(max),CONVERT(varchar(max),@document COLLATE Latin1_General_100_BIN2_UTF8))),2));
 IF EXISTS(SELECT 1 FROM analysis.v_selected_semantic_definition WHERE estate_model_pk=@estate
   AND object_kind='AUTHORITY' AND namespace_id=N'sidefx:candidates' AND declared_id=@receipt_id)
 BEGIN
  IF JSON_VALUE((SELECT JSON_QUERY(definition_json,'$.semantics.document')
    FROM analysis.v_selected_semantic_definition WHERE estate_model_pk=@estate
     AND object_kind='AUTHORITY' AND namespace_id=N'sidefx:candidates' AND declared_id=@receipt_id),
    '$.decisionDigest')<>@digest
   THROW 51000,'CANDIDATE_DECISION_REVISION_NOT_ADMITTED',1;
  SELECT N'already_installed' AS result_set,@candidate AS candidate_id;
  RETURN;
 END
 DECLARE @semantics nvarchar(max)=(SELECT JSON_QUERY(@document) AS document,
   @digest AS decisionDigest FOR JSON PATH,WITHOUT_ARRAY_WRAPPER);
 DECLARE @object bigint,@definition bigint,@definition_digest binary(32);
 EXEC model.put_semantic_definition 'AUTHORITY',N'sidefx:candidates',@receipt_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@definition_digest OUTPUT;              -- EXISTING PROCEDURE
 SELECT N'candidate_decision_recorded' AS result_set,@candidate AS candidate_id,@digest AS decision_digest;
END;
-- symmetric installer model.record_alignment_evaluation for the alignment-evaluation payload.
```

### 7.2 The ACCEPTED gate in executable-kind admissions (DERIVED read re-declaration)

Add to every executable kind's admission read (Â§5.1) before the installer is reachable. Grounded on the live receipt
shape (`$.semantics.document.review.decision`, `bundleDigest`) and the decision receipt from 7.1:

```sql
IF JSON_VALUE(@input,'$.candidateId') IS NULL OR JSON_VALUE(@input,'$.bundleDigest') IS NULL
 INSERT @findings(code,field,message) VALUES(N'CANDIDATE_ACCEPTANCE_REQUIRED',N'candidateId',
  N'the change must name the ACCEPTED candidate it installs');
ELSE IF NOT EXISTS(
 SELECT 1 FROM analysis.v_selected_semantic_definition d
 WHERE d.estate_model_pk=@estate_model_pk AND d.object_kind=N'AUTHORITY' AND d.namespace_id=N'sidefx:candidates'
  AND ((d.declared_id=JSON_VALUE(@input,'$.candidateId')+N'.decision.v1'
        AND JSON_VALUE(d.definition_json,'$.semantics.document.decision')=N'ACCEPTED'
        AND JSON_VALUE(d.definition_json,'$.semantics.document.bundleDigest')=JSON_VALUE(@input,'$.bundleDigest'))
    OR (d.declared_id=JSON_VALUE(@input,'$.candidateId')+N'.receipt.v1'
        AND JSON_VALUE(d.definition_json,'$.semantics.document.review.decision')=N'ACCEPTED'
        AND JSON_VALUE(d.definition_json,'$.semantics.document.bundleDigest')=JSON_VALUE(@input,'$.bundleDigest'))))
 INSERT @findings(code,field,message) VALUES(N'CANDIDATE_NOT_ACCEPTED',N'candidateId',
  N'no decision or receipt ACCEPTS this candidate at this bundle digest');
```

The read re-declaration is the same append/replace surgery as Â§1.2/Â§4.1: build the new statement string, replace the
named read entry in `$.reads`, recompute the content digest, re-put the AUTHORITY. Adding the two gates
`candidateId`/`bundleDigest` fields to each executable payload is a PROPOSED contract revision (do it when each kind is
declared, not after).

### Gate notes (C6)

- Receipt kinds write exactly one AUTHORITY receipt each; no capability/contract/scenario/port rows
  (`register_capability_candidate` header, `declare-capability-candidate-filing.sql:6-11`).
- Replay: byte-identical -> `already_installed`; revised bytes -> revision refused (pattern `:57-62`).
- The gate must be added to every executable kind in the same migration that declares the kind (C4), so no window
  admits an unaccepted install.
- `candidate-decision` is the source of truth going forward; the `capability-candidate-receipt.v1`
  `review.decision` branch keeps existing receipts readable.

### Verification query

```sql
SELECT 'c6_receipt_kinds' AS result_set, JSON_VALUE(value,'$.changeKind') AS kind
FROM OPENJSON(@declared,'$.changeKinds')
WHERE JSON_VALUE(value,'$.changeKind') IN (N'alignment-evaluation',N'candidate-decision');
SELECT 'c6_gate_declared' AS result_set, JSON_VALUE(value,'$.readId') AS read_id,
 CASE WHEN JSON_VALUE(value,'$.statement') LIKE N'%CANDIDATE_NOT_ACCEPTED%' THEN 1 ELSE 0 END AS gate_present
FROM OPENJSON(@declared,'$.reads')
WHERE JSON_VALUE(value,'$.readId') IN (N'admit-capability-authoring-change',N'admit-contract-change',
 N'admit-scenario-authoring-change',N'admit-transformation-change',N'admit-execution-authority-change',
 N'admit-feature-binding-change');
-- expected: both kinds declared; every executable admission read gate_present=1.
-- then run the kind's admission with a PENDING candidate -> HELD; with the decision receipt -> ADMITTED.
```

---

## 8. Classification summary, risks, build order

| Item | Phase | Writer(s) | EXISTING PROCEDURE | DERIVED DML | PROPOSED |
| --- | --- | --- | --- | --- | --- |
| 1 Withdrawal (catalog/registration) + SDA deletions | C0 | boot-authority re-mint, `put_semantic_definition`, `estate_definition` delete, file deletions | 0 | 4 | 1 |
| 2 TOOL eligibility binding | C1 | `put_semantic_definition 'TOOL'` (loop), eligibility derivation, binding keys | 1 | 1 | 1 |
| 3 Registry/lane projection + route | C2 | `put_semantic_definition 'TRANSFORMATION'` x2, port re-mint + relink, optional authority re-mint | 2 | 2 | 0 |
| 4 `candidate.read` + filing | C3 | read row + boot re-mint; `register_capability_candidate` | 1 | 1 | 0 |
| 5 Executable kinds x6 | C4/C5 | kind/admission/operation/contract/read rows; installer wrappers over 6 existing writers | 6 | 6 | 6 |
| 6 MCP bindings + `operate-capsule-estate` | C7 | port re-mint + version + relink (x5), optional authority re-mint | 0 | 2 | 1 |
| 7 Alignment/decision receipts + ACCEPTED gate | C6 | kind rows, `record_*` installers, admission read re-declaration | 0 | 2 | 2 |
| **Total** | | | **10** | **18** | **11** |

Counting basis: one row per distinct SQL operation documented above; a loop over N rows (the 4 MCP ports, the 6 kinds)
counts once. The 10 EXISTING PROCEDURE entries are call sites of already-installed `model.*` procedures; the 18 DERIVED
entries are boot-authority/definition writes with a cited migration precedent; the 11 PROPOSED entries need a new
declaration before they can run.

**Three riskiest writes.**

1. **C0 boot-authority re-mint** (`sha256:d1e73125...` -> post-withdrawal digest). Wrong bytes or a dropped read makes
   every kernel boot fail (`DATA_ACCESS_AUTHORITY_MALFORMED` / admission reads missing); the fixed-point digest guard
   and the 31-row `list-tools` replay check are the only protection.
2. **C4/C5 installer grants.** Each `changeAdmissions.privileges.executeProcedure` row grants a procedure execution path
   inside a serializable transaction with guard suspension; a mis-scoped installer (e.g. `declare_capability_document`
   without the new-id guard) can rewrite an existing capability.
3. **C7 MCP binding restore.** The write relinks live `operation_port_invocation` rows on a capability that currently
   fails closed; a wrong `prevver` relink or a mismatched `bindingDigest` breaks the one working capsule MCP sibling if
   the same statement is reused there.

**First three build steps.**

1. C0 files: delete the three untracked SDA kernel schemas; `git rm` the three committed candidate/alignment schemas;
   run the SDA `git status`/`git ls-files` check.
2. C0 SQL dry run: the re-mint `.sql` (1.2) with the re-pointed `list-tools` (1.3), ending in `ROLLBACK`; assert the
   verification query outputs; then commit the `.commit.sql` copy and replay `already_declared`.
3. C1: re-seed the 31 `TOOL` rows with `capabilityId` + target path + derived `toolEligible`, run the 2.3 verification
   queries, and re-run `admit-tool-call` HELD/ADMITTED self-tests.

**Verification hooks reused everywhere.** The kernel ground read (Â§0), `analysis.v_selected_semantic_definition`
(INFORMATION_SCHEMA-verified columns `estate_model_pk, semantic_object_definition_pk, object_kind, namespace_pk,
namespace_id, declared_id, definition_digest, definition_json`), `OPENJSON` over the authority body for
`reads`/`changeKinds`/`changeAdmissions`/`changeOperations`/`changeContracts`, and the migration/declared-change
ROLLBACK first.

