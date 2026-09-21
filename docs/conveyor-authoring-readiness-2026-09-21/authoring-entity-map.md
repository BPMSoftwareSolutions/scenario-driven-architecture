# Authoring entity/row map — SFX estate: feature description to invocable capability

Research performed 2026-09-21 (read-only; no edits, no commits). Repos read:
`C:\lab\repos\sfx-embody` (estate SQL, migrations, docs) and
`C:\lab\repos\scenario-driven-architecture` (SDA; cited with the `SDA:` prefix).

Evidence rule: every claim cites `file:line`. Claims that are inference are marked
**[SPECULATION]**. A leading fact that bounds everything below: **no file in either
repo declares the `model`/`source` DDL**. There is no `CREATE TABLE` in either tree
(checked by content search); the target model is generated from `catalog.mjs`,
`schema.mjs`, `views.mjs` in the retired `sidefx-database` tree
(`sfx-embody/docs/canonical-feature-migration-gap.md:5-6`). The table/column names
below are therefore grounded in DML and DDL fragments (`ALTER TABLE`, FK lookups),
not in a repo-resident schema.

---

## A. Entity table map

### A.1 The authoring chain, in dependency order

| # | Entity / table | What a complete authoring write puts there | Writer (procedure or migration) | Evidence |
| --- | --- | --- | --- | --- |
| 1 | `source.estate_snapshot`, `source.estate_model`, `source.estate_model_rule`, `source.current_model` | generation + snapshot + mapping rule the writes belong to; `current_model` is pinned by `singleton_id = 1` | estate boot/normalization, not authoring procedures | `scaffold-hello-world.sql:32-34`; `authoring-procedures.sql:56`; `declare-scenario.sql:32,74,259` |
| 2 | `source.content_object` | content-addressed bytes for every envelope and schema (`content_digest`, `content_bytes`, `byte_length`) | `model.put_semantic_definition` (`declare-scenario.sql:24-25`); `scaffold_capability` (`authoring-procedures.sql:153-155,319-320,467,476,545-548`) | `declare-scenario.sql:22-25` |
| 3 | `model.identity_namespace` | namespace rows: kinds `CAPABILITY`,`SCENARIO`,`CONTRACT`,`FEATURE`,`MECHANIC`,`PROVIDER`,`FIXTURE`,`OBSERVABLE_CONDITION`; ids `sidefx:capabilities`,`sidefx:contracts`,`sidefx:features`,`sidefx:mechanics`,`sidefx:providers`, `sidefx:capability:<id>` | all minters (`declare-scenario.sql:10-14`; `authoring-procedures.sql:321-322,346-347`) | grep of namespace-kind literals in `sql/**`; `declare-scenario.sql:10-14` |
| 4 | `model.semantic_object` + `model.semantic_object_definition` | stable identity + content-addressed definition per `(kind, namespace, declared_id)` | `put_semantic_definition` (`declare-scenario.sql:15-31`); set-based in `scaffold_capability` (`authoring-procedures.sql:323-331`) | `declare-scenario.sql:15-31` |
| 5 | `model.estate_definition` | **membership** of one definition in the selected estate model (per-definition; this is the write that makes a definition live) | `put_semantic_definition` (`declare-scenario.sql:32-34`); `scaffold_capability` (`authoring-procedures.sql:332-337`) | `declare-scenario.sql:32-34` |
| 6 | `model.feature` | feature identity (`namespace_pk`,`feature_id`,`semantic_object_pk`,`object_kind='FEATURE'`); `capability.feature_pk` is NOT NULL and references it | `scaffold_capability` (`authoring-procedures.sql:346-350,489`) | `authoring-procedures.sql:344-345` explains the ordering requirement |
| 7 | `model.feature_version` | version rows, one per profile: `retained-feature-binding.v1` (manifest with `content_digest`,`source_class`,`source_path`) and `parsed-feature-declaration.v1` (name/description/content_digest/scenarios[]) | `scaffold_capability` (`authoring-procedures.sql:483-486`); `declare_capability_feature` (`declare-scenario.sql:276-284`) | target shape `canonical-feature-migration-gap.md:247-254,356-359` |
| 8 | `model.feature_scenario` | pins `(feature_version, scenario_pk, scenario_version_pk, ordinal)` | `scaffold_capability` (`authoring-procedures.sql:487`); `declare_capability_feature` (`declare-scenario.sql:281-283`) | same |
| 9 | `model.estate_capability_feature` | membership of the feature version in the capability version; `binding_role='CANONICAL'` | `scaffold_capability` (`authoring-procedures.sql:488`); `declare_capability_feature` updates it (`declare-scenario.sql:285`); `scaffold_estate_provider_capability`/`scaffold_composed_capability` upsert it (`authoring-procedures.sql:1562-1565,1702-1705`) | same |
| 10 | `model.capability_feature` | target canonical binding `(capability_version_pk, feature_version_pk, capability_pk, binding_role)`; UK for `CANONICAL` | **no authoring procedure writes it in-repo**; only `declare-equity-meaning.sql:168-169` inserts it | `canonical-feature-migration-gap.md:279-284`; `declare-equity-meaning.sql:168-169` |
| 11 | `model.capability` + `model.capability_version` + `model.estate_capability` | capability identity; version envelope; selection of the version by the current estate model | `scaffold_capability` (`authoring-procedures.sql:352-355`); `configure_interface` mints a version (`authoring-procedures.sql:728-736`); routing mint in `declare-two-child-routing-proof.sql:104-117` | same |
| 12 | `model.scenario`, `model.scenario_version`, `model.capability_scenario`, `model.capability_root_scenario` | scenario identity/version, capability-to-scenario pins, root selection | `scaffold_capability` (`authoring-procedures.sql:357-362`); `declare_scenario` (`declare-scenario.sql:169-210,241-249`) | same |
| 13 | `model.scenario_input`, `scenario_event`, `scenario_outcome`, `scenario_outcome_contract` | the scenario faces, each with its own semantic definition, contract/authority reference and `*_reference_state` | `scaffold_capability` (`authoring-procedures.sql:443-456`); `declare_scenario` (`declare-scenario.sql:196-209`) | same |
| 14 | `model.outcome_variant` | declared branches per scenario version: `variant_id`, `classification` (`success`/`failure`), `terminal` | `declare_scenario` upsert (`declare-scenario.sql:217-237`) | routing requirement `declare-two-child-routing-proof.sql:10-17`; classification migration `classify-equity-outcome-variants.sql:31-46` |
| 15 | `model.contract`, `model.contract_version`, `model.schema_object` | contract identity, version bound to a schema object and envelope (`$.semantics.schema_digest`), schema bytes in `content_object` | `declare_contract` (`declare-scenario.sql:37-66`); `scaffold_capability` (`authoring-procedures.sql:376-414`) | same |
| 16 | `model.port`, `model.port_version` | port identity/version; port envelope at `$.semantics` (platform capability id, configuration, e.g. `transformationAuthorityRef`/`transformationId`) | `declare_scenario` port cursor (`declare-scenario.sql:104-126`); `scaffold_capability` (`authoring-procedures.sql:417-422`); `bind_provider` re-mints (`authoring-procedures.sql:1013-1032`) | same |
| 17 | `model.transformation`, `model.transformation_version` | transformation identity/version; the **AST/program** lives in the envelope at `$.semantics.expression` under profile `json-expression-tree.v1` | `put_semantic_definition 'TRANSFORMATION'` (`declare-two-child-routing-proof.sql:141-156`); `scaffold_capability` (`authoring-procedures.sql:423-428`); `configure_mechanic` (`authoring-procedures.sql:552-556`) | profile literal `authoring-procedures.sql:426,555` |
| 18 | `model.transformation_root`, `model.transformation_expression_node`, `model.transformation_expression_child` | normalized AST/tree (node kind OBJECT/ARRAY/LITERAL, `member_kind`, `member_name`, `ordinal`, literal content pointer) | `model.normalize_transformation_expression` (`authoring-procedures.sql:1046-1110`); called by `add_mechanic` (`:1211`) and `remove_mechanic` (`:1299`) | `authoring-procedures.sql:1059-1106` |
| 19 | `model.execution_authority`, `execution_authority_version`, `execution_operation`, `operation_port_invocation`, `operation_scenario_invocation` | execution authority envelope (`$.semantics.authority.operations[]`), one operation row each, and the invocation binding (port or target scenario) | `scaffold_capability` (`authoring-procedures.sql:431-440`); `declare_scenario` (`declare-scenario.sql:127-155`); composition in `scaffold_composed_capability` (`authoring-procedures.sql:1655-1666`) | same |
| 20 | `model.fixture` | fixture declaration owned by a capability/scenario definition (`owner_definition_pk`) with input/expected | `model.add_example` (`authoring-procedures.sql:792-797`); `install_scenario_change` (`install-scenario-change.sql:46-59`) | same |
| 21 | `model.observable_condition` | declared observable condition owned by the capability definition | `scaffold_capability` (`authoring-procedures.sql:459-462`); re-pointed by `author_capability_meaning` (`authoring-procedures.sql:1762-1764`) | same |
| 22 | `model.provider`, `model.provider_definition`, `model.provider_capability_implementation` | provider identity/definition and the link to each supported platform capability version | `model.add_provider` (`authoring-procedures.sql:855-878`); `model.bind_provider` (`:1004-1006`); `scaffold_estate_provider_capability` (`:1467-1478`) | same |
| 23 | `model.provider_slot`, `model.slot_port_requirement`, `model.provider_binding_scope`, `model.provider_binding`, `model.binding_port_implementation`, `model.provider_port_implementation`, `model.binding_context` | provider-slot requirements and the concrete binding of slot -> port version -> provider implementation | migrations only, no authoring procedure: `declare-equity-provider-slot-requirements.sql:85-127`; `bind-declared-execution-delivery.sql:39-43`; `declare-provider-binding-change-install.sql:435-476` | same |
| 24 | Port-level **overlay bindings** | not a table: stored in the PORT envelope at `$.semantics.configuration.overlayBindings[]` (mechanicId -> providerProfileId/providerProfileDigest/implementationRef) | migrations via `JSON_MODIFY`: `declare-run-declared-graph-capability.sql:27`; `bind-credential-vault-mechanic-and-realization.sql:12,23,106-152`; `bind-projected-capability-invocation-and-composition-digests.sql:176-211` | same |
| 25 | `source.source_appearance`, `source.source_observation`, `source.declaration_observation` | retained-source provenance: appearance bytes+digest+path, observation, declaration identity; only the raw workshop path writes these | `scaffold-hello-world.sql:267-309` | same |
| 26 | `source.source_lineage` | lineage from each definition to an observation + mapping rule; required only by `source.validate_model` gate `G_LINEAGE_MEMBER` | `scaffold-hello-world.sql:566-573`; publication requirement `sidefx-architecture-decision-rubric.md:274` | same |
| 27 | `model.namespace_owner` | referenced by cleanup (`scaffold-hello-world.sql:254`) but **no INSERT exists in either repo** | unknown | [SPECULATION] normalization-side writer |

### A.2 Identity and envelope forms (the "semantic address")

- Every definition is a `sidefx-semantic-definition.v1` envelope:
  `{address:{id,kind,namespace}, format, semantics:{...}}` built by `put_semantic_definition`
  (`declare-scenario.sql:20-23`) or by hand in `scaffold_capability`
  (`authoring-procedures.sql:266-316`).
- Namespace ownership is digest-derived: `owner:sha256:<sha256(canonical address JSON)>`
  (`authoring-procedures.sql:234-237`; `scaffold-hello-world.sql:317-321`).
  Scenario faces live in `owner:sha256:<scenario digest>` (`declare-scenario.sql:185`).
- Canonical within-definition pointers (`_canonical_pointer`) carry the JSON path, e.g.
  `/semantics/scenario_members/<id>`, `/semantics/authority/operations/0`,
  `/variants/<ordinal>` (`authoring-procedures.sql:361,438,456`; `declare-scenario.sql:234`).
- The capability envelope `$.semantics` carries: `authority`, `cli`, `contributions`
  (manifest of fragment digests), `scenario_members` (scaffold form)
  (`authoring-procedures.sql:253-266`), later `routing`
  (`emit-declared-routing.sql:13-15`), and `author_capability_meaning` replaces
  `authority.userStory`/`experience` and **nulls** `cli` and `scenario_members`
  (`authoring-procedures.sql:1740-1744`).

### A.3 How the assembled/read path consumes the envelope

- `analysis.v_capability_execution_declaration` (view form) assembles the document set:
  `capability.authority.json` from `$.semantics.authority`
  (`assemble-execution-declarations.sql:97-101`), `interfaces.authority.json` CLI
  configuration from `$.semantics.cli` (`:49-51,148-161`), transformations from each
  transformation envelope's `$.semantics` (`:123-131`), port bindings from port
  `$.semantics` (`:156-160`), semantic graph from
  `analysis.capability_declared_transitions` (`:133-146`), `capability.feature` text
  from the selected feature version's `content_digest` (`:173-192`), contract catalog
  and schemas (`:194-208`), fixtures (`:210-218`).
- The runtime path is the TVF `analysis.capability_graph_source(@capability_id,
  @include_documents, @namespace_id)` returning `(estate_model_pk, capability_id,
  namespace_id, root_scenario_id, graph_source, cli_configuration, documents)`
  (`emit-declared-routing.sql:503-607`; function first parameterized in
  `optimize-capability-graph-source.sql:49-147`; estate-wide view re-emitted at
  `:152-160`; original view `assemble-capability-graph-source.sql:19-88`).
- Routing is declared at `$.semantics.routing` (`emit-declared-routing.sql:5-31`) and
  expanded by `analysis.capability_declared_transitions` (function `:80-147`) into
  `{transitionId, from{scenarioId,outcomeId}, to{scenarioId,inputId,contractId},
  semanticProgress, topologyKind, selectsVariant,...}`.
- SDA consumption: the kernel resolves read id `capability-authority`
  (`SDA:languages/typescript/src/kernel/bootstrap/authority-read.mjs:36`), whose
  declared T-SQL statement calls `analysis.capability_graph_source(...)` and takes
  `graph_source`, `cli_configuration`, `documents`
  (`declare-data-access-provider-change.sql:25`); `graph_source` is parsed in
  `authority-read.mjs:53-54`. `contractAuthorities` is pivoted from the contract
  catalog + schema documents (`optimize-capability-graph-source.sql:530-546`).
---

## B. Procedures and gates

### B.1 Installed authoring procedures (all participate in the caller's transaction; none BEGIN/COMMIT/ROLLBACK)

Source: `sql/schema/authoring-procedures.sql` unless noted. Procedure line = `CREATE OR ALTER` line.

| Procedure | Signature (required inputs bold) | Rows it creates/updates |
| --- | --- | --- |
| `model.scaffold_capability` :33-496 | `@capability_id`, `@greeting_template`, optional ids/contracts, `@on_exists='REPLACE'` (`:33-40`) | content_object (schemas, feature text, 15+ envelopes); identity_namespace; semantic_object(+definition); estate_definition; feature + feature_version x2 + feature_scenario; capability + capability_version + estate_capability; scenario + scenario_version + capability_scenario + capability_root_scenario; schema_object x2; contract + contract_version x2; port + port_version; transformation + transformation_version; execution_authority + version + execution_operation + operation_port_invocation; scenario_input/event/outcome/outcome_contract; observable_condition; estate_capability_feature; updates `model.capability.feature_pk` (`:153-155,319-355,357-362,376-428,431-440,443-462,464-489`) |
| `model.configure_mechanic` :505-585 | `@capability_id`, `@greeting_template` | new semantic_object_definition for the transformation; estate_definition; transformation_version; fixture definition refresh; no capability_version mint (`:547-556,574-578`) |
| `model.inspect_capability` :593-668 | `@capability_id` | read-only result sets (identity, assembled declarations, CLI, mechanic, example, unresolved refs) |
| `model.configure_interface` :677-741 | `@capability_id`, optional `@cli_json` / input/display parts | content_object; semantic_object_definition on the CAPABILITY object (`$.semantics.cli`); estate_definition; **new capability_version**; capability_scenario + capability_root_scenario re-pinned; updates estate_capability (`:717-736`) |
| `model.add_example` :749-801 | `@capability_id`, `@fixture_id`, `@input_json`, `@expected_json` | content_object; identity_namespace/semantic_object/semantic_object_definition (FIXTURE); estate_definition; model.fixture insert or update (`:778-797`) |
| `model.add_provider` :812-884 | `@provider_id` (+ optional capability/operation/config JSON) | content_object; identity_namespace PROVIDER; semantic_object(+definition); estate_definition; model.provider + provider_definition; provider_capability_implementation links (`:845-878`) |
| `model.configure_provider` :893-945 | `@provider_id` (+ optional parts) | new semantic_object_definition + estate_definition; new provider_definition; copies provider_capability_implementation links forward (`:924-941`) |
| `model.bind_provider` :958-1036 | `@capability_id`, `@mechanic_id` (=port id), `@provider_id` | provider_capability_implementation link; new PORT envelope definition + port_version; updates `operation_port_invocation.port_version_pk` (`:1004-1032`) |
| `model.normalize_transformation_expression` :1046-1110 | `@transformation_version_pk` | deletes and rebuilds transformation_root / _expression_node / _expression_child from `$.semantics.expression` (`:1059-1106`) |
| `model.add_mechanic` :1121-1215 | `@capability_id`, `@mechanic_id`, `@mode` REUSE/AUTHOR, `@output_field` | (AUTHOR) identity_namespace/semantic_object/definition for MECHANIC + estate_definition + mechanic + mechanic_version; new TRANSFORMATION definition + version; calls normalize (`:1155-1173,1196-1211`) |
| `model.remove_mechanic` :1224-1305 | `@capability_id`, `@output_field` | deletes superseding definition rows for the attachment (node/root/child, transformation_version, estate_definition, semantic_object_definition when no lineage), writes the without-field transformation version, re-normalizes (`:1249-1299`) |
| `model.configure_contract` :1314-1428 | `@capability_id`, `@face` INPUT/OUTCOME, add/remove property JSON | content_object; schema_object; semantic_object_definition; estate_definition; contract_version; updates `scenario_input.input_contract_version_pk` or `scenario_outcome_contract.contract_version_pk` (`:1388-1423`) |
| `model.scaffold_estate_provider_capability` :1438-1571 | `@capability_id`, `@provider_module`, `@provider_export`, `@input_contract`, `@input_schema`, `@outcome_contract`, `@outcome_schema` | calls `scaffold_capability`, then provider + provider_definition, port envelope (`sda-embodiment-plan-port.v1`, `configuration.providerId`), contracts/versions, feature_version + feature_scenario + estate_capability_feature, then `author_capability_meaning` (`:1454,1471-1528,1530-1567`) |
| `model.scaffold_composed_capability` :1581-1710 | `@capability_id`, contracts/schemas, `@targets` JSON array | calls `scaffold_capability`, then contracts, EXECUTION_AUTHORITY with one `invoke-scenario` operation per target + `operation_scenario_invocation` per target, re-points the scenario_event authority, feature rows, `author_capability_meaning` (`:1596,1604-1668,1670-1707`) |
| `model.author_capability_meaning` :1722-1773 | `@capability_id`, `@intent`, `@outcome` | rewrites CAPABILITY envelope (`authority.name/userStory/experience`, nulls `cli` and `scenario_members`); new semantic_object_definition + estate_definition; updates capability_version + estate_capability (drops and restores the pairing FK); re-points observable_condition owners; retires all but the newest feature_version (`:1738-1770`) |
| `model.put_semantic_definition` `declare-scenario.sql:2-35` | `@kind`, `@namespace`, `@id`, `@semantics` | identity_namespace; semantic_object; content_object; semantic_object_definition; estate_definition |
| `model.declare_contract` `declare-scenario.sql:37-66` | `@id`, `@schema` | content_object; schema_object; calls put_semantic_definition; contract; contract_version (`:44-65`) |
| `model.declare_scenario` `declare-scenario.sql:68-251` | `@capability_id`, `@scenario` JSON, `@operations` JSON, `@port_bindings` JSON | PORT definitions/versions from bindings; EXECUTION_AUTHORITY + version + execution_operation + operation_port_invocation (must cover every operation or throws); SCENARIO + version + faces + outcome contract; outcome_variant upsert; capability_scenario insert/update and `operation_scenario_invocation` re-point; capability_root_scenario when `root:true` (`:104-155,169-249`) |
| `model.declare_capability_feature` `declare-scenario.sql:253-286` | `@capability_id`, `@feature_text` | content_object for feature bytes; FEATURE definition via put_semantic_definition; feature_version (`parsed-feature-declaration.v1`); feature_scenario rows for the capability's current scenarios; updates estate_capability_feature (`:265-285`) |
| `model.install_scenario_change` `install-scenario-change.sql:4-67` | `@document` (`scenario-registration-change.v1`) | calls declare_scenario; FIXTURE definitions + model.fixture per `$.fixtures`; AUTHORITY receipt row (`scenarioId.change.v1`) (`:36-65`) |
| `model.declare_capability_document` `declare-json-authoring-surface.sql:81-230` | `@document` (`sidefx-capability-authority.v1`), `@on_unchanged` | delegates only: scaffold_capability (if absent), declare_contract per contract, declare_scenario per scenario, author_capability_meaning, configure_interface, then a CAPABILITY_DOCUMENT ledger definition (`:128-223`) |

### B.2 Validation / admission gates inside the procedures

| Gate | Where | Behaviour |
| --- | --- | --- |
| guard triggers are dropped by the writer | `authoring-procedures.sql:146-151`; `scaffold-hello-world.sql:148-162,193-200`; every migration header | triggers named `guard%`/`%immutable%` on `model`/`source` are dropped for the writer's transaction (e.g. `source.guard_content_object`, `model.guard_estate_capability`, `model.guard_capability_version`, `model.guard_scenario_version`) |
| JSON validity | `declare-scenario.sql:9,43`; `authoring-procedures.sql:693-694,759-760,823-825,968,1132,1326-1327` | THROW when `ISJSON` fails |
| scenario faces required | `declare-scenario.sql:87-88` | `SCENARIO_FACES_REQUIRED` unless id/event/authority/given/when/then present |
| contracts must already be selected | `declare-scenario.sql:90-98` | `SCENARIO_CONTRACT_NOT_DECLARED` |
| every operation must be bound | `declare-scenario.sql:146-148` | `SCENARIO_OPERATION_BINDING_NOT_DECLARED` |
| variants form/classification | `declare-scenario.sql:223-228` | accepts string or `{variantId,classification}`; classification limited to `success|failure`; id required |
| unchanged-document short circuit | `declare-json-authoring-surface.sql:111-126` | `UNCHANGED` disposition, writes nothing |
| document completeness | `declare-json-authoring-surface.sql:89-98,148,166-167` | format/id/scenarios/contracts/operations/portBindings required |
| scenario-change admission is external | `install-scenario-change.sql:10-12` | requires `@@TRANCOUNT=1`/`XACT_STATE()=1` and document `contractId='scenario-registration-change.v1'`; prior receipt must match exactly (`:22-28`); fixtures may not already be owned (`:54-55`); the admitted change family is resolved from declared data-access before the call (`declare-change-family-admission.sql:27`) |
| immutability guard (publication path) | `model.guard_estate_capability` throws `PUBLISHED_MEMBERSHIP_IMMUTABLE` (51003) on inserts into a PUBLISHED model | `sidefx-architecture-decision-rubric.md:275,284` (observed 51003) |
| lineage completeness | `source.validate_model` gate `G_LINEAGE_MEMBER` reads `source.source_lineage` | `sidefx-architecture-decision-rubric.md:274` |
| canonical-feature gates | `source.validate_canonical_features` with `G_CAPABILITY_CANONICAL_FEATURE`, `G_FEATURE_SCENARIO_OWNER`, `G_FEATURE_VERSION_OWNER`; later `G_FEATURE_VERSION_PIN`, `G_ROOT_IN_FEATURE`, `G_FEATURE_BYTES_BOUND`, `G_FEATURE_TAG_OWNER`, `G_SCENARIO_AUTHORED` | `canonical-feature-migration-gap.md:491-509` (gates 6.4) |
| publish selection | `source.publish_model` takes a writer lock and validates before selection; has no expected-predecessor argument | `canonical-feature-migration-gap.md:596-605` |
All gate names above occur only in docs (`sfx-embody/docs/**`); the `source.validate_model` / `publish_model` bodies are not in either repo (see F).

### B.3 The lifecycle wrapper

- `SDA:languages/typescript/src/kernel/bootstrap/run-migration.mjs:7-52` runs one migration on one connection, splits on `GO`, and does **not** wrap it in a transaction; it reports `COMMIT`/`ROLLBACK` from the file text (`:31-34`).
- `SDA:languages/typescript/src/kernel/bootstrap/invoke-from-transaction.mjs:14-28,70-146` applies a migration uncommitted, reads authority through declared reads and invokes (`:88-101`), then rolls back. The migration file must end in `ROLLBACK TRANSACTION;` (`:72-74`).
- Lifecycle narrative: `sql/README.md:34-63` (author one migration, dry run, preflight, install, verify through `sfx capability invoke`, commit).

---

## C. Minimum complete path (ordered steps)

For each step: the minimum rows/definitions and the procedure/migration that writes them.
Path "W" = workshop path writing directly into the current model after dropping guards
(`sidefx-architecture-decision-rubric.md:282-290`); path "P" = publication path creating
a BUILDING generation, validating and publishing (`canonical-feature-migration-gap.md:596-605`).

1. **Fix the model basis.** Rows: `source.current_model` (singleton), `source.estate_model`,
   `source.estate_snapshot`, one `source.estate_model_rule`. Writer: estate boot;
   resolved by the procedures (`authoring-procedures.sql:56`; `scaffold-hello-world.sql:32-34`).
   On path P additionally: new BUILDING estate_model + membership carry + `source.validate_model`
   + `source.publish_model` (doc only; rubric `:275,298`, canonical doc `:596-605`).
2. **Mint the identity/definition plumbing.** Per semantic fact: `model.identity_namespace`,
   `model.semantic_object`, `model.semantic_object_definition`, `source.content_object`,
   `model.estate_definition`. Writer: `model.put_semantic_definition`
   (`declare-scenario.sql:2-35`).
3. **Create the capability shell (and default feature).** `model.scaffold_capability`
   creates capability/scenario/port/transformation/authority/contracts/faces/feature x2 and
   the membership rows in one call (`authoring-procedures.sql:33-496`). Minimum inputs:
   `@capability_id`, `@greeting_template` (`:34-35`).
4. **Declare contracts and schemas** (if not the scaffold defaults):
   `model.declare_contract` -> content_object, schema_object, contract, contract_version
   (`declare-scenario.sql:37-66`). `model.configure_contract` revises properties and
   re-points the face (`authoring-procedures.sql:1314-1428`).
5. **Declare every scenario, its faces and its authority/ports**:
   `model.declare_scenario` per scenario. Writes PORT(s)+versions, EXECUTION_AUTHORITY +
   version + execution_operation + operation_port_invocation, SCENARIO + version,
   scenario_input/event/outcome/outcome_contract, outcome_variant, capability_scenario,
   capability_root_scenario (`declare-scenario.sql:68-251`). Root and child pattern:
   `declare-two-child-routing-proof.sql:174-188`.
6. **Author transformations (the AST)**. Either `model.put_semantic_definition
   'TRANSFORMATION'` + `model.normalize_transformation_expression`
   (`declare-two-child-routing-proof.sql:141-156`) or `model.add_mechanic` /
   `configure_mechanic` (`authoring-procedures.sql:1121-1215,505-585`). Rows:
   transformation, transformation_version (profile `json-expression-tree.v1`),
   transformation_root/node/child.
7. **Declare routing** (only for multi-scenario/branching capabilities): append
   `$.semantics.routing` to the capability envelope, mint a new capability_version and
   re-pin capability_scenario/root + estate_capability. No procedure: hand pattern
   (`declare-two-child-routing-proof.sql:82-117`; expansion `emit-declared-routing.sql:80-147`).
8. **Declare the interface / CLI display**: `model.configure_interface` writes
   `$.semantics.cli` and mints a capability_version (`authoring-procedures.sql:677-741`);
   the interface document is assembled from it (`assemble-execution-declarations.sql:148-161`).
   Scaffold already seeds a `$.semantics.cli` (`authoring-procedures.sql:93,266`).
9. **Author the capability meaning**: `model.author_capability_meaning` sets
   `$.semantics.authority.userStory/experience`, clears scaffold `cli`/`scenario_members`
   and retires redundant feature versions (`authoring-procedures.sql:1722-1773`).
10. **Bind the feature text/narrative**: `model.declare_capability_feature` stores the
    `.feature` bytes and writes `parsed-feature-declaration.v1` + `feature_scenario`
    (+ updates `estate_capability_feature`) (`declare-scenario.sql:253-286`). Note: this
    procedure does **not parse** Gherkin into scenarios; it pins the scenarios that
    `capability_scenario` already declares (`:269-283`).
11. **Add proof fixtures**: `model.add_example` (`authoring-procedures.sql:749-801`) or the
    `$.fixtures` block of `model.install_scenario_change` (`install-scenario-change.sql:46-63`).
12. **Bind providers/ports** (when execution needs one): `model.add_provider` /
    `model.bind_provider` (`authoring-procedures.sql:812-1036`); provider-slot binding rows
    via migrations (`declare-equity-provider-slot-requirements.sql:85-127`); overlay
    bindings via `$.configuration.overlayBindings` JSON_MODIFY
    (`bind-credential-vault-mechanic-and-realization.sql:106-152`).
13. **Feature membership / selection**: `model.estate_capability_feature` CANONICAL row +
    `model.feature_scenario` + `model.capability.feature_pk`. Written by scaffold
    (`authoring-procedures.sql:483-489`) or `declare_capability_feature`
    (`declare-scenario.sql:281-285`). The target `model.capability_feature` binding is
    not written by any authoring procedure (only `declare-equity-meaning.sql:168-169`).
14. **Lineage, only if path P validates**: one `source.source_lineage` row per definition
    to an observation; `scaffold-hello-world.sql:566-573`; required by `G_LINEAGE_MEMBER`
    (`sidefx-architecture-decision-rubric.md:274`).
15. **Select and verify**: on path W the rows are already in the current model; on path P
    validate+publish. Dry-run/preflight/install:
    `sql/README.md:44-63`; `SDA:.../run-migration.mjs:24-52`;
    `SDA:.../invoke-from-transaction.mjs:88-101`.
---

## D. All altitudes of the semantic authority

The SDA kernel names exactly four execution-cell altitudes, plus a junction kind:

| Altitude / variant | Where the estate declares/authors it | Where the altitude is named |
| --- | --- | --- |
| `scenario` | `model.scenario` + `model.scenario_version` + faces; assembled as cells in the graph (`authoring-procedures.sql:357-362`; `declare-scenario.sql:169-210`) | `SDA:kernel/schemas/execution-cell.schema.json:12,25`; observed cell `cell:scenario:author-capability-scenario-conveyor` (`SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:30`) |
| `mechanic` | transformation/mechanic definitions and expression tree (`authoring-procedures.sql:423-428,1046-1110`); operation kind `invoke-port` (`:437-440`) | `execution-cell.schema.json:12,25`; mechanic cells need `--observation-altitude mechanic` (`run-findings.md:102`) |
| `provider` | port `platformCapabilityId` + provider declarations/bindings (`authoring-procedures.sql:1004-1032`; `declare-equity-provider-slot-requirements.sql:85-127`) | `execution-cell.schema.json:12,25`; observed `cell=cell:provider:<capability>.operation.N` (`run-findings.md:83`) |
| `physical` | no estate table found; kernel-side carrier (`SDA:kernel/schemas/fractal-execution-carrier.v1.schema.json:19`) | `execution-cell.schema.json:12`; `fractal-execution-carrier.v1.schema.json:19` [SPECULATION: physical altitude is kernel runtime geometry, not an authoring row] |
| `junction` | composition/join operations (`scaffold_composed_capability` invoke-scenario ops, `authoring-procedures.sql:1655-1666`) | `execution-cell.schema.json:25` (execution.kind enum) |
| Outcome variants | `model.outcome_variant` (`variant_id`, `classification` success/failure, `terminal`) authored by `declare_scenario` (`declare-scenario.sql:217-237`); classification migration `classify-equity-outcome-variants.sql:31-46`; boundary effect `model.scenario_outcome.terminal_disposition` (`authoring-procedures.sql:451-452`; `preserve-execution-outcome-disposition.sql`) | compiler/kernel expectation `execution-cell.schema.json:74-85` (outcomePort `variants` + `variantClassifications`) |
| Semantic address forms | envelope `address:{id,kind,namespace}` (`declare-scenario.sql:20-21`); owned namespaces `owner:sha256:<digest>` (`authoring-procedures.sql:234-237`); `_canonical_pointer` JSON paths (`:438,456`); cell `semanticAddress` string + `cellId` (`execution-cell.schema.json:10-11`; `run-findings.md:30`) | SDA cell/edge testimony schemas (`cell-execution-testimony.schema.json:48`; `edge-execution-testimony.schema.json:27`) |

Observation default is scenario altitude; provider behaviour surfaces as
`provider-exchange-shape.v1`, and mechanic-altitude cells are absent unless requested
(`run-findings.md:83,102`). The conveyor run produced exactly one scenario cell and no
provider/model exchange (`run-findings.md:29-33`).

---

## E. Worked example stages

### E.1 `scaffold-hello-world.sql` — most complete single-capability end-to-end (raw SQL, 599 lines)

| Stage | Lines | What is created |
| --- | --- | --- |
| 1. Declared text | 58-110 | capability meaning (`$.semantics.cli` inline), feature text, workspace, execution authorities, interfaces, transformation, fixtures, input/outcome JSON schemas |
| 2. Encode + capsule digest | 112-142 | content digests and a capsule manifest digest over every component |
| 3. Content objects + workshop guards | 147-200 | `source.content_object` rows; drops all `guard%`/`%immutable%` triggers; revokes/grants for `sidefx_importer` |
| 4. Prior cleanup | 202-264 | deletes any prior capability rows (incl. appearances/observations/lineage) in dependency order |
| 5. Retained source + observation | 266-309 | `source.source_appearance` x12, `source.source_observation`, `source.declaration_observation` |
| 6. Normalized envelopes | 311-411 | CAPABILITY, SCENARIO, TRANSFORMATION, PORT, EXECUTION_AUTHORITY, CONTRACT x2, SCENARIO_INPUT/EVENT/OUTCOME, OBSERVABLE_CONDITION (all content-addressed `sidefx-semantic-definition.v1`) |
| 7. Identity/definition/membership | 413-432 | set-based inserts into identity_namespace, semantic_object, semantic_object_definition, estate_definition |
| 8. Model chain | 434-539 | capability/version/estate_capability; scenario/version/capability_scenario/root; schema_object, contract, contract_version; port/version; transformation/version; authority/version/operation/port invocation; input/event/outcome/outcome_contract; observable_condition |
| 9. Canonical feature | 541-564 | FEATURE semantic object; `retained-feature-binding.v1` + `parsed-feature-declaration.v1`; feature, feature_version x2, feature_scenario; estate_capability_feature CANONICAL; `capability.feature_pk` |
| 10. Lineage | 566-573 | one `source.source_lineage` row per definition to the declaration observation |
| 11. Verification + rollback | 576-597 | result sets 1_CAPABILITY … 5_LINEAGE; ends `ROLLBACK`, install by switching to `COMMIT` |

It writes no transformation AST nodes (the transformation envelope carries the
expression; only `normalize_transformation_expression` builds the tree), and it relies
on guards being absent for the direct-to-current-model path.

### E.2 `declare-two-child-routing-proof.sql` — most complete procedure-authored routing example (installed 2026-09-17)

| Stage | Lines | Procedure / rows |
| --- | --- | --- |
| 1. Contracts | 44-59 | `model.declare_contract` x3 (request/route/testimony) |
| 2. Capability shell | 61-65 | `model.scaffold_capability` |
| 3. Declare routes | 67-119 | hand mint of `$.semantics.routing` + `$.semantics.cli`, new capability_version, re-pin capability_scenario/root, update estate_capability |
| 4. Transformations | 121-167 | `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` x3 |
| 5. Scenarios + feature | 169-232 | `model.declare_scenario` x3 (root with `variants:["left","right"]`, two terminal children), then `model.declare_capability_feature` |
| 6. Verify + commit | 234-271 | transitions from `analysis.capability_declared_transitions`, graph_source, semantic-graph document; `COMMIT` |

### E.3 Higher-level procedure precedents

- `model.scaffold_estate_provider_capability` (provider-backed end-to-end):
  scaffold -> provider declaration -> port with `providerId` -> contracts -> feature ->
  `author_capability_meaning` (`authoring-procedures.sql:1454-1567`).
- `model.scaffold_composed_capability` (composition end-to-end): scaffold -> contracts ->
  authority with `invoke-scenario` ops + `operation_scenario_invocation` -> feature ->
  meaning (`authoring-procedures.sql:1596-1707`).
- `model.declare_capability_document` (JSON surface, one document -> the above calls):
  `declare-json-authoring-surface.sql:81-230`; two worked JSON capabilities at `:237-333`.
- Largest binding precedents: `compose-declared-consumer-bindings.sql` (3,028 lines) and
  `compose-declared-projection-chain-bindings.sql` (declares, among others, the conveyor's
  `delegate-scenario-route-resolution-port` binding at `:203343`).

---

## F. Unknowns and gaps (ranked)

1. **No repo-resident DDL.** No `CREATE TABLE` in either repo; the `model`/`source`
   schema is generated outside these trees (`canonical-feature-migration-gap.md:5-6`).
   Column lists above are reconstructed from DML/ALTER/FK usage.
2. **`source.validate_model` / `source.publish_model` bodies are not in either repo.**
   Only gate names (`G_LINEAGE_MEMBER`, `G_CAPABILITY_CANONICAL_FEATURE`, …) and the
   error code `PUBLISHED_MEMBERSHIP_IMMUTABLE` 51003 are recorded, in docs
   (`sidefx-architecture-decision-rubric.md:274-275,284`;
   `canonical-feature-migration-gap.md:489-509,596-605`). The trigger bodies
   (`model.guard_estate_capability`, `source.guard_*`) are likewise absent (only dropped).
3. **The conveyor's own declaration is not authored by any repo migration.** Searching
   `sql/**` finds only: the projected-child binding at
   `compose-declared-projection-chain-bindings.sql:203343`, the two model-response port
   digest refreshes (`refresh-conveyor-composition-digest.sql:1-77`), and the OS
   credential digest refresh (`refresh-os-credential-binding-digest.sql:3`). The
   capability, its 19+ scenarios and its authority rows came from a database generation
   produced outside these repos, so "what the conveyor currently does" cannot be
   reconstructed from repo SQL alone. Its observed runtime behaviour is only in
   `SDA:docs/observability-capability-coverage-2026-09-21/run-findings.md:23-33` and
   `conveyor-evaluation-trial-2026-09-21.md:3-5,25-37`.
4. **No feature-description parser in the estate procedures.** `declare_capability_feature`
   stores `.feature` bytes and pins the scenarios already in `capability_scenario`; it
   does not parse Gherkin (`declare-scenario.sql:265-283`). The projection core that
   parses features is in the retired `sidefx-database` tree
   (`canonical-feature-migration-gap.md:341-378,5-6`). The JSON surface requires the
   scenario structure pre-shaped (`declare-json-authoring-surface.sql:57-79`).
5. **Canonical binding table is unpopulated by authoring.** `model.capability_feature`
   (the target model's append-only CANONICAL binding,
   `canonical-feature-migration-gap.md:279-284`) is written only by
   `declare-equity-meaning.sql:168-169`; all authoring procedures use
   `model.estate_capability_feature` (`authoring-procedures.sql:488`;
   `declare-scenario.sql:285`). A complete authoring write therefore cannot mint the
   target canonical binding today.
6. **No procedure for routing, overlay bindings, or provider slots.** Routing is a hand
   JSON_MODIFY pattern (`declare-two-child-routing-proof.sql:82-117`); overlay bindings
   are JSON_MODIFY migrations (`bind-credential-vault-mechanic-and-realization.sql:106-152`);
   provider-slot/binding tables are migration DML only
   (`declare-equity-provider-slot-requirements.sql:85-127`).
7. **`model.namespace_owner`** is deleted but never inserted in-repo
   (`scaffold-hello-world.sql:254`) — [SPECULATION] normalization-side writer.
8. **SEJ programs not found.** No `SEJ` program storage is named in either repo; the
   estate's transformation "AST" is the `json-expression-tree.v1` expression inside the
   TRANSFORMATION envelope plus the normalized root/node/child tables
   (`authoring-procedures.sql:425-426,1046-1110`). [SPECULATION] "SEJ program" refers to
   a compiler-side projection of that same expression, not a separate stored entity.
9. **`model.declare_scenario_change` does not exist.** The admission-bound writer is
   `model.install_scenario_change` and the change family is declared in
   `declare-change-family-admission.sql:27`; no `declare_scenario_change` procedure is
   present in `sql/**`.
10. **Physical-altitude declarations.** Only the SDA schema enum names `physical`
    (`execution-cell.schema.json:12`); no estate table or procedure declaring physical
    cells was found.
