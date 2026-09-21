# Altitude write SQL: minimal persistence per authoring altitude

**PROPOSED WRITES FOR REVIEW — NOT EXECUTED.** Read-only research, 2026-09-21.
Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and `C:\lab\repos\scenario-driven-architecture` (cited `SDA:`).
No writes were performed; no files outside this findings file were edited; no commits.

Classification legend:

- **EXISTING PROCEDURE (validated)** — a declared `model.*` procedure exists; call it.
- **DERIVED DML (file:line)** — no procedure, but a real migration performs the identical write; the SQL below is reduced to placeholders.
- **PROPOSED (no precedent)** — no writer exists; shape derived from the nearest real convention, marked as needing new declaration.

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
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/candidate-admit-pipeline.md` §B.2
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
   explicitly empty) and restore it (`SDA:.../candidate-admit-pipeline.md` §A.5).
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
   - *Admission kind* — declared-change `changeKind` + observation read returning exactly one
     `ADMITTED` row (`SDA:.../candidate-admit-pipeline.md` §A.3/A.4). Only `provider-binding` and
     `scenario-registration` are ADMITTED today (`E:sql/migrations/declare-change-family-admission.sql:87`).
   - *Procedure validation gate* — the `THROW` codes inside each procedure (listed per altitude).
   - *Preflight* — migration `ROLLBACK` dry run through `run-migration.mjs`, or uncommitted
     `invoke-from-transaction.mjs`, or declared-change mode `preflight`
     (`SDA:.../run-migration.mjs:24-52`; `candidate-admit-pipeline.md` §A.2).
   - *Receipt* — `AUTHORITY` receipt (`E:sql/schema/install-scenario-change.sql:64-65`), capability
     document ledger (`E:sql/migrations/declare-json-authoring-surface.sql:216-223`), or the
     proposed candidate receipt (`sidefx:candidates`, `candidate-admit-pipeline.md` §C.2).

---

## 1. Feature

**Candidate contract:** `feature-binding-change.v1` — PROPOSED (pipeline §B.2 kind 6; no schema file anywhere).

**Writer:** `model.declare_capability_feature` — **EXISTING PROCEDURE (validated)**.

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
  to parse Gherkin — `candidate-admit-pipeline.md` §B.2 kind 6, §D.2).
- Procedure gate: `CAPABILITY_NOT_FOUND` (`declare-scenario.sql:264`); feature bytes are hashed and
  content-addressed; a second identical call only re-adds by digest and re-pins.
- Preflight: run the migration with `ROLLBACK`, then `invoke-from-transaction.mjs`; feature profile
  selection order at read time prefers `parsed-feature-declaration.v1`
  (`E:sql/migrations/emit-declared-routing.sql:472-473`).
- Receipt: optional `AUTHORITY` receipt on the capability namespace (as in `install_scenario_change`).

**Classification:** EXISTING PROCEDURE (validated) for pinning; PROPOSED for consuming a parsed
feature (no parser or consumer exists — `altitude-model-map.md` row 1).

---

## 2. Capability identity / meaning

**Candidate contract:** `capability-authoring-change.v1` (meaning member) — PROPOSED (pipeline §B.2 kind 1).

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
- Admission: none today; PROPOSED `capability-authoring` (pipeline §B.2 kind 1) requiring an unowned
  capability id, ≥1 scenario, every operation bound by a port binding, and no secret-shaped material.
- Procedure gates: `CURRENT_MODEL_NOT_FOUND` `:57`; scaffold `CAPABILITY_ALREADY_EXISTS` /
  `ON_EXISTS_INVALID` `:63-66`; meaning `CAPABILITY_NOT_FOUND` `:1735`.
- Preflight: `declare_capability_document` replay returns `UNCHANGED` and writes nothing
  (`:120-126`) — this is the precedent preflight assertion; then the uncommitted invoke.
- Receipt: `CAPABILITY_DOCUMENT` ledger definition `:216-223` (content-addressed, current-selection).

**Classification:** EXISTING PROCEDURE (validated). Rationale: scaffold, meaning and document
writers are live; only the admission kind is missing.

---

## 3. Scenario + Input/Event/Outcome

**Candidate contract:** `scenario-authoring-change.v1` — PROPOSED general kind; the admitted
`scenario-registration-change.v1` exists but is pinned to `say-hello-world` and its two contracts
(`E:sql/migrations/declare-change-family-admission.sql:87`; audit §A.3).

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
  (`SDA:.../candidate-admit-pipeline.md` §A.2); the kind's verification recipe is
  `capability-fixtures`.
- Transaction gate: installer requires `@@TRANCOUNT=1`, `XACT_STATE()=1`, serializable
  (`install-scenario-change.sql:10-12`).
- Receipt: `<scenarioId>.change.v1` AUTHORITY definition `:64-65` (replay is byte-comparable).

**Classification:** EXISTING PROCEDURE (validated); admission generalization PROPOSED.

---

## 4. Contracts / schemas

**Candidate contract:** `contract-change.v1` — PROPOSED (pipeline §B.2 kind 2; no unit authors a contract today).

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
  one contract in one request — pipeline §B.2 kind 2).
- Procedure gates: `CONTRACT_SCHEMA_INVALID` (`declare-scenario.sql:43`);
  `FACE_INVALID`, `ADD/REMOVE_PROPERTIES_JSON_INVALID`, `NO_CHANGE_REQUESTED`,
  `CAPABILITY_NOT_FOUND`, `CONTRACT_FACE_NOT_FOUND` (`authoring-procedures.sql:1325-1345`).
- Preflight: declared-change verification recipe `capability-invocation` with a fixture for the
  changed face (pipeline §B.2).
- Receipt: none today; proposed altitude receipt in the candidate bundle.

**Classification:** EXISTING PROCEDURE (validated) for declare/configure; DERIVED DML for closed-set
enum revision with all-face re-link; admission kind PROPOSED.

---

## 5. Semantic authority envelope (`$.semantics`)

**Candidate contract:** `semantic-definition-change.v1` — PROPOSED (pipeline §B.2; no model contract
produces an envelope today — `altitude-model-map.md` row 5).

**Writers:** `model.put_semantic_definition` — **EXISTING PROCEDURE (validated)**; capability
envelope member re-mint — **DERIVED DML** (pattern above §0.4, from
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

-- Existing capability member (routing, cli, authority, ...): see §0.4 placeholder block.
-- For routing specifically, the declared row form is:
-- [{"transitionId":"@tid","fromScenario":"@from","variant":"@variant","toScenario":"@to",
--   "topologyKind":"selection"}]
-- appended at $.semantics.routing and expanded by analysis.capability_declared_transitions
-- (E:sql/migrations/emit-declared-routing.sql:80-147).
```

`put_semantic_definition` writes: namespace `:10-14`; semantic object `:15-19`; envelope text
`:20-22`; content object `:24-25`; definition `:26-31`; estate membership `:32-34`.
The re-mint block additionally mints `capability_version`, copies `capability_scenario` and
`capability_root_scenario`, and updates `estate_capability` (see §0.4).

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

**Candidate contract:** `transformation-change.v1` — PROPOSED (pipeline §B.2 kind 4; the family doc
excludes mechanic registration, audit §B.1).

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
  owning scenario input contract, output carries the outcome contractId — pipeline §B.2 kind 4).
- Procedure gates: `TRANSFORMATION_VERSION_NOT_FOUND` (`authoring-procedures.sql:1053`);
  `MECHANIC_NOT_FOUND` `:1150`/`:1182`; `MECHANIC_OPERATION_UNRESOLVED` `:1175`;
  `EXPRESSION_COMPOSE_FAILED` `:1190`; `MECHANIC_ATTACHMENT_NOT_FOUND` `:1244`.
- Preflight: `capability-invocation` with `preflight.input`/`preflight.expected`; graph compilation
  rehearses the expression tree (pipeline §D.1).
- Receipt: none today; candidate receipt PROPOSED.

**Classification:** EXISTING PROCEDURE (validated) for normalize/add/configure/remove; DERIVED DML
for the transformation row + version writes around `put_semantic_definition`.

---

## 7. Execution authorities / operations / ports

**Candidate contract:** `execution-authority-change.v1` — PROPOSED (pipeline §B.2 kind 5).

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
  effect ports carry a declared `platformCapabilityId` — pipeline §B.2 kind 5).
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

**Candidate contract:** `provider-binding-change.v1` — EXISTS and is the only fully admitted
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
- Admission: `provider-binding` ADMITTED — observation read `admit-provider-binding-change`,
  result contract `change-admitted.v1`; HELD writes nothing (`candidate-admit-pipeline.md` §A.3/A.4).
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
- Known blind spot: the secret check is a name denylist and misses `X-RapidAPI-Key`-shaped headers —
  do not treat it as sufficient (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:223-316`).

**Classification:** EXISTING PROCEDURE (validated) for route/provider bind; DERIVED DML for
overlay bindings; risk note on secret-shape gate.

---

## 9. Interface / CLI display

**Candidate contract:** `interface-change.v1` — PROPOSED; the cli member already rides
`capability-authoring-change.v1` (`declare_capability_document` §5).

**Writer:** `model.configure_interface` — **EXISTING PROCEDURE (validated)**.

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
  already exists in the JSON surface — map row 9).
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

**Candidate contract:** `fixture-change.v1` — PROPOSED; payload shape is the existing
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

-- Admitted path: fixtures ride the scenario-registration document (kind shape §3).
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
  scenario sequence and equality assertions (`SDA:.../candidate-admit-pipeline.md` §D.1).
- Receipt: fixture definitions are content-addressed and selected per owner; the scenario-registration
  AUTHORITY receipt covers the admitted path.

**Classification:** EXISTING PROCEDURE (validated). Rationale: both fixture writers are live; only
the dedicated admission kind is missing.

---

## 11. Lineage / publication

**Candidate contract:** `lineage-publication-change.v1` — PROPOSED (no writer, no contract anywhere;
`candidate-admit-pipeline.md` §D.2 publication gaps).

**Writer A — lineage — DERIVED DML.** No procedure writes lineage; authoring procedures explicitly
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

**Writer B — publication — DERIVED DML for retained projected bodies; PROPOSED for media publication.**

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
  `G_SCENARIO_AUTHORED` (`candidate-admit-pipeline.md` §D.2).
- Preflight: read path fails closed with `CAPABILITY_SOURCE_AUTHORITY_UNRESOLVED` when a selected
  definition has no lineage (`fix-equity-meaning-lineage.sql:5-6`) — that is the practical gate.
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
| Candidate receipt / decision writer | all | `install-scenario-change.sql:64-65` receipt; `candidate-admit-pipeline.md` §C.2 | `model.register_capability_candidate` (PROPOSED) |
| Admission kinds for altitudes 1-7, 9-11 | all | two admitted kinds in `declare-change-family-admission.sql:87` | `changeKinds`/`changeAdmissions` rows (PROPOSED) |

---

## 13. The three riskiest writes (raw DML without a procedure)

1. **Capability envelope re-mint and version re-pin** (`§0.4`, altitudes 4-6, 9).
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
  `SDA:.../candidate-admit-pipeline.md` §A.2-A.5, §B.2, §C.2, §D;
  `SDA:.../run-migration.mjs:24-52`; `SDA:.../provider-add.mjs:23-52,200-215`;
  `E:sql/migrations/declare-read-retained-publication.sql:50-56,132-134`;
  `E:sql/schema/declare-scenario.sql:87-98,146-148,223-228`.
- Prior maps: `SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-map.md`
  (and temp copy), `candidate-admit-pipeline.md`, `scaffold-capability-audit.md`.
