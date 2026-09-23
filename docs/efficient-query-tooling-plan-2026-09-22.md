# Efficient query tooling: atomic, index-bound reads for the estate's probing path

**Date:** 2026-09-22. **Scope:** replace the estate's heavyweight read objects with a tailored, inline, index-bound query set for every atomic operation used by (a) runtime invocation resolution, (b) provider add/update, (c) authoring capability operations, and (d) the two remaining fixes. **Evidence:** citations `E:` = `C:\lab\repos\sfx-embody`, `SDA:` = `C:\lab\repos\scenario-driven-architecture`; measurements below are live, read-only, TOP-capped probes taken 2026-09-22 against estate model 34 (`source.current_model`) through the kernel's own vault-resolved connection (secret never surfaced; login `cmsappaccount`; `p0`). No DB writes, no installs, no commits.

## 1. Problem & evidence

The probing path calls four objects that assemble whole-estate or whole-capability JSON before any predicate can prune:

| Evidence | Value | Source |
|---|---:|---|
| `analysis.v_capability_graph_source` for one capability (historical) | **399,704 ms** | `E:sql/migrations/optimize-capability-graph-source.sql:12-13` |
| `analysis.v_capability_execution_declaration`, `TOP (5)`, one capability, measured 2026-09-22 | **42,737 ms** | probe `h1` (this research) |
| `analysis.capability_graph_source(N'authoring-altitude-model-stubs',0,NULL)`, measured 2026-09-22 | **32,320 ms** for one 1-row result | probe `h2` |
| `readGraphSource` / `readAuthority` runtime phases | **35 s warm, >120 s cold / 11–20 s**, 1.08 M lob reads | `E:docs/performance-optimization.md:109-110` |
| Altitude invoke path budget failure | **600,314 ms** kernel-command failure; 600 s preflight/dry-run timeouts | `SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:41,63,119` |
| Agent-lane graph source | 25,012,763 chars, of which 24,924,420 are two inline 12.4 MB `declaredApplication` bindings | `E:sql/migrations/optimize-declaration-document-gates.sql:19-31` |
| Prior partial fixes | 11.1 s → 7.3 s (direct transitions); gating document-only expansions 40.6 s vs 10.9 s attempted | `E:sql/migrations/optimize-capability-graph-source-transitions.sql:18-25`; `optimize-declaration-document-gates.sql:19-31` |

Every measured atomic query below returns in the same band as an empty round trip (≈80–130 ms client-side; queries themselves are single-digit to low tens of ms). The cost is not volume: the estate has 329 capabilities, 3,627 estate-capability rows, 12,527 semantic-object definitions and 37,570 content objects (probe `p1`). The cost is object shape.

## 2. Heavy objects dissection

### 2.1 `analysis.capability_graph_source` (UDF, multi-statement TVF)

**Definitions:** first parameterized form `E:sql/migrations/bound-capability-invocation-reads.sql:276-367`; single-declaration re-declaration `E:sql/migrations/optimize-capability-graph-source-transitions.sql:102-221`; installed shape is the graph-v2 carriage generation `E:sql/migrations/emit-graph-v2-dispatch-authority.sql:181-455` (installed body: 11,453 chars, has `executionGraph`, calls `capability_declared_transitions` and `v_scenario_invocation_closure`; probe `q1`).

**Join tree / work:** (1) `@declaration` ← `analysis.capability_execution_declaration(@capability_id, @namespace_id, @include_documents)` — the entire document set (MSTVF); (2) `@routing_transitions` ← `analysis.capability_declared_transitions` (`emit-graph-v2-dispatch-authority.sql:207-210`); (3) `contract_authorities` pivots `@declaration` with `OPENJSON` × self-join; (4) `base` runs per-scenario correlated `FOR JSON` reads of `scenario_input/event/outcome`, contracts, and a `UNION` against `analysis.v_scenario_invocation_closure` (`:266-290`); (5) final `FOR JSON PATH` assembly of `graph_source` plus optional documents JSON.

**Why heavy:** MSTVF opacity (no predicate pushdown, fixed low cardinality, per-row re-invocation in callers); the declaration it consumes is itself an MSTVF that scans whole capability namespaces; for the altitude capability the ports carry eleven ~1.1 MB inline `declaredApplication` configs (12.4 MB, `optimize-declaration-document-gates.sql:19-24`) that are re-serialized on every read; `STRING_AGG`/`JSON_QUERY` over that text. Measured: 32,320 ms altitude vs 134 ms `say-hello-world` (`h2`, `h3`) — same query, so the delta is binding size, not index absence.

### 2.2 `analysis.capability_execution_declaration` (multi-statement TVF)

**Definitions:** `E:sql/migrations/bound-capability-invocation-reads.sql:42-274`; installed re-declaration (document gates + fixture guard) `E:sql/migrations/optimize-declaration-document-gates.sql:94-395` (19,779 chars; calls closure, transitions, schema closure; probes `q1`).

**Join tree / work:** pin `source.current_model`; resolve capability/version/definition by namespace+id (seeks); build `@closure` from `analysis.v_scenario_invocation_closure` (`:157-163`); compute `@reach` (every downstream owning capability namespace) and load **every port and transformation in each reachable namespace** (`:184-236`), with a `CROSS APPLY (SELECT TOP (1) ... ORDER BY semantic_object_definition_pk DESC)` per object plus `ISJSON`/`JSON_VALUE`/`JSON_MODIFY` per port and `analysis.fn_estate_provider_semantics` per provider port; `@directcontract` from the closure; `@referenced_contracts` via `CROSS APPLY analysis.fn_contract_schema_closure(direct.schema_content_pk)` per direct schema (`:260-268`; that helper loads the selected-estate schema-ID catalog for external refs — 1.08 M lob reads measured, `E:docs/performance-optimization.md:110`); fixtures; then 10+ `UNION ALL` document rows with `STRING_AGG`.

**Why heavy:** the closure is expanded per scenario (UNION of own + downstream, `optimize-capability-graph-source-transitions.sql:172-196`); ports/transformations are selected by namespace, not by the authority's actually-invoked operations; JSON parse per port; recursive/shared-selection cost. The estate-wide **view** over this (below) is the pathological caller.

### 2.3 `analysis.capability_declared_transitions` (inline TVF)

**Definitions:** first installed helper `E:sql/migrations/emit-declared-routing.sql:80-...`; installed shape with `joinSlotId` pass-through `E:sql/migrations/emit-graph-v2-dispatch-authority.sql:104-173` (inline, `RETURNS TABLE AS RETURN`, 4,809 chars; probe `q1`).

**Join tree / work:** `cap` (namespace+id, latest definition) → `OPENJSON($.semantics.routing)` → `routes`; then `model.capability_scenario` ×2 + `model.scenario` ×2 + `scenario_outcome`/`scenario_input` + `contract_version`/`contract` per route (`:155-173`).

**Why heavy (relatively):** no driving row bound; each route re-joins four face tables and the capability envelope is parsed per invocation. Measured 39.3 ms for the agent lane (`optimize-declaration-document-gates.sql:10`), 132 ms for the altitude (0 routes, probe `h4`) — acceptable alone, expensive when re-executed per capability inside a view.

### 2.4 `analysis.v_capability_execution_declaration` and `analysis.v_capability_graph_source` (views)

**Definitions:** view `assemble-execution-declarations.sql:26-218` (original), re-declared by `declare-graph-native-consumer-topology.sql:31`, `include-declared-schema-references.sql:741`, `declare-estate-providers.sql:88`; the installed shape is 14,857 chars and its body references `v_scenario_invocation_closure`, `fn_contract_schema_closure` and `STRING_AGG` (probe `q1`). Graph-source view: `assemble-capability-graph-source.sql:19-95` (estate-wide, installed shape 5,597 chars); later `expose-contract-authorities-in-graph-source.sql:39`; the parameterized cross-apply draft `optimize-capability-graph-source.sql:152-160` was **never installed** (`E:docs/performance-optimization.md:101-103`).

**Join tree / work (execution-declaration view):** `def` = `ROW_NUMBER() OVER (PARTITION BY semantic_object_pk ORDER BY sod DESC)` over **all** 12,527 selected definitions with content join; `capcontract` expands the closure for every capability; the semantic-graph document calls `analysis.capability_declared_transitions(cap.capability_id)` per capability; then `WHERE capability_id=...` prunes after assembly. The graph-source view re-pivots the whole declaration set (`decl` selects every capability row) and calls `analysis.capability_graph_source` per capability in some generations.

**Why heavy:** every predicate is applied after the estate-wide window/aggregation; measured 399,704 ms for one capability (source above) and 42,737 ms today (`h1`). It is still the read behind `model.inspect_capability` (`E:sql/schema/authoring-procedures.sql:619-627`).

### 2.5 The analysis layer's own building blocks (context)

`analysis.v_scenario_invocation_closure` is a recursive view rooted at **every** (capability_version, scenario_version) pair, walking `operation_scenario_invocation` (installed definition, probe `probe4`; columns `estate_model_pk, capability_version_pk, selected_scenario_version_pk, downstream_scenario_version_pk, minimum_depth, cycle_detected`). With a (capability_version_pk, selected_scenario_version_pk) predicate it is cheap (103 ms client, probe `a2`); unfiltered it walks the estate. `analysis.v_selected_semantic_definition` (`E:sql/schema/select-one-definition-per-declared-id.sql:23-38`) is a 9–12 k-row view with a correlated `MAX` per `semantic_object`; fine for diagnostics, unnecessary for atomic reads (probe `c1` vs `c2`). `analysis.v_scenario_embodiment_requirement` remains the documented 28.7 s estate-wide shape (`E:docs/research/resolver-map-cost/fix.md:39-61`) and is out of scope here.

## 3. Operation inventory

Counts: **A** = 8 runtime-invocation queries, **B** = 6 provider add/update queries, **C** = 6 authoring queries, **D** = 2 remaining-fix query sets. All queries are inline, parameterized, TOP/lateral-bounded and reference base tables plus the closure view only; none references `capability_graph_source`, `capability_execution_declaration`, `v_capability_execution_declaration`, `v_capability_graph_source` or `v_selected_semantic_definition`. Costs are rows touched on this estate; budgets are server-side targets (client round-trip ≈80–130 ms excluded).

### Family A — runtime invocation resolution (`readAuthority` / invoke)

| # | Query | Tables (index) | WHERE / TOP | Result | Rows | Budget |
|---|---|---|---|---|---|---|
| A1 | `pin_model` | `source.current_model` (PK) | `singleton_id=1`; TOP 1 | estate_model_pk | 1 | ≤5 ms |
| A2 | `capability` | `identity_namespace` (AK kind,id), `capability` (AK ns,id), `estate_capability` (PK est,cap) | ns=`sidefx:capabilities`, capability_id; TOP 1 | pk, version, sod | 1 | ≤5 ms |
| A3 | `root_scenario` | `capability_root_scenario` (PK capability_version_pk), `scenario` (PK) | capability_version_pk; TOP 1 | scenario_id | 1 | ≤5 ms |
| A4 | `invocation_closure` | `v_scenario_invocation_closure` (capability_version_pk + selected_scenario_version_pk) | both keys; TOP 50 | downstream version, depth, cycle | 1–4 here | ≤10 ms |
| A5 | `authority_operations` | `capability_scenario` (PK), `scenario_event` (PK scenario_version_pk), `operation_port_invocation` (PK), `operation_scenario_invocation` (PK), `execution_operation` (AK ver,ordinal), `execution_authority_version` (PK) | capability_version_pk; TOP 100, ORDER BY ordinal | ordinal, kind, port_version or target scenario | 2 here (11 altitude) | ≤15 ms |
| A6 | `port_definition` | `semantic_object_definition` (`IX_model_sod_version_desc`), `content_object` (PK) | semantic_object_pk; TOP 1 DESC | digest, content pk | 1/port | ≤5 ms |
| A7 | `scenario_faces` | `scenario_input`/`scenario_event`/`scenario_outcome` (PK scenario_version_pk), `scenario_outcome_contract` (PK), `contract_version` (PK + IX schema_object_pk), `contract` (PK), `schema_object` (PK/IX) | capability_version_pk; TOP 50 | input/outcome ids, contract ids, content pks | 2–6 | ≤10 ms |
| A8 | `reach_transformations` | `transformation` (AK ns_pk,transformation_id), latest via `IX_model_sod_version_desc` | ns=`sidefx:capability:<id>`; TOP 50 | id, digest | ≤20 | ≤10 ms |

```sql
-- A2 (A1/A3/A6/A7/A8 are the same three-line seek shapes)
SELECT TOP (1) ec.capability_version_pk, ec.semantic_object_definition_pk
FROM model.identity_namespace n
JOIN model.capability c ON c.namespace_pk = n.namespace_pk AND c.capability_id = @capability_id
JOIN model.estate_capability ec ON ec.capability_pk = c.capability_pk AND ec.estate_model_pk = @estate
WHERE n.namespace_id = N'sidefx:capabilities' AND n.namespace_kind = N'CAPABILITY';

-- A4: the only recursion is the existing view; the predicate is pushed into the anchor
SELECT TOP (50) cl.downstream_scenario_version_pk, cl.minimum_depth, cl.cycle_detected
FROM analysis.v_scenario_invocation_closure cl
WHERE cl.capability_version_pk = @cv AND cl.selected_scenario_version_pk = @sv;

-- A5: selected versions come from the authority's own links, never from MAX(port_version_pk)
SELECT TOP (100) eo.ordinal, eo.operation_kind, opi.port_version_pk, osi.target_scenario_version_pk
FROM model.capability_scenario cs
JOIN model.scenario_event se ON se.scenario_version_pk = cs.scenario_version_pk
JOIN model.execution_authority_version eav ON eav.execution_authority_version_pk = se.execution_authority_version_pk
JOIN model.execution_operation eo ON eo.execution_authority_version_pk = eav.execution_authority_version_pk
LEFT JOIN model.operation_port_invocation opi ON opi.execution_operation_pk = eo.execution_operation_pk
LEFT JOIN model.operation_scenario_invocation osi ON osi.execution_operation_pk = eo.execution_operation_pk
WHERE cs.capability_version_pk = @cv ORDER BY eo.ordinal;
```

Measured (client): A1+A2 `94 ms`, A3+A4 `103 ms`, A5 `201 ms` (2 rows), A6/A7 `97 ms` (probe `a1`–`a4`); altitude 11-scenario form `s2 = 121 ms`.

### Family B — provider add/update

| # | Query | Tables (index) | WHERE / TOP | Result | Rows | Budget |
|---|---|---|---|---|---|---|
| B1 | `provider_author` | `identity_namespace` (AK), `provider` (AK ns,provider_id), `provider_definition` (AK provider_pk,pd_pk), `semantic_object_definition` (PK), `content_object` (PK) | ns kind PROVIDER / `sidefx:providers`, provider_id; TOP 1 latest | provider pk, definition digest, semantics bytes | 1 | ≤10 ms |
| B2 | `platform_capability` | as A2 | ns=`sidefx:platform-capabilities`, capability_id; TOP 1 | capability_version_pk | 1 | ≤5 ms |
| B3 | `blueprint` | `blueprint` (AK ns,blueprint_id), `blueprint_version` (AK blueprint_pk,bv_pk), `blueprint_node` (AK version,node_id), `provider_slot` (AK version,slot_id), `slot_port_requirement` (AK slot,ordinal) | namespace+blueprint_id; TOP 1 latest; nodes TOP 50 | version pk, digest, node/slot inputs | 1 + 35 here | ≤20 ms |
| B4 | `route_state` | `provider_slot` (PK / AK version,slot_id), `provider_binding_scope` (IX provider_slot_pk), `provider_binding` (UXF scope,ordinal) | blueprint_version_pk or slot_id; TOP 30 | scope/binding/ordinal | ≤30 | ≤10 ms |
| B5 | `relink_probe` | `operation_port_invocation` (IX port_version_pk), `port_version` (PK) | port_pk; TOP 10 versions | operation links after relink | ≤10 | ≤10 ms |
| B6 | `install_admission` | `port_version` (PK), `estate_definition` (PK est,sod), `semantic_object_definition` (PK), `content_object` (PK) | port_version_pk; TOP 50 | platformCapabilityId, digests | ≤5 | ≤10 ms |

```sql
-- B3: the EQUITY_BLUEPRINT_ABSENT lookup (E:sql/migrations/declare-provider-binding-change-install.sql:385-389)
SELECT TOP (1) b.blueprint_pk
FROM model.identity_namespace n
JOIN model.blueprint b ON b.namespace_pk = n.namespace_pk AND b.blueprint_id = @blueprint_id
WHERE n.namespace_id = N'sidefx:blueprints' AND n.namespace_kind = N'BLUEPRINT';
-- node inputs: operation links (B5) + latest port definition (A6), not MAX(port_version_pk)
```

Measured: B1 `113 ms`, B2 `87 ms`, B3 `196 ms` (35 nodes), B4 `127 ms` (30 rows), B5 shape `121 ms` (probe `b1`–`b4`, `s2`). The installer's current view reader (`declare-provider-binding-change-install.sql:392-401`) is replaced by B6 + A5/A6; the `v_target_provider_profile` / `v_target_provider_implementation` reads at `:444,:454` are replaced by B4 + provider-port implementation seeks (`UXF provider_definition_pk, port_version_pk` exists).

### Family C — authoring capability operations

| # | Query | Tables (index) | WHERE / TOP | Result | Rows | Budget |
|---|---|---|---|---|---|---|
| C1 | `candidate_receipts` | `identity_namespace` (AK), `semantic_object` (AK ns,declared_id), `semantic_object_definition` (`IX_model_sod_version_desc`), `estate_definition` (PK), `content_object` (PK) | ns=`sidefx:candidates`, AUTHORITY, latest per object; TOP 20 | receipt id, candidateId, bundleDigest, decision, digest | 7 here | ≤15 ms |
| C2 | `tool_registry` | as C1 | ns=`sidefx:tools`, TOOL; TOP 40 | tool_id, capability_id, targetScenarioId | 31 here | ≤15 ms |
| C3 | `decision_receipt` | as C1, range on `declared_id` | ns + `declared_id LIKE @candidateId + N'.%'`; TOP 5 | decision fields | 1–2 | ≤10 ms |
| C4 | `accepted_gate` | as C3 | candidateId + `bundleDigest` + decision=ACCEPTED; TOP 1 | ADMITTED/HELD | ≤1 | ≤10 ms |
| C5 | `placement_state` | `port` (AK ns,port_id), `operation_port_invocation` (IX port_version_pk), `port_version` (AK port_pk,pv_pk), latest `semantic_object_definition` | ns equality (never `LIKE`) + port_id; TOP 10 | selected version, digest, platform id | ≤10 | ≤15 ms |
| C6 | `capability_manifest` | A1–A8 + `semantic_object` declared_id | capability; TOP | entry list + per-entry digests | ≤80 | ≤30 ms |

```sql
-- C1: candidate.read replacement (the installed read is E:sql/migrations/declare-candidate-read-and-tool-bindings.sql:111-... on v_selected_semantic_definition)
SELECT TOP (20) s.declared_id, d.semantic_object_definition_pk, co.content_bytes
FROM model.identity_namespace n
JOIN model.semantic_object s ON s.namespace_pk = n.namespace_pk AND s.object_kind = 'AUTHORITY'
JOIN model.semantic_object_definition d ON d.semantic_object_pk = s.semantic_object_pk
JOIN model.estate_definition ed ON ed.semantic_object_definition_pk = d.semantic_object_definition_pk AND ed.estate_model_pk = @estate
JOIN source.content_object co ON co.content_object_pk = d.canonical_content_pk
WHERE n.namespace_id = N'sidefx:candidates'
  AND d.semantic_object_definition_pk = (SELECT MAX(d2.semantic_object_definition_pk)
    FROM model.estate_definition ed2
    JOIN model.semantic_object_definition d2 ON d2.semantic_object_definition_pk = ed2.semantic_object_definition_pk
    WHERE ed2.estate_model_pk = ed.estate_model_pk AND d2.semantic_object_pk = s.semantic_object_pk)
ORDER BY d.semantic_object_definition_pk DESC;
```

The accepted gate is `E:sql/migrations/declare-accepted-candidate-gate.sql:69-99` (read `admit-candidate-acceptance`); C4 is its base-table form: the receipt set is ≤7 rows, one equality on candidateId + bundleDigest + decision. Measured: C1 `218 ms` via the view vs `c2 = 139 ms` via base tables vs `s4 = 125 ms` (latest-per-object seek); C2 `200 ms`; C3 `209 ms`; C5 with a `LIKE` prefix was `1,060 ms` and is rejected — equality + operation links is `s2 = 121 ms`.

### Family D — the two remaining fixes

| # | Query set | Tables (index) | Shape | Result | Budget |
|---|---|---|---|---|---|
| D1 | `read_authority_fingerprint` (altitude re-mint probe) | A2 + `semantic_object_definition` (PK) + A3 + closure + A5 built as one batch | capability + digest, root scenario, closure rows, operation rows; 4 recordsets; no graph assembly | identical digest before/after re-mint | ≤30 ms total |
| D2 | `provider_blueprint_declaration` (altitude provider blueprint path) | B3 + A5 + B5 + A6 + `capability_version` (PK) | blueprint id lookup, capability_version digest, operations → port definitions per ordinal, existing version/nodes/slots | node/slot input rows for the declaration | ≤40 ms total |

D1 measured `s5 = 126 ms` (4 recordsets) and replaces any probe that invokes `analysis.capability_graph_source`/`capability_execution_declaration` for re-mint verification. D2 measured `d2 = 116 ms` (capability_version digest + 7 blueprint versions) and `b2 = 196 ms` (lookup + 35 nodes); it removes the installer's `analysis.v_selected_semantic_definition` join (`declare-provider-binding-change-install.sql:400`) from the declaration path.

## 4. Index findings & proposed DDL

All decisive WHERE/JOIN columns in Family A–D are covered by existing unique keys and seeks (verified against the live index inventory, probe `p2`; 296 indexes on the target tables):

| Lookup | Covering index |
|---|---|
| capability by (namespace, id) | `AK_model_capability_9f42373e7c6b (namespace_pk, capability_id)` + `IX_model_capability_capability_id` |
| estate capability by (estate, capability) | `PK_model_estate_capability_2c4ae80d4ce0` |
| root scenario by capability version | `PK_model_capability_root_scenario_9469b5d8b15f` |
| scenario list by capability version | `PK_model_capability_scenario_d7000a20760f` / `IX_..accf0e7a6441` |
| operation by (authority version, ordinal) | `AK_model_execution_operation_89e8e9c522ad` |
| port/scenario links by operation | `PK_model_operation_port_invocation_2dd7848b775d`, `PK_model_operation_scenario_invocation_2dd7848b775d` |
| latest definition per semantic object | `IX_model_sod_version_desc (semantic_object_pk, semantic_object_definition_pk DESC)` |
| declared id per namespace | `AK_model_semantic_object_3ddadb1c9387 (namespace_pk, declared_id)` |
| selected estate definitions | `PK_model_estate_definition_5082f0275978` |
| scenario faces | `PK_model_scenario_input_d350a81083bd`, `PK_model_scenario_event_d350a81083bd`, `PK_model_scenario_outcome_d350a81083bd`, `PK_model_scenario_outcome_contract_d350a81083bd` |
| contract → schema | `PK_model_contract_version_ec8352c40547`, `IX_model_contract_version_97c6d7ada933 (schema_object_pk)` |
| provider by (namespace, id) | `AK_model_provider_d0e30bd260db` |
| latest provider definition | `AK_model_provider_definition_7539e2b68af0 (provider_pk, provider_definition_pk)` |
| blueprint by (namespace, id) | `AK_model_blueprint_89b1d0981e1c` |
| latest blueprint version | `AK_model_blueprint_version_40565439301f` |
| blueprint nodes / slots | `AK_model_blueprint_node_f63e73444ebd`, `AK_model_provider_slot_b6ec7ebccfe8` |
| binding scopes / bindings | `IX_model_provider_binding_scope_2d90e73aca32`, `UXF_model_provider_binding_06182971c969` |
| content by digest / pk | `AK_source_content_object_054f8126d141`, `PK_source_content_object_36b9754af42f` |

**Missing-index count: 0 blocking, 1 optional.** The only predicate without a leading-column seek is `model.identity_namespace(namespace_id)` alone: the unique key is `(namespace_kind, namespace_id)`, and `namespace_id` is not unique (up to 6 rows per id across kinds; probe `q2`). Namespace-only lookups scan 4,740 rows (`s6 = 79 ms` client, same band as an empty round trip), so this is optional, not required by any query above. Proposed DDL, **not installed**:

```sql
-- Optional. Justified only if a measured namespace-only lookup ever exceeds the 50 ms budget.
CREATE NONCLUSTERED INDEX IX_model_identity_namespace_namespace_id
  ON model.identity_namespace (namespace_id)
  INCLUDE (namespace_kind);
```

The heavy objects are **not index-bound**: `h1` (42.7 s) and `h2` (32.3 s) run on the same covered seeks as A-queries. No DDL fixes them; query shape does.

## 5. Durable home & naming

- **Home:** `E:sql/schema/efficient-queries.sql` — installed, idempotent, `CREATE OR ALTER`, one new schema `probe`. Every object is an inline TVF (`RETURNS TABLE AS RETURN SELECT ...`), parameterized and TOP/lateral-bounded. Rationale: MSTVFs are opaque (documented failure, `E:docs/research/resolver-map-cost/findings.md:46-54,106-121`); views are estate-wide by construction; no tables/caches (derived reads must never be authoritative, `E:docs/performance-optimization.md:149-155`).
- **Names (17 atomic + 2 batch):** `probe.current_model_pin`, `probe.capability`, `probe.root_scenario`, `probe.invocation_closure`, `probe.authority_operations`, `probe.port_definition`, `probe.scenario_faces`, `probe.reach_transformations`, `probe.provider_author`, `probe.platform_capability`, `probe.blueprint`, `probe.route_state`, `probe.relink_probe`, `probe.install_admission`, `probe.candidate_receipts`, `probe.tool_registry`, `probe.accepted_gate`; plus two batch probes `probe.read_authority_fingerprint` and `probe.provider_blueprint_declaration`.
- **How the kernel/CLI/estate call it:** the kernel itself carries no SQL; read ids are declared data. Add read ids (same names) to the selected `sda-kernel-boot-data-access.v1` body with the established authority re-mint pattern (`E:sql/migrations/declare-altitude-context-ref-read.sql:57-68`), e.g. `capability-authority` decomposes into `probe.capability` + `probe.authority_operations` + `probe.port_definition` + `probe.scenario_faces`; the CLI and migration preflights call the TVFs directly or through those read ids. `model.inspect_capability` is re-declared on the probe set.
- **Staying in sync with the CSV:** `E:docs/authoring-altitude-model-stubs-2026-09-21/tables_columns.csv` is the schema authority. Add `E:sql/tools/verify-query-columns.mjs` (PROPOSED): parse `efficient-queries.sql` for `schema.table.column` tokens, assert each `(schema, table, column)` exists in the CSV, and reject any reference to the four heavy objects. Run it in lifecycle step 2 (dry run) and on any authoring PR. Index coverage is checked by a `sys.indexes` probe in the acceptance script, not from the CSV (the CSV has no index rows).
- **Deprecation/withdrawal:** mark the four objects deprecated in `E:sql/README.md` when step 1 lands; migrate readers in the adoption order below; final migration drops `v_capability_graph_source` and `v_capability_execution_declaration` once no selected definition, procedure or committed migration names them. Keep the parameterized `capability_graph_source` / `capability_execution_declaration` MSTVFs until the graph-assembly-by-reference change lands (non-goal here); they remain the only whole-graph reads.

## 6. Adoption sequence

1. **Remaining fixes first.** Install `efficient-queries.sql` + verifier; re-point the altitude `readAuthority` re-mint probe to `probe.read_authority_fingerprint` and the altitude provider blueprint declaration path to `probe.provider_blueprint_declaration` (B3 + A5 + B5 + A6). Pre/post digests must match the current heavy-path digests.
2. **Authoring capability.** `candidate.read` → `probe.candidate_receipts`; TOOL registry read → `probe.tool_registry`; decision receipts and `admit-candidate-acceptance` → `probe.accepted_gate`; placement/writer-kind reads → `probe.placement_state`; `model.inspect_capability` → `probe.capability_manifest`.
3. **Provider add/update.** `model.add_provider` author read → `probe.provider_author`; platform pin → `probe.platform_capability`; installer admission (`declare-provider-binding-change-install.sql:392-401`) → `probe.install_admission`; route/binding upsert reads → `probe.route_state`; relink → `probe.relink_probe`; `EQUITY_BLUEPRINT_ABSENT` lookup → `probe.blueprint`.
4. **Runtime path.** Replace `capability-authority`'s assembly call in the boot authority with the probe reads; keep the atomic reads on the invoke path for pin/closure/mechanics; then deprecate the two views. The graph JSON assembly itself stays the one heavy read until binding-by-reference (SDA/platform request, named below).

Each step is one migration in the lifecycle (`E:sql/README.md:33-63`): dry run → from-transaction preflight → commit copy → verify through the CLI → commit. Nothing in this plan is installed or committed.

## 7. Performance acceptance

- **Per-query:** ≤50 ms server time (measured with `SET STATISTICS TIME`; the ~80–130 ms client band is round-trip, not query) and ≤2× the declared result-row bound. Mechanical gates: every statement has `TOP` or a parameter-bound `CROSS/OUTER APPLY`; no reference to the four heavy objects; no `LIKE` prefix scans on identity columns (the C5 1,060 ms counter-example).
- **Baseline for regression:** the measured set in this document — atomic `94–218 ms` client (`h1/h2` 42,737/32,320 ms); candidate `c2 = 139 ms` vs view `c1 = 218 ms`; placement `s2 = 121 ms` vs `LIKE c5 = 1,060 ms`. Acceptance compares the same probes on the same estate and requires the heavy-object probes to be *absent* from the adopted path.
- **Equality proof where output is shared:** D1, B1, B3, C1 and the candidate/TOOL reads compare pre/post digests against the legacy read; any byte difference fails closed (pattern: `E:sql/migrations/optimize-capability-graph-source-transitions.sql:258-264`).
- **Environment caveat:** probes ran read-only with `LOCK_TIMEOUT`-safe batches against `source.current_model` while the estate's latest publication state is `BUILDING` (probe `p0`); the verifier must re-run in a GO (unlocked) window per `SDA:docs/altitude-live-verifier-2026-09-22/verifier-runbook.md:46-70`.

## 8. Non-goals

- No cache or materialized-document table (performance-optimization #9); no connection/session redesign (#10/#7); no platform-mechanic binding changes.
- No structural change to the four heavy objects in this plan; no DDL beyond the optional index; no install, no commit, no DB write from this research.
- No whole-graph assembly replacement inside this plan: the runtime's graph JSON remains heavy until the `declaredApplication`-by-reference request lands (24.9 MB of the 25.0 MB graph, `optimize-declaration-document-gates.sql:19-31`). That is the stated remaining blocker, not a query-shape defect.
- No raw dumps in docs; evidence stays in `%TEMP%\opencode` and is promoted as digests/counts only.
