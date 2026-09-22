# Write-seam skeleton: declared writer kinds, placement stubs, tool bindings

**Date:** 2026-09-22. **Scope:** one writer, serialized database installs, no kernel/SDA code
changes, no commits. Three migrations declare the authoring write seam as rows in the selected
`sda-kernel-boot-data-access.v1` authority, with refuse-by-default bodies: nothing installs
content yet. Sources: `authoring-tools-implementation-plan-2026-09-21.md`,
`estate-mcp-and-database-expressiveness-2026-09-21/crud-operations.md`,
`llm-authoring-tools-2026-09-21/tool-registry-and-write-sql.md`,
`model-at-each-authoring-altitude-2026-09-21/{candidate-admit-pipeline,altitude-model-placement-sql}.md`.

## 1. Installed migrations (serialized)

| # | Migration (dry-run / commit copy) | Declares | Dry-run | Install | Replay |
| --- | --- | --- | --- | --- | --- |
| 1 | `sql/migrations/declare-authoring-writer-kinds-skeleton{.sql,.commit.sql}` | 6 kinds, 6 admissions, 6 operations, 12 contracts, 6 admission reads, 6 installers | ROLLBACK clean | COMMITTED | `already_declared` |
| 2 | `sql/migrations/declare-model-placement-lifecycle-stubs{.sql,.commit.sql}` | 3 procedures, 3 operations, 8 contracts | ROLLBACK clean | COMMITTED | `already_declared` |
| 3 | `sql/migrations/declare-candidate-read-and-tool-bindings{.sql,.commit.sql}` | `candidate.read`, re-pointed `list-tools`, `select-authoring-tool`, 31 TOOL bindings | ROLLBACK clean | COMMITTED | `already_declared` |

Boot authority content digest chain (each migration asserted its prior digest inside the
transaction): `d1e73125…` → `ee4ff421…` → `27ba04f4…` → `507f5473…`. Counts after: 20 reads,
10 changeKinds, 10 changeAdmissions, 13 changeOperations, 36 changeContracts. Each transaction
compared assembled graph digests of `say-hello-world` (`bb67e421…`),
`authoring-altitude-model-stubs` (`a7d4d698…`) and `resolve-equity-market-price-evidence`
(`7ea23f4f…`) before/after: all `UNCHANGED`.

## 2. What is declared

### 2.1 Six skeleton authoring kinds (refuse-by-default)

Every kind: lifecycle `ADMITTED`, serializable operation, `model-write-guards` suspension, the
bounded `capability-invocation` verification recipe (`capabilityId`, `preflight.input`/`expected`,
`route.resolvedDisposition`), and closed payload/result contracts.

| changeKind | payload contract | admission read | installer procedure | refusal code |
| --- | --- | --- | --- | --- |
| `capability-authoring` | `capability-authoring-change.v1` | `admit-capability-authoring-change` | `model.install_capability_authoring_change` | `CAPABILITY_AUTHORING_NOT_IMPLEMENTED` |
| `contract-change` | `contract-change.v1` | `admit-contract-change` | `model.install_contract_change` | `CONTRACT_CHANGE_NOT_IMPLEMENTED` |
| `scenario-authoring` | `scenario-authoring-change.v1` | `admit-scenario-authoring-change` | `model.install_scenario_authoring_change` | `SCENARIO_AUTHORING_NOT_IMPLEMENTED` |
| `transformation-change` | `transformation-change.v1` | `admit-transformation-change` | `model.install_transformation_change` | `TRANSFORMATION_CHANGE_NOT_IMPLEMENTED` |
| `execution-authority-change` | `execution-authority-change.v1` | `admit-execution-authority-change` | `model.install_execution_authority_change` | `EXECUTION_AUTHORITY_CHANGE_NOT_IMPLEMENTED` |
| `feature-binding-change` | `feature-binding-change.v1` | `admit-feature-binding-change` | `model.install_feature_binding_change` | `FEATURE_BINDING_CHANGE_NOT_IMPLEMENTED` |

Each admission read validates the document against its closed contract and, on a valid document,
returns exactly one `HELD` row whose reason names the refusal code; invalid documents return
`HELD` with field-named findings. Each installer asserts the transaction/doc preconditions, then
raises its refusal code; no body contains a write.

### 2.2 Placement lifecycle stubs

| Procedure (research signature) | changeOperation `changeId` | refuses |
| --- | --- | --- |
| `model.install_model_placement_change @document` | `install-model-placement-change` | `PLACEMENT_WRITER_NOT_IMPLEMENTED` |
| `model.replace_port_configuration @namespace,@port,@configuration_json` | `replace-port-configuration` | `PLACEMENT_WRITER_NOT_IMPLEMENTED` |
| `model.retire_model_placement @namespace,@port,@disposition` | `retire-model-placement` | `PLACEMENT_WRITER_NOT_IMPLEMENTED` |

The operations are boot-authority rows (serializable, guard restore) so a future kind can grant
them by `changeId`; no kind/admission references them yet, and no body writes.

### 2.3 Candidate read, tool bindings, lane route

- `candidate.read` (new, observation): resolves filed receipts under `sidefx:candidates` with
  candidate id, bundle digest, review decision, install disposition and alignment facts.
- `list-tools` re-declared to resolve the `TOOL` rows themselves with `capability_id`,
  `target_scenario`, `input_path`, `binding_kind`, declared `tool_eligible` and derived
  `tool_bound` (the bound capability resolves).
- `select-authoring-tool` (new, observation, marked STUB): deterministic keyword match from
  `input.objective` to the bound TOOL row; returns `route:'STUB'` and the tool binding; selects
  only, executes nothing.
- 31/31 TOOL definitions re-put with `bindingProfile:'write-seam-skeleton.v1'`:
  22 altitude tools → `authoring-altitude-model-stubs` + their altitude's stub scenario
  (`altitude-stub`); `inventory.read`/`capability.search` → `list-capabilities`,
  `capability.read` → `read-capability-meaning` (`capability`); the other 6 shared tools →
  stub root (`stub-root`). 11 distinct altitude scenarios, 0 unresolved targets.

## 3. Proofs (short)

1. **Installer refusal.** All nine stubs executed in-transaction: six authoring codes,
   `PLACEMENT_WRITER_NOT_IMPLEMENTED` ×3, and outside a transaction
   `CAPABILITY_AUTHORING_TRANSACTION_REQUIRED`. No rows written.
2. **Admission HELD.** Through the real declared-change executor:
   `DECLARED CHANGE FAILED: DECLARED_CHANGE_ADMISSION_HELD:capability-authoring:[{"code":"CAPABILITY_AUTHORING_NOT_IMPLEMENTED",…}]`
   (exit 1). Direct execution of all six reads with valid payloads: 6× `HELD` with the named
   code; wrong `contractId` → `CAPABILITY_AUTHORING_CONTRACT_REQUIRED`.
3. **list-tools.** 31 tools, 31 bound, 31 targets resolve; samples: `meaning.author` →
   `altitude-2-capability-meaning`, `inventory.read` → `list-capabilities`,
   `contract.read` → stub root.
4. **select-authoring-tool.** `{"objective":"…alignment convergence…"}` →
   `alignment.evaluate` / `altitude-11-alignment-evaluation`, `route='STUB'`,
   `binding_profile='write-seam-skeleton.v1'`; a feature objective resolves `feature.resolve`.
5. **Stub capability intact.** `sfx capability invoke authoring-altitude-model-stubs --input {} --json`
   exit 0 (436 B, altitude-11 canned output); the validated stubs inspection still reports
   11 scenarios / 11 authorities / 11 transformations / 12 contracts with graph digest
   `a7d4d698…` (identical to the stubs dry-run digest).
6. **Inspection.** The six kinds each join to their admission read, installer and serializable
   scope; the three placement operations join to `model.install_model_placement_change`,
   `model.replace_port_configuration`, `model.retire_model_placement`; all nine procedures exist.

Inspection kernel (validated, run through the migration runner):

```sql
DECLARE @estate bigint=(SELECT estate_model_pk FROM source.current_model WHERE singleton_id=1);
DECLARE @body nvarchar(max)=(SELECT CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8)
 FROM source.content_object co JOIN analysis.v_selected_semantic_definition d
  ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
 WHERE d.estate_model_pk=@estate AND d.object_kind='AUTHORITY' AND d.declared_id=N'sda-kernel-boot-data-access.v1');
SELECT JSON_VALUE(k.value,'$.changeKind') AS change_kind, JSON_VALUE(a.value,'$.readId') AS admission_read,
 JSON_VALUE(a.value,'$.privileges.executeProcedure.name') AS installer
FROM OPENJSON(@body,'$.changeKinds') k
JOIN OPENJSON(@body,'$.changeAdmissions') a ON JSON_VALUE(a.value,'$.changeKind')=JSON_VALUE(k.value,'$.changeKind')
WHERE JSON_VALUE(k.value,'$.changeKind') IN (N'capability-authoring',N'contract-change',N'scenario-authoring',
 N'transformation-change',N'execution-authority-change',N'feature-binding-change');           -- 6 rows
SELECT JSON_VALUE(value,'$.changeId') AS change_id, JSON_VALUE(value,'$.operation.name') AS procedure_name
FROM OPENJSON(@body,'$.changeOperations')
WHERE JSON_VALUE(value,'$.changeId') IN (N'install-model-placement-change',N'replace-port-configuration',N'retire-model-placement'); -- 3 rows
```

## 4. Blockers

1. **All six installers refuse by design.** `capability-authoring` (and the other five) still
   need W4a/W4b to implement bodies; until then the kinds are reachable and HELD, never
   installable.
2. **Placement writers refuse.** `model.install_model_placement_change` /
   `replace_port_configuration` / `retire_model_placement` are addressable operations but no kind
   or admission grants them; stub→live placement relink remains blocked.
3. **P0 drift not withdrawn.** `model-tool-catalog.v1` and `tool-registration-change` remain
   declared (C0 was out of this wave). `list-tools` is already re-pointed at TOOL rows
   (C1-shaped); when C0 lands, the read needs no further change, but the catalog AUTHORITY must
   still be de-selected and the duplicated contract keys dropped.
4. **Shared tools are stub-root placeholders** where no reader/installer capability exists
   (`contract.read`, `preflight.run`, `candidate.file`, `candidate.read`, `observation.read`,
   `capability.document.install`); their real targets arrive with S4/S5/S6/S7/S9.
5. **`select-authoring-tool` is deterministic**, not relevance-based; no model involvement and
   no lane projection yet (C2 work). `tool_bound` is derived from capability resolution while
   `tool_eligible` remains the declared bit; C1's derived eligibility is still future work.
6. **ACCEPTED-receipt gate absent.** No kind's admission joins an accepted candidate receipt
   (C6); a future installer must add it before any body is implemented.

## 5. Files

| Path | Role |
| --- | --- |
| `sql/migrations/declare-authoring-writer-kinds-skeleton.sql` / `.commit.sql` | Deliverable 1 |
| `sql/migrations/declare-model-placement-lifecycle-stubs.sql` / `.commit.sql` | Deliverable 2 |
| `sql/migrations/declare-candidate-read-and-tool-bindings.sql` / `.commit.sql` | Deliverable 3 |
| `docs/authoring-altitude-model-stubs-2026-09-21/write-seam-skeleton.md` | This record |

No commits were made. Raw proof captures stay in temp; this file carries only the declaration
summary, short proof outputs and the validated inspection SQL.
