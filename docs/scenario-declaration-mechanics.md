# Scenario declaration mechanics (live database reference)

**Status:** Living reference. Findings from live database queries executed 2026-09-25 through the
estate migration runner (lane R1: declaration rows; lane R2: procedures). Database is the authority;
migration `.sql` files are not. All queries used base tables only (no views, no database functions).

**Scope:** what it means to declare a scenario: the tables, the minimum row set, and the verified
stored procedures. Focus capability for the first declaration: the CLI `invoke` scenario.

---

## 1. Table map (join spine)

```text
identity_namespace ── semantic_object ── semantic_object_definition ── source.content_object
                                             │  (definition_digest == content_digest)
contract ── contract_version ── schema_object ── source.content_object
execution_authority ── execution_authority_version ── execution_operation
                                                        └── operation_port_invocation ── port_version ── port
capability ── capability_version ── capability_scenario ── scenario ── scenario_version
                     └── capability_root_scenario              ├── scenario_input        (PK = scenario_version_pk)
                                                               ├── scenario_event        (PK = scenario_version_pk)
                                                               ├── scenario_outcome      (PK = scenario_version_pk)
                                                               └── scenario_outcome_contract (PK = scenario_version_pk)
estate_capability / estate_capability_feature / estate_definition
```

| Table | Role | Key columns |
| --- | --- | --- |
| `model.identity_namespace` | identity namespace per object kind | PK `namespace_pk`; UQ(`namespace_kind`,`namespace_id`) |
| `model.semantic_object` | declared identity (address) | PK `semantic_object_pk`; UQ(`namespace_pk`,`declared_id`) |
| `model.semantic_object_definition` | selected definition | PK; UQ(`semantic_object_pk`,`definition_digest`) |
| `source.content_object` | definition bytes + digest | PK `content_object_pk`; `content_digest`, `content_bytes` |
| `model.schema_object` | content-addressed JSON schema | PK; FK `content_object_pk` |
| `model.contract` / `contract_version` | contract family/version | cv PK; FK `contract_pk`; FK to definition; FK `schema_object_pk` |
| `model.execution_authority` / `_version` | event authority | av PK; FK to definition |
| `model.execution_operation` | ordered operation on an authority version | PK; UQ(`execution_authority_version_pk`,`ordinal`) |
| `model.operation_port_invocation` | operation → port binding | `execution_operation_pk`, `port_version_pk` |
| `model.port` / `port_version` | port family/version | pv PK; FK to definition; `port_profile` |
| `model.capability` / `capability_version` | capability family/version | cv PK; FK `capability_pk` |
| `model.scenario` | scenario family | PK; `scenario_id`; FK `capability_pk`; FK to semantic_object |
| `model.scenario_version` | scenario version | PK; FK `scenario_pk`; FK to definition; `definition_digest`, `name` |
| `model.scenario_input` / `_event` / `_outcome` / `_outcome_contract` | the three faces + outcome contract | PK = `scenario_version_pk` (max 1 each) |
| `model.capability_scenario` | capability version → scenario | PK(`capability_version_pk`,`scenario_pk`) |
| `model.capability_root_scenario` | one root scenario per capability version | PK `capability_version_pk` |

---

## 2. Minimum required row set (worked example: `argv-provider`)

A complete modern declaration has all of the following. Full row evidence (PKs, digests, content
bytes) was captured by lane R1 against `argv-provider` (capability 100890, scenario version 92106)
and `database-query-provider` (100539); the same shape holds for `list-capabilities` (verified
against raw rows, no drift).

1. **Identities + definitions** (`identity_namespace` → `semantic_object` → `semantic_object_definition`
   → `source.content_object`) for: scenario, input, event, outcome, input contract, outcome contract,
   event authority, port.
2. **Contracts**: `contract` + `contract_version` + `schema_object` for input and outcome.
3. **Scenario**: `scenario` (with `capability_pk` NOT NULL) + `scenario_version`.
4. **Capability link**: `capability_version` + `capability_scenario` (cv, scenario, scenario_version)
   + `capability_root_scenario` (cv → scenario).
5. **Faces** (one each, PK = scenario_version_pk):
   `scenario_input` (`contract_reference_state='RESOLVED'`, contract_version set),
   `scenario_event` (`authority_reference_state='RESOLVED'`, authority version set),
   `scenario_outcome` (`terminal`),
   `scenario_outcome_contract` (contract version).
6. **Event authority path**: `execution_authority` + `execution_authority_version` +
   `execution_operation` (`kind='invoke-port'`, ordinal) + `operation_port_invocation` +
   `port_version` + `port`.

Constraints: UQ `semantic_object(namespace_pk, declared_id)`; UQ
`semantic_object_definition(semantic_object_pk, definition_digest)`; UQ `scenario(namespace_pk,
scenario_id)` and `(capability_pk, scenario_id)`; UQ `scenario_version(scenario_pk,
definition_digest)`; UQ on each face `semantic_object_definition_pk`; PK
`capability_root_scenario(capability_version_pk)`; CHECK `contract_reference_state='RESOLVED' ⇔
input_contract_version_pk NOT NULL` (same for event authority); CHECK
`schema_reference_state='RESOLVED' ⇔ schema_object_pk NOT NULL`. **No triggers exist in `model`.**

---

## 3. Verified declaration recipes

**C. Brand-new capability** — the capability must exist in the current estate first; otherwise
`declare_scenario` throws `CAPABILITY_NOT_FOUND`. Use `model.scaffold_capability` (or
`scaffold_estate_provider_capability`, or the document orchestrator), then A or B.

**B. Existing capability, contracts not yet declared** — in order:

```sql
EXEC model.declare_contract @id=N'<input>.v1',  @schema=N'{...json schema...}';
EXEC model.declare_contract @id=N'<outcome>.v1', @schema=N'{...json schema...}';

EXEC model.declare_scenario @capability_id=N'<capability>',
 @scenario=N'{"scenarioId":"<id>","name":"<name>",
   "inputId":"<input>","inputContract":"<input>.v1",
   "eventId":"<event>","eventAuthority":"<authority>.v1",
   "outcomeId":"<outcome>","outcomeContract":"<outcome>.v1",
   "terminal":true,"given":"...","when":"...","then":"..."}',
 @operations=N'[{"operationId":"<id>.0","kind":"invoke-port","portId":"<port>"}]',
 @port_bindings=N'[{"portId":"<port>","platformCapabilityId":"<platform capability>"}]';
```

**A. Existing capability, contracts already declared** — `declare_scenario` alone suffices.
`declare_provider_port` is **not required**: `declare_scenario` creates the `port` +
`port_version` rows itself. (Verified: a scenario declared with no prior port call produced port
2772 / port_version 4317 and the invocation row.)

**Required `@scenario` members:** `scenarioId`, `eventId`, `eventAuthority`, `given`, `when`, `then`.
Optional: `name`, `inputId`, `inputContract`, `outcomeId`, `outcomeContract`, `terminal`, `root`,
`variants`. `@operations[*].portId` must also appear in `@port_bindings[*].portId` or the call
refuses. `@port_bindings` is stored verbatim as the PORT semantics.

### Contract-bound scenario declaration

No template table is needed. A declaration contract is a `contract` + `contract_version` +
`schema_object` (all already defined); the authoring example lives in the repo as the projected copy.
`model.declare_scenario_from_contract @contract_id, @scenario_authority` resolves the contract,
applies structural member checks (T-SQL cannot run JSON Schema; full schema validation stays with the
kernel schema-admission provider), then normalizes the authority into `declare_contract` (input and
outcome) and `declare_scenario`. `contract_template` is deliberately not introduced, and the
invented word "document" is not used for the payload: the parameter is `@scenario_authority`.

---

## 4. Procedure catalog (core, verified signatures from `sys.parameters`)

| Procedure | Parameters | Behavior |
| --- | --- | --- |
| `model.declare_scenario` | `@capability_id, @scenario, @operations, @port_bindings` | writes scenario, faces, contracts links, authority path, port; idempotent |
| `model.declare_contract` | `@id, @schema` | declares contract identity + version + schema_object; idempotent |
| `model.declare_provider_port` | `@namespace_id, @port_id, @platform_capability_id` | declares only the PORT semantic object/definition; port rows come from `declare_scenario`; idempotent |
| `model.put_semantic_definition` | `@kind, @namespace, @id, @semantics` + 3 outputs | content-addressed substrate; idempotent |
| `model.scaffold_capability` | `@capability_id, @greeting_template, @input_id, @input_contract, @outcome_id, @outcome_contract, @on_exists` | whole capability incl. root scenario; REPLACE deletes/recreates |
| `model.scaffold_estate_provider_capability` | `@capability_id, @provider_module, @provider_export, @input_contract, @input_schema, @outcome_contract, @outcome_schema, @description, @on_exists` | scaffold + estate provider rebind |
| `model.declare_capability_document` | `@document, @on_unchanged` | whole-capability document orchestrator; identical replay returns `UNCHANGED` |
| `model.install_scenario_change` | `@document` | admitted `scenario-registration-change.v1` installer; calls `declare_scenario` + fixtures + AUTHORITY receipt |

Stubs that always throw: `install_scenario_authoring_change`, `install_contract_change`,
`install_feature_binding_change`.

**Idempotence:** `put_semantic_definition`, `declare_contract`, `declare_provider_port`,
`declare_scenario`, `declare_capability_document` are idempotent (same PKs and counts on replay).
`scaffold_*` with `REPLACE` is **delete-and-recreate with new PKs** — never use it to re-declare over
committed state. Outcome variants are upserted on every call and are excluded from the scenario
digest.

**Failure codes:** `CAPABILITY_NOT_FOUND`, `SCENARIO_CONTRACT_NOT_DECLARED`,
`SCENARIO_FACES_REQUIRED`, `SCENARIO_OPERATION_BINDING_NOT_DECLARED`,
`SCENARIO_VARIANT_CLASSIFICATION_INVALID`, `CONTRACT_SCHEMA_INVALID`. Malformed JSON in `@scenario`
or `@port_bindings` raises 13609 and **dooms the transaction** (`XACT_STATE()=-1`) — validate JSON
before the call.

---

## 5. Caveats (verified absence, not assumptions)

- `model.port_contract` is empty database-wide; port linkage is `operation_port_invocation` plus the
  port content (`providerId`, `platformCapabilityId`).
- Completeness is not DB-enforced: 78/79/80 of 1140 declared links lack input/event/outcome faces.
- `runtime.capability_preparation` and `estate_scenario_face_resolution` have no rows for the modern
  capabilities inspected; only roles `input`/`event` exist DB-wide for the latter.
- Every digest sampled equalled its `content_object.content_digest` (9/9).

## 6. Change log

| Date | Change |
| --- | --- |
| 2026-09-25 | Created from live-database research (lane R1 declaration rows; lane R2 procedures); recipes A/B/C verified by rolled-back dry runs; database left unchanged |
