# Altitude inspection SQL - current declared state for `author-capability-scenario-conveyor`

Read-only research artifact, 2026-09-21. Every statement below was executed against
the live estate (`sidefx` database, current model 34, PUBLISHED) with
`node ../scenario-driven-architecture/languages/typescript/src/kernel/bootstrap/run-migration.mjs`
over a batch that opened one transaction and ended in `ROLLBACK` (validated file:
`%TEMP%\opencode\altitude-research\10-validation-all-altitudes.sql`; the swap-proof
cases are at the end of that file). No row was written.

Shared conventions

- Each query is self-contained: copy it, swap `@capability_id` (default
  `N'author-capability-scenario-conveyor'`) and run it on the same runner or any
  read session with `analysis`/`model`/`source` visibility.
- `@model` is always `source.current_model` singleton 1; capability rows are
  scoped through `model.estate_capability` so only the current generation is read.
- The first column of every result set is a `result_set` label; with the lifecycle
  runner it names the printed result set.
- The estate stores semantic-definition envelopes as UTF-8 bytes in
  `source.content_object.content_bytes`. The canonical decode used throughout
  (grounded in `sql/migrations/bound-capability-invocation-reads.sql:131-132`,
  `sql/migrations/classify-equity-outcome-variants.sql:298-299`) is:
  `CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2`.
  Plain `CONVERT(nvarchar(max), content_bytes)` fails with
  `JSON text is not properly formatted` because the bytes are UTF-8.
- `nvarchar`/`varchar` columns in `model.*` are created with
  `Latin1_General_100_BIN2`; concatenating a column with a literal inside
  `STRING_AGG` needs `COLLATE DATABASE_DEFAULT` (altitude 3).

Validation summary (all statements ran; result rows for the default capability):

| # | altitude | result | note |
| --- | --- | --- | --- |
| 1 | feature | validated | 60 rows (parsed + retained feature versions x scenario pins) |
| 2 | capability identity/meaning | validated | 1 capability row + 3 observable conditions |
| 3 | scenario + Input/Event/Outcome | validated | 30 scenarios; declared transitions 0 rows (no routing) |
| 4 | contracts/schemas | validated | 2 contracts (request + evidence) |
| 5 | `$.semantics` envelope | validated | 1 definition (pk 642) + 3 semantics keys |
| 6 | transformation AST | validated | 71 transformations; tree query 115,491 rows (set `@transformation_id` to scope) |
| 7 | authorities/operations/ports | validated | 31 rows; port contracts 0 rows |
| 8 | providers/bindings/overlays | validated | 31 port rows (all null provider - see caveats); 6 provider profiles; overlays 0 rows for this id (41 for `run-declared-graph`, proven) |
| 9 | interface/CLI display | validated | cli NULL for the conveyor (see caveats); interface authority 1 row; authority rows 0 |
| 10 | fixtures/proof | validated | 5 fixtures, 5 assertions; proof obligations 0 rows |
| 11 | lineage/publication | validated | 126 lineage rows; current model 34 PUBLISHED with 11,412 definitions |
| - | runtime graph source | validated | 3-arg TVF; 70,485-char graph source; 30 scenarios; transitions `[]` |

---

## Altitude 1 - feature (declared feature profile and pins)

**Purpose.** Show the capability's feature identity, its feature versions and their
parser profiles (`model.feature_version.source_profile`:
`parsed-feature-declaration.v1` vs `retained-feature-binding.v1`), the parsed
envelope behind each digest, its pinned scenarios (`model.feature_scenario`), and
both membership rows (`model.capability_feature`, `model.estate_capability_feature`).

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capPk bigint = (
  SELECT c.capability_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_1_feature' AS result_set, f.feature_id, fv.feature_version_pk, fv.source_profile, fv.name,
       'sha256:' + LOWER(CONVERT(varchar(64), fv.definition_digest, 2)) AS definition_digest,
       JSON_VALUE(dec.source_text, '$.semantics.name') AS envelope_name,
       JSON_VALUE(dec.source_text, '$.semantics.content_digest') AS feature_content_digest,
       JSON_VALUE(dec.source_text, '$.semantics.source_path') AS source_path,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.scenarios') s) AS pinned_scenarios,
       JSON_VALUE(dec.source_text, '$.semantics.scenarios[0].scenarioId') AS first_scenario_id,
       cf.binding_role AS capability_feature_role, cf.feature_version_pk AS capability_feature_version_pk,
       (SELECT STRING_AGG('v' + CAST(cf2.capability_version_pk AS varchar(20)) + ':' + cf2.binding_role + ':' + CAST(cf2.feature_version_pk AS varchar(20)), ', ')
        FROM model.capability_feature cf2 WHERE cf2.capability_pk = @capPk) AS capability_feature_memberships,
       (SELECT STRING_AGG(CAST(ecf2.estate_model_pk AS varchar(20)) + ':' + ecf2.binding_role + ':' + CAST(ecf2.feature_version_pk AS varchar(20)), ', ')
        FROM model.estate_capability_feature ecf2 WHERE ecf2.capability_pk = @capPk) AS estate_feature_memberships,
       (SELECT COUNT(*) FROM model.estate_capability_feature ecf3 WHERE ecf3.capability_pk = @capPk AND ecf3.estate_model_pk = @model) AS in_current_model,
       fs.ordinal, sc.scenario_id, fs.scenario_version_pk
FROM model.feature f
JOIN model.feature_version fv ON fv.feature_pk = f.feature_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM model.semantic_object_definition d
             JOIN source.content_object co ON co.content_object_pk = d.canonical_content_pk
             WHERE d.semantic_object_definition_pk = fv.semantic_object_definition_pk) dec
LEFT JOIN model.capability_feature cf ON cf.feature_version_pk = fv.feature_version_pk AND cf.capability_pk = @capPk
LEFT JOIN model.feature_scenario fs ON fs.feature_version_pk = fv.feature_version_pk
LEFT JOIN model.scenario sc ON sc.scenario_pk = fs.scenario_pk
WHERE f.feature_id = @capability_id
ORDER BY fv.source_profile, fs.ordinal;
```

**Caveats.**
- `model.feature` is joined by `feature_id = @capability_id`; the capability's own
  feature is also reachable through `model.capability.feature_pk` (used for
  `@capPk`). For the conveyor both agree.
- The conveyor has two feature versions: retained `feature_version_pk = 137`
  (`retained-feature-binding.v1`, the one pinned by `model.capability_feature`)
  and parsed `170357` (`parsed-feature-declaration.v1`, the one whose envelope
  has 30 `scenarios`). `model.estate_capability_feature` exists only for model
  `160037` (BUILDING), not for current model 34, so `in_current_model` is 0 - a
  reviewable drift, not a query defect.

---

## Altitude 2 - capability identity and meaning

**Purpose.** One row for the current capability identity, its namespace, version,
selected definition digest and content envelope (`model.capability`,
`model.capability_version`, `model.estate_capability`,
`model.semantic_object_definition`, `source.content_object`), plus the meaning
paths (`$.semantics.authority.name/userStory/experience`). Supporting query lists
the owned `model.observable_condition` rows.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capPk bigint, @capSo bigint, @capVer bigint, @capSod bigint;
SELECT @capPk = c.capability_pk, @capSo = c.semantic_object_pk, @capVer = ec.capability_version_pk, @capSod = ec.semantic_object_definition_pk
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
WHERE c.capability_id = @capability_id;

SELECT 'altitude_2_capability_identity' AS result_set, c.capability_pk, n.namespace_id, c.capability_id, c.object_kind,
       ec.estate_model_pk, ec.capability_version_pk, ec.semantic_object_definition_pk,
       'sha256:' + LOWER(CONVERT(varchar(64), sod.definition_digest, 2)) AS definition_digest,
       'sha256:' + LOWER(CONVERT(varchar(64), co.content_digest, 2)) AS content_digest, co.byte_length,
       cv.name AS version_name,
       JSON_VALUE(dec.source_text, '$.semantics.authority.name') AS authority_name,
       JSON_VALUE(dec.source_text, '$.semantics.authority.userStory.actor') AS user_story_actor,
       JSON_VALUE(dec.source_text, '$.semantics.authority.userStory.intent') AS user_story_intent,
       JSON_VALUE(dec.source_text, '$.semantics.authority.userStory.outcome') AS user_story_outcome,
       JSON_VALUE(dec.source_text, '$.semantics.authority.experience.experienceId') AS experience_id,
       JSON_VALUE(dec.source_text, '$.semantics.authority.experience.promise') AS experience_promise,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.authority.experience.observableConditions') cnd) AS observable_conditions
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
JOIN model.capability_version cv ON cv.capability_version_pk = ec.capability_version_pk
JOIN model.semantic_object_definition sod ON sod.semantic_object_definition_pk = ec.semantic_object_definition_pk
JOIN source.content_object co ON co.content_object_pk = sod.canonical_content_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) dec
WHERE c.capability_id = @capability_id;
```

Supporting query (owned observable conditions):

```sql
SELECT 'altitude_2_observable_conditions' AS result_set, oc.condition_id, oc.statement,
       'sha256:' + LOWER(CONVERT(varchar(64), oc.definition_digest, 2)) AS definition_digest, oc.owner_definition_pk
FROM model.observable_condition oc
WHERE oc.owner_definition_pk = @capSod;
```

**Caveats.** `@capSod` from the block above is used by the supporting query;
`model.observable_condition.owner_definition_pk` is the capability definition pk
(`author_capability_meaning` / scaffold keep it pointed at the current row).
`analysis.v_selected_semantic_definition` is the one-row-per-object variant if a
single envelope is wanted without the history (altitude 5 shows the history).

---

## Altitude 3 - scenarios and Input/Event/Outcome faces

**Purpose.** Every scenario pinned to the current capability version
(`model.capability_scenario`) with its `model.scenario_version`, its declared
faces (`model.scenario_input`, `model.scenario_event`, `model.scenario_outcome`,
`model.scenario_outcome_contract`), the referenced contracts, whether it is the
root (`model.capability_root_scenario`) and its `model.outcome_variant` rows.
Supporting query expands `$.semantics.routing` through
`analysis.capability_declared_transitions`.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capVer bigint = (
  SELECT ec.capability_version_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_3_scenario_faces' AS result_set, s.scenario_id, cs.scenario_version_pk, sv.name, sv.source_profile,
       'sha256:' + LOWER(CONVERT(varchar(64), sv.definition_digest, 2)) AS scenario_definition_digest,
       CONVERT(bit, CASE WHEN EXISTS (SELECT 1 FROM model.capability_root_scenario rs WHERE rs.capability_version_pk = @capVer AND rs.scenario_pk = s.scenario_pk) THEN 1 ELSE 0 END) AS is_root,
       si.input_id, cti.contract_id AS input_contract_id, si.contract_reference_state AS input_contract_state,
       se.event_id, ea.execution_authority_id AS event_authority_id, se.authority_reference_state,
       so.outcome_id, CONVERT(bit, so.terminal) AS terminal, so.terminal_disposition,
       cto.contract_id AS outcome_contract_id,
       (SELECT STRING_AGG(ov.variant_id COLLATE DATABASE_DEFAULT + ISNULL('(' + ov.classification COLLATE DATABASE_DEFAULT + ')', ''), ', ') WITHIN GROUP (ORDER BY ov.variant_id)
        FROM model.outcome_variant ov WHERE ov.scenario_version_pk = cs.scenario_version_pk) AS outcome_variants
FROM model.capability_scenario cs
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_version sv ON sv.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.scenario_input si ON si.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.contract_version cvi ON cvi.contract_version_pk = si.input_contract_version_pk
LEFT JOIN model.contract cti ON cti.contract_pk = cvi.contract_pk
LEFT JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
LEFT JOIN model.execution_authority ea ON ea.execution_authority_pk = eav.execution_authority_pk
LEFT JOIN model.scenario_outcome so ON so.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.scenario_outcome_contract soc ON soc.scenario_version_pk = cs.scenario_version_pk
LEFT JOIN model.contract_version cvo ON cvo.contract_version_pk = soc.contract_version_pk
LEFT JOIN model.contract cto ON cto.contract_pk = cvo.contract_pk
WHERE cs.capability_version_pk = @capVer
ORDER BY s.scenario_id;
```

Supporting query (declared routing expanded to compiler transitions):

```sql
SELECT 'altitude_3_declared_transitions' AS result_set, tr.capability_id, tr.ordinal, tr.transition_json
FROM analysis.capability_declared_transitions(@capability_id) tr
ORDER BY tr.ordinal;
```

**Caveats.** The face joins are 1:1 for this estate, but a scenario version with
several inputs/events/outcomes multiplies rows; use `COUNT`/`STRING_AGG` if a
single row per scenario is required. There is no `model.outcome_contract` table -
the outcome contract is `model.scenario_outcome_contract.contract_version_pk`.
`analysis.capability_declared_transitions` returns rows only when the capability
envelope carries `$.semantics.routing`; the conveyor declares none (0 rows).

---

## Altitude 4 - contracts and schemas

**Purpose.** The contracts the capability version's faces reference
(`model.contract`, `model.contract_version`), their definition envelope, and the
schema bytes (`model.schema_object` -> `source.content_object`).

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capVer bigint = (
  SELECT ec.capability_version_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_4_contracts' AS result_set, ct.contract_id, cv.contract_version_pk,
       'sha256:' + LOWER(CONVERT(varchar(64), cv.definition_digest, 2)) AS contract_definition_digest,
       cv.contract_kind, cv.schema_reference_state,
       so.schema_object_pk, 'sha256:' + LOWER(CONVERT(varchar(64), so.content_digest, 2)) AS schema_digest,
       so.dialect, sco.byte_length AS schema_byte_length,
       JSON_VALUE(env.source_text, '$.semantics.schema_digest') AS envelope_schema_digest,
       JSON_VALUE(env.source_text, '$.semantics.schema_id') AS envelope_schema_id,
       LEFT(sc.source_text, 120) AS schema_head
FROM model.contract ct
JOIN model.contract_version cv ON cv.contract_pk = ct.contract_pk
JOIN model.semantic_object_definition sd ON sd.semantic_object_definition_pk = cv.semantic_object_definition_pk
JOIN source.content_object environ ON environ.content_object_pk = sd.canonical_content_pk
LEFT JOIN model.schema_object so ON so.schema_object_pk = cv.schema_object_pk
LEFT JOIN source.content_object sco ON sco.content_object_pk = so.content_object_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), environ.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) env
OUTER APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), sco.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) sc
WHERE cv.contract_version_pk IN (
  SELECT si.input_contract_version_pk FROM model.scenario_input si
  JOIN model.capability_scenario cs ON cs.scenario_version_pk = si.scenario_version_pk
  WHERE cs.capability_version_pk = @capVer AND si.input_contract_version_pk IS NOT NULL
  UNION
  SELECT soc2.contract_version_pk FROM model.scenario_outcome_contract soc2
  JOIN model.capability_scenario cs ON cs.scenario_version_pk = soc2.scenario_version_pk
  WHERE cs.capability_version_pk = @capVer)
ORDER BY ct.contract_id;
```

**Caveats.** The schema text is on `model.schema_object.content_object_pk`, not on
`contract_version` (the contract envelope only carries `schema_digest`). The
`OUTER APPLY` is deliberate: an unresolved `schema_object_pk` keeps the contract
row visible with `UNRESOLVED` state instead of dropping it.

---

## Altitude 5 - semantic authority envelope (`$.semantics`)

**Purpose.** Every definition of the capability's `model.semantic_object`, newest
first, with the selected one marked and the envelope's JSON paths
(`$.semantics.authority.*`, presence of `cli`/`routing`, counts of
`contributions`/`scenario_members`). Supporting query prints the top-level
`$.semantics` keys and a value preview for the selected definition.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capSo bigint, @capSod bigint;
SELECT @capSo = c.semantic_object_pk, @capSod = ec.semantic_object_definition_pk
FROM model.capability c
JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
WHERE c.capability_id = @capability_id;

SELECT 'altitude_5_capability_definitions' AS result_set, sod.semantic_object_definition_pk,
       'sha256:' + LOWER(CONVERT(varchar(64), sod.definition_digest, 2)) AS definition_digest,
       CONVERT(bit, CASE WHEN sod.semantic_object_definition_pk = @capSod THEN 1 ELSE 0 END) AS is_selected,
       co.byte_length,
       JSON_VALUE(dec.source_text, '$.format') AS format,
       JSON_VALUE(dec.source_text, '$.address.id') AS address_id,
       JSON_VALUE(dec.source_text, '$.address.kind') AS address_kind,
       JSON_VALUE(dec.source_text, '$.address.namespace') AS address_namespace,
       JSON_VALUE(dec.source_text, '$.semantics.authority.name') AS authority_name,
       JSON_VALUE(dec.source_text, '$.semantics.authority.rootScenarioId') AS root_scenario_id,
       CONVERT(bit, CASE WHEN JSON_QUERY(dec.source_text, '$.semantics.cli') IS NULL THEN 0 ELSE 1 END) AS has_cli,
       CONVERT(bit, CASE WHEN JSON_QUERY(dec.source_text, '$.semantics.routing') IS NULL THEN 0 ELSE 1 END) AS has_routing,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.contributions') c) AS contributions,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.scenario_members') m) AS scenario_members,
       (SELECT COUNT(*) FROM OPENJSON(dec.source_text, '$.semantics.authority.experience.observableConditions') oc) AS observable_conditions
FROM model.semantic_object_definition sod
JOIN source.content_object co ON co.content_object_pk = sod.canonical_content_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) dec
WHERE sod.semantic_object_pk = @capSo
ORDER BY sod.semantic_object_definition_pk DESC;
```

Supporting query (semantics keys of the selected definition):

```sql
SELECT 'altitude_5_semantics_keys' AS result_set, j.[key], j.type, LEFT(CONVERT(nvarchar(max), j.value), 80) AS value_head
FROM model.semantic_object_definition sod
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM source.content_object co WHERE co.content_object_pk = sod.canonical_content_pk) dec
CROSS APPLY OPENJSON(dec.source_text, '$.semantics') j
WHERE sod.semantic_object_definition_pk = @capSod
ORDER BY j.[key];
```

**Caveats.** `@capSod` is the selected definition from the block above. The
conveyor has exactly one definition of pk 642 (no superseded history): all 30
scenario definitions live inside it at `$.semantics.scenario_members` (keyed by
scenario id), 18 contributions, 3 observable conditions, `cli`/`routing` absent.
To key by digest instead of id, filter `sod.definition_digest =
CONVERT(binary(32), @definition_digest, 2)` with a 64-hex-char parameter.

---

## Altitude 6 - transformation AST (`json-expression-tree.v1`)

**Purpose.** Per transformation, the selected `model.transformation_version`, its
`expression_profile`, digest and node/edge/root counts. Supporting recursive
query walks `model.transformation_root` -> `model.transformation_expression_node`
-> `model.transformation_expression_child` for the selected version of every
transformation (or one `@transformation_id`).

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @transformation_id nvarchar(400) = NULL;

SELECT 'altitude_6_transformation_summary' AS result_set, t.transformation_id, tv.transformation_version_pk, tv.expression_profile,
       'sha256:' + LOWER(CONVERT(varchar(64), tv.definition_digest, 2)) AS definition_digest,
       (SELECT COUNT(*) FROM model.transformation_expression_node n WHERE n.transformation_version_pk = tv.transformation_version_pk) AS nodes,
       (SELECT COUNT(*) FROM model.transformation_expression_child c WHERE c.transformation_version_pk = tv.transformation_version_pk) AS child_edges,
       (SELECT COUNT(*) FROM model.transformation_root r WHERE r.transformation_version_pk = tv.transformation_version_pk) AS roots,
       JSON_VALUE(dec.source_text, '$.semantics.expression.op') AS root_op
FROM model.transformation t
JOIN model.identity_namespace n ON n.namespace_pk = t.namespace_pk
JOIN model.transformation_version tv ON tv.transformation_pk = t.transformation_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM model.semantic_object_definition d
             JOIN source.content_object co ON co.content_object_pk = d.canonical_content_pk
             WHERE d.semantic_object_definition_pk = tv.semantic_object_definition_pk) dec
WHERE n.namespace_id = N'sidefx:capability:' + @capability_id
  AND tv.transformation_version_pk = (SELECT MAX(tv2.transformation_version_pk) FROM model.transformation_version tv2 WHERE tv2.transformation_pk = t.transformation_pk)
ORDER BY t.transformation_id;
```

Supporting query (expression tree; set `@transformation_id` to scope one
transformation - NULL walks the selected version of every transformation):

```sql
;WITH ast AS (
  SELECT tv.transformation_version_pk, t.transformation_id, r.expression_node_pk, n.node_pointer, n.node_kind,
         n.operator, n.reference_name, n.literal_content_pk, CAST(NULL AS varchar(64)) COLLATE Latin1_General_100_BIN2 AS member_kind,
         CAST(NULL AS nvarchar(400)) COLLATE Latin1_General_100_BIN2 AS member_name, CAST(NULL AS int) AS ordinal, 0 AS depth
  FROM model.transformation t
  JOIN model.transformation_version tv ON tv.transformation_pk = t.transformation_pk
  JOIN (SELECT tv2.transformation_pk, MAX(tv2.transformation_version_pk) AS transformation_version_pk
        FROM model.transformation_version tv2 GROUP BY tv2.transformation_pk) latest
    ON latest.transformation_pk = t.transformation_pk AND latest.transformation_version_pk = tv.transformation_version_pk
  JOIN model.transformation_root r ON r.transformation_version_pk = tv.transformation_version_pk
  JOIN model.transformation_expression_node n ON n.expression_node_pk = r.expression_node_pk
  WHERE (@transformation_id IS NULL OR t.transformation_id = @transformation_id)
  UNION ALL
  SELECT ast.transformation_version_pk, ast.transformation_id, child.expression_node_pk, child.node_pointer, child.node_kind,
         child.operator, child.reference_name, child.literal_content_pk, ec.member_kind, ec.member_name, ec.ordinal, ast.depth + 1
  FROM ast
  JOIN model.transformation_expression_child ec ON ec.parent_node_pk = ast.expression_node_pk AND ec.transformation_version_pk = ast.transformation_version_pk
  JOIN model.transformation_expression_node child ON child.expression_node_pk = ec.child_node_pk
)
SELECT 'altitude_6_expression_tree' AS result_set, ast.transformation_id, ast.depth, ast.node_pointer, ast.node_kind,
       ast.operator, ast.reference_name, ast.literal_content_pk, ast.member_kind, ast.member_name, ast.ordinal
FROM ast
ORDER BY ast.transformation_id, ast.node_pointer
OPTION (MAXRECURSION 0);
```

**Caveats.**
- The AST envelopes are authored by `model.normalize_transformation_expression`;
  the JSON form is `$.semantics.expression` under profile
  `json-expression-tree.v1`.
- The anchor casts must carry `COLLATE Latin1_General_100_BIN2` and the exact
  column lengths (`varchar(64)`, `nvarchar(400)`); otherwise the recursive CTE
  fails with `Types don't match between the anchor and the recursive part`.
- With `@transformation_id = NULL` the walk expands shared sub-graphs and returns
  115,491 rows for the conveyor across 71 transformations; set the parameter for
  a readable review.
- Literal values are `model.transformation_expression_node.literal_content_pk` ->
  `source.content_object` (JSON fragment text; decode as in the shared convention).

---

## Altitude 7 - execution authorities, operations and ports

**Purpose.** For every capability scenario: its `model.execution_authority` /
`_version`, every `model.execution_operation` and its port invocation
(`model.operation_port_invocation` -> `model.port` / `model.port_version`,
envelope `$.semantics.platformCapabilityId` and configuration) or scenario
invocation (`model.operation_scenario_invocation`). Supporting query lists
`model.port_contract` members of the used port versions.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capVer bigint = (
  SELECT ec.capability_version_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_7_authorities_operations_ports' AS result_set, s.scenario_id, cs.scenario_version_pk,
       ea.execution_authority_id, eav.execution_authority_version_pk, eav.authority_profile,
       eo.ordinal, eo.operation_kind, eo.operation_id,
       p.port_id, pv.port_version_pk, pv.port_profile,
       'sha256:' + LOWER(CONVERT(varchar(64), pv.definition_digest, 2)) AS port_definition_digest,
       JSON_VALUE(dec.source_text, '$.semantics.platformCapabilityId') AS platform_capability_id,
       JSON_VALUE(dec.source_text, '$.semantics.configuration.providerId') AS provider_id,
       JSON_VALUE(dec.source_text, '$.semantics.configuration.transformationId') AS transformation_id,
       tsa.scenario_id AS target_scenario_id,
       (SELECT COUNT(*) FROM model.port_contract pc WHERE pc.port_version_pk = pv.port_version_pk) AS port_contract_members,
       (SELECT COUNT(*) FROM model.operation_transformation ot WHERE ot.execution_operation_pk = eo.execution_operation_pk) AS operation_transformations
FROM model.capability_scenario cs
JOIN model.scenario s ON s.scenario_pk = cs.scenario_pk
JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
JOIN model.execution_authority ea ON ea.execution_authority_pk = eav.execution_authority_pk
JOIN model.execution_operation eo ON eo.execution_authority_version_pk = eav.execution_authority_version_pk
LEFT JOIN model.operation_port_invocation opi ON opi.execution_operation_pk = eo.execution_operation_pk
LEFT JOIN model.port_version pv ON pv.port_version_pk = opi.port_version_pk
LEFT JOIN model.port p ON p.port_pk = pv.port_pk
LEFT JOIN model.operation_scenario_invocation osi ON osi.execution_operation_pk = eo.execution_operation_pk
LEFT JOIN model.scenario_version tsv ON tsv.scenario_version_pk = osi.target_scenario_version_pk
LEFT JOIN model.scenario tsa ON tsa.scenario_pk = tsv.scenario_pk
OUTER APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM model.semantic_object_definition d
             JOIN source.content_object co ON co.content_object_pk = d.canonical_content_pk
             WHERE d.semantic_object_definition_pk = pv.semantic_object_definition_pk) dec
WHERE cs.capability_version_pk = @capVer
ORDER BY s.scenario_id, eo.ordinal;
```

Supporting query (port contracts of the ports this capability actually invokes):

```sql
SELECT 'altitude_7_port_contracts' AS result_set, p.port_id, pv.port_version_pk, pc.direction, pc.member_ordinal, pc.role, ct.contract_id
FROM model.port p
JOIN model.port_version pv ON pv.port_pk = p.port_pk
JOIN model.port_contract pc ON pc.port_version_pk = pv.port_version_pk
JOIN model.contract_version cv2 ON cv2.contract_version_pk = pc.contract_version_pk
JOIN model.contract ct ON ct.contract_pk = cv2.contract_pk
WHERE pv.port_version_pk IN (
  SELECT DISTINCT opi.port_version_pk FROM model.capability_scenario cs
  JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
  JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
  JOIN model.execution_operation eo ON eo.execution_authority_version_pk = eav.execution_authority_version_pk
  JOIN model.operation_port_invocation opi ON opi.execution_operation_pk = eo.execution_operation_pk
  WHERE cs.capability_version_pk = @capVer)
ORDER BY p.port_id, pc.direction, pc.member_ordinal;
```

**Caveats.** `operation_port_invocation.port_version_pk` is the live binding
(`model.bind_provider` re-points it); the `OUTER APPLY` decode reads that exact
port version, not the newest one. The conveyor has 30 authorities, 30 operations
(all `invoke-port`) and 46 port definitions (30 executed + observation ports);
`port_contract` rows are 0 and `operation_transformation` rows are 0 for it
(supporting query returned empty). Overlay/binding detail is altitude 8.

---

## Altitude 8 - providers, bindings and overlays

**Purpose.** Show, for the capability's executed ports: the provider
implementation rows (`model.provider_port_implementation`,
`model.provider_definition`, `model.provider`), the profiles
(`model.provider_profile` / `_version`), and the binding chain
(`model.binding_port_implementation` -> `model.provider_binding` ->
`model.provider_binding_scope` / `model.provider_slot`). Second query shows the
`$.semantics.configuration.overlayBindings` rows carried on each port declaration.
Third query lists provider profiles.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capVer bigint = (
  SELECT ec.capability_version_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_8_provider_bindings' AS result_set, p.port_id, pv.port_version_pk,
       pr.provider_id, pd.declaration_profile,
       'sha256:' + LOWER(CONVERT(varchar(64), pd.definition_digest, 2)) AS provider_definition_digest,
       pp.provider_profile_id, ppv.provider_profile_version_pk, ppv.profile_authority,
       ppi.role AS port_implementation_role, bp.binding_role, b.provider_binding_pk, b.selection_policy,
       sl.slot_id, sl.provider_slot_pk
FROM (SELECT DISTINCT opi.port_version_pk FROM model.capability_scenario cs
      JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
      JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
      JOIN model.execution_operation eo ON eo.execution_authority_version_pk = eav.execution_authority_version_pk
      JOIN model.operation_port_invocation opi ON opi.execution_operation_pk = eo.execution_operation_pk
      WHERE cs.capability_version_pk = @capVer) used
JOIN model.port_version pv ON pv.port_version_pk = used.port_version_pk
JOIN model.port p ON p.port_pk = pv.port_pk
LEFT JOIN model.provider_port_implementation ppi ON ppi.port_version_pk = pv.port_version_pk
LEFT JOIN model.provider_definition pd ON pd.provider_definition_pk = ppi.provider_definition_pk
LEFT JOIN model.provider pr ON pr.provider_pk = pd.provider_pk
LEFT JOIN model.provider_profile_version ppv ON ppv.provider_profile_version_pk = ppi.provider_profile_version_pk
LEFT JOIN model.provider_profile pp ON pp.provider_profile_pk = ppv.provider_profile_pk
LEFT JOIN model.binding_port_implementation bpi ON bpi.provider_port_implementation_pk = ppi.provider_port_implementation_pk
LEFT JOIN model.provider_binding b ON b.provider_binding_pk = bpi.provider_binding_pk
LEFT JOIN model.provider_binding_scope bp ON bp.provider_binding_scope_pk = b.provider_binding_scope_pk
LEFT JOIN model.provider_slot sl ON sl.provider_slot_pk = b.provider_slot_pk
ORDER BY p.port_id;
```

Overlay bindings on the executed port versions
(`$.semantics.configuration.overlayBindings`):

```sql
SELECT 'altitude_8_overlay_bindings' AS result_set, p.port_id, pv.port_version_pk,
       JSON_VALUE(b.value, '$.mechanicId') AS mechanic_id,
       JSON_VALUE(b.value, '$.providerProfileId') AS provider_profile_id,
       JSON_VALUE(b.value, '$.providerProfileDigest') AS provider_profile_digest,
       JSON_VALUE(b.value, '$.implementationRef') AS implementation_ref
FROM (SELECT DISTINCT opi.port_version_pk FROM model.capability_scenario cs
      JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
      JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
      JOIN model.execution_operation eo ON eo.execution_authority_version_pk = eav.execution_authority_version_pk
      JOIN model.operation_port_invocation opi ON opi.execution_operation_pk = eo.execution_operation_pk
      WHERE cs.capability_version_pk = @capVer) used
JOIN model.port_version pv ON pv.port_version_pk = used.port_version_pk
JOIN model.port p ON p.port_pk = pv.port_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM model.semantic_object_definition d
             JOIN source.content_object co ON co.content_object_pk = d.canonical_content_pk
             WHERE d.semantic_object_definition_pk = pv.semantic_object_definition_pk) dec
CROSS APPLY OPENJSON(JSON_QUERY(dec.source_text, '$.semantics.configuration.overlayBindings')) b
ORDER BY p.port_id, mechanic_id;
```

Provider profiles (estate-wide context):

```sql
SELECT 'altitude_8_provider_profiles' AS result_set, pp.provider_profile_id, ppv.provider_profile_version_pk,
       ppv.profile_authority,
       JSON_VALUE(dec.source_text, '$.semantics.effectClassification') AS effect_classification,
       JSON_VALUE(dec.source_text, '$.semantics.providerModule') AS provider_module,
       JSON_VALUE(dec.source_text, '$.semantics.providerExport') AS provider_export,
       JSON_VALUE(dec.source_text, '$.semantics.mechanicAuthorityRef') AS mechanic_authority_ref
FROM model.provider_profile pp
JOIN model.provider_profile_version ppv ON ppv.provider_profile_pk = pp.provider_profile_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM model.semantic_object_definition d
             JOIN source.content_object co ON co.content_object_pk = d.canonical_content_pk
             WHERE d.semantic_object_definition_pk = ppv.semantic_object_definition_pk) dec
WHERE ppv.provider_profile_version_pk = (SELECT MAX(ppv2.provider_profile_version_pk) FROM model.provider_profile_version ppv2 WHERE ppv2.provider_profile_pk = pp.provider_profile_pk)
ORDER BY pp.provider_profile_id;
```

**Caveats.**
- There is no `model.provider_route` / `model.endpoint` table: endpoint and
  credential facts are compiled into transformation expressions and the
  execution authority by `model.install_provider_binding_change`
  (`sql/migrations/declare-provider-binding-change-install.sql:40-494`).
- `overlayBindings` sits on PORT definitions under
  `$.semantics.configuration.overlayBindings` with `mechanicId`,
  `providerProfileId`, `providerProfileDigest`, `implementationRef`
  (`sql/migrations/bind-credential-vault-mechanic-and-realization.sql:111-153`).
- For the conveyor all three queries ran but the provider columns are NULL and
  overlay bindings are 0 rows because its ports bind
  `sda-authority-transformation-port.v1` with no provider slot. The same overlay
  query returns 41 rows for `@capability_id = N'run-declared-graph'` (host port
  `run-declared-graph-execute`, vault + Windows realization bindings), and the
  provider-binding query returns 63 rows for
  `@capability_id = N'resolve-equity-market-price-evidence'` - both proven in the
  validation batch.

---

## Altitude 9 - interface / CLI display

**Purpose.** The declared CLI document at `$.semantics.cli` on the capability
definition, the assembled `interfaces.authority.json` for the capability
(`analysis.capability_execution_declaration`, the TVF the runtime resolves), and
the `model.authority` rows owned by the capability namespace (if any).
`model.authority_definition.authority_kind` is listed to show the closed set.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capSod bigint = (
  SELECT ec.semantic_object_definition_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_9_cli_envelope' AS result_set, c.capability_id,
       JSON_VALUE(dec.source_text, '$.semantics.cli.input.type') AS input_type,
       JSON_VALUE(dec.source_text, '$.semantics.cli.input.contract') AS input_contract,
       JSON_VALUE(dec.source_text, '$.semantics.cli.input.path') AS input_path,
       JSON_VALUE(dec.source_text, '$.semantics.cli.display.select') AS display_select,
       JSON_VALUE(dec.source_text, '$.semantics.cli.display.transformationId') AS display_transformation_id,
       JSON_VALUE(dec.source_text, '$.semantics.cli.display.as') AS display_as,
       JSON_QUERY(dec.source_text, '$.semantics.cli.defaults') AS defaults_json,
       JSON_QUERY(dec.source_text, '$.semantics.cli.readings') AS readings_json
FROM model.capability c
JOIN model.semantic_object_definition sod ON sod.semantic_object_definition_pk = @capSod
JOIN source.content_object co ON co.content_object_pk = sod.canonical_content_pk
CROSS APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text) dec
WHERE c.capability_id = @capability_id;

SELECT 'altitude_9_interface_authority' AS result_set, vd.entry_id,
       JSON_VALUE(vd.document, '$.interfaceAuthorityType') AS interface_authority_type,
       JSON_VALUE(vd.document, '$.interfaces[0].kind') AS interface_kind,
       JSON_VALUE(vd.document, '$.interfaces[0].platformCapabilityId') AS platform_capability_id,
       JSON_QUERY(vd.document, '$.interfaces[0].configuration') AS interface_configuration,
       (SELECT COUNT(*) FROM OPENJSON(vd.document, '$.portBindings') pb) AS port_bindings
FROM analysis.capability_execution_declaration(@capability_id, NULL, 1) vd
WHERE vd.entry_id = N'interfaces.authority.json';

SELECT 'altitude_9_authority_rows' AS result_set, a.authority_id, n.namespace_id, ad.authority_kind, ad.authority_profile
FROM model.authority a
JOIN model.authority_definition ad ON ad.authority_pk = a.authority_pk
JOIN model.identity_namespace n ON n.namespace_pk = a.namespace_pk
WHERE n.namespace_id = N'sidefx:capability:' + @capability_id
ORDER BY ad.authority_kind, a.authority_id;

SELECT 'altitude_9_authority_kinds' AS result_set, ad.authority_kind, COUNT(*) AS rows_present
FROM model.authority_definition ad
GROUP BY ad.authority_kind
ORDER BY ad.authority_kind;
```

**Caveats.**
- There is no interface table and no `INTERFACE` authority kind. The interface
  authority is assembled: `$.semantics.cli` + the port declarations become
  `interfaces.authority.json` in `analysis.v_capability_execution_declaration` /
  `analysis.capability_execution_declaration` (`sql/schema/assemble-execution-declarations.sql:148-161`).
  `model.authority_definition.authority_kind` observed values:
  `DECLARED`, `MECHANIC_REGISTRY`, `MECHANIC_VOCABULARY`, `PROJECTION`.
- The conveyor's `$.semantics.cli` is NULL and `interface_configuration` is NULL:
  it is a feature-authored capability and `model.author_capability_meaning`
  clears `$.semantics.cli` (`sql/schema/authoring-procedures.sql:1743`). The same
  query returns a populated CLI for `@capability_id = N'hello-world-sql'`
  (`input.type=text`, `input.contract=hello-world-request.v1`,
  `input.path=payload.name`, `display.select=outcome.payload.message`), proven in
  the validation batch.

---

## Altitude 10 - fixtures and proof obligations

**Purpose.** Fixture declarations owned by the capability's definition
(`model.fixture.owner_definition_pk = @capSod`), their cases, assertions (with
the expected value bytes from `source.content_object`), scenario steps and port
outcomes, plus `model.proof_obligation` rows with their fixture/subject links.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capSod bigint = (
  SELECT ec.semantic_object_definition_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_10_fixtures' AS result_set, fx.fixture_id, fx.fixture_profile, fx.object_kind,
       'sha256:' + LOWER(CONVERT(varchar(64), fx.definition_digest, 2)) AS fixture_definition_digest,
       fc.fixture_case_pk, fc.case_id, fc.expected_disposition, fcs.scenario_id AS terminal_scenario_id,
       (SELECT COUNT(*) FROM model.fixture_assertion fa WHERE fa.fixture_case_pk = fc.fixture_case_pk) AS assertions,
       (SELECT COUNT(*) FROM model.fixture_scenario_step fss WHERE fss.fixture_case_pk = fc.fixture_case_pk) AS scenario_steps,
       (SELECT COUNT(*) FROM model.fixture_port_outcome fpo WHERE fpo.fixture_case_pk = fc.fixture_case_pk) AS port_outcomes
FROM model.fixture fx
LEFT JOIN model.fixture_case fc ON fc.fixture_pk = fx.fixture_pk
LEFT JOIN model.scenario_version fcsv ON fcsv.scenario_version_pk = fc.terminal_scenario_version_pk
LEFT JOIN model.scenario fcs ON fcs.scenario_pk = fcsv.scenario_pk
WHERE fx.owner_definition_pk = @capSod
ORDER BY fx.fixture_id, fc.ordinal;

SELECT 'altitude_10_fixture_assertions' AS result_set, fx.fixture_id, fa.ordinal, fa.condition_id, fa.path,
       fa.operator, LEFT(dec.source_text, 80) AS expected_value_head
FROM model.fixture fx
JOIN model.fixture_case fc ON fc.fixture_pk = fx.fixture_pk
JOIN model.fixture_assertion fa ON fa.fixture_case_pk = fc.fixture_case_pk
OUTER APPLY (SELECT CONVERT(nvarchar(max), CONVERT(varchar(max), co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) COLLATE Latin1_General_100_BIN2 AS source_text
             FROM source.content_object co WHERE co.content_object_pk = fa.expected_value_content_pk) dec
WHERE fx.owner_definition_pk = @capSod
ORDER BY fx.fixture_id, fa.ordinal;

SELECT 'altitude_10_proof_obligations' AS result_set, po.proof_obligation_id, po.obligation_kind, po.statement,
       (SELECT COUNT(*) FROM model.proof_obligation_fixture pf WHERE pf.proof_obligation_pk = po.proof_obligation_pk) AS fixtures,
       (SELECT COUNT(*) FROM model.proof_obligation_subject ps WHERE ps.proof_obligation_pk = po.proof_obligation_pk) AS subjects
FROM model.proof_obligation po
WHERE po.owner_definition_pk = @capSod;
```

**Caveats.** Fixtures are owned by the capability *definition digest*
(`owner_definition_pk`), not by the capability pk; an authoring pass that mints a
new capability definition detaches old fixtures (see
`analysis.v_capability_fixture_owner_drift`). The conveyor owns 5 fixtures with a
`fixture_case` and exactly one assertion each (the FIXTURE definition envelope is
at `$.semantics.fixture`); it has no `model.proof_obligation` rows, so the third
result set is empty. Examples and fixtures are the same model kind here - there
is no separate `model.example` table.

---

## Altitude 11 - lineage and publication

**Purpose.** Source lineage for the capability definition
(`source.source_lineage` -> `source.source_observation` ->
`source.source_appearance` -> `source.content_object`, with the
`source.mapping_rule` that produced it), the current model membership
(`source.current_model`, `source.estate_model`, `source.estate_snapshot`,
`model.estate_definition`) and the model generation history with size/mapping
counts.

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';
DECLARE @model bigint = (SELECT estate_model_pk FROM source.current_model WHERE singleton_id = 1);
DECLARE @capSod bigint = (
  SELECT ec.semantic_object_definition_pk FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk = c.namespace_pk AND n.namespace_id = N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @model
  WHERE c.capability_id = @capability_id);

SELECT 'altitude_11_source_lineage' AS result_set, sl.member_kind, sl.canonical_pointer, sl.contribution_role,
       o.observation_kind, a.source_path, a.source_class, a.entry_id,
       'sha256:' + LOWER(CONVERT(varchar(64), co.content_digest, 2)) AS content_digest,
       mr.rule_id, mr.source_profile
FROM source.source_lineage sl
JOIN source.source_observation o ON o.source_observation_pk = sl.source_observation_pk
JOIN source.source_appearance a ON a.source_appearance_pk = o.source_appearance_pk
JOIN source.content_object co ON co.content_object_pk = a.content_object_pk
JOIN source.mapping_rule mr ON mr.mapping_rule_pk = sl.mapping_rule_pk
WHERE sl.semantic_object_definition_pk = @capSod
ORDER BY a.source_path, sl.member_kind, sl.canonical_pointer;
```

Supporting queries (membership and generation history):

```sql
SELECT 'altitude_11_model_membership' AS result_set, cm.singleton_id, cm.estate_model_pk, em.publication_state,
       em.estate_snapshot_pk, es.source_head, es.captured_at,
       (SELECT COUNT(*) FROM model.estate_definition ed WHERE ed.estate_model_pk = cm.estate_model_pk) AS model_definitions,
       CONVERT(bit, CASE WHEN EXISTS (SELECT 1 FROM model.estate_definition ed WHERE ed.estate_model_pk = cm.estate_model_pk AND ed.semantic_object_definition_pk = @capSod) THEN 1 ELSE 0 END) AS capability_definition_is_member
FROM source.current_model cm
JOIN source.estate_model em ON em.estate_model_pk = cm.estate_model_pk
JOIN source.estate_snapshot es ON es.estate_snapshot_pk = em.estate_snapshot_pk;

SELECT 'altitude_11_estate_model_history' AS result_set, em.estate_model_pk, em.publication_state, em.estate_snapshot_pk,
       es.source_head, es.captured_at,
       (SELECT COUNT(*) FROM model.estate_definition ed WHERE ed.estate_model_pk = em.estate_model_pk) AS definitions,
       (SELECT COUNT(*) FROM source.estate_model_rule emr WHERE emr.estate_model_pk = em.estate_model_pk) AS mapping_rules
FROM source.estate_model em
JOIN source.estate_snapshot es ON es.estate_snapshot_pk = em.estate_snapshot_pk
ORDER BY em.estate_model_pk DESC;
```

**Caveats.** Membership is a definition-level set: `model.estate_definition`
holds `(estate_model_pk, semantic_object_definition_pk)` only, so
`source.current_model` is the generation pointer and `model.estate_capability`
is the capability-level membership. The conveyor's selected definition (642,
digest `a518ad7f...`) has 126 lineage rows from
`capabilities/author-capability-scenario-conveyor/capability.authority.json` and
`features/author-capability-scenario-conveyor.feature` with rules
`sidefx-inspection-normalization.v1` (frozen-estate-inspection.v1) and
`sidefx-pinned-platform-normalization.v3` (pinned-platform-catalog.v1). Current
model 34 is PUBLISHED with 11,412 definitions and snapshot 2; newer BUILDING
generations exist (up to 160038) and should not be read as current.

---

## Runtime graph source (what the kernel executes)

**Purpose.** The exact `analysis.capability_graph_source` read the kernel loader
resolves. The installed function has **three required parameters with no
defaults** - `@capability_id nvarchar(400)`, `@include_documents bit`,
`@namespace_id nvarchar(400)` - so the one-argument form
`analysis.capability_graph_source('author-capability-scenario-conveyor')` fails
with error 313 `An insufficient number of arguments were supplied`. Use:

```sql
DECLARE @capability_id nvarchar(400) = N'author-capability-scenario-conveyor';

SELECT 'runtime_graph_source_star' AS result_set, g.*
FROM analysis.capability_graph_source(@capability_id, 0, N'sidefx:capabilities') g;
```

Companion reads (shape, scenarios, transitions, and the documents bundle):

```sql
SELECT 'runtime_graph_source' AS result_set, g.estate_model_pk, g.capability_id, g.namespace_id, g.root_scenario_id,
       LEN(g.graph_source) AS graph_source_chars, CASE WHEN g.cli_configuration IS NULL THEN 0 ELSE 1 END AS has_cli_configuration,
       LEN(g.documents) AS documents_chars
FROM analysis.capability_graph_source(@capability_id, 0, N'sidefx:capabilities') g;

SELECT 'runtime_graph_keys' AS result_set, j.[key], j.type
FROM analysis.capability_graph_source(@capability_id, 0, N'sidefx:capabilities') g
CROSS APPLY OPENJSON(g.graph_source) j;

SELECT 'runtime_graph_scenarios' AS result_set,
       JSON_VALUE(s.value, '$.scenarioId') AS scenario_id,
       JSON_VALUE(s.value, '$.input.inputId') AS input_id,
       JSON_VALUE(s.value, '$.event.eventId') AS event_id,
       JSON_VALUE(s.value, '$.event.executionAuthorityId') AS execution_authority_id,
       JSON_VALUE(s.value, '$.outcome.outcomeId') AS outcome_id,
       JSON_VALUE(s.value, '$.outcome.terminal') AS terminal
FROM analysis.capability_graph_source(@capability_id, 0, N'sidefx:capabilities') g
CROSS APPLY OPENJSON(g.graph_source, '$.scenarios') s
ORDER BY scenario_id;

SELECT 'runtime_graph_transitions' AS result_set, JSON_VALUE(t.value, '$.transitionId') AS transition_id,
       JSON_VALUE(t.value, '$.from.scenarioId') AS from_scenario_id,
       JSON_VALUE(t.value, '$.to.scenarioId') AS to_scenario_id,
       JSON_VALUE(t.value, '$.topologyKind') AS topology_kind
FROM analysis.capability_graph_source(@capability_id, 0, N'sidefx:capabilities') g
CROSS APPLY OPENJSON(g.graph_source, '$.transitions') t
ORDER BY transition_id;

SELECT 'runtime_graph_documents' AS result_set, LEN(g.documents) AS documents_chars
FROM analysis.capability_graph_source(@capability_id, 1, N'sidefx:capabilities') g;
```

**Validated live values (conveyor).** `estate_model_pk=34`,
`root_scenario_id=author-capability-scenario-conveyor`, graph source 70,485
chars, `cli_configuration` NULL (cli cleared), `documents` NULL at
`@include_documents = 0` and 107,884 chars at 1. Top-level keys:
`capabilityId`, `rootScenarioId`, `scenarios[30]`, `scenarioOutcomes`,
`transitions` (empty `[]`), `executionAuthorities[30]`,
`interfaceAuthority`, `semanticTransformations`, `contractAuthorities`.
The TVF definition (`optimize-capability-graph-source-transitions.sql:102-221`)
is the graph the compiler consumes; `analysis.v_capability_graph_source` is the
estate-wide view over it and is **not** the runtime path.

---

## Findings that affect the queries

1. **TVF signature.** `analysis.capability_graph_source` needs all three
   arguments; the single-argument call in the research brief does not run.
2. **No `outcome_contract`, `interface`, `provider_route`, `endpoint` or
   `overlay` model tables.** The real homes are
   `model.scenario_outcome_contract`, the assembled
   `interfaces.authority.json` document, the provider/port envelopes, and
   `$.semantics.configuration.overlayBindings` on PORT definitions.
3. **Interfaces are assembled, not rows.** `model.authority_definition`
   authority kinds are `DECLARED`, `MECHANIC_REGISTRY`, `MECHANIC_VOCABULARY`,
   `PROJECTION` - there is no `INTERFACE` row kind to inspect.
4. **Feature membership drift.** The conveyor's
   `model.estate_capability_feature` row lives only in BUILDING model 160037 and
   pins the retained feature version 137, while the current model and
   `model.capability_feature` point at the parsed version 170357 / v21. The
   altitude-1 query surfaces this instead of hiding it.
5. **Envelope bytes are UTF-8** and must be decoded through
   `Latin1_General_100_BIN2_UTF8`; the column strings are BIN2, so
   `STRING_AGG`/recursive CTEs need explicit `COLLATE` handling.
6. **information_schema discovery used.** Column lists were taken from
   `sys.columns`/`INFORMATION_SCHEMA` before writing the queries, and the
   function signature from `sys.parameters` (`has_default_value = 0` for all
   three). The `authority_kind`, provider-profile semantics keys and feature
   membership facts came from live probes, not from static files.
