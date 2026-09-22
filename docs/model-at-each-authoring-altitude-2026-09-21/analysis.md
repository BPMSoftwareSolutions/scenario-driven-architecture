# Model at each authoring altitude — what it takes

**Date:** 2026-09-21
**Status:** Deep-research synthesis; uncommitted. Three stream reports are preserved as appendices.
**Anchor capability:** `generate-executable-capability-scaffold` (capability_pk 86, semantic_object_pk 3258, feature_pk 164).
**Goal:** an admitted model provider at every authoring altitude — feature, capability, scenario, Input→Event→Outcome, semantic authority, AST, execution authorities/ports, interface, fixtures, evaluation — with all writes as database work.

**Appendices**

- [`scaffold-capability-audit.md`](scaffold-capability-audit.md) — what the scaffold capability actually does, live status, unit classification.
- [`altitude-model-map.md`](altitude-model-map.md) — the altitude × model placement × contract × writer × status table.
- [`candidate-admit-pipeline.md`](candidate-admit-pipeline.md) — declared-change write machinery, missing kinds, bundle/receipt proposal, phased plan.

Prior context: [`conveyor-authoring-readiness-2026-09-21`](../conveyor-authoring-readiness-2026-09-21/analysis.md) (complete authoring entity map and conveyor audit) and [`observability-capability-coverage-2026-09-21`](../observability-capability-coverage-2026-09-21/analysis.md) (lane coverage).

## 1. What the scaffold capability is today

It is a **pure derivation engine with no write seam and a blocked graph**:

- Its root transformation derives slots against a supplied estate inventory/mechanic catalog and emits **8 proposed artifacts**: `capability.authority`, `blueprint.authority`, `interfaces.authority`, `execution-authorities`, `semantic-graph`, `projection-authorities`, `contract-catalog`, `semantic-transformation` — plus findings, a work queue, an embodiment proof, a completeness level and a `SCAFFOLD_READY | SCAFFOLD_INCOMPLETE | HELD` disposition. The transformation root `expression` is `null`.
- 16 scenarios / 16 ports (all `sda-authority-transformation-port.v1`) / 31 operations; one real root transformation and 15 identity `*-preserve` children; `graphSource.transitions` is `[]`.
- It is declared by **no SQL migration** — it enters via source capture from the content-creation-mission capsule; no repository SQL references its pks.
- **It does not generate an executable capability.** It withholds contract schemas and the root expression, and its live run fails before the root cell: exit 4, `UNDECLARED_EDGE_BINDING_MECHANIC: 'binding:invoke-return:…operation.16'` (same as the 2026-09-19 audit). The lane showed 15 completed child cells/edges and zero provider shapes; the root port never ran. `reveal --as meaning` fails estate-wide with `OPTION_NOT_APPLICABLE`; `--json` works.
- Intended seam (not built): a host materializes the artifacts, hand-authors schemas and the root expression, and translates them into a migration calling `model.scaffold_capability` / `declare_scenario` / `declare_capability_document`.

**Keep from it:** the pure derivation, work queue, conditioning/embodiment proof, unresolved-meaning guard, and `SCAFFOLD_*` dispositions. **Add around it:** the model children, the write seam, and the missing downstream authors.

## 2. Model placement per altitude (summary)

| Altitude | Model placement | Current status | Smallest missing declaration |
| --- | --- | --- | --- |
| 1. Intent/feature parse | agent lane (`request-capability-from-objective` → Gemini) | text live; feature parser absent; deterministic feature-resolution port admitted, overlay binding missing | fix resolution binding + install parsed feature |
| 2. Capability meaning | projected model child (`obtain-scenario-meaning-testimony`) | retired (`compose-declared-projection-chain-bindings.sql:203344`) | re-declare child or bind connector + candidate-install writer |
| 3. Scenario I/E/O | `obtain-one-scenario-authority-fragment-testimony` | retired; conveyor `model-invoker-port` is a no-op transformation | bind port to admitted connector + install path |
| 4. Contracts/schemas | model produces a contract candidate | absent; writers `declare_contract`/`configure_contract` live | contract-candidate carrier + authoring unit |
| 5. `$.semantics` envelope | wrapper procedure binding model `normalizedResponse` | no model placement | wrapper/DML into `put_semantic_definition` |
| 6. Transformation AST | solution model port + mechanical repair unit | retired (`:203345`); curate is identity | restore model port, add one AST unit |
| 7. Execution authorities/ports | candidate document + existing writers | absent; `declare_scenario` writers live | re-declare solution port + candidate install |
| 8. Providers/bindings/overlays | provider-extraction flywheel (model proposes; estate grades) | six-stage flywheel live but model-free; proposal capability undeclared | publish `provider-binding-change.v1` schema + proposal capability on the connector |
| 9. Interface/CLI display | candidate document member | partial static; `configure_interface` live | CLI member + digest-gated install |
| 10. Fixtures/proof | model fixtures as candidate members | deterministic writers live; model fixtures absent | fixture member in candidate install |
| 11. Alignment/convergence | evaluation capability over candidates | absent (no dimensions, distance, receipt) | evaluation capability + result contract + receipt writer, then concurrent broadcast |

Reuse inventory: the live text→intent lane; `author-one-scenario-candidate`/`-solution` model children (retired projections, but their carriers/outcomes are the templates); the admitted Gemini connector with vault credentials; the provider-extraction flywheel; the concurrent-dispatch graph-v2 broadcast for multi-model authoring; the `declare_capability_document` JSON surface and the family authoring procedures as writers.

Dependency order (from the map): **0** admitted candidate write seam (the gate) → **1** feature resolution binding → **2/3** restore meaning/scenario model children + conveyor routes → **4/5/6** contract/envelope/AST candidates → **7/8** authorities, then providers → **9/10** interface + fixtures → **11** alignment last.

## 3. The write pipeline (all database work)

- **Declared changes can commit today**, through exactly two admitted kinds: `provider-binding` (route/AST/authority/blueprint/provider-slot rows of an **existing** capability) and `scenario-registration` (one non-root scenario with pinned port/contracts/fixtures). Admission must return `ADMITTED`; otherwise `HELD` installs nothing. The executor is safe but narrow: contract-checked documents, exactly one kind/policy/installer/parameter/guard grant, guard observe/disable/restore, result-contract assertion. The guard set is explicitly empty and refuses trigger inventory changes.
- **Nine altitudes have no admitted write kind**: feature binding, capability identity/meaning, contract, general scenario authoring, transformation/AST, execution authorities/ports, provider identity, alignment evaluation, candidate registration/decision.
- **Minimal new kinds proposed:** executable — `capability-authoring`, `contract-change`, `scenario-authoring`, `transformation-change`, `execution-authority-change`, `feature-binding-change` (each reusing existing procedures); receipt-only — `capability-candidate`, `alignment-evaluation`, `candidate-decision`.
- **Candidate shape proposed:** one reviewable `capability-candidate-bundle.v1` per model authoring run — candidate id, source digest, author provider/model/invocation digest, and one sub-document per altitude (each with its own contract and preflight input/expected). Filed as `declared-change.v1` with `changeKind: capability-candidate`; altitude sub-documents are the admission/install units.
- **Receipt shape proposed:** `capability-candidate-receipt.v1` stored as an AUTHORITY definition under `sidefx:candidates`, carrying the bundle digest, per-altitude admissions, alignment result (convergence distance), install chain and review decision. Replay is idempotent; receipts never route.
- **Phasing (migrations/contracts only):** (1) publish altitude/receipt/alignment contracts (SDA schemas + estate `changeContracts`) with no new write powers; (2) declare the non-executable `capability-candidate` filing kind and receipt writer — model bundles become fiable, replayable, HELD-able; (3) declare executable contract/scenario/capability/interface/feature kinds reusing existing procedures; (4) declare AST, execution-authority/ports and provider-route kinds; (5) add `alignment-evaluation` + `candidate-decision` and require an ACCEPTED matching receipt before any install; (6) decide publication parity (guard identities + workshop path, or a declared BUILDING-generation `validate_model`/`publish_model` path) and retire the trusted direct-migration path for authoring.

## 4. Risks

1. **Write-path widening is the gate.** A general `changeKind` without per-altitude admission can install whatever a document describes; each kind needs its own admission conditions and verification.
2. **Proof can be weaker than commit.** Install currently needs no preflight receipt, and preflight proves one pinned session only — not concurrency, composition or publication.
3. **Publication/guard decision is an estate choice.** With an empty guard set and absent `validate_model` bodies, candidate installs can bypass integrity gates; secret-shape refusal is name-based (it misses `x-rapidapi-key`).
4. **Retired projection bytes live in no commit.** Restoring meaning/AST/model children requires recovering database-side declarations that no repository migration reconstructs.
5. **`modelResponse` is not first-class** yet — the model answer rides inside `responseShape.body` base64; fix before evaluation depends on it.
6. **Credential exposure** through prompts and candidate documents: redact at acquisition, widen denylists, keep material out of change documents.

## 5. Bottom line

Achieving "a model at each altitude" is not a kernel feature; it is a **database authoring program**: fix the scaffold's execution (one edge binding), restore the model children, declare a candidate write seam with per-altitude change kinds and receipts, place the admitted model connector at the eleven altitudes, and make alignment/convergence the last gate. The scaffold capability already contributes the pure derivation and artifact set; everything around it is undeclared or retired, and the single load-bearing decision is how candidate writes are admitted (item 3) rather than executed by the model itself.

## 6. Model placement CRUD per altitude (what it takes)

**Canonical placement pattern:** one content-addressed PORT row whose `platformCapabilityId` is an admitted connector (`sda-generic-llm-connector-port.v1` or `sda-governed-http-exchange-port.v1`), an authority-transformation port, or a projected-v2 child; its `configuration` carries request/result paths and digest pins; `credentialAuthorities[]` carry vault references. The placement is referenced by a scenario operation. Each altitude changes only: the request/response contracts, the output writer, the admission kind, and the credential.

| Altitude | Placement today | CREATE | READ | UPDATE | RETIRE | Biggest gap |
| --- | --- | --- | --- | --- | --- | --- |
| 1 feature parse | text lane live (Gemini); deterministic resolution port admitted, overlay binding missing | `model.declare_scenario` + `declare_capability_feature` (no parser) | inspection SQL §1 | authority re-mint via migration | re-mint authority without the op | no parsed-feature writer/admission kind |
| 2 capability meaning | child retired (`SQL:203344`); connector bindable | `model.author_capability_meaning` / `declare_capability_document` | §2 | same procedure (moves version pair) | supersession only | re-declare child + `capability-authoring` kind |
| 3 scenario I/E/O | child retired; conveyor invoker is a no-op | `model.declare_scenario` / admitted `scenario-registration` | §3 | **refused** (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`) — new version/REPLACE only | REPLACE deletes faces | generalized `scenario-authoring` |
| 4 contracts | via retired solution child | `model.declare_contract` | §4 | `model.configure_contract` + 5-table face re-link | none (append/supersede) | `contract-change` kind + candidate carrier |
| 5 `$.semantics` envelope | no model port | `model.put_semantic_definition` | §5 | derived member re-mint + version-pair move | delete `estate_definition` link | wrapper accepting `normalizedResponse` |
| 6 transformation AST | child retired; connector bindable with `resultPath` | `put_semantic_definition 'TRANSFORMATION'` + `normalize` | §6 | re-put + normalize | `model.remove_mechanic` | `transformation-change` kind |
| 7 authorities/ports | port or nested `invoke-scenario` | `declare_scenario` / `scaffold_composed_capability` / `bind_provider` | §7 | authority re-mint + `scenario_event` re-point; `bind_provider` re-points `operation_port_invocation` | REPLACE deletes | provider-binding only appends |
| 8 providers/bindings/overlays | credential + endpoint authorities live | admitted `install_provider_binding_change` | §8 | `configure_provider` append / derived relink; `provider set` is preflight-only (`already_installed`) | config-clear + `PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT` + row delete | no admitted replace/rotation |
| 9 interface/CLI | partial static | `model.configure_interface` (digest-guarded) | §9 | same, new version pair | `author_capability_meaning` nulls `cli` | `interface-change` |
| 10 fixtures/proof | deterministic writers live | `model.add_example` / admitted fixture block | §10 | re-declare (owner = definition pk; detaches) | owner drift only | fixture member in candidate install; no proof-obligation writer |
| 11 alignment | absent | no writer | none | none | none | capability + 10-dim contract + receipt + kinds |

**Today vs needed:** CREATE works only for an existing capability's route (admitted `provider-binding`, append-only, equity-shaped blueprint path) or for one pinned non-root scenario. READ is solved by the validated inspection queries and `inspect_capability`. UPDATE and RETIRE are migration DML only (transformation re-put, provider append+relink, port re-mint+relink, credential-source switch, `remove_mechanic`) with **no model-switch, endpoint-digest, or credential-rotation writer**. Needed: the candidate write seam — per-altitude contracts, six executable kinds (`capability-authoring`, `contract-change`, `scenario-authoring`, `transformation-change`, `execution-authority-change`, `feature-binding-change`) plus three receipt kinds (`capability-candidate`, `alignment-evaluation`, `candidate-decision`), retirement receipts, and `modelResponse` promoted to a first-class observation.

## 7. SQL appendices

The full validated inspection queries, proposed writes, and placement CRUD tables are embedded below:

- **Appendix A** — inspection SQL per altitude (validated against the live estate; one SELECT set per altitude, plus the runtime `analysis.capability_graph_source` TVF call).
- **Appendix B** — proposed write SQL per altitude (procedure calls validated against `authoring-procedures.sql`; derived DML cited to existing migrations; each classified EXISTING / DERIVED / PROPOSED with guard notes).
- **Appendix C** — model-placement CRUD per altitude: the placement **carrier** shape (`model-placement.v1`) and the create/read/update/retire operations per altitude with writers and gaps.
- **Appendix D** — **SQL CRUD operations for model placements**, per mechanism A (generic LLM connector), B (governed HTTP), C (projected-v2 child), D (authority transformation): ordered CREATE statements, validated READ selects, UPDATE (model switch, credential rotation, endpoint digest), RETIRE, with each statement classified EXISTING PROCEDURE / DERIVED DML / PROPOSED and a today-vs-needed admission summary. The carrier JSON in Appendix C is the document the writers in Appendix D persist; if the report shows a JSON shape where you expected SQL, Appendix D is the answer.


---

# Appendix A — Inspection SQL per altitude (validated against the live estate)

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



---

# Appendix B — Proposed write SQL per altitude

# Altitude write SQL: minimal persistence per authoring altitude

**PROPOSED WRITES FOR REVIEW â€” NOT EXECUTED.** Read-only research, 2026-09-21.
Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and `C:\lab\repos\scenario-driven-architecture` (cited `SDA:`).
No writes were performed; no files outside this findings file were edited; no commits.

Classification legend:

- **EXISTING PROCEDURE (validated)** â€” a declared `model.*` procedure exists; call it.
- **DERIVED DML (file:line)** â€” no procedure, but a real migration performs the identical write; the SQL below is reduced to placeholders.
- **PROPOSED (no precedent)** â€” no writer exists; shape derived from the nearest real convention, marked as needing new declaration.

Altitude numbering follows `altitude-model-map.md` (the inspection-task map):

| # | Altitude | Admitted change kind today | Candidate sub-document (this task) |
| --- | --- | --- | --- |
| 1 | Feature | none | `feature-binding-change.v1` |
| 2 | Capability identity / meaning | none | `capability-authoring-change.v1` |
| 3 | Scenario + Input/Event/Outcome | `scenario-registration` (pinned to `say-hello-world`) | `scenario-authoring-change.v1` |
| 4 | Contracts / schemas | none | `contract-change.v1` |
| 5 | Semantic authority envelope (`$.semantics`) | none | `semantic-definition-change.v1` |
| 6 | Transformation AST | none (family doc excludes mechanic registration) | `transformation-change.v1` |
| 7 | Execution authorities / operations / ports | none (provider-binding only appends to existing authority) | `execution-authority-change.v1` |
| 8 | Providers / bindings / overlays | `provider-binding` (ADMITTED) | `provider-binding-change.v1` (exists) |
| 9 | Interface / CLI display | none (rides altitude 2's document) | `interface-change.v1` |
| 10 | Fixtures / proof | fixtures ride `scenario-registration` | `fixture-change.v1` |
| 11 | Lineage / publication | none | `lineage-publication-change.v1` |

Proposed names reuse the per-altitude kinds already designed in
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md` Â§B.2
(so this file does not invent a second vocabulary). Two contract ids already exist and are
admitted: `provider-binding-change.v1` and `scenario-registration-change.v1`
(`E:sql/migrations/declare-change-family-admission.sql:87,98`).

---

## 0. Conventions every altitude write must satisfy

1. **Transaction ownership.** Reusable procedures never begin/commit/rollback
   (`E:sql/schema/authoring-procedures.sql:3-5`). The caller owns the transaction; migration files own
   `BEGIN TRANSACTION` / `ROLLBACK|COMMIT`, and `run-migration.mjs` does not wrap them
   (`SDA:languages/typescript/src/kernel/bootstrap/run-migration.mjs:7-23`).
2. **Workshop guard handling.** Authoring migrations drop `guard%` / `%immutable%` triggers on
   `model`/`source` first (`E:sql/migrations/scaffold-hello-world.sql:149-152`; `E:sql/schema/authoring-procedures.sql:146-151`).
   Declared changes instead suspend only the declared guard set (`model-write-guards`, currently
   explicitly empty) and restore it (`SDA:.../candidate-admit-pipeline.md` Â§A.5).
3. **Content addressing.** Every definition is a `sidefx-semantic-definition.v1` envelope; bytes are
   UTF-8, digest is `HASHBYTES('SHA2_256', ...)`; definitions are appended and the newest per
   semantic object is selected (`E:sql/schema/declare-scenario.sql:20-31`;
   `analysis.v_selected_semantic_definition`).
4. **Envelope re-mint pattern (required for every altitude that writes `$.semantics` on an
   existing capability).** Placeholder structure below, derived from
   `E:sql/migrations/declare-two-child-routing-proof.sql:82-117` and
   `E:sql/migrations/emit-declared-routing.sql:166-202`:

```sql
-- @cap_env   = current definition bytes of the capability's selected definition
-- @member    = new JSON object/array for $.semantics.<member> (route, cli, authority, ...)
-- @cap_pk, @cap_so, @cap_sod, @cap_ver, @estate_model_pk, @capability_id  = resolved identity
DECLARE @new_env nvarchar(max) =
  JSON_MODIFY(@cap_env, '$.semantics.<member>', JSON_QUERY(@member));
DECLARE @nb varbinary(max) = CONVERT(varbinary(max),
  CONVERT(varchar(max), (@new_env) COLLATE Latin1_General_100_BIN2_UTF8));
DECLARE @nd binary(32) = HASHBYTES('SHA2_256', @nb);
IF NOT EXISTS (SELECT 1 FROM source.content_object WHERE content_digest=@nd)
  INSERT source.content_object (content_digest, content_bytes, byte_length)
    VALUES (@nd, @nb, DATALENGTH(@nb));
DECLARE @sod bigint = (SELECT semantic_object_definition_pk FROM model.semantic_object_definition
  WHERE semantic_object_pk=@cap_so AND definition_digest=@nd);
IF @sod IS NULL
BEGIN
  INSERT model.semantic_object_definition
    (semantic_object_pk, object_kind, definition_digest, canonical_content_pk)
    VALUES (@cap_so, 'CAPABILITY', @nd,
            (SELECT content_object_pk FROM source.content_object WHERE content_digest=@nd));
  SET @sod = SCOPE_IDENTITY();
  INSERT model.estate_definition (estate_model_pk, semantic_object_definition_pk)
    VALUES (@estate_model_pk, @sod);
END
IF @sod <> @cap_sod
BEGIN
  INSERT model.capability_version
    (capability_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest,
     name, object_kind, _owner_definition_pk, _canonical_pointer)
    VALUES (@cap_pk, @cap_so, @sod, @nd, @capability_id, 'CAPABILITY', @sod, N'');
  DECLARE @new_ver bigint = SCOPE_IDENTITY();
  INSERT model.capability_scenario
    (capability_pk, capability_version_pk, scenario_pk, scenario_version_pk,
     _owner_definition_pk, _canonical_pointer)
    SELECT capability_pk, @new_ver, scenario_pk, scenario_version_pk, @sod, _canonical_pointer
    FROM model.capability_scenario WHERE capability_version_pk = @cap_ver;
  INSERT model.capability_root_scenario
    (capability_version_pk, scenario_pk, _owner_definition_pk, _canonical_pointer)
    SELECT @new_ver, scenario_pk, @sod, _canonical_pointer
    FROM model.capability_root_scenario WHERE capability_version_pk = @cap_ver;
  UPDATE model.estate_capability
    SET capability_version_pk=@new_ver, semantic_object_definition_pk=@sod
    WHERE estate_model_pk=@estate_model_pk AND capability_pk=@cap_pk;
END
```

5. **Gate classes to name per altitude.**
   - *Admission kind* â€” declared-change `changeKind` + observation read returning exactly one
     `ADMITTED` row (`SDA:.../candidate-admit-pipeline.md` Â§A.3/A.4). Only `provider-binding` and
     `scenario-registration` are ADMITTED today (`E:sql/migrations/declare-change-family-admission.sql:87`).
   - *Procedure validation gate* â€” the `THROW` codes inside each procedure (listed per altitude).
   - *Preflight* â€” migration `ROLLBACK` dry run through `run-migration.mjs`, or uncommitted
     `invoke-from-transaction.mjs`, or declared-change mode `preflight`
     (`SDA:.../run-migration.mjs:24-52`; `candidate-admit-pipeline.md` Â§A.2).
   - *Receipt* â€” `AUTHORITY` receipt (`E:sql/schema/install-scenario-change.sql:64-65`), capability
     document ledger (`E:sql/migrations/declare-json-authoring-surface.sql:216-223`), or the
     proposed candidate receipt (`sidefx:candidates`, `candidate-admit-pipeline.md` Â§C.2).

---

## 1. Feature

**Candidate contract:** `feature-binding-change.v1` â€” PROPOSED (pipeline Â§B.2 kind 6; no schema file anywhere).

**Writer:** `model.declare_capability_feature` â€” **EXISTING PROCEDURE (validated)**.

```sql
-- E:sql/schema/declare-scenario.sql:253-254
CREATE OR ALTER PROCEDURE model.declare_capability_feature
 @capability_id nvarchar(400),@feature_text nvarchar(max)
```

```sql
-- Proposed call: feature bytes are pinned to the capability's already-declared scenarios.
EXEC model.declare_capability_feature
  @capability_id = N'@capability_id',
  @feature_text  = N'@feature_text';   -- @capability/@root-scenario/@scenario/@input/... tag text
```

Procedure body (what it writes): capability lookup `:259-264`; feature bytes to
`source.content_object` `:265-268`; scenario pin list `:269-273`;
`model.put_semantic_definition 'FEATURE', N'sidefx:features', ...` `:272-275`;
`model.feature_version` (`parsed-feature-declaration.v1`) `:276-284`;
`UPDATE model.estate_capability_feature` `:285`. The scaffold also writes feature text and both
feature profiles (`E:sql/schema/authoring-procedures.sql:94-111,464-489`; same rows in
`E:sql/migrations/scaffold-hello-world.sql:541-564`).

**Guards/gates before commit.**
- Admission kind: none. PROPOSED `feature-binding-change` (no parser exists; the kind must not claim
  to parse Gherkin â€” `candidate-admit-pipeline.md` Â§B.2 kind 6, Â§D.2).
- Procedure gate: `CAPABILITY_NOT_FOUND` (`declare-scenario.sql:264`); feature bytes are hashed and
  content-addressed; a second identical call only re-adds by digest and re-pins.
- Preflight: run the migration with `ROLLBACK`, then `invoke-from-transaction.mjs`; feature profile
  selection order at read time prefers `parsed-feature-declaration.v1`
  (`E:sql/migrations/emit-declared-routing.sql:472-473`).
- Receipt: optional `AUTHORITY` receipt on the capability namespace (as in `install_scenario_change`).

**Classification:** EXISTING PROCEDURE (validated) for pinning; PROPOSED for consuming a parsed
feature (no parser or consumer exists â€” `altitude-model-map.md` row 1).

---

## 2. Capability identity / meaning

**Candidate contract:** `capability-authoring-change.v1` (meaning member) â€” PROPOSED (pipeline Â§B.2 kind 1).

**Writers (all EXISTING PROCEDURE (validated)):**

```sql
-- E:sql/schema/authoring-procedures.sql:33-41
CREATE OR ALTER PROCEDURE model.scaffold_capability
  @capability_id    nvarchar(120),
  @greeting_template nvarchar(200) = N'Hello {name}!',
  @input_id         nvarchar(120) = NULL,
  @input_contract   nvarchar(160) = NULL,
  @outcome_id       nvarchar(120) = NULL,
  @outcome_contract nvarchar(160) = NULL,
  @on_exists        nvarchar(20)  = N'REPLACE'

-- E:sql/schema/authoring-procedures.sql:1722-1725
CREATE OR ALTER PROCEDURE model.author_capability_meaning
  @capability_id nvarchar(400),
  @intent        nvarchar(max),
  @outcome       nvarchar(max)

-- E:sql/migrations/declare-json-authoring-surface.sql:81-83  (NOTE: not in authoring-procedures.sql)
CREATE OR ALTER PROCEDURE model.declare_capability_document
  @document     nvarchar(max),
  @on_unchanged nvarchar(20) = N'SKIP'
```

```sql
-- Shell only when the capability does not exist (REPLACE deletes and re-creates rows).
IF NOT EXISTS (
  SELECT 1 FROM model.capability c
  JOIN model.identity_namespace n ON n.namespace_pk=c.namespace_pk AND n.namespace_id=N'sidefx:capabilities'
  JOIN model.estate_capability ec ON ec.capability_pk=c.capability_pk
    AND ec.estate_model_pk=@estate_model_pk
  WHERE c.capability_id=@capability_id)
  EXEC model.scaffold_capability @capability_id=@capability_id, @on_exists=N'ERROR';

-- Meaning: rewrites $.semantics.authority, nulls $.semantics.cli and $.semantics.scenario_members,
-- moves the capability_version pair, re-owns observable conditions, retires scaffold feature profiles.
EXEC model.author_capability_meaning
  @capability_id = N'@capability_id',
  @intent        = N'@intent',
  @outcome       = N'@outcome';
```

Meaning write mechanics: envelope read `:1738-1739`; `JSON_MODIFY` of
`$.semantics.authority.name/userStory/experience` `:1740-1742`, cli and scenario_members nulled
`:1743-1744`; bytes + definition + membership `:1746-1751`; capability pair moved with the FK
dropped/restored `:1755-1760`; observable condition re-owner `:1762-1764`; scaffold feature
profiles retired `:1767-1770`.

The one-document compound path (`declare_capability_document`) orders every sub-writer and gates on
the document digest: shell `:128-137`, contracts `:139-154`, scenarios/operations/port bindings
`:156-174`, meaning `:176-185`, cli `:187-214`, ledger `:216-223`.

**Guards/gates.**
- Admission: none today; PROPOSED `capability-authoring` (pipeline Â§B.2 kind 1) requiring an unowned
  capability id, â‰¥1 scenario, every operation bound by a port binding, and no secret-shaped material.
- Procedure gates: `CURRENT_MODEL_NOT_FOUND` `:57`; scaffold `CAPABILITY_ALREADY_EXISTS` /
  `ON_EXISTS_INVALID` `:63-66`; meaning `CAPABILITY_NOT_FOUND` `:1735`.
- Preflight: `declare_capability_document` replay returns `UNCHANGED` and writes nothing
  (`:120-126`) â€” this is the precedent preflight assertion; then the uncommitted invoke.
- Receipt: `CAPABILITY_DOCUMENT` ledger definition `:216-223` (content-addressed, current-selection).

**Classification:** EXISTING PROCEDURE (validated). Rationale: scaffold, meaning and document
writers are live; only the admission kind is missing.

---

## 3. Scenario + Input/Event/Outcome

**Candidate contract:** `scenario-authoring-change.v1` â€” PROPOSED general kind; the admitted
`scenario-registration-change.v1` exists but is pinned to `say-hello-world` and its two contracts
(`E:sql/migrations/declare-change-family-admission.sql:87`; audit Â§A.3).

**Writers (EXISTING PROCEDURE (validated)):**

```sql
-- E:sql/schema/declare-scenario.sql:68-69
CREATE OR ALTER PROCEDURE model.declare_scenario
 @capability_id nvarchar(400),@scenario nvarchar(max),@operations nvarchar(max),@port_bindings nvarchar(max)

-- E:sql/schema/install-scenario-change.sql:4
CREATE OR ALTER PROCEDURE model.install_scenario_change @document nvarchar(max)
```

```sql
-- Direct declaration (faces + operations + port bindings).
EXEC model.declare_scenario
  @capability_id = N'@capability_id',
  @scenario = N'{"scenarioId":"@scenario_id","name":"@name",
    "inputId":"@input_id","inputContract":"@input_contract.v1",
    "eventId":"@event_id","eventAuthority":"@event_authority",
    "outcomeId":"@outcome_id","outcomeContract":"@outcome_contract.v1",
    "given":"@given","when":"@when","then":"@then",
    "terminal":true,"root":true,"variants":["@variant_id"]}',
  @operations = N'[{"operationId":"@scenario_id.0","kind":"invoke-port","portId":"@port_id"}]',
  @port_bindings = N'[{"portId":"@port_id","platformCapabilityId":"sda-authority-transformation-port.v1",
    "configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json",
                     "transformationId":"@transformation_id"}}]';

-- Admitted path (installs under one declared change, writes a receipt):
-- @document = { "contractId":"scenario-registration-change.v1", "capabilityId":"say-hello-world",
--               "scenario": <@scenario above>, "operations": [...], "fixtures": [...] }
EXEC model.install_scenario_change @document = @document;
```

Procedure write set: faces required `:87-88`; contract versions resolved from the selected
estate `:89-98`; port definitions/versions `:104-126`; execution authority + operations +
`operation_port_invocation` `:127-155`; scenario definition and `scenario_version` `:169-184`;
SCENARIO_INPUT/EVENT/OUTCOME + `scenario_outcome_contract` `:185-209`; outcome variants upsert
`:217-237`; `capability_scenario` rebind and `capability_root_scenario` `:238-249`.
`install_scenario_change` calls `declare_scenario` `:37`, writes fixtures `:46-63`, writes the
`<scenarioId>.change.v1` AUTHORITY receipt `:64-65`.

**Guards/gates.**
- Admission: `scenario-registration` ADMITTED (pinned); generalization is PROPOSED
  `scenario-authoring`. Revision of existing bytes throws
  `SCENARIO_CHANGE_REVISION_NOT_ADMITTED` (`install-scenario-change.sql:22-28`).
- Procedure gates: `SCENARIO_FACES_REQUIRED` `:87-88`; `SCENARIO_CONTRACT_NOT_DECLARED` `:98`;
  `SCENARIO_OPERATION_BINDING_NOT_DECLARED` `:146-148`; variant form/id/classification `:223-228`.
- Preflight: declared-change modes `prepare`/`dry-run`/`preflight`/`install`/`verify`
  (`SDA:.../candidate-admit-pipeline.md` Â§A.2); the kind's verification recipe is
  `capability-fixtures`.
- Transaction gate: installer requires `@@TRANCOUNT=1`, `XACT_STATE()=1`, serializable
  (`install-scenario-change.sql:10-12`).
- Receipt: `<scenarioId>.change.v1` AUTHORITY definition `:64-65` (replay is byte-comparable).

**Classification:** EXISTING PROCEDURE (validated); admission generalization PROPOSED.

---

## 4. Contracts / schemas

**Candidate contract:** `contract-change.v1` â€” PROPOSED (pipeline Â§B.2 kind 2; no unit authors a contract today).

**Writers (EXISTING PROCEDURE (validated)):**

```sql
-- E:sql/schema/declare-scenario.sql:37-38
CREATE OR ALTER PROCEDURE model.declare_contract
 @id nvarchar(400),@schema nvarchar(max)

-- E:sql/schema/authoring-procedures.sql:1314-1319
CREATE OR ALTER PROCEDURE model.configure_contract
  @capability_id        nvarchar(120),
  @face                 nvarchar(20) = N'OUTCOME',
  @add_properties_json  nvarchar(max) = NULL,
  @remove_properties_json nvarchar(max) = NULL,
  @required             bit = 1
```

```sql
-- New/updated contract + JSON Schema (idempotent by schema digest).
EXEC model.declare_contract
  @id = N'@contract_id.v1',
  @schema = N'{ "$schema":"https://json-schema.org/draft/2020-12/schema",
                "$id":"https://schemas.agentic-harness.local/contracts/@contract_id.v1.schema.json",
                "type":"object","additionalProperties":false,
                "required":["contractId","payload"],
                "properties":{ "contractId":{"const":"@contract_id.v1"},
                               "payload":{"type":"object","additionalProperties":false} } }';

-- Revise a capability face in place (adds/removes payload properties and re-points the face).
EXEC model.configure_contract
  @capability_id = N'@capability_id',
  @face = N'OUTCOME',                       -- or INPUT
  @add_properties_json = N'{"@field":{"type":"string"}}',
  @remove_properties_json = NULL,
  @required = 1;
```

`declare_contract` mechanics: schema bytes/content object `:44-47`; `schema_object` `:48-53`;
`put_semantic_definition 'CONTRACT'` `:54-56`; `model.contract` `:57-62`; `contract_version` with
`schema_reference_state='RESOLVED'` `:63-65`. `configure_contract` mechanics: resolve face/contract
`:1333-1349`; schema add/remove `:1357-1386`; new schema object `:1388-1397`; re-mint contract
definition/version `:1399-1418`; re-point `scenario_outcome_contract` / `scenario_input`
`:1420-1423`.

Closed-enum schema revision with multi-face re-link is DERIVED DML (no procedure) from
`E:sql/migrations/install-finance15-equity-fallback.sql:105-143`:
new schema bytes/content/schema_object `:111-121`; contract envelope/definition/version `:125-137`;
then `UPDATE model.scenario_input ... :138`, `scenario_outcome_contract ... :139`,
`port_contract ... :140`, `product_definition ... :141`, `estate_scenario_face_resolution ... :142`.
That five-table re-link is the riskiest part of a contract revision.

**Guards/gates.**
- Admission: none; PROPOSED `contract-change` (schema compiles; `$id` consistent; no two schemas for
  one contract in one request â€” pipeline Â§B.2 kind 2).
- Procedure gates: `CONTRACT_SCHEMA_INVALID` (`declare-scenario.sql:43`);
  `FACE_INVALID`, `ADD/REMOVE_PROPERTIES_JSON_INVALID`, `NO_CHANGE_REQUESTED`,
  `CAPABILITY_NOT_FOUND`, `CONTRACT_FACE_NOT_FOUND` (`authoring-procedures.sql:1325-1345`).
- Preflight: declared-change verification recipe `capability-invocation` with a fixture for the
  changed face (pipeline Â§B.2).
- Receipt: none today; proposed altitude receipt in the candidate bundle.

**Classification:** EXISTING PROCEDURE (validated) for declare/configure; DERIVED DML for closed-set
enum revision with all-face re-link; admission kind PROPOSED.

---

## 5. Semantic authority envelope (`$.semantics`)

**Candidate contract:** `semantic-definition-change.v1` â€” PROPOSED (pipeline Â§B.2; no model contract
produces an envelope today â€” `altitude-model-map.md` row 5).

**Writers:** `model.put_semantic_definition` â€” **EXISTING PROCEDURE (validated)**; capability
envelope member re-mint â€” **DERIVED DML** (pattern above Â§0.4, from
`E:sql/migrations/declare-two-child-routing-proof.sql:82-117` and
`E:sql/migrations/emit-declared-routing.sql:166-202`).

```sql
-- E:sql/schema/declare-scenario.sql:2-4
CREATE OR ALTER PROCEDURE model.put_semantic_definition
 @kind varchar(64),@namespace nvarchar(400),@id nvarchar(400),@semantics nvarchar(max),
 @object bigint OUTPUT,@definition bigint OUTPUT,@digest binary(32) OUTPUT
```

```sql
-- Generic envelope write for a new/updated object (kind, namespace, declared id, semantics body).
EXEC model.put_semantic_definition
  @kind = '@KIND',                 -- CAPABILITY | SCENARIO | TRANSFORMATION | PORT | CONTRACT | FEATURE | FIXTURE | ...
  @namespace = N'@namespace_id',
  @id = N'@declared_id',
  @semantics = N'@semantics_json',
  @object = @object OUTPUT, @definition = @definition OUTPUT, @digest = @digest OUTPUT;

-- Existing capability member (routing, cli, authority, ...): see Â§0.4 placeholder block.
-- For routing specifically, the declared row form is:
-- [{"transitionId":"@tid","fromScenario":"@from","variant":"@variant","toScenario":"@to",
--   "topologyKind":"selection"}]
-- appended at $.semantics.routing and expanded by analysis.capability_declared_transitions
-- (E:sql/migrations/emit-declared-routing.sql:80-147).
```

`put_semantic_definition` writes: namespace `:10-14`; semantic object `:15-19`; envelope text
`:20-22`; content object `:24-25`; definition `:26-31`; estate membership `:32-34`.
The re-mint block additionally mints `capability_version`, copies `capability_scenario` and
`capability_root_scenario`, and updates `estate_capability` (see Â§0.4).

**Guards/gates.**
- Admission: none; PROPOSED (process-supplied, no model placement exists at this altitude).
- Procedure gate: `ISJSON(@semantics)<>1 THROW 'SEMANTIC_DEFINITION_INVALID'`
  (`declare-scenario.sql:9`); content-addressed uniqueness; current-definition selection.
- Preflight: `analysis.v_selected_semantic_definition` must show the new definition selected and
  byte-identical replay must add nothing.
- Receipt: the definition row itself plus `estate_definition` is the audit record; no separate
  receipt today.
- Constraint: procedures deliberately never call `source.validate_model` / `publish_model`
  (`authoring-procedures.sql:17-18`).

**Classification:** EXISTING PROCEDURE (validated) for the envelope body; DERIVED DML for the
capability-member re-mint and version re-pin; model contract PROPOSED.

---

## 6. Transformation AST

**Candidate contract:** `transformation-change.v1` â€” PROPOSED (pipeline Â§B.2 kind 4; the family doc
excludes mechanic registration, audit Â§B.1).

**Writers (EXISTING PROCEDURE (validated) unless noted):**

```sql
-- E:sql/schema/authoring-procedures.sql:1046-1047
CREATE OR ALTER PROCEDURE model.normalize_transformation_expression
  @transformation_version_pk bigint

-- E:sql/schema/authoring-procedures.sql:1121-1127
CREATE OR ALTER PROCEDURE model.add_mechanic
  @capability_id nvarchar(120),
  @mechanic_id   nvarchar(400),
  @mode          nvarchar(20) = N'REUSE',
  @arguments_json nvarchar(max) = NULL,
  @output_field  nvarchar(400),
  @position      int = NULL

-- E:sql/schema/authoring-procedures.sql:505-507 and :1224-1226
CREATE OR ALTER PROCEDURE model.configure_mechanic @capability_id nvarchar(120), @greeting_template nvarchar(200)
CREATE OR ALTER PROCEDURE model.remove_mechanic    @capability_id nvarchar(120), @output_field nvarchar(400)
```

```sql
-- Whole-AST path: put the transformation envelope, mint its version, rebuild the expression tree.
-- DERIVED DML (E:sql/migrations/declare-two-child-routing-proof.sql:140-157;
--             E:sql/migrations/declare-provider-binding-change-install.sql:262-275).
DECLARE @semantics nvarchar(max) = N'{"id":"@transformation_id","expression":@expression_ast}';
EXEC model.put_semantic_definition 'TRANSFORMATION', N'sidefx:capability:@capability_id',
  N'@transformation_id', @semantics, @object OUTPUT, @definition OUTPUT, @digest OUTPUT;

DECLARE @transformation bigint =
  (SELECT transformation_pk FROM model.transformation WHERE semantic_object_pk=@object);
IF @transformation IS NULL
BEGIN
  INSERT model.transformation (namespace_pk, transformation_id, semantic_object_pk, object_kind)
    SELECT namespace_pk, N'@transformation_id', @object, 'TRANSFORMATION'
    FROM model.semantic_object WHERE semantic_object_pk=@object;
  SET @transformation = SCOPE_IDENTITY();
END
DECLARE @version bigint =
  (SELECT transformation_version_pk FROM model.transformation_version
   WHERE semantic_object_definition_pk=@definition);
IF @version IS NULL
BEGIN
  INSERT model.transformation_version
    (transformation_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest,
     expression_profile, object_kind, _owner_definition_pk, _canonical_pointer)
    VALUES (@transformation, @object, @definition, @digest, 'json-expression-tree.v1',
            'TRANSFORMATION', @definition, N'');
  SET @version = SCOPE_IDENTITY();
  EXEC model.normalize_transformation_expression @transformation_version_pk = @version;
END

-- Attachment path (registered mechanic): declares/reuses the mechanic and rebuilds the tree.
EXEC model.add_mechanic
  @capability_id = N'@capability_id',
  @mechanic_id = N'@mechanic_id',
  @mode = N'REUSE',                 -- or AUTHOR with @arguments_json
  @arguments_json = N'@arguments_json',
  @output_field = N'@output_field',
  @position = @position;
```

`normalize_transformation_expression` deletes and rebuilds
`transformation_root`/`_expression_node`/`_expression_child` from
`$.semantics.expression` `:1059-1109`. `add_mechanic` writes the composed expression through
`put_semantic_definition` + `transformation_version` `:1193-1211`, then normalizes `:1211`.

**Guards/gates.**
- Admission: none; PROPOSED `transformation-change` (valid expression tree, input paths exist in the
  owning scenario input contract, output carries the outcome contractId â€” pipeline Â§B.2 kind 4).
- Procedure gates: `TRANSFORMATION_VERSION_NOT_FOUND` (`authoring-procedures.sql:1053`);
  `MECHANIC_NOT_FOUND` `:1150`/`:1182`; `MECHANIC_OPERATION_UNRESOLVED` `:1175`;
  `EXPRESSION_COMPOSE_FAILED` `:1190`; `MECHANIC_ATTACHMENT_NOT_FOUND` `:1244`.
- Preflight: `capability-invocation` with `preflight.input`/`preflight.expected`; graph compilation
  rehearses the expression tree (pipeline Â§D.1).
- Receipt: none today; candidate receipt PROPOSED.

**Classification:** EXISTING PROCEDURE (validated) for normalize/add/configure/remove; DERIVED DML
for the transformation row + version writes around `put_semantic_definition`.

---

## 7. Execution authorities / operations / ports

**Candidate contract:** `execution-authority-change.v1` â€” PROPOSED (pipeline Â§B.2 kind 5).

**Writers (EXISTING PROCEDURE (validated)):**

```sql
-- E:sql/schema/declare-scenario.sql:68-69 (operations + port bindings sections)
CREATE OR ALTER PROCEDURE model.declare_scenario
 @capability_id nvarchar(400),@scenario nvarchar(max),@operations nvarchar(max),@port_bindings nvarchar(max)

-- E:sql/schema/authoring-procedures.sql:1581-1589
CREATE OR ALTER PROCEDURE model.scaffold_composed_capability
  @capability_id nvarchar(400), @input_contract nvarchar(400), @input_schema nvarchar(max),
  @outcome_contract nvarchar(400), @outcome_schema nvarchar(max), @targets nvarchar(max),
  @description nvarchar(max) = N'', @on_exists nvarchar(20) = N'REPLACE'

-- E:sql/schema/authoring-procedures.sql:958-963
CREATE OR ALTER PROCEDURE model.bind_provider
  @capability_id nvarchar(120), @mechanic_id nvarchar(400), @provider_id nvarchar(400),
  @platform_capability_id nvarchar(400) = NULL, @configuration_json nvarchar(max) = NULL
```

```sql
-- Operation/port binding is written by declare_scenario: @operations entries name a port or a
-- scenario, @port_bindings carries platformCapabilityId + configuration. See altitude 3 call.
-- Composition: one invoke-scenario per target, authority re-minted, event re-pointed.
EXEC model.scaffold_composed_capability
  @capability_id = N'@capability_id',
  @input_contract = N'@input_contract.v1', @input_schema = N'@input_schema_json',
  @outcome_contract = N'@outcome_contract.v1', @outcome_schema = N'@outcome_schema_json',
  @targets = N'["@target_capability_1","@target_capability_2"]',
  @description = N'@description';
```

Composition mechanics: `invoke-scenario` operations + `operation_scenario_invocation` `:1636-1668`;
scenario event re-pointed `:1668`. Port/provider linkage: `bind_provider` inserts
`provider_capability_implementation` `:1004-1006`, re-mints the port envelope `:1008-1029`, and
re-points `operation_port_invocation` `:1030-1032`.

**Provider-slot requirement rows** have no procedure; DERIVED DML from
`E:sql/migrations/declare-equity-provider-slot-requirements.sql:69-121` (blueprint `:69-77`,
`blueprint_node` `:81`, `provider_slot` `:85`, `slot_port_requirement` `:88`,
`provider_slot_operation` `:91`, `slot_profile_requirement` `:96`, `provider_binding_scope` `:100`,
`provider_port_implementation` `:106`, `provider_binding` `:114`, `binding_port_implementation`
`:121`), also inside the provider installer `E:sql/migrations/declare-provider-binding-change-install.sql:422-470`.

**Guards/gates.**
- Admission: none (provider-binding only appends to an existing authority); PROPOSED
  `execution-authority-change` (every operation resolves to a declared port or selected scenario;
  effect ports carry a declared `platformCapabilityId` â€” pipeline Â§B.2 kind 5).
- Procedure gates: `SCENARIO_OPERATION_BINDING_NOT_DECLARED` (`declare-scenario.sql:146-148`);
  `MECHANIC_NOT_FOUND`, `PROVIDER_NOT_FOUND`, `PLATFORM_CAPABILITY_REQUIRED/NOT_FOUND`
  (`authoring-procedures.sql:980,991,995,1002`).
- Preflight: graph compilation must succeed in preflight; provider-binding route validation requires
  `CAPABILITY_ROOT_AUTHORITY_ABSENT` clear (`declare-provider-binding-change-install.sql:121`).
- Receipt: provider installer returns `provider_change_installed|already_installed` `:139,484`;
  no receipt for plain authority writes today.

**Classification:** EXISTING PROCEDURE (validated) for scenario/composition/provider-bind; DERIVED
DML for blueprint/provider-slot rows; admission kind PROPOSED.

---

## 8. Providers / bindings / overlays

**Candidate contract:** `provider-binding-change.v1` â€” EXISTS and is the only fully admitted
non-scenario kind (`E:sql/migrations/declare-change-family-admission.sql:87,98`;
document shape `E:sql/migrations/declare-provider-binding-change-install.sql:51-76`).

**Writers (EXISTING PROCEDURE (validated)):**

```sql
-- E:sql/schema/authoring-procedures.sql:812-818 / :893-897 / :958-963
CREATE OR ALTER PROCEDURE model.add_provider
  @provider_id nvarchar(400), @name nvarchar(400) = NULL,
  @capabilities_json nvarchar(max) = NULL, @operations_json nvarchar(max) = NULL,
  @configuration_json nvarchar(max) = NULL, @on_exists nvarchar(20) = N'REPLACE'
CREATE OR ALTER PROCEDURE model.configure_provider
  @provider_id nvarchar(400), @name nvarchar(400) = NULL,
  @operations_json nvarchar(max) = NULL, @configuration_json nvarchar(max) = NULL
CREATE OR ALTER PROCEDURE model.bind_provider
  @capability_id nvarchar(120), @mechanic_id nvarchar(400), @provider_id nvarchar(400),
  @platform_capability_id nvarchar(400) = NULL, @configuration_json nvarchar(max) = NULL

-- E:sql/migrations/declare-provider-binding-change-install.sql:40-41
CREATE OR ALTER PROCEDURE model.install_provider_binding_change
 @document nvarchar(max)
```

```sql
-- Declared install of one route (request builder, credential binding, exchange, observation,
-- normalization/selection) + endpoint authority + provider slots. One document, one call.
EXEC model.install_provider_binding_change @document = N'{
  "contractId":"provider-binding-change.v1",
  "providerId":"@provider_id","capabilityId":"@capability_id",
  "outcomeContractId":"@outcome_contract.v1","bindingId":"@binding_id",
  "route":{"routeId":"@route_id","resolvedDisposition":"@RESOLVED_DISPOSITION"},
  "endpoint":{"host":"@host","method":"GET","pathPrefix":"@path?",
              "requestTemplate":"https://@host/@path?q={query}",
              "safeHeaders":{...},"allowedResponseHeaders":[...],
              "timeoutMilliseconds":15000,"maxResponseBytes":262144},
  "credential":{"referenceName":"@VAULT_REFERENCE","injectionRuleId":"@rule.v1",
                "headerName":"@Header-Name","source":"vault","storeLocator":"@locator",
                "lifetimeMilliseconds":15000},
  "effectScope":"ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
  "nativeShape":"body.0",
  "mapping":{"@canonicalField":"body.0.@nativeField", "...":"request:payload.@field"},
  "observedSample":{...},
  "preflight":{"input":{"contractId":"@input_contract.v1","payload":{...}}},
  "verify":{"capabilityId":"@capability_id","input":{...}}
}';
```

Installer write set (when not `already_installed`): provider upsert `model.add_provider` `:107`;
route transformations + normalize `:262-275`; route ports `:314-329`; authority version + operations +
`operation_port_invocation` `:350-380`; scenario event authority re-point `:382-383`; provider-slot
blueprint and bindings `:422-481`; result `provider_change_installed` `:484`.
The full admitted round-trip is proven by `E:sql/migrations/install-finance15-equity-fallback.sql:146`
(call) and its `COMMIT` at `:210`.

**Overlay bindings** (`$.semantics.configuration.overlayBindings`, `configuration.providers` on the
host invocation port) have no procedure: DERIVED DML from
`E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:119-187`:
`put_semantic_definition 'PORT', @namespace, @port, @semantics` `:175-176`; `model.port` lookup
`:177`; `port_version` insert `:180-185`; `UPDATE model.operation_port_invocation SET
port_version_pk=@version WHERE port_version_pk=@prevver` `:186`. The `overlayBindings` array entries
carry `{mechanicId,providerProfileId,providerProfileDigest,implementationRef}` and
`configuration.providers` entries carry `{providerProfileId,module,export,factory}`.

**Guards/gates.**
- Admission: `provider-binding` ADMITTED â€” observation read `admit-provider-binding-change`,
  result contract `change-admitted.v1`; HELD writes nothing (`candidate-admit-pipeline.md` Â§A.3/A.4).
  `HELD` findings names: `CANONICAL_MAPPING_ABSENT`, `NATIVE_PATH_NOT_OBSERVED`,
  `NATIVE_TYPE_MISMATCH`, `SECRET_MATERIAL_REJECTED`, `OUTCOME_CONTRACT_SCHEMA_UNRESOLVED`
  (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29`).
- Procedure gates: `PROVIDER_CHANGE_DOCUMENT_INVALID/FIELDS_REQUIRED`,
  `PROVIDER_CHANGE_VAULT_LOCATOR_REQUIRED`, `CAPABILITY_ROOT_AUTHORITY_ABSENT`,
  `PROVIDER_CHANGE_MAPPING_PATH_UNRESOLVED`, `PROVIDER_CHANGE_MAPPING_EMPTY`,
  `PROVIDER_CHANGE_TRANSFORMATION_INVALID`, `PROVIDER_CHANGE_OPERATIONS_INVALID`
  (`declare-provider-binding-change-install.sql:47-348`).
- Preflight: `provider add` six-stage lifecycle enforces create/preflight/verify order
  (`SDA:languages/typescript/src/kernel/install/provider-add.mjs:23-52,246-298`); installer is
  idempotent (`already_installed` `:139-142`).
- Receipt: `provider-change-installed.v1` result contract; verification recipe
  `capability-invocation` (`route.resolvedDisposition`).
- Known blind spot: the secret check is a name denylist and misses `X-RapidAPI-Key`-shaped headers â€”
  do not treat it as sufficient (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:223-316`).

**Classification:** EXISTING PROCEDURE (validated) for route/provider bind; DERIVED DML for
overlay bindings; risk note on secret-shape gate.

---

## 9. Interface / CLI display

**Candidate contract:** `interface-change.v1` â€” PROPOSED; the cli member already rides
`capability-authoring-change.v1` (`declare_capability_document` Â§5).

**Writer:** `model.configure_interface` â€” **EXISTING PROCEDURE (validated)**.

```sql
-- E:sql/schema/authoring-procedures.sql:677-685
CREATE OR ALTER PROCEDURE model.configure_interface
  @capability_id   nvarchar(120),
  @input_type      nvarchar(40)  = NULL,
  @input_contract  nvarchar(160) = NULL,
  @input_path      nvarchar(400) = NULL,
  @display_select  nvarchar(400) = NULL,
  @display_as      nvarchar(40)  = NULL,
  @defaults_json   nvarchar(max) = NULL,
  @cli_json        nvarchar(max) = NULL
```

```sql
EXEC model.configure_interface
  @capability_id  = N'@capability_id',
  @input_type     = N'text',
  @input_contract = N'@input_contract.v1',
  @input_path     = N'payload.@field',
  @display_select = N'outcome.payload.@field',
  @display_as     = N'text',
  @defaults_json  = N'{...}',      -- optional
  @cli_json       = N'{ "display":{"select":"...","as":"..."},
                        "input":{"type":"text","contract":"...","path":"..."} }';
```

Mechanics: `ISJSON` validation `:693-694`; capability resolution `:696-702`; current envelope
`:704-708`; member-by-member `JSON_MODIFY '$.semantics.cli'` `:710-717`; new definition + membership
`:719-726`; **new `capability_version` + `capability_scenario` + `capability_root_scenario` +
`estate_capability` update** `:728-736`. The document surface predicates the resulting cli digest
before calling, because `configure_interface` inserts its definition unconditionally
(`E:sql/migrations/declare-json-authoring-surface.sql:187-214`; comment `:18-21`).

**Guards/gates.**
- Admission: none; PROPOSED `interface-change` (rides altitude 2's document; digest/uniqueness gate
  already exists in the JSON surface â€” map row 9).
- Procedure gates: `DEFAULTS_JSON_INVALID`, `CLI_JSON_INVALID`, `CAPABILITY_NOT_FOUND`
  (`authoring-procedures.sql:693-702`).
- Preflight: chosen fixture must render through `sda-json-cli.v1`
  (`E:sql/schema/assemble-execution-declarations.sql:49-51,148-161`); display is a delivery phase,
  not a provider exchange.
- Receipt: none; document ledger when declared via `declare_capability_document`.

**Classification:** EXISTING PROCEDURE (validated). Rationale: the writer is live and the JSON
surface already guards the unconditional-insert hazard.

---

## 10. Fixtures / proof

**Candidate contract:** `fixture-change.v1` â€” PROPOSED; payload shape is the existing
`consumer-capability-fixtures.v1` fixture object
(`E:sql/schema/authoring-procedures.sql:124-126`).

**Writers (EXISTING PROCEDURE (validated)):**

```sql
-- E:sql/schema/authoring-procedures.sql:749-754
CREATE OR ALTER PROCEDURE model.add_example
  @capability_id   nvarchar(120),
  @fixture_id      nvarchar(400),
  @input_json      nvarchar(max),
  @expected_json   nvarchar(max),
  @fixture_profile nvarchar(100) = N'consumer-capability-fixtures.v1'
```

```sql
EXEC model.add_example
  @capability_id = N'@capability_id',
  @fixture_id = N'@scenario_id.@fixture_name',
  @input_json = N'{"contractId":"@input_contract.v1","payload":{...}}',
  @expected_json = N'{"disposition":"terminated","terminalScenarioId":"@scenario_id",
    "scenarioSequence":["@scenario_id"],
    "outcomeAssertions":[{"conditionId":"@condition","path":"payload.@field",
                          "operator":"equals","value":"@expected"}]}',
  @fixture_profile = N'consumer-capability-fixtures.v1';

-- Admitted path: fixtures ride the scenario-registration document (kind shape Â§3).
-- install-scenario_change writes one FIXTURE definition + model.fixture row per entry:
-- E:sql/schema/install-scenario-change.sql:46-63.
```

`add_example` mechanics: JSON validation `:759-760`; capability + owner digest `:762-772`;
envelope `:774-779`; namespace/object/definition `:781-790`; upsert `model.fixture` `:792-797`.
`install_scenario_change` fixtures own the **scenario** definition (not the capability), and refuse
an already-owned id (`SCENARIO_CHANGE_FIXTURE_ALREADY_OWNED` `:54-55`).

**Guards/gates.**
- Admission: only for the pinned `scenario-registration` kind; root-suite fixtures via `add_example`
  have no admission; PROPOSED `fixture-change`.
- Procedure gates: `FIXTURE_INPUT_JSON_REQUIRED`, `FIXTURE_EXPECTED_JSON_REQUIRED`,
  `CAPABILITY_NOT_FOUND` (`authoring-procedures.sql:759-770`); fixture-id ownership.
- Preflight: verification recipe `capability-fixtures` executes exactly one terminal scenario,
  scenario sequence and equality assertions (`SDA:.../candidate-admit-pipeline.md` Â§D.1).
- Receipt: fixture definitions are content-addressed and selected per owner; the scenario-registration
  AUTHORITY receipt covers the admitted path.

**Classification:** EXISTING PROCEDURE (validated). Rationale: both fixture writers are live; only
the dedicated admission kind is missing.

---

## 11. Lineage / publication

**Candidate contract:** `lineage-publication-change.v1` â€” PROPOSED (no writer, no contract anywhere;
`candidate-admit-pipeline.md` Â§D.2 publication gaps).

**Writer A â€” lineage â€” DERIVED DML.** No procedure writes lineage; authoring procedures explicitly
avoid `source.*` lineage (`E:sql/schema/authoring-procedures.sql:12-18`). Two real precedents:

```sql
-- Full declaration lineage (appearance -> observation -> declaration_observation -> lineage).
-- DERIVED DML from E:sql/migrations/scaffold-hello-world.sql:268-309 and :567-573.

-- 1. One appearance per retained source document (bytes already in source.content_object).
INSERT source.source_appearance
  (estate_snapshot_pk, content_object_pk, appearance_digest, source_path, source_class,
   container_locator, capsule_digest, entry_id)
VALUES (@snapshot_pk,
        (SELECT content_object_pk FROM source.content_object WHERE content_digest=@content_digest),
        HASHBYTES('SHA2_256', CONVERT(varbinary(max), CONVERT(varchar(max),
          (LOWER(CONVERT(varchar(64),@capsule,2)) + N':' + @source_path + N':'
           + LOWER(CONVERT(varchar(64),@content_digest,2))) COLLATE Latin1_General_100_BIN2_UTF8))),
        @source_path, N'PROVISIONED_CAPSULE', N'provisioning/@capability_id.sfxcap',
        @capsule, @entry_id);                                   -- :268-269 (pattern repeated)

-- 2. The declaration observation for the authoritative document.
INSERT source.source_observation
  (source_appearance_pk, locator, locator_digest, observation_kind, presence_state,
   observed_value_content_pk)
  SELECT TOP 1 a.source_appearance_pk, N'',
    HASHBYTES('SHA2_256', CONVERT(varbinary(max), CONVERT(varchar(max),
      (N'') COLLATE Latin1_General_100_BIN2_UTF8))),
    'DECLARATION', 'PRESENT', a.content_object_pk
  FROM source.source_appearance a
  WHERE a.capsule_digest=@capsule
    AND a.source_path=N'capabilities/@capability_id/capability.authority.json';  -- :304-306
DECLARE @obs bigint = SCOPE_IDENTITY();
INSERT source.declaration_observation
  (source_observation_pk, declared_kind, declared_id, namespace_text, observation_kind)
  VALUES (@obs, 'CAPABILITY', N'@capability_id', N'sidefx:capabilities', 'DECLARATION');  -- :308-309

-- 3. Every new definition traces to the observation.
INSERT source.source_lineage
  (semantic_object_definition_pk, member_kind, canonical_pointer, source_observation_pk,
   mapping_rule_pk, contribution_role)
  SELECT d.semantic_object_definition_pk, 'member', N'', @obs, @mapping_rule_pk, 'DECLARATION'
  FROM @defs x
  JOIN model.semantic_object_definition d
    ON d.definition_digest=x.dgst AND d.object_kind=x.kind
  WHERE NOT EXISTS (SELECT 1 FROM source.source_lineage l
                    WHERE l.semantic_object_definition_pk=d.semantic_object_definition_pk
                      AND l.source_observation_pk=@obs);      -- :567-570

-- Repair path when a re-minted capability definition lost its lineage: copy it forward.
-- DERIVED DML from E:sql/migrations/fix-equity-meaning-lineage.sql:42-46.
INSERT source.source_lineage
  (semantic_object_definition_pk, member_kind, canonical_pointer, source_observation_pk,
   mapping_rule_pk, contribution_role)
  SELECT @new_sod, l.member_kind, l.canonical_pointer, l.source_observation_pk,
         l.mapping_rule_pk, l.contribution_role
  FROM source.source_lineage l
  WHERE l.semantic_object_definition_pk=@src_sod
    AND NOT EXISTS (SELECT 1 FROM source.source_lineage x
                    WHERE x.semantic_object_definition_pk=@new_sod
                      AND x.member_kind=l.member_kind
                      AND x.source_observation_pk=l.source_observation_pk);
```

**Writer B â€” publication â€” DERIVED DML for retained projected bodies; PROPOSED for media publication.**

```sql
-- Generation row + content-addressed body rows for one projection set.
-- DERIVED DML from
-- E:sql/migrations/publish-projected-bodies-resolve-equity-market-price-evidence.sql:45-46 (generation)
-- and :60-65 (first body: content_object + source_appearance).
INSERT source.estate_snapshot (snapshot_digest, estate_manifest_digest, source_head, captured_at)
  VALUES (@generation_digest, @manifest_digest,
          N'projected-bodies/@capability_id/@manifest_digest_hex', NULL);

IF NOT EXISTS (SELECT 1 FROM source.content_object WHERE content_digest=@content_digest)
  INSERT source.content_object (content_digest, content_bytes, byte_length)
    VALUES (@content_digest, @bytes, DATALENGTH(@bytes));

IF NOT EXISTS (SELECT 1 FROM source.source_appearance
               WHERE estate_snapshot_pk=@snapshot_pk AND source_path=@source_path)
  INSERT source.source_appearance
    (estate_snapshot_pk, content_object_pk, appearance_digest, source_path, source_class,
     container_locator, capsule_digest, referenced_authority_digest, entry_id)
  VALUES (@snapshot_pk,
          (SELECT content_object_pk FROM source.content_object WHERE content_digest=@content_digest),
          @appearance_digest, @source_path, N'PROJECTED_BODY',
          N'{"capabilityId":"@capability_id","generation":"sha256:@generation_digest_hex",
             "projectionTarget":"@target","relativePath":"@relative_path"}',
          NULL, NULL, N'@relative_path');
```

**Media publication** (the retained `media-catalog/.../website-visual-publication` asset consumed by
`read-retained-publication`) has **no writer in either repo**: the reader selects
`media.asset`/`media.asset_revision`/`media.blob` (`E:sql/migrations/declare-read-retained-publication.sql:50-56`),
the migration only `GRANT SELECT` `:132-134`, and the generator (`scripts/publish-projected-bodies.mjs`,
the `media.*` publisher) was deleted (`publish-projected-bodies-...sql:3-5`). Publication writer is
therefore **PROPOSED (no precedent)**.

**Guards/gates.**
- Admission: none; PROPOSED. No publication kind exists; `source.validate_model` /
  `source.publish_model` are not invoked by authoring (`authoring-procedures.sql:17-18`) and their
  bodies are not in either repo; documented gates are `G_LINEAGE_MEMBER`,
  `G_CAPABILITY_CANONICAL_FEATURE`, `G_FEATURE_SCENARIO_OWNER`, `G_FEATURE_VERSION_OWNER`,
  `G_FEATURE_VERSION_PIN`, `G_ROOT_IN_FEATURE`, `G_FEATURE_BYTES_BOUND`, `G_FEATURE_TAG_OWNER`,
  `G_SCENARIO_AUTHORED` (`candidate-admit-pipeline.md` Â§D.2).
- Preflight: read path fails closed with `CAPABILITY_SOURCE_AUTHORITY_UNRESOLVED` when a selected
  definition has no lineage (`fix-equity-meaning-lineage.sql:5-6`) â€” that is the practical gate.
  `CIRCUIT_PUBLICATION_UNAVAILABLE` when no publication is retained
  (`declare-read-retained-publication.sql:56`).
- Receipt: none; no candidate receipt exists for lineage/publication.

**Classification:** DERIVED DML for lineage and for projected-body publication; PROPOSED (no
precedent) for media publication and for any publication gate. Rationale: every authoring procedure
avoids `source.*`; lineage completeness is enforced only by read-path failure.

---

## 12. Procedures that exist vs procedures that must be declared

**Already installed (call these):**

| Procedure | Defined at | Used by altitude |
| --- | --- | --- |
| `model.put_semantic_definition` | `E:sql/schema/declare-scenario.sql:2` | 5 (and inside 1,3,4,6,8,10,11) |
| `model.declare_contract` | `declare-scenario.sql:37` | 4 |
| `model.declare_scenario` | `declare-scenario.sql:68` | 3,7 |
| `model.declare_capability_feature` | `declare-scenario.sql:253` | 1 |
| `model.install_scenario_change` | `E:sql/schema/install-scenario-change.sql:4` | 3,10 (admitted kind) |
| `model.scaffold_capability` | `authoring-procedures.sql:33` | 2 (shell) |
| `model.configure_mechanic` | `authoring-procedures.sql:505` | 6 |
| `model.inspect_capability` | `authoring-procedures.sql:593` | read-only verifier |
| `model.configure_interface` | `authoring-procedures.sql:677` | 9 |
| `model.add_example` | `authoring-procedures.sql:749` | 10 |
| `model.add_provider` / `configure_provider` | `authoring-procedures.sql:812,893` | 8 |
| `model.bind_provider` | `authoring-procedures.sql:958` | 7,8 |
| `model.normalize_transformation_expression` | `authoring-procedures.sql:1046` | 6 |
| `model.add_mechanic` / `remove_mechanic` | `authoring-procedures.sql:1121,1224` | 6 |
| `model.configure_contract` | `authoring-procedures.sql:1314` | 4 |
| `model.scaffold_estate_provider_capability` | `authoring-procedures.sql:1438` | 7,8 |
| `model.scaffold_composed_capability` | `authoring-procedures.sql:1581` | 7 |
| `model.author_capability_meaning` | `authoring-procedures.sql:1722` | 2 |
| `model.declare_capability_document` | `E:sql/migrations/declare-json-authoring-surface.sql:81` | 2,4,9,10 (compound) |
| `model.install_provider_binding_change` | `E:sql/migrations/declare-provider-binding-change-install.sql:40` | 8 (admitted kind) |
| `model.scaffold_capability_backed_capability` | `E:sql/migrations/scaffold-capability-backed-provider.sql:24` | 7 |

**Must be declared (no procedure; derived DML above, or nothing):**

| Missing writer | Altitude | Nearest precedent | Nature |
| --- | --- | --- | --- |
| Capability envelope member re-mint (routing/cli/authority on an existing `capability_version` pair) | 5 (and 4's face re-point family) | `declare-two-child-routing-proof.sql:82-117`; `emit-declared-routing.sql:166-202` | wrapper procedure: `model.put_capability_member` (PROPOSED) |
| Closed-set contract schema revision with all-face re-link | 4 | `install-finance15-equity-fallback.sql:105-143` | wrapper procedure or extend `configure_contract` (PROPOSED) |
| Blueprint / provider-slot requirement rows | 7,8 | `declare-equity-provider-slot-requirements.sql:69-121`; `declare-provider-binding-change-install.sql:422-470` | `model.declare_provider_slots` (PROPOSED) |
| Overlay bindings on a host port | 8 | `bind-credential-vault-mechanic-and-realization.sql:119-187` | `model.bind_overlay` (PROPOSED) |
| Lineage writes (`source_appearance`/`source_observation`/`declaration_observation`/`source_lineage`) | 11 | `scaffold-hello-world.sql:268-309,567-573`; `fix-equity-meaning-lineage.sql:42-46` | `model.record_lineage` (PROPOSED) |
| Publication (`source.estate_snapshot` + `PROJECTED_BODY` appearance; `media.*`) | 11 | `publish-projected-bodies-...sql:45-46,60-65` (bodies) | `model.publish_generation` (PROPOSED); media publisher missing entirely |
| Candidate receipt / decision writer | all | `install-scenario-change.sql:64-65` receipt; `candidate-admit-pipeline.md` Â§C.2 | `model.register_capability_candidate` (PROPOSED) |
| Admission kinds for altitudes 1-7, 9-11 | all | two admitted kinds in `declare-change-family-admission.sql:87` | `changeKinds`/`changeAdmissions` rows (PROPOSED) |

---

## 13. The three riskiest writes (raw DML without a procedure)

1. **Capability envelope re-mint and version re-pin** (`Â§0.4`, altitudes 4-6, 9).
   Hand-written `JSON_MODIFY` of the selected definition, a new `capability_version`, copies of
   `capability_scenario`/`capability_root_scenario`, and an `estate_capability` update. A drift
   between the definition and the version pair breaks the read path
   (`CAPABILITY_SOURCE_AUTHORITY_UNRESOLVED`, `fix-equity-meaning-lineage.sql:5-6`) and the FK drop
   pattern (`author_capability_meaning` `:1755-1760`) is easy to leave unrestored.
   Precedent: `declare-two-child-routing-proof.sql:82-117`; `emit-declared-routing.sql:166-202`.
2. **Lineage and publication writes into `source.*`** (altitude 11). No procedure exists; the tables
   are guard-bearing in a real estate (the workshop drops the guards first,
   `scaffold-hello-world.sql:149-152`), the scaffold's own cleanup deletes lineage
   (`:255-262`), and completeness is enforced only by read failure. Publication additionally has no
   writer for the `media.*` retained catalogue at all.
   Precedent: `scaffold-hello-world.sql:268-309,567-573`; `publish-projected-bodies-...sql:45-46,60-65`.
3. **Provider-slot blueprint fan-out** (altitudes 7-8: `blueprint_version`, `blueprint_node`,
   `provider_slot`, `slot_port_requirement`, `provider_slot_operation`, `slot_profile_requirement`,
   `provider_binding_scope`, `provider_port_implementation`, `provider_binding`,
   `binding_port_implementation`) plus the overlay `port_version` re-point. Ten-plus tables in one
   write with no procedure outside the admitted installer; the installer's blueprint path still
   carries equity-shaped assertions (`EQUITY_BLUEPRINT_ABSENT`, `EQUITY_WORKING_EXECUTION_DIVERGED`,
   `declare-provider-binding-change-install.sql:389,403`).
   Precedent: `declare-equity-provider-slot-requirements.sql:69-121`;
   `declare-provider-binding-change-install.sql:422-481`;
   `bind-credential-vault-mechanic-and-realization.sql:175-186`.

---

## 14. Source index

- Procedures: `E:sql/schema/authoring-procedures.sql` (scaffold 33, configure_mechanic 505,
  inspect 593, configure_interface 677, add_example 749, add_provider 812, configure_provider 893,
  bind_provider 958, normalize 1046, add_mechanic 1121, remove_mechanic 1224, configure_contract 1314,
  scaffold_estate_provider_capability 1438, scaffold_composed_capability 1581,
  author_capability_meaning 1722); `E:sql/schema/declare-scenario.sql` (put_semantic_definition 2,
  declare_contract 37, declare_scenario 68, declare_capability_feature 253);
  `E:sql/schema/install-scenario-change.sql:4`;
  `E:sql/migrations/declare-json-authoring-surface.sql:81`;
  `E:sql/migrations/declare-provider-binding-change-install.sql:40`;
  `E:sql/migrations/scaffold-capability-backed-provider.sql:24`.
- Derived DML: `declare-two-child-routing-proof.sql:82-117,140-157`;
  `emit-declared-routing.sql:80-147,166-202`;
  `install-finance15-equity-fallback.sql:105-143,146`;
  `bind-credential-vault-mechanic-and-realization.sql:119-187`;
  `scaffold-hello-world.sql:268-309,567-573`;
  `fix-equity-meaning-lineage.sql:42-46`;
  `publish-projected-bodies-resolve-equity-market-price-evidence.sql:45-46,60-65`;
  `declare-equity-provider-slot-requirements.sql:69-121`;
  `declare-provider-binding-change-install.sql:107,262-275,314-329,350-383,422-481,484`.
- Gates/admission: `E:sql/migrations/declare-change-family-admission.sql:20,87,98`;
  `SDA:.../candidate-admit-pipeline.md` Â§A.2-A.5, Â§B.2, Â§C.2, Â§D;
  `SDA:.../run-migration.mjs:24-52`; `SDA:.../provider-add.mjs:23-52,200-215`;
  `E:sql/migrations/declare-read-retained-publication.sql:50-56,132-134`;
  `E:sql/schema/declare-scenario.sql:87-98,146-148,223-228`.
- Prior maps: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md`
  (and temp copy), `candidate-admit-pipeline.md`, `scaffold-capability-audit.md`.



---

# Appendix C — Model-placement CRUD per altitude

# Model-provider placement CRUD at each authoring altitude

Read-only research, 2026-09-21. Sources: `C:\lab\repos\sfx-embody` (`E:`), `C:\lab\repos\scenario-driven-architecture` (`SDA:`),
`C:\lab\repos\generic-llm-conveyor` (`CONNECTOR:`). No writes executed, no commits; this file is the only artifact.

Companion artifacts (read in full): `altitude-inspect-sql.md` (the inspection SQL task, READ side),
`altitude-write-sql.md` (per-altitude write SQL), `altitude-model-map.md`, `candidate-admit-pipeline.md`,
`scaffold-capability-audit.md`; SDA `docs/model-at-each-authoring-altitude-2026-09-21/`.

---

## 0. What a model placement is (the four mechanisms)

| Mech | Platform capability | Who resolves it | Exact placement row | Credentials |
| --- | --- | --- | --- | --- |
| **A. Admitted connector** | `sda-generic-llm-connector-port.v1` (ADMITTED, node-only, registry `invocation:"llm"`, `defaultResponseProvider: obtainGenericModelResponse`) | `generic-llm-connector-provider.mjs` loads the external connector package through `tsx` and builds the Gemini adapter | port envelope `{portId, platformCapabilityId:"sda-generic-llm-connector-port.v1", configuration:{connectorAuthorityRef, requestPath, lineageMode:"retain-external-execution", credentialsMode:"external-reference-only", resultPath?}}` | connector reads its own `provider-authority.json` and process env `LOC_GEMINI_API_KEY` (`CONNECTOR:config/provider-authority.json:3-18`; `CONNECTOR:README.md:51`) â€” **not** the estate vault |
| **B. Governed HTTP (live Gemini lane)** | `sda-governed-http-exchange-port.v1` + `sda-external-credential-reference-binding-port.v1`, reached through the projected child `sda-projected-capability-invocation-port.v2` â†’ `execute-projected-model-provider-attempt` | node runtime effect ports + projected consumer platform | port envelope for `observe-http-port` / `obtain-governed-model-response-port` with `configuration.declaredApplication{bindingDocument,executionPlanDocument,fixturesDocument,mechanicalSterilityDocument,nestedApplications}`; credential port with `configuration.credentialAuthorities[]` | estate vault: `LOC_GEMINI_API_KEY` rule `gemini-x-goog-api-key.v1` header `x-goog-api-key` digest `sha256:57ab352bâ€¦c04`; `LOC_OPENAI_API_KEY` rule `openai-bearer-authorization.v1` digest `sha256:b70b8bc8â€¦109` |
| **C. Projected model child (authoring siblings, retired)** | same v2 projected port | same | same row shape; `bindingRef` removed 2026-09-18 so invocation fails closed | same credential authorities (rows retained) |
| **D. Authority transformation (no model)** | `sda-authority-transformation-port.v1` (identity/pure expressions, `model-invoker-port` is this) | expression evaluator | `configuration:{transformationAuthorityRef, transformationId}` | none |

Evidence: A `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`;
`SDA:â€¦/node-mechanic-registry.authority.v1.json:301-311`; `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:39-99`;
`SDA:languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs:10-23`.
B `E:sql/migrations/declare-credential-capabilities.sql:308-319`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql:201659-201672,203273-203281`;
live proof `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:84`.
C `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344-203345,203413-203439`.
D `SDA:languages/typescript/runtimes/node/node-mechanic-registry-loader.mjs:375-380`; `E:docs/research/scenario-experiences/scenario-bindings.json`.

### 0.1 Admitted change kinds (the only write paths that can commit model/provider rows without a migration)

Exactly two, per the selected `sda-kernel-boot-data-access.v1` authority (digest `sha256:cf0f7bdaâ€¦750`,
`E:sql/migrations/declare-change-family-admission.sql:14,90,95,98`):

| Kind | Payload contract | Grant (installer) | Admission read / result | Verification recipe |
| --- | --- | --- | --- | --- |
| `provider-binding` | `provider-binding-change.v1` | `model.install_provider_binding_change` | `admit-provider-binding-change` â†’ `change-admitted.v1`; HELD writes nothing (`:87`) | `capability-invocation` (`route.resolvedDisposition`) |
| `scenario-registration` | `scenario-registration-change.v1` | `model.install_scenario_change` | pins capability `say-hello-world`, contracts `hello-world-request.v1`/`hello-world-greeting.v1`, exact port digest (`:87`) | `capability-fixtures` |

Executor facts: exactly-one kind/policy/installer/parameter/guard, serializable transaction assertion,
empty `model-write-guards` set, prepare/dry-run/preflight/install/verify modes (`SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-202`;
`run-declared-change.mjs:9-31`; `E:sql/migrations/declare-change-family-admission.sql:9-11`).
Live committed precedent: `E:sql/migrations/install-finance15-equity-fallback.sql:146,210`.

### 0.2 Writers inventory (all real, cited)

| Writer | Kind | Writes |
| --- | --- | --- |
| `model.declare_capability_document` (`E:sql/migrations/declare-json-authoring-surface.sql:81-223`) | compound | shell, contracts, scenarios/operations/portBindings, meaning, cli, CAPABILITY_DOCUMENT ledger; digest-gated `UNCHANGED` |
| `model.declare_scenario` (`E:sql/schema/declare-scenario.sql:68-251`) | procedure | scenario/version/faces/authority/ports/outcome variants/capability pins |
| `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-83`) | admitted installer | `declare_scenario` + fixtures + `<scenarioId>.change.v1` AUTHORITY receipt; refuses revision |
| `model.install_provider_binding_change` (`E:sql/migrations/declare-provider-binding-change-install.sql:40-487`) | admitted installer | route transformations + ports + credential/endpoint authorities + authority version/ops + provider-slot blueprint; idempotent by route binding name |
| `model.add_provider` / `configure_provider` / `bind_provider` (`E:sql/schema/authoring-procedures.sql:812,893,958`) | procedure | provider identity/impl links; config append; port provider binding + `operation_port_invocation` re-point |
| `model.author_capability_meaning` (`:1722-1773`) | procedure | capability `$.semantics.authority`; moves version pair; retires scaffold feature profiles |
| `model.configure_interface` (`:677-741`) | procedure | `$.semantics.cli` + new capability version pair |
| `model.configure_contract` (`:1314-1428`) | procedure | schema add/remove + face re-point |
| `model.add_example` (`:749-801`) | procedure | fixture rows + envelope |
| `model.put_semantic_definition` (`E:sql/schema/declare-scenario.sql:2-35`) | procedure | new content-addressed definition + estate membership |
| `model.normalize_transformation_expression` (`:1046-1110`) | procedure | rebuilds AST root/node/child from `$.semantics.expression` |
| `model.add_mechanic` / `configure_mechanic` / `remove_mechanic` (`:1121,505,1224`) | procedure | attachment / replacement / **deletion** of transformation attachments |
| derived DML patterns | migration | port re-mint + `port_version` + relink (`switch-credential-authorities-to-vault.sql:116-132`); provider definition append + implementation relink (`converge-node-consumer-plan.sql:25-47`); projection retire (`compose-declared-projection-chain-bindings.sql:203296-203323,203413-203439`); provider delete (`free-contract-admission-ports.sql:46-72`) |

### 0.3 The CRUD template applied to a placement

- **CREATE** = declare the port row (`put_semantic_definition 'PORT'` + `port_version`) and reference it from a scenario operation
  (`declare_scenario` / authority re-mint / `install_provider_binding_change`), plus the request/outcome contracts.
- **READ** = the inspection SQL task's per-altitude queries (`altitude-inspect-sql.md`), keyed by the port's
  `$.semantics.platformCapabilityId` and `$.semantics.configuration`, plus `model.inspect_capability`
  (`E:sql/schema/authoring-procedures.sql:593-668`).
- **UPDATE** = append a new definition, mint a new version, re-point `operation_port_invocation` (derived DML today);
  the only admitted updater is none â€” `provider-binding` appends a *new* route and treats a same-route document as
  `already_installed` (`declare-provider-binding-change-install.sql:137-142`).
- **DELETE/RETIRE** = clear the binding key (`JSON_MODIFY` to NULL), mint/relink a version, refuse if still referenced,
  or delete definition rows with `remove_mechanic`/provider delete; retired rows fail closed at runtime.

---

## Altitude 1 â€” feature parse (intent â†’ feature)

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | Placement B is live for the text lane on `request-capability-from-objective`: operation `invoke-scenario â†’ obtain-governed-model-response` inserted into `decide-agent-route.v1`'s authority; response contract `agent-route.v1` + `agent-refusal-evidence.v1`; model request is `governed-model-invocation-request.v1` (`build-agent-model-request` transformation). For feature bytes, the only writer is `model.declare_capability_feature` (stores bytes + pins declared scenarios; **does not parse**); the deterministic parser is `sda-canonical-capability-feature-resolution-port.v1` (not a model). | `E:sql/migrations/declare-agent-capability.sql:115-118,156-166,194-242`; `E:sql/migrations/declare-agent-relevance-filter.sql:269-278,298-340`; `E:sql/schema/declare-scenario.sql:253-286`; `SDA:â€¦canonical-capability-feature-resolution-provider.mjs:38-120` |
| **READ** | Inspection task altitude 1: feature id, both feature versions (`retained-feature-binding.v1` vs `parsed-feature-declaration.v1`), parser envelope, scenario pins, `capability_feature`/`estate_capability_feature` drift. | `altitude-inspect-sql.md:49-103` |
| **UPDATE** | Precedents: re-put `build-agent-model-request` + `decide-agent-route` transformations, re-mint the authority version, re-point `scenario_event` (`declare-agent-relevance-filter.sql:230-251,298-340`); relevance guard asserts filter-before-builder and byte-identical route logic, and self-test refuses install (`declare-agent-relevance-guard.sql:39-81,128-129`). Model switch (`switch-scenario-author-model-after-declared-failure`) is **identity â€” no provider authority is switched**. | `SDA:docs/conveyor-authoring-readiness-2026-09-21/conveyor-declaration-audit.md:104-106,150-155` |
| **DELETE / retire** | Retire the model operation by re-minting the authority without it; retire a projected binding by clearing `configuration.bindingRef` (row then fails closed); feature profiles are retired by `author_capability_meaning` (`authoring-procedures.sql:1767-1770`). No dedicated feature/profile retire. | `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203305-203306,203419-203421` |
| **What it takes** | Today: textâ†’intent works end-to-end (Gemini 200). Needed: a parsed-feature output contract (`canonical-capability-feature.v1`), a model/feature writer that installs the parsed profile, admission kind `feature-binding-change` (must not claim Gherkin parsing), and funding the port (A config + `connectorAuthorityRef`, or B child + credential authority). | `SDA:â€¦/run-findings.md:14`; `candidate-admit-pipeline.md Â§B.2 kind 6` |

**Real calls.** CREATE (A, would-be): `EXEC model.declare_scenario â€¦ @port_bindings=N'[{"portId":"model-port","platformCapabilityId":"sda-generic-llm-connector-port.v1","configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json","requestPath":"modelRequest","lineageMode":"retain-external-execution","credentialsMode":"external-reference-only","resultPath":"modelEvidence"}}]'` (shape: `generic-llm-connector-port.conformance.test.mjs:10-23`).
DELETE (retire a projected binding): `EXEC model.put_semantic_definition 'PORT',@ns,@port,<semantics with bindingRef null> â€¦; INSERT model.port_version(â€¦); UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver` (`compose-declared-projection-chain-bindings.sql:203419-203432`).

---

## Altitude 2 â€” capability identity / meaning

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | Placement C retired (`author-one-scenario-candidate` â†’ `obtain-scenario-meaning-testimony` â†’ `obtain-governed-model-response`); A available if bound. Writer for the model's output: `model.author_capability_meaning` (capability envelope `$.semantics.authority.name/userStory/experience`), reachable via `declare_capability_document`'s `meaning` member; shell via `scaffold_capability`. | `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203344`; `E:sql/schema/authoring-procedures.sql:1722-1773`; `E:sql/migrations/declare-json-authoring-surface.sql:176-185,128-137` |
| **READ** | Inspection task altitude 2: capability identity/version/selected digest + authority meaning paths + observable conditions. | `altitude-inspect-sql.md:106-160` |
| **UPDATE** | `author_capability_meaning` is itself the update writer: re-mints the envelope, moves the `capability_version` pair with FK drop/restore, re-owns observable conditions, retires scaffold feature profiles. Model switch/rotation not involved; there is no writer that re-points a meaning placement's model. | `authoring-procedures.sql:1738-1770` ; `declare-json-authoring-surface.sql:120-126` (UNCHANGED gate) |
| **DELETE / retire** | No delete for a capability; supersession selects the newest definition; `scaffold_capability @on_exists='REPLACE'` deletes/recreates the whole capability row set (authoring-procedures.sql:159-228). Retired projected child fails closed with `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`. | `authoring-procedures.sql:162-228`; `SDA:â€¦/run-findings.md:38-41` |
| **What it takes** | Today: deterministic writer live; model child dead. Needed: re-declare the projected child (or bind A) on `obtain-scenario-meaning-testimony`, an outcome contract (`scenario-authoring-outcome.v1` exists as sibling), and admission kind `capability-authoring` (new capability id; meaning member). | `altitude-model-map.md` row 2 |

**Real calls.** UPDATE today: `EXEC model.author_capability_meaning @capability_id=N'â€¦', @intent=N'â€¦', @outcome=N'â€¦'` (`authoring-procedures.sql:1722`); compound: `EXEC model.declare_capability_document @document=@doc` (`declare-json-authoring-surface.sql:81`).

---

## Altitude 3 â€” scenario / Inputâ†’Eventâ†’Outcome

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.declare_scenario` writes faces, authority, operations, port bindings, variants, capability pins. Admitted path `scenario-registration` is pinned to `say-hello-world`/2 contracts/exact port bytes, and writes fixtures + an AUTHORITY receipt. A placement is declared inside `@port_bindings` (D/B/A) or as a nested `invoke-scenario` operation (C/B child). | `E:sql/schema/declare-scenario.sql:68-251`; `E:sql/schema/install-scenario-change.sql:26-83`; `E:sql/migrations/declare-change-family-admission.sql:87,98` |
| **READ** | Inspection task altitude 3 (faces/contracts/terminal/root/variants) + `analysis.capability_declared_transitions`; runtime graph via 3-arg `analysis.capability_graph_source`. | `altitude-inspect-sql.md:164-222,792-853` |
| **UPDATE** | Admitted kind refuses revision (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`); today only a new `declare_scenario` (new versions) or migration DML updates; `scaffold_capability REPLACE` deletes faces/authority/ports first. | `install-scenario-change.sql:18-28`; `authoring-procedures.sql:195-222` |
| **DELETE / retire** | Delete-by-REPLACE (`scaffold_capability`) or new version supersession; no scenario retire procedure. | `authoring-procedures.sql:195-222` |
| **What it takes** | Today: one pinned admitted registration. Needed: generalized `scenario-authoring` kind (same installer, capability/contracts unpinned; operationâ†”port coverage gate already throws `SCENARIO_OPERATION_BINDING_NOT_DECLARED`), plus a model candidate carrier and install. | `declare-scenario.sql:146-148`; `candidate-admit-pipeline.md Â§B.2 kind 3` |

**Real calls.** CREATE (placement inside a scenario): `EXEC model.declare_scenario @capability_id,@scenario,@operations=N'[{"operationId":"â€¦","kind":"invoke-scenario","scenarioId":"obtain-governed-model-response"}]',@port_bindings=â€¦` (`declare-agent-relevance-filter.sql:298-340` appends exactly this invoke-scenario).
DELETE: `scaffold_capability @on_exists='REPLACE'` executes `DELETE FROM model.scenario_input/event/outcome, operation_port_invocation, execution_authorityâ€¦` (`authoring-procedures.sql:195-218`).

---

## Altitude 4 â€” contracts / schemas

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.declare_contract @id,@schema` writes schema bytes/`schema_object`/CONTRACT definition/version `RESOLVED`. Model placement: the retired solution child is chartered to author contracts; no live unit. Contract + CLI text precedent: `declare-agent-capability.sql:36-48`. | `E:sql/schema/declare-scenario.sql:37-66`; `SDA:â€¦conveyor-declaration-audit.md:145-146` |
| **READ** | Inspection task altitude 4 (contract version, schema object, envelope `schema_digest`). | `altitude-inspect-sql.md:226-271` |
| **UPDATE** | `model.configure_contract` add/remove payload properties and re-point `scenario_input`/`scenario_outcome_contract`; closed-enum revision with 5-table face re-link is derived DML. | `E:sql/schema/authoring-procedures.sql:1314-1428`; `E:sql/migrations/install-finance15-equity-fallback.sql:105-143` |
| **DELETE / retire** | None; rows are content-addressed and append-only; faces re-point to a newer version. | `authoring-procedures.sql:1399-1423` |
| **What it takes** | Today: both writers live. Needed: contract-candidate carrier/outcome + `contract-change` admission kind (schema compiles; `$id` consistent; no face silently loses a required field). | `candidate-admit-pipeline.md Â§B.2 kind 2` |

**Real calls.** CREATE: `EXEC model.declare_contract @id=N'@c.v1',@schema=N'{ "$schema":"â€¦2020-12", â€¦ }'`; UPDATE: `EXEC model.configure_contract @capability_id,@face=N'OUTCOME',@add_properties_json=N'{"field":{"type":"string"}}',@required=1`.

---

## Altitude 5 â€” semantic authority envelope (`$.semantics`)

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.put_semantic_definition` writes namespace/object/envelope/definition/membership. No model port produces an envelope; A/B can be bound only behind a wrapper that takes `normalizedResponse` as `@semantics`. | `E:sql/schema/declare-scenario.sql:2-35` |
| **READ** | Inspection task altitude 5: all definitions newest-first, selected marker, `$.semantics` keys; one-row variant `analysis.v_selected_semantic_definition`. | `altitude-inspect-sql.md:275-332` |
| **UPDATE** | Append new definition (newest selected); capability members need the derived re-mint: `JSON_MODIFY($.semantics.<member>)` + `capability_version` + copy `capability_scenario`/`capability_root_scenario` + `estate_capability` update. Real precedents: `declare-two-child-routing-proof.sql:82-117`, `emit-declared-routing.sql:166-202`, `declare-agent-relevance-filter.sql:298-340`. | `E:sql/migrations/declare-two-child-routing-proof.sql:82-117`; `E:sql/migrations/emit-declared-routing.sql:166-202` |
| **DELETE / retire** | Definitions are never deleted (except `remove_mechanic`); de-select by deleting the `estate_definition` link (precedent `refresh-os-credential-binding-digest.sql:69-71`). | `E:sql/migrations/refresh-os-credential-binding-digest.sql:64-72` |
| **What it takes** | Today: generic writer live, model envelope absent. Needed: wrapper procedure (`model.put_capability_member`-style) accepting model output, plus `semantic-definition-change`/`capability-authoring` admission. | `altitude-write-sql.md Â§12` |

**Real calls.** `EXEC model.put_semantic_definition 'CAPABILITY',N'sidefx:capabilities',@id,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;` â€” re-mint block in `altitude-write-sql.md` Â§0.4.
Retire (de-select): `DELETE ed FROM model.estate_definition ed WHERE ed.estate_model_pk=@estate AND ed.semantic_object_definition_pk=@superseded; UPDATE model.operation_port_invocation SET port_version_pk=@canonical â€¦` (`refresh-os-credential-binding-digest.sql:64-71`).

---

## Altitude 6 â€” transformation AST (`json-expression-tree.v1`)

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `put_semantic_definition 'TRANSFORMATION'` + insert `model.transformation`/`transformation_version` + `normalize_transformation_expression`; attachment via `model.add_mechanic`. Placement C retired (`obtain-scenario-solution-testimony`); A bindable with `resultPath` inside the candidate carrier. | `E:sql/schema/declare-scenario.sql:2`; `E:sql/schema/authoring-procedures.sql:1046-1110,1121-1215`; `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203345` |
| **READ** | Inspection task altitude 6: per-transformation version/digest/node counts + recursive AST walk (`transformation_root`â†’`_expression_node`â†’`_expression_child`). | `altitude-inspect-sql.md:336-407` |
| **UPDATE** | Re-put a new expression + new `transformation_version` + normalize. Real update precedents: `order-model-protocol-transformation-bindings.sql:26-31` (provider conveyor/model list/endpoint digests inside `resolve-model-alias-embodiment.v1`); `declare-agent-relevance-filter.sql:230-251`; provider installer route ASTs (`declare-provider-binding-change-install.sql:256-279`). | cited |
| **DELETE / retire** | `model.remove_mechanic` is the only real deletion: finds versions carrying the attachment, deletes child/root/node/version/estate_definition/definition rows (keeping definitions that still have lineage), rebuilds the tree, lists dependents. | `E:sql/schema/authoring-procedures.sql:1224-1305` |
| **What it takes** | Today: writers live, model AST authorship absent, curate is identity. Needed: restore the solution model port or bind A, declare `transformation-change` admission (valid tree, paths exist in the owning input contract, output carries outcome contract id), and one mechanical-repair unit. | `SDA:â€¦conveyor-declaration-audit.md:147-149`; `candidate-admit-pipeline.md Â§B.2 kind 4` |

**Real calls.** UPDATE: `EXEC model.put_semantic_definition 'TRANSFORMATION',@ns,@id,N'{"id":"â€¦","expression":{â€¦}}',@object OUTPUT,@definition OUTPUT,@digest OUTPUT; INSERT model.transformation_version(â€¦); EXEC model.normalize_transformation_expression @version;` (`order-model-protocol-transformation-bindings.sql:25-31`).
DELETE: `EXEC model.remove_mechanic @capability_id=N'â€¦', @output_field=N'â€¦'` (`authoring-procedures.sql:1224`).

---

## Altitude 7 â€” execution authorities / operations / ports

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.declare_scenario` `@operations`/`@port_bindings`; composition via `model.scaffold_composed_capability` (invoke-scenario + `operation_scenario_invocation`); `model.bind_provider` links provider implementation and re-points the port version; the model placement itself is a port or nested invoke-scenario. | `E:sql/schema/declare-scenario.sql:127-155`; `E:sql/schema/authoring-procedures.sql:1581-1710,958-1036` |
| **READ** | Inspection task altitude 7: authority/version/operation/port invocation with `platformCapabilityId`/configuration + `port_contract` members. | `altitude-inspect-sql.md:411-484` |
| **UPDATE** | Re-mint `execution_authority_version` + operations + `operation_port_invocation` and re-point `model.scenario_event` (`declare-agent-relevance-filter.sql:298-340`); `model.bind_provider` re-points the invocation to the new port version (`:1030-1032`); `install_provider_binding_change` **appends** operations only and is a no-op if the route binding already exists. | `E:sql/schema/authoring-procedures.sql:1030-1032`; `E:sql/migrations/declare-provider-binding-change-install.sql:331-348` |
| **DELETE / retire** | No procedure; `scaffold_capability REPLACE` deletes authority/operations/invocations (`authoring-procedures.sql:199-203`); `remove_mechanic` removes transformation attachments. | cited |
| **What it takes** | Today: deterministic writers live; admissions only append to an existing authority. Needed: `execution-authority-change` kind (every operation resolves to a declared port/scenario; effect ports carry a declared `platformCapabilityId`), with graph compilation in preflight. | `candidate-admit-pipeline.md Â§B.2 kind 5` |

**Real calls.** UPDATE (authority): see `declare-agent-relevance-filter.sql:307-340` (content object â†’ `semantic_object_definition` â†’ `execution_authority_version` â†’ `execution_operation`/`operation_port_invocation`/`operation_scenario_invocation` â†’ `UPDATE model.scenario_event`).

---

## Altitude 8 â€” providers / bindings / overlays

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | Admitted `provider-binding`: one document declares provider upsert, route transformations, credential/HTTP/authority ports with credential + endpoint authorities, authority version/ops, and provider-slot blueprint. `model.add_provider`/`bind_provider` for manual identity/link; overlay bindings (`$.semantics.configuration.overlayBindings`) via derived DML. For a **model** this is where A's connector capability row and B's `LOC_*` authorities live. | `E:sql/migrations/declare-provider-binding-change-install.sql:40-487`; `E:sql/schema/authoring-procedures.sql:812-1036`; `E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:119-187` |
| **READ** | Inspection task altitude 8 (provider implementation/binding chain, overlay bindings, profiles); plus declared `provider list`/`provider reveal` reads (`list-providers`, `read-provider-configuration`) and `provider set` preflight. | `altitude-inspect-sql.md:488-595`; `E:sql/migrations/declare-provider-command-reads.sql:1-183,280-317` |
| **UPDATE** | `model.configure_provider` appends a new provider definition and copies implementations (no delete); provider replacement is derived DML from `converge-node-consumer-plan.sql:25-47`; `provider set` authors+validates but **installation remains the migration lifecycle** (`declare-provider-command-reads.sql:33-36,276`); same-route provider-binding change is swallowed as `already_installed` (`declare-provider-binding-change-install.sql:137-142`). Projected binding update = `JSON_MODIFY` + new port_version + relink. | cited |
| **DELETE / retire** | Clear `configuration.providerId`/`estateProvider`, relink version, refuse while referenced (`PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT`), then `DELETE model.provider_definition` + `model.provider`. Projected retire = null `bindingRef` (fail closed). Platform-capability delete precedent `delete-platform-capabilities-v1-v2.sql:76`. | `E:sql/migrations/free-contract-admission-ports.sql:46-72`; `delete-platform-capabilities-v1-v2.sql:76`; `compose-declared-projection-chain-bindings.sql:203419-203432` |
| **What it takes** | Today: deterministic create works; **no admitted replace/update** of an installed route (endpoint digest, credential reference/source, model list), and `provider set` cannot commit. Needed: `provider-binding` revision semantics (or a `provider-configuration-change` kind), re-mint of the three digest sites, and a widened secret-shape gate. | `SDA:docs/provider-extraction-flywheel-2026-09-20.md:20-29,223-316`; `candidate-admit-pipeline.md Â§B.2` |

**Real calls.** CREATE (admitted): `EXEC model.install_provider_binding_change @document = N'{"contractId":"provider-binding-change.v1","providerId":â€¦,"capabilityId":â€¦,"bindingId":â€¦,"route":{â€¦},"endpoint":{â€¦},"credential":{â€¦},"effectScope":"ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY","mapping":{â€¦},"preflight":{â€¦}}'` (`install-finance15-equity-fallback.sql:43-146`).
UPDATE route (works today only as a **new** route/binding id): same call with a new `bindingId`/`routeId`; same id â†’ `already_installed` and zero writes (`declare-provider-binding-change-install.sql:137-142`).
DELETE: clear config + relink (`free-contract-admission-ports.sql:46-58`) then `DELETE model.provider_definition â€¦; DELETE model.provider â€¦` (`:70-72`).

---

## Altitude 9 â€” interface / CLI display

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.configure_interface` writes `$.semantics.cli` + new capability version pair; reachable as the `cli` member of `declare_capability_document`, which computes the would-be cli digest and only calls when absent (the procedure inserts unconditionally). Interfaces are assembled, not rows (`analysis.capability_execution_declaration`). | `E:sql/schema/authoring-procedures.sql:677-741`; `E:sql/migrations/declare-json-authoring-surface.sql:187-214`; `E:sql/schema/assemble-execution-declarations.sql:148-161` |
| **READ** | Inspection task altitude 9: `$.semantics.cli` fields + assembled `interfaces.authority.json` + authority kinds; `model.inspect_capability` `cli_configuration` result set. | `altitude-inspect-sql.md:598-665`; `authoring-procedures.sql:625-627` |
| **UPDATE** | Re-run `configure_interface` (new version pair). Model-authored display switch = same writer, different transformation id in `cli`. | cited |
| **DELETE / retire** | `author_capability_meaning` nulls `$.semantics.cli` (`authoring-procedures.sql:1743`); no dedicated retire. | cited |
| **What it takes** | Today: writer live, digest-guarded surface. Needed: `interface-change` kind (or ride `capability-authoring`), a model CLI-document candidate contract, and a fixture that renders through `sda-json-cli.v1`. | `altitude-model-map.md` row 9 |

---

## Altitude 10 â€” fixtures / proof obligations

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | `model.add_example` (fixture owned by the capability definition) or the admitted `scenario-registration` fixture block (owned by the scenario definition; refuses an already-owned id). | `E:sql/schema/authoring-procedures.sql:749-801`; `E:sql/schema/install-scenario-change.sql:46-63` |
| **READ** | Inspection task altitude 10: fixtures/cases/assertions/steps/port outcomes + proof obligations; watch `analysis.v_capability_fixture_owner_drift`. | `altitude-inspect-sql.md:669-722` |
| **UPDATE** | Re-declare the fixture (new definition selected); a new capability definition **detaches** old fixtures because ownership is by definition pk. | cited; `altitude-inspect-sql.md:715-718` |
| **DELETE / retire** | No fixture delete; ownership drift is the effective retire; admitted fixture id is refused if already owned. | `install-scenario-change.sql:70-71` |
| **What it takes** | Today: writers live and the admitted kind carries fixtures. Needed: `fixture-change` kind or fixture member in the candidate install; no `proof_obligation` writer exists. | `candidate-admit-pipeline.md Â§B.2` |

---

## Altitude 11 â€” alignment evaluation / convergence

| CRUD | Operation | Evidence |
| --- | --- | --- |
| **CREATE** | No writer, table, or object kind. Nearest receipt pattern: `put_semantic_definition 'AUTHORITY'` in the admitted scenario installer; multi-model broadcast exists (declaration-controlled concurrent dispatch, `mode:"concurrent"`, `all-required` join) but no evaluation capability is declared. | `E:sql/schema/install-scenario-change.sql:80-81`; `SDA:languages/typescript/test/conformance/semantic-execution-graph-concurrent-dispatch.test.mjs:111-158`; `E:sql/migrations/switch-dispatch-pair-demo-concurrent.sql:1-19` |
| **READ** | Inspection task altitude 11: lineage and publication (source lineage, current model membership, generation history). No alignment result to read. | `altitude-inspect-sql.md:726-788` |
| **UPDATE** | N/A (append-only receipt semantics would apply once declared). | â€” |
| **DELETE / retire** | N/A; no rows exist. | â€” |
| **What it takes** | Evaluation capability + ten-dimension/convergence result contract + receipt writer (`model.register_capability_candidate`-style under `sidefx:candidates`), `alignment-evaluation` + `candidate-decision` kinds, then broadcast with the concurrent profile. | `candidate-admit-pipeline.md Â§B.2 kinds 8-9, Â§C.2`; `E:docs/capability-authoring-evaluation-circuit.md:82-129` |

---

## The canonical placement pattern (smallest reusable shape)

```jsonc
{
  "contractId": "model-placement.v1",                  // PROPOSED; one shape, instantiated per altitude
  "placementId": "<scenarioId>.<purpose>-model-port",  // becomes the PORT declared_id
  "altitude": "<1..11>",
  "mechanism": "connector | governed-http | projected-child | authority-transformation",
  "port": {
    "portId": "<placementId>",
    "platformCapabilityId": "<A|B|C|D id from Â§0>",
    "configuration": { /* A: connectorAuthorityRef/requestPath/lineageMode/credentialsMode/resultPath
                          B/C: bindingDigest/capabilityAuthorityDigest/requestPath/lineageMode/resultMode
                               + declaredApplication{bindingDocument,executionPlanDocument,
                                 fixturesDocument,mechanicalSterilityDocument,nestedApplications}
                          D: transformationAuthorityRef/transformationId */ },
    "credentialAuthorities": [{                        // only for effect placements
      "referenceName": "LOC_GEMINI_API_KEY",
      "injectionRule": { "id": "gemini-x-goog-api-key.v1", "headerName": "x-goog-api-key" },
      "effectScopes": ["governed-model-invocation"],
      "endpointAuthorityDigests": ["sha256:57ab352bâ€¦c04"],
      "source": "vault", "storeLocator": "%LOCALAPPDATA%\\sfx\\vault",   // env for A's connector
      "requestingCapabilityIds": ["<requesting capability>"]
    }],
    "endpointAuthorities": [{ "endpointAuthorityDigest": "sha256:â€¦",
      "urlPrefixes": ["https://generativelanguage.googleapis.com/v1beta/models/"],
      "methods": ["POST"] }]
  },
  "request":  { "contractId": "<altitude>-invocation-request.v1", "path": "payload|modelRequest|attemptPlan" },
  "response": { "contractId": "<altitude>-outcome.v1", "resultPath": "â€¦" },   // A carries
                    // governed-model-response-evidence.v1; B carries provider shapes/text
  "install":  { "writer": "model.declare_scenario | put_semantic_definition 'PORT' | install_provider_binding_change",
                "admissionKind": "provider-binding | scenario-registration | <none today>" },
  "receipt":  "<scenarioId>.change.v1 AUTHORITY | provider_change_installed | candidate receipt"
}
```

Instantiated at every altitude, only four things change:

1. **Request/response contracts** (the carrier into `requestPath` and the model response contract bound at `resultPath`).
2. **Writer** that turns the model output into rows for that altitude (`declare_capability_document`, `declare_scenario`, `declare_contract`, `put_semantic_definition`, `put_semantic_definition 'TRANSFORMATION'` + normalize, `add_example`).
3. **Admission kind** (only `provider-binding` and `scenario-registration` exist; 9 others are proposed).
4. **Credential** (A uses the connector package's own env `LOC_GEMINI_API_KEY`; B/C use estate vault authorities `LOC_GEMINI_API_KEY`/`LOC_OPENAI_API_KEY` with injection rules and endpoint digests).

The row that never changes: a PORT envelope (`namespace`, `portId`, `platformCapabilityId`, `configuration`) +
`model.port`/`model.port_version` + an `operation_port_invocation` pointing at the selected version, and a
`credentialAuthorities[]` entry when the placement has an effect. A placement is retired by clearing the binding key
in the envelope, minting a version, and relinking â€” never by deleting the port.

---

## Gap list (what is needed, ranked by dependency)

1. **Admitted write seam.** Only 2 of ~11 altitudes have an admitted change kind. `provider-binding` cannot replace a route
   (same `routeId` â†’ `already_installed`, zero writes, `declare-provider-binding-change-install.sql:137-142`), and nine
   altitudes have none (`candidate-admit-pipeline.md Â§B.1`). Every model placement needs a candidate-install writer first.
2. **Placement A is admitted in the kernel but undeclared in the estate.** No SQL row binds `sda-generic-llm-connector-port.v1`
   or declares provider `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector`; CREATE requires a provider catalog row
   (`put_semantic_definition 'PROVIDER'` + capability implementation, precedent `converge-node-consumer-plan.sql:25-47,79`),
   the port binding (config keys Â§0 A), and funding the credential â€” which for A is the connector's own environment path,
   not the estate vault.
3. **No model-switch writer.** `switch-scenario-author-model-after-declared-failure` is identity; the live lane's model is data inside
   `resolve-model-alias-embodiment.v1` (`maximumProviderSwitches:1`, `switchRules:[]`) and
   `construct-projected-model-invocation.v1`; editing either is `put_semantic_definition 'TRANSFORMATION'` + `normalize` via migration
   (`order-model-protocol-transformation-bindings.sql:26-31`), not a declared procedure.
4. **No credential-rotation procedure.** Rotation is `switch-credential-authorities-to-vault.sql` (PORT re-put + new `port_version` +
   `UPDATE operation_port_invocation`, `:116-132`) and digest restore (`refresh-os-credential-binding-digest.sql:64-72`) â€” migration DML only.
   A vault-backed reader injection is a dead seam (`effectContextOverrides` is unconsumed; `E:docs/vault-manager-capabilities.md:122-144`).
5. **Endpoint digest lives in three places** (transformation provider list `endpointAuthorityDigest`, credential authority
   `endpointAuthorityDigests[]`, HTTP port `endpointAuthorities[]`); changing it means re-declaring all three plus re-pinning â€” no single writer.
6. **Retire is un-receipted.** Retirement = `bindingRef:null`/config-clear + new `port_version` + relink; the old definition/version rows
   remain, execution fails closed (`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`), and no admission event or receipt records the retirement.
7. **`modelResponse` observation is not first-class** â€” the model answer rides base64 inside `provider-exchange-shape.v1.responseShape.body`,
   so alignment/evaluation cannot read it structurally (`SDA:â€¦/run-findings.md:100`; `E:sql/migrations/extend-observation-telemetry-shapes.sql:48-50`).
8. **Altitude payload contracts are not kernel schemas** â€” `provider-binding-change.v1` shape is asserted only by author-stage SQL
   (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:113-120`); a model cannot be constrained locally.
9. **Secret-shape admission is a name denylist** and misses `x-rapidapi-key`-shaped headers (`provider-extraction-flywheelâ€¦:223-316`);
   candidate/placement admission must scan values and deny `-key/-token/-secret` header names.
10. **Verification recipes are only `capability-invocation` and `capability-fixtures`** (`SDA:languages/typescript/src/kernel/bootstrap/change-verification.mjs:12-53`);
    there is no recipe asserting a governed model response or a placement's resolved provider/model/endpoint digest.

## Today vs needed (one paragraph)

**Today** a placement can be created only for an **existing capability route** (admitted `provider-binding`: provider upsert + route AST +
ports + authority + slots, idempotent but append-only and equity-shaped in the blueprint path) or for one pinned scenario
(`scenario-registration`). READ is solved: the inspection SQL task covers all eleven altitudes, and `model.inspect_capability` plus
declared `provider list/reveal` reads exist. UPDATE exists only as migration DML (transformation re-put, provider definition append +
relink, port re-mint + relink, credential source switch); model switch and endpoint/credential change under an existing route have **no**
writer, and `provider set` is a preflight that cannot install. DELETE/retire exists only as binding-clear + relink (fail-closed) or
`remove_mechanic`/provider-row deletion; no receipts. **Needed** is the candidate write seam: one canonical placement declaration per
altitude, one admitted kind per altitude output (six executable proposals already designed), per-altitude request/response contracts,
a credential/endpoint update kind, retirement receipts, and `modelResponse` promoted to a first-class observation shape.

## Source index (primary)

- Mechanisms and writers: `E:sql/schema/declare-scenario.sql:2,37,68,253`; `E:sql/schema/install-scenario-change.sql:4-83`;
  `E:sql/migrations/declare-provider-binding-change-install.sql:40-487`; `E:sql/schema/authoring-procedures.sql:33,505,593,677,749,812,893,958,1046,1121,1224,1314,1581,1722`;
  `E:sql/migrations/declare-json-authoring-surface.sql:55-223`; `E:sql/migrations/declare-agent-capability.sql:115-166,194-341`;
  `E:sql/migrations/declare-agent-relevance-filter.sql:230-340`; `E:sql/migrations/declare-agent-relevance-guard.sql:39-81`;
  `E:sql/migrations/compose-declared-projection-chain-bindings.sql:201659-201672,203273-203323,203338-203439`;
  `E:sql/migrations/switch-credential-authorities-to-vault.sql:52-168`; `E:sql/migrations/refresh-os-credential-binding-digest.sql:28-84`;
  `E:sql/migrations/declare-provider-command-reads.sql:1-317`; `E:sql/migrations/converge-node-consumer-plan.sql:25-95`;
  `E:sql/migrations/free-contract-admission-ports.sql:46-72`; `E:sql/migrations/delete-platform-capabilities-v1-v2.sql:76`;
  `E:sql/migrations/declare-change-family-admission.sql:9-99`; `E:sql/migrations/declare-credential-capabilities.sql:293-326`;
  `E:sql/migrations/order-model-protocol-transformation-bindings.sql:26-31`; `E:sql/migrations/install-finance15-equity-fallback.sql:43-146`.
- READ side: `%TEMP%\opencode\altitude-research\altitude-inspect-sql.md` (sections 1-11, lines 49-853); `E:docs/vault-manager-capabilities.md:94-112`.
- Kernel side: `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425,600-627`;
  `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`;
  `SDA:kernel/schemas/consumer-interface-authority.schema.json:65-146`;
  `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:39-100`;
  `SDA:languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:52-109`;
  `SDA:languages/typescript/runtimes/node/admitted-consumer-platform.mjs:46-96`;
  `SDA:languages/typescript/src/kernel/bootstrap/declared-change.mjs:14-202`;
  `CONNECTOR:config/provider-authority.json:3-18`.
- Prior synthesis: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/{altitude-model-map,analysis,candidate-admit-pipeline,scaffold-capability-audit}.md`;
  `SDA:docs/conveyor-authoring-readiness-2026-09-21/{conveyor-declaration-audit,admission-and-input-audit}.md`;
  `SDA:docs/provider-extraction-flywheel-2026-09-20.md`;
  `SDA:docs/observability-capability-coverage-2026-09-21/{expected-findings,run-findings}.md`.



---

# Appendix D — SQL CRUD operations for model placements (mechanisms A/B/C/D)

# Model placement SQL: the CRUD operations that place A/B/C/D

Read-only research, 2026-09-21. Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`). No writes were committed; no edits outside this file.
Every table and column used below was checked against INFORMATION_SCHEMA (`E:` live database `sidefx`, estate model 34)
and every READ query was executed through the estate's lifecycle runner in a batch that ends in ROLLBACK
(`SDA:languages/typescript/src/kernel/bootstrap/run-migration.mjs`, probe files `20`-`32` in this folder).

Classification legend:

- **EXISTING PROCEDURE** â€” a declared `model.*` procedure exists and was called by a real migration; call it.
- **DERIVED DML** â€” no procedure, but a real migration performs the identical write; the SQL is reduced to placeholders.
- **PROPOSED** â€” no writer exists anywhere; shape derived from the nearest real convention and marked as needing a new declaration.

---

## 0. Verified ground truth

### 0.1 The placement is rows, not a document

`model-placement.v1` (SDA `docs/model-at-each-authoring-altitude-2026-09-21/analysis.md:2216-2247`) maps to exactly these
persistent objects:

| Carrier member | Rows |
| --- | --- |
| `port.portId`, `port.platformCapabilityId`, `port.configuration` | `model.semantic_object` + `model.semantic_object_definition` (`definition_json` envelope) + `model.estate_definition` + `model.port` + `model.port_version` |
| `credentialAuthorities[]`, `endpointAuthorities[]` | **JSON only** inside `$.semantics.configuration` of the port definition (or of a nested projected child's documents). There is **no** `model.credential_authority` / `model.endpoint_authority` table (INFORMATION_SCHEMA table list, probe `01`); `model.authority`/`model.authority_definition` are the generic authority tables, not credential/endpoint rows. Precedent: the installer builds them as JSON at `E:sql/migrations/declare-provider-binding-change-install.sql:285-298`; rotation edits them with `JSON_MODIFY` at `E:sql/migrations/switch-credential-authorities-to-vault.sql:93-132`; free/retire reads them at `E:sql/migrations/free-contract-admission-ports.sql:45-48`. |
| `request`/`response` | `model.contract` + `model.contract_version` (+ `model.schema_object`), referenced by `scenario_input`, `scenario_outcome_contract`, `port_contract`. |
| operation link | `model.execution_operation` + `model.operation_port_invocation` **or** `model.operation_scenario_invocation` (invoke-scenario child) |
| provider slot / binding | `model.blueprint_version`, `model.blueprint_node`, `model.provider_slot`, `model.slot_port_requirement`, `model.provider_slot_operation`, `model.slot_profile_requirement`, `model.provider_binding_scope`, `model.provider_binding`, `model.provider_port_implementation`, `model.binding_port_implementation` |
| receipt | `<scenarioId>.change.v1` AUTHORITY definition (`E:sql/schema/install-scenario-change.sql:64-65`), `CAPABILITY_DOCUMENT` ledger (`E:sql/migrations/declare-json-authoring-surface.sql:216-223`), or `provider_change_installed` (installer result, `:484`) |

### 0.2 Exact columns used (INFORMATION_SCHEMA, probes `02`, `25`, `26`)

- `source.content_object(content_object_pk, content_digest, content_bytes, byte_length)`
- `model.identity_namespace(namespace_pk, namespace_kind, namespace_id)` â€” **keyed by (namespace_kind, namespace_id)**. A port
  (`namespace_kind='PORT'`) and a transformation (`namespace_kind='TRANSFORMATION'`) in the same `namespace_id` are two different
  `namespace_pk` rows. Cross-kind resolution must join on `namespace_id`, never on `namespace_pk`. (Verified: probe `31` failed,
  probe `32` succeeded.)
- `model.semantic_object(semantic_object_pk, object_kind, namespace_pk, declared_id)`
- `model.semantic_object_definition(semantic_object_definition_pk, semantic_object_pk, object_kind, definition_digest, canonical_content_pk)`
- `model.estate_definition(estate_model_pk, semantic_object_definition_pk)`
- `model.port(port_pk, namespace_pk, port_id, semantic_object_pk, object_kind)`
- `model.port_version(port_version_pk, port_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, name, port_profile, object_kind, _owner_definition_pk, _canonical_pointer)` â€” **no `port_id` column**
- `model.execution_operation(execution_operation_pk, execution_authority_version_pk, operation_id, ordinal, operation_kind, _owner_definition_pk, _canonical_pointer)`
- `model.operation_port_invocation(execution_operation_pk, port_version_pk, operation_kind, _owner_definition_pk, _canonical_pointer)`
- `model.operation_scenario_invocation(execution_operation_pk, target_scenario_version_pk, operation_kind, _owner_definition_pk, _canonical_pointer)`
- `model.scenario_event(scenario_version_pk, event_id, execution_authority_version_pk, authority_reference_state, ...)`
- `model.provider(provider_pk, namespace_pk, provider_id, semantic_object_pk, object_kind)`; `model.provider_definition(provider_definition_pk, provider_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, name, declaration_profile, object_kind, _owner_definition_pk, _canonical_pointer)`
- `model.provider_capability_implementation(provider_definition_pk, capability_version_pk, role, _owner_definition_pk, _canonical_pointer)`
- `model.transformation(transformation_pk, namespace_pk, transformation_id, semantic_object_pk, object_kind)`;
  `model.transformation_version(transformation_version_pk, transformation_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, expression_profile, object_kind, ...)`
- Slot tables: `model.blueprint(blueprint_pk, namespace_pk, blueprint_id, semantic_object_pk, object_kind)`;
  `model.blueprint_version(blueprint_version_pk, blueprint_pk, semantic_object_pk, semantic_object_definition_pk, definition_digest, capability_pk, capability_version_pk, carrier_profile, source_disposition, object_kind, ...)`;
  `model.blueprint_node(blueprint_node_pk, blueprint_version_pk, node_id, node_kind, altitude, projection_ordinal, semantic_object_definition_pk, expected_semantic_kind, ...)`;
  `model.provider_slot(provider_slot_pk, blueprint_version_pk, slot_id, owner_node_pk, ...)`;
  `model.slot_port_requirement(slot_port_requirement_pk, provider_slot_pk, port_version_pk, ordinal, role, ...)`;
  `model.provider_slot_operation(provider_slot_pk, execution_operation_pk, _owner_definition_pk, _canonical_pointer, _canonical_pointer_key)`;
  `model.slot_profile_requirement(slot_profile_requirement_pk, provider_slot_pk, provider_profile_version_pk, ordinal, role, ...)`;
  `model.provider_binding_scope(provider_binding_scope_pk, provider_slot_pk, binding_context_pk, binding_role, selection_policy, ...)`;
  `model.provider_binding(provider_binding_pk, provider_binding_scope_pk, provider_slot_pk, selection_policy, provider_definition_pk, ordinal, ...)`;
  `model.binding_port_implementation(provider_binding_pk, provider_slot_pk, provider_definition_pk, slot_port_requirement_pk, port_version_pk, provider_port_implementation_pk, ...)`
- `analysis.v_selected_semantic_definition(estate_model_pk, semantic_object_definition_pk, object_kind, namespace_pk, namespace_id, declared_id, definition_digest, definition_json)` â€” verified column list (probe `26`)

### 0.3 Live state (probes `21`-`29`)

| Mechanism | Live selected port versions | Live placement row | Config keys found (live) |
| --- | --- | --- | --- |
| **A** `sda-generic-llm-connector-port.v1` | **0** | none. The blueprint `obtain-governed-model-response-blueprint.v1` (version 20) declares slot `llm-connector` in `$.semantics.nodes[4].providerSlot` (`{"mode":"projected-capability-invocation","portId":"llm-connector-port"}`) but the slot has no `slot_port_requirement`, no `provider_slot_operation`, no `provider_binding` (probe `25`/`29`). The platform capability (`capability_pk 100391`, version 150544) **and** provider `ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector` (`provider_pk 28`, definition 28, `provider_capability_implementation` linked) already exist (probe `27`/`28`) â€” the prior report's gap 2 is stale on this point. | â€” |
| **B** `sda-governed-http-exchange-port.v1` | 9 | `observe-governed-http-exchange-port` (namespace `sidefx:capability:observe-governed-http-exchange`, version 508); `observe-equity-price-exchange`; `observe-fallback-price-exchange`; `observe-finance15-price-exchange`; `observe-speech-provider-http-port`; dispatch-pair demo | `$.semantics.configuration.credentialInjectionRules[0].id/headerName`, `$.semantics.configuration.endpointAuthorities[0].endpointAuthorityDigest/urlPrefixes/methods` |
| **C** `sda-projected-capability-invocation-port.v2` | 70 | `obtain-governed-model-response-port` (version 2836), `bind-credential-port`, `observe-http-port`, `project-request-body-port`, `normalize-provider-protocol-port`, `project-provider-protocol-port`, `bind-gemini-os-credential-port`, `bind-openai-os-credential-port`; retired siblings `obtain-scenario-meaning-testimony` / `obtain-scenario-solution-testimony` (`bindingRef` null, no `declaredApplication`) | `bindingDigest`, `capabilityAuthorityDigest`, `requestPath`, `lineageMode` (`retain-nested-execution`), `resultMode`, `resultPath`, `declaredApplication{bindingDocument,executionPlanDocument,fixturesDocument,mechanicalSterilityDocument,nestedApplications}`, legacy `bindingRef`/`bindingBase` |
| **D** `sda-authority-transformation-port.v1` | many (live) | `build-agent-model-request-port` (version 2537), `decide-agent-route-port`, `model-invoker-port` (version 73), `construct-projected-model-invocation-port`, `determine-model-provider-fallback-port` | `$.semantics.configuration.transformationAuthorityRef`, `$.semantics.configuration.transformationId` (the `declare-run-declared-graph-capability.sql:27` form also uses `configuration.providerId` for graph-read ports) |

The live placement chain for the model lane (probe `23`, `29`):
`request-capability-from-objective` / `decide-agent-route` operation ordinals 1-2 are **invoke-scenario** links to
`obtain-governed-model-response` (target version 446); inside that capability, scenario `obtain-governed-provider-testimony`
invokes C ports ordinals 0-11 (authority version 461, all `RESOLVED`, all selected); `execute-projected-model-provider-attempt`
holds the 6-port C child; B's live model-lane port is `observe-governed-http-exchange-port` reached through the child's nested
`observe-governed-http-exchange/projected/application-binding.node.json`.

### 0.4 Admitted writers today (only two, and their limits)

From the selected `sda-kernel-boot-data-access.v1` authority (`E:sql/migrations/declare-change-family-admission.sql:87,98`):

- `provider-binding` (`provider-binding-change.v1`): `model.install_provider_binding_change` (`E:sql/migrations/declare-provider-binding-change-install.sql:40-487`).
  It **creates** provider route transformations (D form), a credential-reference port (`sda-external-credential-reference-binding-port.v1`),
  a **B** exchange port, a D exchange-request port, a D selection port, the authority version/operations/invocations, and the provider-slot
  blueprint. The document cannot choose an arbitrary `platformCapabilityId` (the five IDs are fixed by the installer) and it cannot author A/C ports.
  It is idempotent by route binding name: a same-route document returns `already_installed` and writes nothing
  (`:137-142`), so it cannot revise an installed route.
- `scenario-registration` (`scenario-registration-change.v1`): `model.install_scenario_change` (`E:sql/schema/install-scenario-change.sql:4-67`).
  It reuses the selected bytes of one existing port binding (`$.portBindings[0].portId`) and writes scenario/faces/authority/fixtures plus the
  `<scenarioId>.change.v1` AUTHORITY receipt. It cannot revise (`SCENARIO_CHANGE_REVISION_NOT_ADMITTED`, `:22-28`) and is pinned to
  `say-hello-world` by the admitted observation read.

Everything else below that uses `model.put_semantic_definition`, `model.declare_scenario`, `model.bind_provider`,
`model.normalize_transformation_expression`, etc. is **procedurally live but migration-only**: no admitted change kind invokes them,
so the write must ride a migration (or an uncommitted preflight) exactly as the cited precedent did.

---

## Mechanism A â€” `sda-generic-llm-connector-port.v1` (external connector)

Runtime contract (SDA, verified): required config strings `connectorAuthorityRef`, `requestPath`, `lineageMode` (must be
`retain-external-execution`), `credentialsMode` (must be `external-reference-only`); optional `resultPath`.
Evidence: `SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:56-99`;
registry entry `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`
(`kind:"direct"`, `invocation:"llm"`, `defaultResponseProvider: obtainGenericModelResponse`);
platform capability `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`.
Credentials are the connector's own `provider-authority.json` + process environment (`CONNECTOR:config/provider-authority.json:3-18`);
there are **no estate credential-authority rows or JSON keys** for A.

### CREATE (ordered)

```sql
-- @estate resolved; @capability_id = scenario capability; @port_id = '<scenarioId>.<purpose>-model-port'
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @capability_id nvarchar(400)=N'@capability_id';
DECLARE @port_id nvarchar(400)=N'@port_id';
DECLARE @namespace nvarchar(400)=N'sidefx:capability:'+@capability_id;

-- A0 (DERIVED â€” converge-node-consumer-plan.sql:25-32; run only if absent). In this estate the provider row
-- and platform-capability link already exist (probe 27/28), so A0 is a verification, not a write:
SELECT p.provider_pk, pd.provider_definition_pk
FROM model.provider p JOIN model.provider_definition pd ON pd.provider_pk=p.provider_pk
WHERE p.provider_id=N'ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector';
-- If absent, declare the provider catalog row first:
-- EXEC model.put_semantic_definition 'PROVIDER',N'sidefx:providers',N'ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector',
--  N'{"capabilities":[{"capabilityId":"sda-generic-llm-connector-port.v1","conformanceRef":"languages/typescript/runtimes/node/generic-llm-connector-port.conformance.test.mjs","implementationRef":"languages/typescript/runtimes/node/generic-llm-connector-provider.mjs","kind":"event-port","projectionTarget":"node","provider":"ScenarioKernel.NodePlatform.Cognition.GenericLlmConnector","providesMechanics":["event-port-invocation","governed-model-invocation","external-credential-reference","model-execution-lineage"],"status":"ADMITTED"}],"catalogType":"sda-platform-capability-catalog.v1"}',
--  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;
-- INSERT model.provider(...); INSERT model.provider_definition(...);
-- INSERT model.provider_capability_implementation(provider_definition_pk,capability_version_pk,'PLATFORM',...)  -- link to 150544

-- A1 (EXISTING PROCEDURE â€” declare-scenario.sql:2-35): the port envelope carries the whole placement.
DECLARE @semantics nvarchar(max)=N'{"portId":"@port_id","platformCapabilityId":"sda-generic-llm-connector-port.v1",
 "configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json",
 "requestPath":"modelRequest","lineageMode":"retain-external-execution","credentialsMode":"external-reference-only",
 "resultPath":"modelEvidence"}}';
DECLARE @object bigint,@definition bigint,@digest binary(32);
EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;

-- A2 (DERIVED â€” bind_provider :1027-1028; installer :321-326): port identity + content-addressed version.
DECLARE @port bigint=(SELECT port_pk FROM model.port WHERE semantic_object_pk=@object);
IF @port IS NULL
BEGIN
 INSERT model.port(namespace_pk,port_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,@port_id,@object,'PORT' FROM model.semantic_object WHERE semantic_object_pk=@object;
 SET @port=SCOPE_IDENTITY();
END
DECLARE @port_version bigint=(SELECT port_version_pk FROM model.port_version WHERE semantic_object_definition_pk=@definition);
IF @port_version IS NULL
BEGIN
 INSERT model.port_version(port_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
  port_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@port,@object,@definition,@digest,'consumer-interface-authority.v1','PORT',@definition,N'');
 SET @port_version=SCOPE_IDENTITY();
END

-- A3a (EXISTING PROCEDURE, preferred when the capability has global contracts â€” declare-scenario.sql:68-251):
EXEC model.declare_scenario
  @capability_id=N'@capability_id',
  @scenario=N'{"scenarioId":"@scenario_id","name":"@name","inputId":"@input_id",
    "inputContract":"@input_contract.v1","eventId":"@event_id","eventAuthority":"@event_authority.v1",
    "outcomeId":"@outcome_id","outcomeContract":"@outcome_contract.v1","given":"@given","when":"@when","then":"@then",
    "terminal":true,"root":true,"variants":["@variant"]}',
  @operations=N'[{"operationId":"@scenario_id.0","kind":"invoke-port","portId":"@port_id"}]',
  @port_bindings=N'[{"portId":"@port_id","platformCapabilityId":"sda-generic-llm-connector-port.v1",
    "configuration":{"connectorAuthorityRef":"../../generic-llm-connector/config/provider-authority.json",
    "requestPath":"modelRequest","lineageMode":"retain-external-execution","credentialsMode":"external-reference-only",
    "resultPath":"modelEvidence"}}]';
-- declare_scenario re-uses A1's digest (same semantics => same definition) and writes execution_operation +
-- operation_port_invocation at declare-scenario.sql:140-148, then re-points at :150-155.

-- A3b (DERIVED, when the capability's contracts are capability-scoped and declare_scenario cannot resolve them â€”
-- see add-equity-price-fallback-route.sql:103-106): append the operation and invoke the port on a re-minted authority.
DECLARE @authority_envelope nvarchar(max)=N'{"address":{"id":"@capability_id.v1","kind":"EXECUTION_AUTHORITY",
 "namespace":"'+@namespace+N'"},"format":"sidefx-semantic-definition.v1",
 "semantics":{"authority":{"id":"@capability_id.v1","operations":[
   {"operationId":"@scenario_id.0","kind":"invoke-port","portId":"@port_id"}],
   "owningScenarioId":"@scenario_id"}}}';
-- content-object + semantic_object_definition + estate_definition + execution_authority_version + execution_operation +
-- operation_port_invocation + UPDATE model.scenario_event SET execution_authority_version_pk=...  (verbatim pattern:
-- E:sql/migrations/declare-agent-relevance-filter.sql:299-338; port form E:sql/migrations/add-equity-price-fallback-route.sql:133-180)

-- A4 (DERIVED â€” declare-equity-provider-slot-requirements.sql:81-93; installer :431-443): provider-slot rows.
-- Only when the placement must be resolvable as a provider slot:
--   INSERT model.blueprint_node(...) VALUES(...,'provider-slot','PROVIDER',@ordinal,@port_definition,'PORT',...);
--   INSERT model.provider_slot(blueprint_version_pk,slot_id,owner_node_pk,...);
--   INSERT model.slot_port_requirement(provider_slot_pk,@port_version,0,N'event-port',...);
--   INSERT model.provider_slot_operation(provider_slot_pk,@execution_operation_pk,...);
-- plus slot_profile_requirement/provider_binding_scope/provider_port_implementation/provider_binding/
-- binding_port_implementation (same file :96-130) and the digest re-mint of model.blueprint_version.
```

### READ (validated; 0 rows today is the correct A state)

```sql
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
SELECT 'read_a' AS result_set,p.port_id,n.namespace_id,
 JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId') AS platform_capability_id,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.connectorAuthorityRef') AS connector_authority_ref,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.requestPath') AS request_path,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.lineageMode') AS lineage_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.credentialsMode') AS credentials_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultPath') AS result_path,
 (SELECT COUNT(*) FROM model.operation_port_invocation i
   JOIN model.port_version v ON v.port_version_pk=i.port_version_pk WHERE v.port_pk=p.port_pk) AS operation_links
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
WHERE JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId')=N'sda-generic-llm-connector-port.v1';
-- plus the slot reference READ (probe 29): READ read_slot returns has_port_requirement/has_operation/has_provider_binding=0
-- for blueprint obtain-governed-model-response-blueprint.v1, slot llm-connector.
```

### UPDATE

- (a) **Model switch** â€” in-place JSON update per the switch-credential precedent: A's model identity lives in the connector package's
  `provider-authority.json`, not in the estate, so an estate model switch means editing `connectorAuthorityRef`/`requestPath` (or the
  external file). Writer: re-`put_semantic_definition 'PORT'` + new `port_version` + relink (DERIVED `switch-credential-authorities-to-vault.sql:116-132`).
  A model-id switch *inside* A is **PROPOSED** (no estate writer; the connector is external).
- (b) **Credential rotation** â€” N/A in the estate: the connector reads process env / its own authority (SDA provider `:39-53`). No row, no writer.
- (c) **Endpoint digest change** â€” N/A in the estate: no `endpointAuthorities[]` for A. The connector owns transport.

### DELETE / RETIRE

```sql
-- A-R1 (DERIVED â€” declare-agent-relevance-filter.sql:299-338 inverse; add-equity-price-fallback-route.sql:133-180):
-- re-mint the authority without the A operation, then re-point the event.
-- A-R2 (DERIVED â€” compose-declared-projection-chain-bindings.sql:203419-203432 shape): clear the port's binding keys
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.connectorAuthorityRef',NULL);
--   EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@semantics,...;
--   INSERT model.port_version(...); UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
-- A-R3 (PROPOSED; nearest guard is free-contract-admission-ports.sql:65-72 PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT):
--   delete model.port / model.port_version only when no operation_port_invocation references any version.
-- A-R4 (DERIVED â€” refresh-os-credential-binding-digest.sql:69-71 AND scaffold_capability REPLACE :209-210):
--   DELETE ed FROM model.estate_definition ed WHERE ed.semantic_object_definition_pk=@superseded;  -- de-select
--   DELETE pv FROM model.port_version pv WHERE ...; DELETE p FROM model.port p WHERE ...;          -- only when unreferenced
```

### Classification / today-vs-needed (A)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE port+version+operation | A1-A3 EXISTING PROCEDURE (`put_semantic_definition`, `declare_scenario`), A2/A4 DERIVED, A0 verification | **migration-only** (no admitted kind invokes them; A is undeclared) |
| READ | SELECTs, validated | any SQL/read surface |
| UPDATE | DERIVED for path/config re-mint; PROPOSED for model-id switch | migration-only |
| RETIRE | DERIVED for operation removal/binding clear; PROPOSED for port delete guard | migration-only |
| Missing writer | A's model-id switch and port-delete guard | see top-3 |

---

## Mechanism B â€” `sda-governed-http-exchange-port.v1` (governed HTTP)

Runtime contract: the port's `$.semantics.configuration` carries `credentialInjectionRules[]` and
`endpointAuthorities[]` (`{endpointAuthorityDigest,urlPrefixes,methods,allowedRequestHeaders,allowedResponseHeaders}`);
the request/response payload shapes are declared in the route transformations, not in the port. Evidence: installer
`E:sql/migrations/declare-provider-binding-change-install.sql:294-298`; live `observe-governed-http-exchange-port`
(probe `29`, injection `gemini-x-goog-api-key.v1` header `x-goog-api-key`, endpoint digest
`sha256:57ab352b...c04`, prefix `https://generativelanguage.googleapis.com/`).

### CREATE (ordered) â€” admitted path

```sql
-- B0 (EXISTING PROCEDURE, ADMITTED property-binding): one document installs the whole route.
-- Document shape verified against E:sql/migrations/install-finance15-equity-fallback.sql:43-82 (live installed call).
EXEC model.install_provider_binding_change @document = N'{
 "contractId":"provider-binding-change.v1",
 "providerId":"@provider_id","capabilityId":"@capability_id",
 "outcomeContractId":"@outcome_contract.v1","bindingId":"@binding_id",
 "route":{"routeId":"@route_id","resolvedDisposition":"@RESOLVED_DISPOSITION"},
 "endpoint":{"host":"@host","method":"@METHOD","pathPrefix":"@/path?",
   "requestTemplate":"https://@host/@path?k={value}",
   "safeHeaders":{"@safe-header":"@value"},
   "allowedResponseHeaders":["content-type"],
   "timeoutMilliseconds":15000,"maxResponseBytes":262144},
 "credential":{"referenceName":"@VAULT_REFERENCE","injectionRuleId":"@rule.v1",
   "headerName":"@Header-Name","source":"vault","storeLocator":"%LOCALAPPDATA%\\sfx\\vault",
   "lifetimeMilliseconds":15000},
 "effectScope":"ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
 "nativeShape":"@native.shape",
 "mapping":{"@canonicalField":"@native.shape.@nativeField","@canonicalField2":"request:payload.@field"},
 "observedSample":{...},
 "preflight":{"input":{"contractId":"@input_contract.v1","payload":{...}}},
 "verify":{"capabilityId":"@capability_id","input":{...}}
}';
-- Installer write set when not already_installed (all EXISTING PROCEDURE internals):
--   provider upsert via model.add_provider                       :107-109
--   route transformations + normalize_transformation_expression  :144-279
--   route ports: D build, credential-reference, D exchange-request, B observe, D select  :281-329
--     D port config  {"transformationAuthorityRef":"semantic-transformation.authority.json","transformationId":"..."} :302-306
--     credential port config {"credentialAuthorities":[{...injectionRule...}]}          :285-289
--     B port config  {"credentialInjectionRules":[...],"endpointAuthorities":[...]}     :294-298
--   authority version + operations + operation_port_invocation    :331-380
--   scenario_event re-point                                       :382-383
--   provider-slot blueprint re-declare (nodes/slots/requirements/bindings) :385-481
-- Result: provider_change_installed                               :484
```

```sql
-- B1 (DERIVED, migration-only alternative â€” add-equity-price-fallback-route.sql:65-180, kept for
-- capabilities whose contracts are capability-scoped and for route data the admitted shape does not carry):
-- 1. declare the route transformations (put_semantic_definition 'TRANSFORMATION' + model.transformation +
--    model.transformation_version + normalize_transformation_expression)  (:65-98)
-- 2. declare every port, including the B port:
--    @binding = {"portId":"@port_id","platformCapabilityId":"sda-governed-http-exchange-port.v1",
--                "configuration":{"credentialInjectionRules":[...],"endpointAuthorities":[...]}};
--    EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@binding,...;  (:100-131)
--    INSERT model.port / model.port_version when new.                                (:114-127)
-- 3. mint the authority: execution_authority_version + execution_operation + operation_port_invocation;
--    UPDATE model.scenario_event SET execution_authority_version_pk=@authority_version.        (:133-180)
-- 4. provider-slot rows: B2 below.

-- B2 (DERIVED â€” declare-equity-provider-slot-requirements.sql:39-133; same block as installer :422-481):
--    blueprint + blueprint_version + blueprint_node('provider-slot') + provider_slot +
--    slot_port_requirement(role 'event-port') + provider_slot_operation + slot_profile_requirement +
--    provider_binding_scope + provider_port_implementation + provider_binding + binding_port_implementation.

-- B3 credential/endpoint rows: THERE ARE NONE. credentialAuthorities[] and endpointAuthorities[] are JSON keys
-- inside the port definition (or the credential-reference port's definition); verified by table list (probe 01)
-- and by the rotation migration reading/writing them with JSON_VALUE/JSON_MODIFY only.
```

### READ (validated, live rows)

```sql
SELECT 'read_b' AS result_set,p.port_id,n.namespace_id,pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.credentialInjectionRules[0].id') AS injection_rule_id,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.credentialInjectionRules[0].headerName') AS injection_header,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.endpointAuthorities[0].endpointAuthorityDigest') AS endpoint_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.endpointAuthorities[0].urlPrefixes[0]') AS url_prefix,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest,
 (SELECT COUNT(*) FROM model.operation_port_invocation i WHERE i.port_version_pk=pv.port_version_pk) AS operation_links
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
WHERE JSON_VALUE(d.definition_json,'$.semantics.platformCapabilityId')=N'sda-governed-http-exchange-port.v1'
  AND p.port_id=N'observe-governed-http-exchange-port';
-- Validated: 1 row, injection gemini-x-goog-api-key.v1 / x-goog-api-key, digest 57ab352b...c04,
-- prefix https://generativelanguage.googleapis.com/, operation_links=1 (capability observe-governed-http-exchange).
-- Credential reference rows for the effect scope are on the credential port, e.g. live:
--   bind-speech-provider-credential-port @$.semantics.configuration.credentialAuthorities (probe 21; version 2290)
```

### UPDATE

```sql
-- U-B1 credential rotation (reference/source/rule) â€” DERIVED (switch-credential-authorities-to-vault.sql:93-132):
-- read @semantics = $.semantics of the selected credential-reference port definition;
-- for each authority whose referenceName = @reference_name:
--   SET @authorities=JSON_MODIFY(@authorities,N'$['+@i+N'].referenceName',@new_reference);
--   SET @authorities=JSON_MODIFY(@authorities,N'$['+@i+N'].source',N'vault');
--   SET @authorities=JSON_MODIFY(@authorities,N'$['+@i+N'].storeLocator',N'%LOCALAPPDATA%\sfx\vault');
--   -- injection rule change also edits .injectionRule.id / .injectionRule.headerName
-- SET @semantics=JSON_MODIFY(@semantics,'$.configuration.credentialAuthorities',JSON_QUERY(@authorities));
-- EXEC model.put_semantic_definition 'PORT',@ns,@port,@semantics,...;
-- INSERT model.port_version(...); UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
-- In-place JSON update of a selected definition row: NOT POSSIBLE (definitions are append-only; selection is newest/membership).
-- The only in-place path is deleting the superseding estate_definition link (DERIVED refresh-os-...:69-71).

-- U-B2 endpoint digest change â€” PROPOSED (no single writer; three JSON sites):
--   (1) B port $.semantics.configuration.endpointAuthorities[0].endpointAuthorityDigest (+ urlPrefixes when host/path moves)
--   (2) credential port $.semantics.configuration.credentialAuthorities[*].endpointAuthorityDigests[*]
--   (3) authority transformation provider list: the model lane's provider entries live inside
--       resolve-model-alias-embodiment.v1 (endpointAuthorityDigest per provider) â€” E:sql/migrations/order-model-protocol-transformation-bindings.sql:26-31
--   Each site is a port/transformation re-mint + version + relink (DERIVED switch-credential-...:116-132; order-model-...:26-31).

-- U-B3 route revision (new host/method/path/template/credential on an installed route) â€” PROPOSED.
-- Today the same routeId returns already_installed and writes nothing
-- (declare-provider-binding-change-install.sql:137-142). Workaround: install a new bindingId/routeId
-- (append-only fallback chain, add-equity-price-fallback-route.sql:3-11).
```

### DELETE / RETIRE

```sql
-- B-R1 remove the operation link (DERIVED â€” declare-agent-relevance-filter.sql:299-338 / add-equity-price-fallback-route.sql:133-180):
--   re-mint the authority without the B port's operations; UPDATE model.scenario_event.
-- B-R2 free the port's providerId/estateProvider keys and delete an unreferenced provider
--   (DERIVED â€” delete-obsolete-estate-provider-ports.sql:41-86):
--   SET @sem=JSON_MODIFY(@sem,'$.configuration.providerId',NULL);
--   SET @sem=JSON_MODIFY(@sem,'$.configuration.estateProvider',NULL);
--   ... put/version/relink ...
--   DECLARE @referencing int=(SELECT COUNT_BIG(*) FROM analysis.v_selected_semantic_definition d
--    WHERE d.estate_model_pk=@estate AND d.object_kind='PORT'
--     AND EXISTS (SELECT 1 FROM @ids i WHERE d.definition_json LIKE N'%'+(i.provider_id COLLATE Latin1_General_100_BIN2_UTF8)+N'%'));
--   IF @referencing>0 THROW 51000,'PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT',1;   -- the one real reference guard
--   DELETE pd FROM model.provider_definition pd JOIN model.provider p ON p.provider_pk=pd.provider_pk WHERE ...;
--   DELETE p FROM model.provider p WHERE ...;
-- B-R3 remove the route from the authority and (only when unreferenced) the port/slot rows â€”
--   PROPOSED for the slot-delete order; nearest deletion of an unreferenced port chain is scaffold_capability
--   REPLACE (E:sql/schema/authoring-procedures.sql:195-222, deletes operation_port_invocation, execution_operation,
--   execution_authority_version, port_version, port). No dedicated port guard exists (`remove_mechanic` analog absent).
```

### Classification / today-vs-needed (B)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE | EXISTING PROCEDURE (`install_provider_binding_change`) â€” one admitted document | **admitted today** for a new route on an existing capability (`provider-binding`); B1/B2 DERIVED migration-only alternative |
| READ | SELECTs, validated | any SQL |
| UPDATE credential source/rule | DERIVED migration-only | migration-only |
| UPDATE endpoint digest / route revision | PROPOSED | migration-only (three-site digest edit or a new route id) |
| RETIRE | DERIVED for authority/operation removal and provider delete; PROPOSED for slot rows and port guard | migration-only |

---

## Mechanism C â€” `sda-projected-capability-invocation-port.v2` (projected model child)

Runtime contract (verified live and SDA): required `bindingDigest`, `capabilityAuthorityDigest`, `requestPath`,
`lineageMode` (must be `retain-nested-execution`); `resultPath` required unless `resultMode:"replace-carrier"`;
either `declaredApplication{bindingDocument,executionPlanDocument,fixturesDocument,mechanicalSterilityDocument,nestedApplications}`
or legacy `bindingRef` (+`bindingBase`); optional `invocationCondition{path,equals,whenFalse:"preserve-carrier"}`.
Evidence: `SDA:languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:54-108`; live
`obtain-governed-model-response-port` (probe `29`). **Credential authorities are not a key of the C port**; in the live
model lane they ride the nested child application documents (and, for other capabilities, a separate
`sda-external-credential-reference-binding-port.v1` port, e.g. `bind-speech-provider-credential-port`).

### CREATE (ordered)

```sql
-- C0 (DERIVED â€” compose-declared-projection-chain-bindings.sql:203254-203259): the nested application documents.
-- Each document is authored as text, digest-pinned, and embedded as JSON strings:
-- @app_observe_http = '{"bindingDocument":"'+STRING_ESCAPE(@binding_document,'json')+'",
--   "executionPlanDocument":"'+STRING_ESCAPE(@plan_document,'json')+'",
--   "fixturesDocument":"'+STRING_ESCAPE(@fixtures_document,'json')+'",
--   "mechanicalSterilityDocument":"'+STRING_ESCAPE(@sterility_document,'json')+'"}'
-- @app_child = @app_observe_http + ',"nestedApplications":{...}'   (recursion for the credential child)

-- C1 (EXISTING PROCEDURE â€” put_semantic_definition) + C2 (DERIVED â€” chain :203307-203317):
DECLARE @semantics nvarchar(max)=N'{"portId":"@port_id","platformCapabilityId":"sda-projected-capability-invocation-port.v2",
 "configuration":{"bindingDigest":"sha256:@binding_digest","capabilityAuthorityDigest":"sha256:@authority_digest",
 "lineageMode":"retain-nested-execution","requestPath":"@request_path","resultMode":"bind-outcome",
 "resultPath":"@result_path","declaredApplication":@app_child}}';
EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
INSERT model.port(namespace_pk,port_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,@port_id,@object,'PORT' FROM model.semantic_object WHERE semantic_object_pk=@object;   -- when new
INSERT model.port_version(port_pk,semantic_object_pk,semantic_object_definition_pk,definition_digest,
 port_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@port,@object,@definition,@digest,'consumer-interface-authority.v1','PORT',@definition,N'');       -- when new

-- C3a operation link as a port operation (EXISTING PROCEDURE â€” declare_scenario.sql:68-251, @operations/@port_bindings)
--   or DERIVED authority re-mint + operation_port_invocation (chain :203318).
-- C3b operation link as a child capability (DERIVED â€” declare-agent-relevance-filter.sql:334-338):
--   INSERT model.operation_scenario_invocation(execution_operation_pk,target_scenario_version_pk,
--     operation_kind,_owner_definition_pk,_canonical_pointer)
--   SELECT eo.execution_operation_pk,@model_target,'invoke-scenario',@authSod,eo._canonical_pointer
--   FROM model.execution_operation eo JOIN OPENJSON(@operations) o ON CONVERT(int,o.[key])=eo.ordinal
--   WHERE eo.execution_authority_version_pk=@eaVer AND JSON_VALUE(o.value,'$.kind')='invoke-scenario';

-- C4 (DERIVED â€” declare-equity-provider-slot-requirements.sql:81-130; installer :431-481): provider-slot rows as in A4.
-- C5 reshape a legacy bindingRef placement into a declared application (DERIVED â€” chain :203304-203307):
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.declaredApplication',JSON_QUERY(@application));
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingRef',NULL);
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingBase',NULL);
--   ... put/version/relink ...
```

### READ (validated, live rows)

```sql
SELECT 'read_c' AS result_set,p.port_id,n.namespace_id,pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.bindingDigest') AS binding_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.capabilityAuthorityDigest') AS capability_authority_digest,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.requestPath') AS request_path,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.lineageMode') AS lineage_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultMode') AS result_mode,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.resultPath') AS result_path,
 CASE WHEN JSON_QUERY(d.definition_json,'$.semantics.configuration.declaredApplication') IS NULL THEN 0 ELSE 1 END AS declared_application,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.bindingRef') AS legacy_binding_ref,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
WHERE p.port_id=N'obtain-governed-model-response-port';
-- Validated: version 2836, bindingDigest 8c8e99a9..., authorityDigest 752b661c..., requestPath
-- currentInvocationRequest, lineage retain-nested-execution, resultMode bind-outcome, resultPath
-- primaryModelEvidence, declared_application=1.
-- Operation link + admission state (validated, probe 29, 12 rows): capability obtain-governed-model-response,
-- scenario obtain-governed-provider-testimony, authority version 461, all authority_reference_state=RESOLVED,
-- authority_is_selected=1 (ordinals 0-11; the C ports at 2/3/5/8 are bind-gemini-os-credential-port,
-- bind-openai-os-credential-port, obtain-governed-model-response-port, obtain-fallback-model-response-port).
-- invoke-scenario link into the child capability (validated): request-capability-from-objective / decide-agent-route
-- ordinals 1-2 -> target obtain-governed-model-response (version 446).
```

### UPDATE

- (a) **Model switch** â€” the live model ids are data inside `resolve-model-alias-embodiment.v1` (conveyor providers
  `gemini-2.5-pro`/`gemini-2.5-flash`, `gpt-4.1-mini`) and `construct-projected-model-invocation.v1`. Switch =
  re-declare the transformation (**DERIVED** `order-model-protocol-transformation-bindings.sql:25-31`), then refresh the C
  child's `bindingDigest`/`capabilityAuthorityDigest` if the projected plan changed
  (**DERIVED** `refresh-model-invocation-composition-digest.sql:43-63`, same pattern `refresh-conveyor-composition-digest.sql`),
  then re-mint the C port_version and relink (`:52-63` / `switch-credential-...:116-132`).
  There is no writer that switches a model id from a declared procedure: `switch-scenario-author-model-after-declared-failure`
  exists only as a scenario name in evidence/docs, not as a writer (`E:docs/research/scenario-experiences/scenario-inventory.md`);
  the switch is a transformation edit. **PROPOSED** as a single operation.
- (b) **Credential rotation** â€” for a C port whose credential authority is a *separate* credential-reference port, rotation is the
  B/credential DERIVED pattern (`switch-credential-authorities-to-vault.sql:93-132`). For the model lane's nested child, the
  credential authority is inside the nested documents: rotation edits the nested document JSON and re-mints the child
  `bindingDigest` + the C port. **DERIVED for the separate-port form; PROPOSED for the nested-document form.**
- (c) **Endpoint digest change** â€” the nested `observe-governed-http-exchange` child carries the B port's endpoint digest;
  changing it re-mints that B child application and the C port's `bindingDigest`. **PROPOSED** (three-site problem, Â§B-U2).

### DELETE / RETIRE (validated live)

```sql
-- C-R1 fail-closed retire (DERIVED â€” compose-declared-projection-chain-bindings.sql:203419-203432):
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingRef',NULL);
--   SET @semantics=JSON_MODIFY(@semantics,'$.configuration.bindingBase',NULL);
--   EXEC model.put_semantic_definition 'PORT',@namespace,@declared,@semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
--   INSERT model.port_version(...) when new;
--   UPDATE model.operation_port_invocation SET port_version_pk=@version WHERE port_version_pk=@prevver;
-- Runtime then throws PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING / fails closed (provider :57-61).
-- Live proof: obtain-scenario-meaning-testimony and obtain-scenario-solution-testimony are version
-- 2842/2843 with bindingRef NULL and no declaredApplication (validated, probe 26).
-- C-R2 remove the operation link: C3a/C3b inverse (DERIVED); invoke-scenario targets are detached/relinked by
--   the FK drop/drop-restore in scaffold_capability REPLACE (authoring-procedures.sql:181-200).
-- C-R3 delete the placement row: as A-R3/A-R4 (PROPOSED guard + DERIVED delete order).
```

### Classification / today-vs-needed (C)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE | C1 EXISTING PROCEDURE, C0/C2/C3/C4/C5 DERIVED | **migration-only**; `scenario-registration` can name an existing C port but cannot create/revise it |
| READ | SELECTs, validated | any SQL; `model.inspect_capability` also returns port configuration |
| UPDATE model | DERIVED (transformation re-put + digest refresh + port re-mint) | migration-only; admitted kind absent |
| UPDATE credential/endpoint | DERIVED (separate credential port) / PROPOSED (nested docs) | migration-only |
| RETIRE | C-R1 DERIVED (fail closed, no receipt); C-R2 DERIVED; C-R3 PROPOSED | migration-only; no receipt |

---

## Mechanism D â€” `sda-authority-transformation-port.v1` (pure transformation)

Runtime contract: `$.semantics.configuration.transformationAuthorityRef` names the assembled
`semantic-transformation.authority.json` and `transformationId` names an `id` inside it; the assembly
(`E:sql/schema/assemble-execution-declarations.sql:122-130`) emits `$.transformations[]` from every declared
`model.transformation` reachable from the capability, and `analysis.v_capability_graph_source:62-65,86` carries
`semanticTransformations` to the compiler. The port's own `platformCapabilityId` is
`sda-authority-transformation-port.v1`; registry provider `semantic-transformation-evaluator.mjs`, invocation
`transformation` (`SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json`).
The `providerId` variant used by graph-read ports is a different form (`E:sql/migrations/declare-run-declared-graph-capability.sql:27`).

### CREATE (ordered)

```sql
-- D1 (EXISTING PROCEDURES + DERIVED â€” order-model-protocol-transformation-bindings.sql:25-31;
--     installer :246-279; declare-two-child-routing-proof.sql:140-157):
DECLARE @semantics nvarchar(max)=N'{"id":"@transformation_id","expression":@expression_ast}';
EXEC model.put_semantic_definition 'TRANSFORMATION',@namespace,@transformation_id,@semantics,
  @object OUTPUT,@definition OUTPUT,@digest OUTPUT;
DECLARE @transformation bigint=(SELECT transformation_pk FROM model.transformation WHERE semantic_object_pk=@object);
IF @transformation IS NULL
BEGIN
 INSERT model.transformation(namespace_pk,transformation_id,semantic_object_pk,object_kind)
 SELECT namespace_pk,@transformation_id,@object,'TRANSFORMATION' FROM model.semantic_object WHERE semantic_object_pk=@object;
 SET @transformation=SCOPE_IDENTITY();
END
DECLARE @version bigint=(SELECT transformation_version_pk FROM model.transformation_version
 WHERE semantic_object_definition_pk=@definition);
IF @version IS NULL
BEGIN
 INSERT model.transformation_version(transformation_pk,semantic_object_pk,semantic_object_definition_pk,
  definition_digest,expression_profile,object_kind,_owner_definition_pk,_canonical_pointer)
 VALUES(@transformation,@object,@definition,@digest,'json-expression-tree.v1','TRANSFORMATION',@definition,N'');
 SET @version=SCOPE_IDENTITY();
 EXEC model.normalize_transformation_expression @version;           -- EXISTING PROCEDURE :1046-1110
END

-- D2 (DERIVED â€” installer :300-306 / bind-credential...:175-186): the port envelope + version.
DECLARE @port_binding nvarchar(max)=N'{"portId":"@port_id","platformCapabilityId":"sda-authority-transformation-port.v1",
 "configuration":{"transformationAuthorityRef":"semantic-transformation.authority.json",
 "transformationId":"@transformation_id"}}';
EXEC model.put_semantic_definition 'PORT',@namespace,@port_id,@port_binding,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
-- INSERT model.port / model.port_version when new (same block as A2).

-- D3 (EXISTING PROCEDURE or DERIVED): operation link via declare_scenario @operations/@port_bindings
-- (declare-scenario.sql:140-155) or authority re-mint + operation_port_invocation
-- (declare-agent-relevance-filter.sql:299-338; add-equity-price-fallback-route.sql:133-180).

-- D4 optional attachment route (EXISTING PROCEDURE â€” model.add_mechanic :1121-1215): attach the
-- transformation expression field and rebuild the tree; model.remove_mechanic (:1224-1305) removes it.
```

### READ (validated; corrected join)

```sql
-- NOTE: transformation and port namespaces differ by namespace_kind. Join on namespace_id (probes 31/32).
SELECT 'read_d' AS result_set,p.port_id,n.namespace_id,pv.port_version_pk,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.transformationAuthorityRef') AS transformation_authority_ref,
 JSON_VALUE(d.definition_json,'$.semantics.configuration.transformationId') AS transformation_id,
 'sha256:'+LOWER(CONVERT(varchar(64),pv.definition_digest,2)) AS port_digest,
 tv.transformation_version_pk AS resolved_transformation_version,
 'sha256:'+LOWER(CONVERT(varchar(64),tv.definition_digest,2)) AS transformation_digest,
 CASE WHEN tv.transformation_version_pk=(SELECT MAX(v2.transformation_version_pk)
   FROM model.transformation_version v2 WHERE v2.transformation_pk=t.transformation_pk) THEN 1 ELSE 0 END AS transformation_is_selected
FROM model.port p JOIN model.identity_namespace n ON n.namespace_pk=p.namespace_pk
JOIN model.port_version pv ON pv.port_pk=p.port_pk
JOIN analysis.v_selected_semantic_definition d
  ON d.semantic_object_definition_pk=pv.semantic_object_definition_pk AND d.estate_model_pk=@estate
LEFT JOIN model.identity_namespace tn
  ON tn.namespace_id=n.namespace_id AND tn.namespace_kind='TRANSFORMATION'
LEFT JOIN model.transformation t ON t.namespace_pk=tn.namespace_pk
 AND t.transformation_id=JSON_VALUE(d.definition_json,'$.semantics.configuration.transformationId')
LEFT JOIN model.transformation_version tv ON tv.transformation_pk=t.transformation_pk
WHERE p.port_id IN (N'build-agent-model-request-port',N'model-invoker-port');
-- Validated: build-agent-model-request-port -> transformation build-agent-model-request (version 1573,
-- digest 8dd922b7..., selected); model-invoker-port -> transform-conveyor-evidence (version 62, selected).
```

### UPDATE

- (a) **Model switch** â€” not a D-port property. When the model switch is expressed as a D transformation (the live lane:
  `resolve-model-alias-embodiment.v1`), the writer is D1 with the new expression â€” **DERIVED**
  (`order-model-protocol-transformation-bindings.sql:25-31`), no new port version needed because the port only names the
  transformation id. No precedent in-place updates `$.semantics.configuration.transformationId`; a config change is the
  D2 re-mint + relink (**DERIVED**).
- (b) **Credential rotation** â€” N/A for pure D ports (`transformationAuthorityRef`/`transformationId` only). If the placement
  needs credentials it is not a D placement (use A/B/C).
- (c) **Endpoint digest change** â€” N/A for pure D; endpoint digests inside a *model-provider conveyor* transformation are
  expression data, so the change is D1 (transformation re-put).

### DELETE / RETIRE

```sql
-- D-R1 remove the operation link: D3 inverse (DERIVED re-mint without the operation).
-- D-R2 remove a mechanic attachment while keeping the transformation (EXISTING PROCEDURE):
EXEC model.remove_mechanic @capability_id=N'@capability_id',@output_field=N'@output_field';
--   It deletes the superseding attachment definitions only when they carry no source lineage
--   (authoring-procedures.sql:1259-1265) and rebuilds the tree (:1299).
-- D-R3 retire the port: clear configuration.transformationId? There is no binding key to clear; the real
--   retire is operation removal (D-R1) plus, when unreferenced, the port delete order of A-R3/A-R4 (PROPOSED guard).
```

### Classification / today-vs-needed (D)

| CRUD | Classification | Today |
| --- | --- | --- |
| CREATE transformation/port/operation | D1 EXISTING PROCEDURES + D2/D3 DERIVED | migration-only for a standalone placement; **provider-binding creates D route ports inside a B route** (admitted) |
| READ | SELECTs, validated (namespace_id join required) | any SQL |
| UPDATE model/expression | DERIVED (D1 re-put + normalize) | migration-only |
| RETIRE attachment | EXISTING PROCEDURE (`remove_mechanic`) | migration-only (no admitted kind); port retire DERIVED/PROPOSED |

---

## 1. Which CRUD runs today through an admitted change kind

| Operation | Admitted today | Route |
| --- | --- | --- |
| CREATE B route (+ its D ports, credential port, slots) on an **existing** capability | **yes** | `provider-binding` -> `model.install_provider_binding_change` |
| CREATE a new scenario referencing an **existing** port | **yes, pinned** | `scenario-registration` -> `model.install_scenario_change` (refuses revision; pinned capability/contracts) |
| CREATE A port | no | migration (`put_semantic_definition` + `port_version` + operation link) |
| CREATE C port | no | migration (chain pattern) |
| CREATE standalone D port | no | migration |
| CREATE provider catalog row | no (but A's provider already exists) | migration (provider installer route does it as a side effect) |
| READ placement/config/link/authorities | n/a | SQL, `model.inspect_capability`, declared `provider list/reveal` |
| UPDATE model id (live lane) | no | migration: transformation re-put + digest/port re-mint |
| UPDATE credential reference/rule/source | no | migration (`switch-credential-authorities-to-vault.sql` shape) |
| UPDATE endpoint digest (3 sites) | no | migration, no single writer |
| UPDATE an installed route (same `routeId`) | no (swallowed as `already_installed`) | install a new route id (append-only) |
| RETIRE operation link / binding (fail closed) | no | migration (authority re-mint or `bindingRef:null` re-mint) |
| DELETE provider | no | migration with `PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT` |
| DELETE port/version/slot | no | migration; no port-specific guard exists |

## 2. Top 3 missing SQL writers (minimal new surface)

1. **`model.install_model_placement_change(@document)`** â€” one admitted installer for `model-placement.v1` that creates A, C, and
   standalone D placements and their operation link: port envelope + `port_version` + `operation_port_invocation`/`operation_scenario_invocation`
   + optional slot rows, with provider/capability resolution and digest pinning. Generalizes `declare_scenario` (procedural) and
   `install_provider_binding_change` (admitted) into one revision-aware installer; new change kind `model-placement` (or
   `placement-binding`) with an observation read that verifies `platformCapabilityId` in {A,B,C,D}, configuration keys against the
   mechanism's runtime contract, and no secret-shaped material.
2. **`model.replace_port_configuration(@namespace,@port,@configuration_json)`** â€” re-mint the selected port definition, insert the
   `port_version`, re-point every `operation_port_invocation`, and assert the replacement is intentional (revision semantics). Covers
   model switch, credential rotation, endpoint digest change, and the `provider-binding` same-route revision gap. Nearest precedents:
   `switch-credential-authorities-to-vault.sql:93-132`, `refresh-model-invocation-composition-digest.sql:43-63`, `bind_provider:1008-1032`.
3. **`model.retire_model_placement(@namespace,@port,@disposition)`** â€” clear binding keys/invoke lifecycle for A/C/D, remove the
   operation link, detach membership with `DELETE model.estate_definition` (`refresh-os-credential-binding-digest.sql:69-71`),
   optionally delete slot/binding rows and the port when unreferenced, gated by a port-level guard (analog of
   `PROVIDER_STILL_REFERENCED_BY_SELECTED_PORT`, `free-contract-admission-ports.sql:65-72`) and a receipt (the admitted installers
   write AUTHORITY receipts; retirement today has none).

## 3. Validation log (all ROLLBACK; no COMMIT executed)

| Probe | Result |
| --- | --- |
| `20-placement-probe.sql` | live DB `sidefx`, estate 34; mechanism port counts by `platformCapabilityId` |
| `21/22/23/24` | live A/B/C/D rows and links; B ports 9; C 70; A 0; invoke-scenario links to `obtain-governed-model-response` |
| `25/26` | A slot empty (no port requirement/operation/binding); retired C siblings fail closed; `v_selected_semantic_definition` columns |
| `27/28` | A platform capability 100391/150544 and provider 28 already declared and linked |
| `29-final-read-validation.sql` | all four READ SELECTs execute; B row (digest 57ab352b...), C row (2836, declared app), C links (12, authority 461 RESOLVED selected), D target links, A slot state |
| `30/31/32` | transformation homes; **namespace_pk join fails across `namespace_kind`; namespace_id join is required** |

## 4. Source index

- Writers/procedures: `E:sql/schema/declare-scenario.sql:2,37,68,253`; `E:sql/schema/install-scenario-change.sql:4-67`;
  `E:sql/schema/authoring-procedures.sql:33,505,593,812,893,958,1046,1121,1224,1314,1438,1581,1722`;
  `E:sql/schema/assemble-execution-declarations.sql:122-161`; `E:sql/migrations/declare-json-authoring-surface.sql:81-223`.
- A: `SDA:.../generic-llm-connector-provider.mjs:39-100`; `SDA:.../generic-llm-connector-port.conformance.test.mjs:10-23`;
  `SDA:kernel/semantic-authority/consumer/sda-platform-capabilities.semantic-authority.json:412-425`;
  `SDA:kernel/semantic-authority/consumer/node-mechanic-registry.authority.v1.json:301-311`;
  `E:sql/migrations/converge-node-consumer-plan.sql:25-47`.
- B: `E:sql/migrations/declare-provider-binding-change-install.sql:40-487`; `E:sql/migrations/install-finance15-equity-fallback.sql:43-146`;
  `E:sql/migrations/add-equity-price-fallback-route.sql:57-209`; `E:sql/migrations/switch-credential-authorities-to-vault.sql:52-168`.
- C: `E:sql/migrations/compose-declared-projection-chain-bindings.sql:203254-203439`;
  `E:sql/migrations/refresh-model-invocation-composition-digest.sql:21-70`; `E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:89-187`;
  `SDA:.../projected-capability-invocation-provider.mjs:54-108`.
- D: `E:sql/migrations/order-model-protocol-transformation-bindings.sql:17-45`;
  `E:sql/migrations/declare-provider-binding-change-install.sql:246-329`; `E:sql/migrations/declare-two-child-routing-proof.sql:140-157`.
- Slots: `E:sql/migrations/declare-equity-provider-slot-requirements.sql:39-133`.
- Retire/guards: `E:sql/migrations/free-contract-admission-ports.sql:46-72`; `E:sql/migrations/delete-obsolete-estate-provider-ports.sql:41-86`;
  `E:sql/migrations/delete-orphaned-estate-read-providers.sql:29-50`; `E:sql/migrations/refresh-os-credential-binding-digest.sql:39-84`.
- Admission: `E:sql/migrations/declare-change-family-admission.sql:9-99`; `E:sql/schema/install-scenario-change.sql:18-28`;
  `E:sql/README.md:33-63`.
- Prior synthesis: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/{altitude-model-crud,analysis}.md`; this folder's
  `altitude-inspect-sql.md`, `altitude-write-sql.md`.

