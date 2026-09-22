# CRUD operations for the MCP/expressiveness backlog

Read-only research, 2026-09-22. Sources: `C:\lab\repos\sfx-embody` (cited `E:`) and
`C:\lab\repos\scenario-driven-architecture` (cited `SDA:`). No DB writes, no commits; this file is the only artifact
created. Every table/column below was verified against live `INFORMATION_SCHEMA` on database `sidefx`, estate model 34,
through the kernel's own boot credential and ground read (`SDA:languages/typescript/src/kernel/bootstrap/data-access.mjs:15-23`);
all probes were `SELECT`-only. Repository facts come from the migrations cited inline.

Companion plan: [`revised-tool-plan.md`](revised-tool-plan.md) (phases C0-C7). Pattern reference:
`SDA:docs/model-at-each-authoring-altitude-2026-09-21/altitude-model-placement-sql.md`.

Classification legend (same as the placement doc):

- **EXISTING PROCEDURE** — a declared `model.*` procedure exists and was called by a real migration; call it.
- **DERIVED DML** — no procedure for this exact operation, but a real migration performs the identical write set
  (boot-authority body surgery, transformation/port re-mint, de-selection); reduced to placeholders.
- **PROPOSED** — no writer exists anywhere; shape derived from the nearest real convention and marked as needing a new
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

`$.authorityDigest` is carried forward (see §0); the fixed-point guard above is the one the plan calls out — it is now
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
--           the statement returns 31 rows (matches the live baseline in §0).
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
 -- PROPOSED admission precondition: an ACCEPTED candidate receipt for this document (see §7)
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
- Add the ACCEPTED-receipt gate to each admission read **at C4 time** (§7.2), or the first kind installs without a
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
  `invocationCondition` on `payload.route.operation` (same form as §6.1) — then version + relink prevver 244.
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
  in either repo (`mcp-capability-audit.md` §B/C), so restoring bindings makes the declared rows executable but does
  not create a server.
- The `declaredApplication` documents must be produced by the projection/capsule materialization; the pinned
  `bindingDigest`/`capabilityAuthorityDigest` must match the bytes, or the provider fails closed
  (`projected-capability-invocation-provider.mjs:54-108`). These bytes exist in no commit today — that is the trigger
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

-- kind + admission + operation: the §5.1 template with kind rows:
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

Add to every executable kind's admission read (§5.1) before the installer is reachable. Grounded on the live receipt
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

The read re-declaration is the same append/replace surgery as §1.2/§4.1: build the new statement string, replace the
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

**Verification hooks reused everywhere.** The kernel ground read (§0), `analysis.v_selected_semantic_definition`
(INFORMATION_SCHEMA-verified columns `estate_model_pk, semantic_object_definition_pk, object_kind, namespace_pk,
namespace_id, declared_id, definition_digest, definition_json`), `OPENJSON` over the authority body for
`reads`/`changeKinds`/`changeAdmissions`/`changeOperations`/`changeContracts`, and the migration/declared-change
ROLLBACK first.
