# Tool registry and write-path SQL

**Date:** 2026-09-21. **Read-only for the estate database and both repositories**; nothing was
committed; every validation batch ended in `ROLLBACK TRANSACTION`. Repos read: `E:` =
`C:\lab\repos\sfx-embody` (HEAD `7b31091`), `SDA:` = `C:\lab\repos\scenario-driven-architecture`
(HEAD `61d5f41`). Companion files: `tool-to-altitude.v1.json` (31 tool definitions),
`tool-to-altitude-shapes.md`, and the three context docs (`model-tool-substrate.md`,
`altitude-tool-catalog.md`, `tool-execution-and-write-path.md`).

**Statement markers.** Every fenced statement carries one of:

| Marker | Meaning |
| --- | --- |
| `[EXISTING PROCEDURE]` | The named procedure/reference exists in `E:sql/schema/**` or `E:sql/migrations/**` and was verified against `INFORMATION_SCHEMA.PARAMETERS` on 2026-09-21. |
| `[DERIVED DML]` | Not a stored procedure; derived from the validated row shape of an existing procedure or migration (`declare-capability-candidate-filing.sql` / `declare-change-family-admission.sql` patterns). |
| `[PROPOSED]` | Does not exist; the contract, object kind, change kind or wrapper must be authored by the phases in `tool-execution-and-write-path.md` §6. |

## 0. Inventory of the three context files (what already existed)

| File | SQL fences | JSON fences | Registry content | Envelope content |
| --- | ---: | ---: | --- | --- |
| `model-tool-substrate.md` | 0 | 1 (`wireRequest`) | Prose proposal: `MODEL_TOOL` in `sidefx:model-tools`, `read-model-tool-catalog`; member shape at §D.2.1 | Missing-contract table §E.2 (`tool-call-intent.v1`, `tool-result.v1`) |
| `altitude-tool-catalog.md` | 0 | 0 | 31 tool rows across 11 altitudes + S1–S9; no machine shape, no SQL | — |
| `tool-execution-and-write-path.md` | 0 | 2 (`governed-tool-call.v1`, `governed-tool-result.v1`) | §2.2 registry decision: receipt-only `TOOL` object in `sidefx:tools`, declared read `list-tools`; no SQL | §1.2 envelope JSON plus disposition vocabulary; no SQL |

**Gap this file fills.** The estate has **no SQL anywhere in the three docs** for the registry,
the envelopes or any write path, and only the per-tool tables of the catalog exist in prose.
Everything below is additive: the documents above already propose the `TOOL` member shape and
the two envelope shapes, so this file does not restate those JSON documents; it binds them to
the live schema with statements.

## 1. Grounded facts (all validated 2026-09-21 by `ROLLBACK` batch through `run-migration.mjs`)

- Selected authority: `sda-kernel-boot-data-access.v1`, object kind `AUTHORITY`, namespace
  `sidefx:authorities`; pointer content digest
  `sha256:7c30b9f44eb6c9fe3c0a611c3f5d739cdd3ba00eeb6dd9385bbd1bf6a1eccf79`;
  body `authorityDigest` `sha256:a34639fce305a43c02c4cc5f072a4e3a98c1f1ba90ffb23739d321a9e21a7db3`.
- Live admitted kinds: `provider-binding`, `scenario-registration`, `capability-candidate`
  (the filing kind is **live**, not worktree-pending — `OPENJSON` of the body's `changeKinds`
  returned three rows). The authority body stores no `contentDigest`; the digest lives in the
  AUTHORITY pointer semantics, so the body can be edited without a fixed-point problem.
- `TOOL` object kind and any `TOOL_CALL`/`TOOL_RESULT` object kind are **absent** from
  `model.semantic_object` / `model.semantic_object_definition`.
- Observation failure/`modelResponse` telemetry is **not live**: no selected observation
  definition contains `failureCode` or `modelResponse`.
- Placement A (`sda-generic-llm-connector-port.v1`) is admitted in SDA but **unbound** in the
  estate (0 selected PORT versions with that `platformCapabilityId`).
- Verified columns used below: `model.identity_namespace(namespace_kind, namespace_id)`,
  `model.semantic_object(semantic_object_pk, object_kind, namespace_pk, declared_id)`,
  `model.semantic_object_definition(semantic_object_pk, object_kind, definition_digest,
  canonical_content_pk)`, `source.content_object(content_digest, content_bytes, byte_length)`,
  `model.contract(contract_pk, namespace_pk, contract_id, semantic_object_pk, object_kind)`,
  `model.contract_version(...)`, `model.fixture(...)`, `source.current_model(estate_model_pk,
  singleton_id)`. Verified procedure signatures are the §4 catalog.
- Read-row shapes in the authority: `{readId, purpose, classification, sourceKind, statement}`
  (plus optional `parameters` and `resultMapping`); `classification` is `observation` for
  every `admit-*` read. The pinned session reader is `EXECUTE AS USER='sidefx_reader'`
  (`$.sessionPolicy`).
- The `changeKinds` / `changeAdmissions` / `changeOperations` row shapes are those printed by
  the live authority; the `contract-change` fragments in §4.4 are copied from the live
  `provider-binding` fragments with names/contracts swapped.

---

## 2. The tool registry

### 2.1 Receipt-only `TOOL` object kind — `[EXISTING PROCEDURE]` storage, `[PROPOSED]` kind

The TOOL definition annotates a selected `CAPABILITY`; it adds no executable identity,
no port, no contract and no route. Registration is a trusted migration, exactly like the
`capability-candidate` receipt. Member shape (from `tool-execution-and-write-path.md` §2.2,
with `toolEligible` from `model-tool-substrate.md` §D.2):

```json
{
  "toolId": "provider.author",
  "capabilityId": "author-provider-configuration-change",
  "description": "Author and preflight a provider-binding-change.v1.",
  "class": "read|derive|propose|install|content",
  "effectClassification": "none|model|effect",
  "admissionKind": "provider-binding|scenario-registration|capability-candidate|none|PROPOSED:<kind>",
  "inputContract": "provider-binding-change-request.v1",
  "outputContract": "provider-binding-change-result.v1",
  "toolEligible": true
}
```

Registration statement — **one statement per tool; validated for three tools**
(`provider.author`, `capability.search`, `contract.read`):

```sql
-- [EXISTING PROCEDURE] model.put_semantic_definition (E:sql/schema/declare-scenario.sql:2-35)
-- Participates in the caller's serializable transaction; creates namespace/object kinds on demand.
DECLARE @object bigint, @definition bigint, @digest binary(32);
DECLARE @semantics nvarchar(max) = N'{"toolId":"provider.author","capabilityId":"author-provider-configuration-change","class":"install","description":"Author and preflight a provider-binding-change.v1.","inputContract":"provider-binding-change-request.v1","outputContract":"provider-binding-change-result.v1","effectClassification":"effect","admissionKind":"provider-binding","toolEligible":true}';
EXEC model.put_semantic_definition 'TOOL', N'sidefx:tools', N'provider.author', @semantics,
     @object OUTPUT, @definition OUTPUT, @digest OUTPUT;
```

The DERIVED DML rows that statement writes (column names verified; this is the "INSERT rows"
behind the registry — there is no UPDATE path; a re-registration writes a new definition row
and the selected view chooses the current one):

```sql
-- [DERIVED DML] rows written by the statement above (E:sql/schema/declare-scenario.sql:10-34)
INSERT model.identity_namespace(namespace_kind, namespace_id)
VALUES ('TOOL', N'sidefx:tools');

INSERT model.semantic_object(object_kind, namespace_pk, declared_id)
VALUES ('TOOL', @namespace_pk, N'provider.author');

INSERT source.content_object(content_digest, content_bytes, byte_length)
VALUES (@digest, @bytes, DATALENGTH(@bytes));          -- @bytes = UTF-8 of the sidefx-semantic-definition.v1 wrapper

INSERT model.semantic_object_definition(semantic_object_pk, object_kind, definition_digest, canonical_content_pk)
VALUES (@object, 'TOOL', @digest, @content_object_pk);

INSERT model.estate_definition(estate_model_pk, semantic_object_definition_pk)
VALUES (@estate, @definition);
```

The registry is complete when all 31 `toolId` rows of `tool-to-altitude.v1.json` are
registered by this one statement; §5 is the registration index (toolId → capabilityId →
contracts). Use `@semantics` bytes verbatim from the JSON so the definition digest is
reproducible.

### 2.2 Declared read `list-tools` — `[PROPOSED]` read row, `[EXISTING]` execution

The read row to append to the authority `reads` array (shape matches the live
`admit-capability-candidate` row; `classification:"observation"` because it writes nothing):

```json
{
  "readId": "list-tools",
  "purpose": "List every eligible registered TOOL with its class, capability, contracts, effect classification and admission kind, resolving each contract to its schema digest and bytes.",
  "classification": "observation",
  "sourceKind": "tsql",
  "statement": "SELECT ... (the statement below) ...",
  "parameters": [{ "parameter": "estate_model_pk", "kind": "pinned-session" }],
  "resultMapping": {
    "recordsets": [{
      "index": 0,
      "role": "model-tool-catalog",
      "columns": ["tool_id","capability_id","class","effect_classification","admission_kind","input_contract","output_contract","tool_eligible","input_schema_digest","input_schema","output_schema_digest"]
    }]
  }
}
```

The declared read SQL — **validated**: registered three tools in-transaction and returned
`capability.search`/`provider.author` with both contract schemas resolved (`1/1`) and
`contract.read` with `0/0` (PROPOSED contracts correctly resolve to `NULL`):

```sql
-- [DERIVED DML] declared-read statement body; executed under the pinned reader session
SELECT JSON_VALUE(d.definition_json,'$.semantics.toolId')                  AS tool_id,
       JSON_VALUE(d.definition_json,'$.semantics.capabilityId')            AS capability_id,
       JSON_VALUE(d.definition_json,'$.semantics.class')                   AS class,
       JSON_VALUE(d.definition_json,'$.semantics.effectClassification')    AS effect_classification,
       JSON_VALUE(d.definition_json,'$.semantics.admissionKind')           AS admission_kind,
       JSON_VALUE(d.definition_json,'$.semantics.inputContract')           AS input_contract,
       JSON_VALUE(d.definition_json,'$.semantics.outputContract')          AS output_contract,
       LOWER(JSON_VALUE(d.definition_json,'$.semantics.toolEligible'))     AS tool_eligible,
       JSON_VALUE(ic.definition_json,'$.semantics.schema_digest')          AS input_schema_digest,
       CONVERT(nvarchar(max),CONVERT(varchar(max),ico.content_bytes) COLLATE Latin1_General_100_BIN2_UTF8) AS input_schema,
       JSON_VALUE(oc.definition_json,'$.semantics.schema_digest')          AS output_schema_digest
FROM analysis.v_selected_semantic_definition d
LEFT JOIN analysis.v_selected_semantic_definition ic
  ON ic.estate_model_pk=d.estate_model_pk AND ic.object_kind='CONTRACT'
 AND ic.declared_id=JSON_VALUE(d.definition_json,'$.semantics.inputContract')
LEFT JOIN source.content_object ico
  ON ico.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(ic.definition_json,'$.semantics.schema_digest'),'sha256:',''),2)
LEFT JOIN analysis.v_selected_semantic_definition oc
  ON oc.estate_model_pk=d.estate_model_pk AND oc.object_kind='CONTRACT'
 AND oc.declared_id=JSON_VALUE(d.definition_json,'$.semantics.outputContract')
WHERE d.estate_model_pk=@estate_model_pk AND d.object_kind=N'TOOL'
  AND ISNULL(LOWER(JSON_VALUE(d.definition_json,'$.semantics.toolEligible')),N'false')=N'true'
ORDER BY tool_id;
```

Declaring the read requires an authority re-mint. Harness (the
`declare-capability-candidate-filing.sql:78-121` pattern), **validated end-to-end**: the
re-minted body resolved read count 9→10, kind count 3→4, the new contract key, and the
pointer digest equalled `HASHBYTES` of the new body bytes:

```sql
-- [DERIVED DML] authority body re-mint harness (read + kind rows appended first)
DECLARE @body nvarchar(max)=(SELECT CONVERT(nvarchar(max),CONVERT(varchar(max),co.content_bytes)
  COLLATE Latin1_General_100_BIN2_UTF8) FROM source.content_object co
 WHERE co.content_digest=CONVERT(binary(32),REPLACE(@content_digest,'sha256:',''),2));
SET @body=JSON_MODIFY(@body,'append $.reads',JSON_QUERY(@list_tools_read_json));
SET @body=JSON_MODIFY(@body,'append $.changeKinds',JSON_QUERY(@tool_registration_kind_json));
DECLARE @bytes varbinary(max)=CONVERT(varbinary(max),CONVERT(varchar(max),@body COLLATE Latin1_General_100_BIN2_UTF8));
DECLARE @new_digest binary(32)=HASHBYTES('SHA2_256',@bytes);
DECLARE @new_content nvarchar(80)=N'sha256:'+LOWER(CONVERT(varchar(64),@new_digest,2));
IF NOT EXISTS(SELECT 1 FROM source.content_object WHERE content_digest=@new_digest)
 INSERT source.content_object(content_digest,content_bytes,byte_length) VALUES(@new_digest,@bytes,DATALENGTH(@bytes));
DECLARE @semantics nvarchar(max)=(SELECT JSON_QUERY(definition_json,'$.semantics')
 FROM analysis.v_selected_semantic_definition WHERE estate_model_pk=@estate
  AND object_kind='AUTHORITY' AND declared_id=N'sda-kernel-boot-data-access.v1');
SET @semantics=JSON_MODIFY(@semantics,'$.contentDigest',@new_content);
EXEC model.put_semantic_definition 'AUTHORITY',N'sidefx:authorities',N'sda-kernel-boot-data-access.v1',
     @semantics,@object OUTPUT,@definition OUTPUT,@digest OUTPUT;
```

### 2.3 `tool-registration-change` kind for later registry changes — `[PROPOSED]`

v1 registers by trusted migration. When registry changes must themselves be admitted, the
kind's rows are (validated inside the re-mint above; the installer wrapper is §4.4-W-KIND
shape and may write **only** `TOOL` definitions):

```json
{"changeKind":"tool-registration-change","payloadContract":"tool-registration-change.v1",
 "admissionId":"tool-registration-admission.v1",
 "install":{"changeId":"install-tool-registration-change","parameterName":"document"},
 "verification":{"kind":"capability-invocation","capabilityPath":"capabilityId",
 "inputPath":"preflight.input","expectedPath":"preflight.expected","dispositionPath":"route.resolvedDisposition"}}
```

```json
{"admissionId":"tool-registration-admission.v1","lifecycle":"ADMITTED",
 "changeKind":"tool-registration-change","payloadContract":"tool-registration-change.v1",
 "payloadAdmissionContract":"tool-registration-change.v1",
 "changeId":"install-tool-registration-change","parameterName":"document",
 "readId":"admit-tool-registration-change","resultContract":"change-admitted.v1",
 "privileges":{"executeProcedure":{"sourceKind":"tsql","name":"model.install_tool_registration_change"},
 "suspendGuardSets":["model-write-guards"]}}
```

```json
{"changeId":"install-tool-registration-change","sourceKind":"tsql","classification":"effect",
 "operation":{"kind":"procedure","name":"model.install_tool_registration_change"},
 "parameters":[{"name":"document","contract":"tool-registration-change.v1","binding":"parameter","encoding":"json"}],
 "resultContract":"tool-registration-change-installed.v1",
 "scope":{"transaction":"required","isolation":"serializable"},
 "preconditions":[{"declaredGuardSuspension":"model-write-guards","restoreRequired":true}]}
```

The model loop is **never** granted `tool-registration-change`; the model's only route to new
tool content is `capability-candidate` filing (§4.2). Admission must additionally refuse: a
`toolId` that does not resolve to a selected `CAPABILITY`; missing input/output contracts;
free-text `effectClassification`; duplicate/shadowing ids; secret-shaped keys/values
(value-shape plus `-key|-token|-secret` allowlist refusals).

---

## 3. Tool-call envelopes

The envelope JSON shapes are already proposed in `tool-execution-and-write-path.md` §1.2 and
are not repeated here. Storage is receipt-only: each call and result is one semantic
definition whose `$.semantics` **is** the envelope document (no `document` wrapper, so field
paths are direct). Object kinds `TOOL_CALL` (`sidefx:tool-calls`) and `TOOL_RESULT`
(`sidefx:tool-results`) are `[PROPOSED]`; the writer is `[EXISTING PROCEDURE]` storage.

### 3.1 Admission read `admit-tool-call` — `[PROPOSED]`

Returns one `change-admitted.v1` row (`ADMITTED` or `HELD` with field-named findings) exactly
like the live `admit-capability-candidate`; it writes nothing. **Validated**: matched call →
`ADMITTED reason []`; wrong input contract → `HELD` with
`TOOL_INPUT_CONTRACT_MISMATCH` on `input.contractId`.

```sql
-- [PROPOSED] observation read: admit-tool-call (read row follows the live admit-* shape)
DECLARE @findings TABLE(ordinal int IDENTITY(1,1),code nvarchar(100),field nvarchar(400),message nvarchar(2000));
IF ISJSON(@input)<>1
 INSERT @findings(code,field,message) VALUES(N'TOOL_CALL_DOCUMENT_REQUIRED',NULL,N'the call must be a JSON governed-tool-call.v1 document');
ELSE BEGIN
 DECLARE @tool_id nvarchar(400)=NULLIF(JSON_VALUE(@input,'$.toolId'),N'');
 IF JSON_VALUE(@input,'$.contractId')<>N'governed-tool-call.v1'
  INSERT @findings(code,field,message) VALUES(N'TOOL_CALL_CONTRACT_REQUIRED',N'contractId',N'contractId must be governed-tool-call.v1');
 IF @tool_id IS NULL
  INSERT @findings(code,field,message) VALUES(N'TOOL_ID_REQUIRED',N'toolId',N'a call must name its toolId');
 IF JSON_VALUE(@input,'$.input.contractId') IS NULL
  INSERT @findings(code,field,message) VALUES(N'TOOL_INPUT_CONTRACT_REQUIRED',N'input.contractId',N'the call input must name its contract');
 IF @tool_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM analysis.v_selected_semantic_definition d
  WHERE d.estate_model_pk=@estate_model_pk AND d.object_kind=N'TOOL'
   AND JSON_VALUE(d.definition_json,'$.semantics.toolId')=@tool_id
   AND ISNULL(LOWER(JSON_VALUE(d.definition_json,'$.semantics.toolEligible')),N'false')=N'true')
  INSERT @findings(code,field,message) VALUES(N'TOOL_NOT_REGISTERED',N'toolId',N'the toolId does not resolve to an eligible selected TOOL definition');
 IF @tool_id IS NOT NULL AND JSON_VALUE(@input,'$.input.contractId') IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM analysis.v_selected_semantic_definition d
  WHERE d.estate_model_pk=@estate_model_pk AND d.object_kind=N'TOOL'
   AND JSON_VALUE(d.definition_json,'$.semantics.toolId')=@tool_id
   AND JSON_VALUE(d.definition_json,'$.semantics.inputContract')=JSON_VALUE(@input,'$.input.contractId'))
  INSERT @findings(code,field,message) VALUES(N'TOOL_INPUT_CONTRACT_MISMATCH',N'input.contractId',N'the call input contract is not the declared input contract of the tool');
END
DECLARE @reason nvarchar(max)=ISNULL((SELECT code,field,message FROM @findings ORDER BY ordinal FOR JSON PATH),N'[]');
SELECT CASE WHEN (SELECT COUNT(*) FROM @findings)=0 THEN N'ADMITTED' ELSE N'HELD' END AS disposition,@reason AS reason;
```

### 3.2 Recording call and result receipts — `[EXISTING PROCEDURE]` storage, `[PROPOSED]` wrapper

`model.record_tool_call` / `model.record_tool_result` wrappers are `[PROPOSED]`; each calls
`put_semantic_definition` with the envelope as `$.semantics`. `toolCallIndex`/`requestId` from
the call are the durable turn identity; the result carries the call digest. **Validated**:
both receipts written in-transaction, chain select matched, `call_digest_match=1`,
`call_bytes_preserved=1`.

```sql
-- [EXISTING PROCEDURE] put_semantic_definition; [PROPOSED] wrapper grant
EXEC model.put_semantic_definition 'TOOL_CALL', N'sidefx:tool-calls', N'<requestId>.<toolCallIndex>',
     @governed_tool_call_document, @object OUTPUT, @definition OUTPUT, @digest OUTPUT;

DECLARE @call_digest nvarchar(100);  -- computed by the wrapper from the exact stored call bytes
SELECT @call_digest=N'sha256:'+LOWER(CONVERT(varchar(64),HASHBYTES('SHA2_256',CONVERT(varbinary(max),
 CONVERT(varchar(max),JSON_QUERY(definition_json,'$.semantics') COLLATE Latin1_General_100_BIN2_UTF8))),2))
FROM analysis.v_selected_semantic_definition WHERE semantic_object_definition_pk=@definition;

EXEC model.put_semantic_definition 'TOOL_RESULT', N'sidefx:tool-results', N'<requestId>.<toolCallIndex>.result.v1',
     @governed_tool_result_document, @object OUTPUT, @definition OUTPUT, @digest OUTPUT;
```

### 3.3 The call/result chain SELECT — `[DERIVED DML]`, validated

```sql
SELECT JSON_VALUE(c.definition_json,'$.semantics.toolId')                     AS tool_id,
       JSON_VALUE(c.definition_json,'$.semantics.conversation.requestId')     AS request_id,
       JSON_VALUE(c.definition_json,'$.semantics.conversation.toolCallIndex') AS tool_call_index,
       JSON_VALUE(r.definition_json,'$.semantics.disposition')                AS result_disposition,
       JSON_VALUE(r.definition_json,'$.semantics.outcome.contractId')         AS outcome_contract,
       CASE WHEN JSON_VALUE(r.definition_json,'$.semantics.callDigest')=@call_digest THEN 1 ELSE 0 END AS call_digest_match
FROM analysis.v_selected_semantic_definition c
JOIN analysis.v_selected_semantic_definition r
  ON r.estate_model_pk=c.estate_model_pk AND r.object_kind=N'TOOL_RESULT'
 AND JSON_VALUE(r.definition_json,'$.semantics.callDigest')=@call_digest
WHERE c.estate_model_pk=@estate AND c.object_kind=N'TOOL_CALL';
```

### 3.4 Phase-0 still required — `[PROPOSED]`

The SQL storage above needs no kernel change, but the model-facing lane does: publish
`governed-tool-call.v1`, `governed-tool-result.v1` and `tool-registration-change.v1` as kernel
schemas under `SDA:kernel/schemas/` and as authority `changeContracts` entries (the re-mint
harness in §2.2 adds `tool-registration-change.v1`; add the two envelope contracts the same
way). Until then the read/derive loop (Phase 1) can proceed with the tool catalog only.

---

## 4. Per write class

### 4.1 read / derive — no writer

Execution is a declared read or authority transformation under the pinned session
(`EXECUTE AS USER='sidefx_reader'`, `$.sessionPolicy`); failure throws
`DECLARED_READ_AUTHORITY_NOT_COHERENT`; nothing is written and nothing can be HELD. The
only SQL is the read statement itself (§2.2 pattern). Format: `W-READ`.

### 4.2 propose — `capability-candidate` filing (EXISTING, live)

The declared-change executor's admission must return exactly one `ADMITTED` row before the
installer runs; `HELD` throws `DECLARED_CHANGE_ADMISSION_HELD` and writes nothing. The
receipt is the first durable model-produced state.

```sql
-- [EXISTING PROCEDURE] E:sql/migrations/declare-capability-candidate-filing.sql:40-76
EXEC model.register_capability_candidate @document;   -- @document = capability-candidate-bundle.v1
```

Reading the current receipt (`[DERIVED DML]`; same view/paths the installer reads):

```sql
SELECT JSON_QUERY(definition_json,'$.semantics.document') AS receipt
FROM analysis.v_selected_semantic_definition
WHERE estate_model_pk=@estate AND object_kind='AUTHORITY'
  AND namespace_id=N'sidefx:candidates' AND declared_id=@candidate_id+N'.receipt.v1';
```

### 4.3 install — provider route and model placements

Provider install is `[EXISTING PROCEDURE]`; the six-stage `provider add` lifecycle is
resolver-0 (not a declared capability, so a model turn cannot invoke it — the loop/operator
runs the stages). **Model placements** are not a provider endpoint: the admitted placement A
port `sda-generic-llm-connector-port.v1` (validated absent/unbound in the estate) is installed
through the candidate bundle's `capability-authoring` altitude, i.e. the content path in
§4.4, whose port binding carries the connector configuration. Validated: the port's declared
configuration keys are `connectorAuthorityRef`, `requestPath`, `lineageMode`,
`credentialsMode` (`SDA:languages/typescript/runtimes/node/generic-llm-connector-provider.mjs:56-70`).

```sql
-- [EXISTING PROCEDURE] E:sql/migrations/declare-provider-binding-change-install.sql:3-23
EXEC model.install_provider_binding_change @document;  -- @document = provider-binding-change.v1
```

```json
{
  "contractId": "capability-authoring-change.v1",
  "capabilityId": "<new-capability-id>",
  "document": "sidefx-capability-authority.v1",
  "scenarios": [{
    "scenarioId": "<scenario-id>", "portBindings": [{
      "portId": "<port-id>",
      "platformCapabilityId": "sda-generic-llm-connector-port.v1",
      "configuration": {
        "connectorAuthorityRef": "<declared connector authority>",
        "requestPath": "modelRequest",
        "lineageMode": "retain-external-execution",
        "credentialsMode": "external-reference-only",
        "resultPath": "normalizedResponse"
      }
    }]
  }]
}
```

### 4.4 content — reuse the live writers under `[PROPOSED]` kinds

Each new kind is one payload contract + one admission read + one granted wrapper + one
verification recipe. The full family row shape, using `contract-change` as the worked
example (copied from the live `provider-binding` fragments, validated as an append in §2.2):

```json
{"changeKind":"contract-change","payloadContract":"contract-change.v1","admissionId":"contract-change-admission.v1",
 "install":{"changeId":"install-contract-change","parameterName":"document"},
 "verification":{"kind":"capability-invocation","capabilityPath":"capabilityId","inputPath":"preflight.input",
 "expectedPath":"preflight.expected","dispositionPath":"route.resolvedDisposition"}}
```

```json
{"admissionId":"contract-change-admission.v1","lifecycle":"ADMITTED","changeKind":"contract-change",
 "payloadContract":"contract-change.v1","payloadAdmissionContract":"contract-change.v1",
 "changeId":"install-contract-change","parameterName":"document","readId":"admit-contract-change",
 "resultContract":"change-admitted.v1",
 "privileges":{"executeProcedure":{"sourceKind":"tsql","name":"model.install_contract_change"},
 "suspendGuardSets":["model-write-guards"]}}
```

```json
{"changeId":"install-contract-change","sourceKind":"tsql","classification":"effect",
 "operation":{"kind":"procedure","name":"model.install_contract_change"},
 "parameters":[{"name":"document","contract":"contract-change.v1","binding":"parameter","encoding":"json"}],
 "resultContract":"contract-change-installed.v1","scope":{"transaction":"required","isolation":"serializable"},
 "preconditions":[{"declaredGuardSuspension":"model-write-guards","restoreRequired":true}]}
```

`W-KIND` shape — every content wrapper is the same skeleton and reuses existing procedures
(the granted procedure is the wrapper because a grant names exactly one procedure and one
document parameter):

```sql
-- [PROPOSED] wrapper skeleton; the body may call only the procedure(s) named here.
CREATE OR ALTER PROCEDURE model.install_contract_change @document nvarchar(max)
WITH EXECUTE AS OWNER
AS
BEGIN
 SET NOCOUNT ON; SET XACT_ABORT ON;
 IF @@TRANCOUNT<>1 OR XACT_STATE()<>1 THROW 51000,'CONTRACT_CHANGE_TRANSACTION_REQUIRED',1;
 IF ISJSON(@document)<>1 OR JSON_VALUE(@document,'$.contractId')<>N'contract-change.v1'
  THROW 51000,'CONTRACT_CHANGE_DOCUMENT_REQUIRED',1;
 -- ... admission re-check is done by the declared read before entry ...
 -- The payload's contractId is contract-change.v1 (the executor discriminator); the authored id is $.authoredContractId.
 DECLARE @id nvarchar(400)=JSON_VALUE(@document,'$.authoredContractId');
 EXEC model.declare_contract @id, JSON_QUERY(@document,'$.schema'); -- [EXISTING PROCEDURE]
 -- configure_contract for revisions: @capability_id,@face,@add_properties_json,@remove_properties_json,@required
 SELECT N'contract_change_installed' AS result_set, @id AS contract_id;
END;
```

Kind → wrapper → reused procedures (all `[PROPOSED]` kinds, `[EXISTING PROCEDURE]` writers;
payload shapes at `SDA:.../candidate-admit-pipeline.md:284-292`):

| changeKind (PROPOSED) | wrapper installer (PROPOSED) | reuses (EXISTING) | verification |
| --- | --- | --- | --- |
| `capability-authoring` | `model.install_capability_authoring` | `model.declare_capability_document @document,@on_unchanged`; new-ID guard | `capability-fixtures` |
| `scenario-authoring` | `model.install_scenario_authoring` | `model.declare_scenario @capability_id,@scenario,@operations,@port_bindings` | `capability-fixtures` |
| `contract-change` | `model.install_contract_change` | `model.declare_contract @id,@schema` / `model.configure_contract @capability_id,@face,@add_properties_json,@remove_properties_json,@required` | `capability-invocation` |
| `transformation-change` | `model.install_transformation_change` | `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression @transformation_version_pk` (+ optional `model.add_mechanic`) | `capability-invocation` |
| `execution-authority-change` | `model.install_execution_authority_change` | `model.declare_scenario` authority/port sections + `model.bind_provider @capability_id,@mechanic_id,@provider_id,@platform_capability_id,@configuration_json` | `capability-invocation` |
| `feature-binding-change` | `model.install_feature_binding_change` | `model.declare_capability_feature @capability_id,@feature_text` (pinning only; no parser) | fixture/observation |
| `interface-change` | rides `capability-authoring` | `model.configure_interface @capability_id,@input_type,@input_contract,@input_path,@display_select,@display_as,@defaults_json,@cli_json` | `capability-fixtures` |
| `fixture-change` | rides `capability-authoring` / `scenario-authoring` | `model.add_example @capability_id,@fixture_id,@input_json,@expected_json,@fixture_profile` | `capability-fixtures` |

Signature catalog used above — all `[EXISTING PROCEDURE]`, verified by
`INFORMATION_SCHEMA.PARAMETERS` 2026-09-21:

| Procedure | Parameters |
| --- | --- |
| `model.put_semantic_definition` | `@kind varchar(64), @namespace nvarchar, @id nvarchar, @semantics nvarchar(max), @object bigint OUTPUT, @definition bigint OUTPUT, @digest binary(32) OUTPUT` |
| `model.declare_contract` | `@id nvarchar, @schema nvarchar(max)` |
| `model.configure_contract` | `@capability_id nvarchar, @face nvarchar, @add_properties_json nvarchar, @remove_properties_json nvarchar, @required bit` |
| `model.declare_scenario` | `@capability_id nvarchar, @scenario nvarchar(max), @operations nvarchar(max), @port_bindings nvarchar(max)` |
| `model.declare_capability_document` | `@document nvarchar(max), @on_unchanged nvarchar` |
| `model.author_capability_meaning` | `@capability_id nvarchar, @intent nvarchar, @outcome nvarchar` |
| `model.configure_interface` | `@capability_id nvarchar, @input_type nvarchar, @input_contract nvarchar, @input_path nvarchar, @display_select nvarchar, @display_as nvarchar, @defaults_json nvarchar, @cli_json nvarchar` |
| `model.declare_capability_feature` | `@capability_id nvarchar, @feature_text nvarchar` |
| `model.add_example` | `@capability_id nvarchar, @fixture_id nvarchar, @input_json nvarchar, @expected_json nvarchar, @fixture_profile nvarchar` |
| `model.normalize_transformation_expression` | `@transformation_version_pk bigint` |
| `model.bind_provider` | `@capability_id nvarchar, @mechanic_id nvarchar, @provider_id nvarchar, @platform_capability_id nvarchar, @configuration_json nvarchar` |
| `model.add_mechanic` | `@capability_id nvarchar, @mechanic_id nvarchar, @mode nvarchar, @arguments_json nvarchar, @output_field nvarchar, @position int` |
| `model.scaffold_capability` | `@capability_id nvarchar, @greeting_template nvarchar, @input_id nvarchar, @input_contract nvarchar, @outcome_id nvarchar, @outcome_contract nvarchar, @on_exists nvarchar` |
| `model.scaffold_composed_capability` | `@capability_id nvarchar, @input_contract nvarchar, @input_schema nvarchar, @outcome_contract nvarchar, @outcome_schema nvarchar, @targets nvarchar, @description nvarchar, @on_exists nvarchar` |
| `model.install_scenario_change` | `@document nvarchar(max)` |
| `model.install_provider_binding_change` | `@document nvarchar(max)` |
| `model.register_capability_candidate` | `@document nvarchar(max)` |

`overlay.bind` has no procedure at all: it is the one `[DERIVED DML]` content pattern,
copying the live overlay row shape (`E:sql/migrations/bind-credential-vault-mechanic-and-realization.sql:12-41`)
with `JSON_MODIFY`; the admission must keep the overlay target-specific (no semantic second
authority, `SDA:docs/single-geometry-execution-graph-implementation-plan.md:970`).

### 4.5 evaluate — alignment receipt via `put_semantic_definition 'AUTHORITY'`

The receipt is an AUTHORITY definition in the candidate namespace; the evaluation document
is stored as `$.semantics` (direct, matching the `alignment-evaluation.v1` schema). The
proposed `ALIGNMENT_EVALUATION` object kind is the alternative if evaluation definitions
should be selected independently of the candidate. No executable row is written.

```sql
-- [EXISTING PROCEDURE] storage; [PROPOSED] alignment-evaluation kind and wrapper
DECLARE @alignment_document nvarchar(max)=N'{...alignment-evaluation.v1...}';
EXEC model.put_semantic_definition 'AUTHORITY', N'sidefx:candidates',
     @candidate_id+N'.alignment.v1', @alignment_document, @object OUTPUT, @definition OUTPUT, @digest OUTPUT;
-- alternative: 'ALIGNMENT_EVALUATION' in namespace 'sidefx:alignment-evaluations'
```

Candidate decision: the wrapper re-reads the current receipt, asserts the transition
`PENDING -> ACCEPTED|REPAIR|REJECTED` and reviewer ≠ author, then writes the updated receipt
with the same `put_semantic_definition 'AUTHORITY', N'sidefx:candidates', <candidateId>.receipt.v1`.
Every executable kind's admission additionally joins the current `ACCEPTED` receipt for the
exact `bundleDigest` (Phase 5 gate).

---

## 5. Per-tool map — tool → altitude → writeClass → SQL writer

Writer codes: `W-READ` §4.1 (no write); `W-PUT` `model.put_semantic_definition`;
`W-CAND` `model.register_capability_candidate`; `W-PROV` `model.install_provider_binding_change`;
`W-SCEN` `model.install_scenario_change`; `W-DOC` `model.declare_capability_document`;
`W-CON` `model.declare_contract`/`configure_contract`; `W-DS` `model.declare_scenario`;
`W-IF` `model.configure_interface`; `W-FEAT` `model.declare_capability_feature`;
`W-FIX` `model.add_example`; `W-NORM` `model.normalize_transformation_expression`;
`W-MEAN` `model.author_capability_meaning`; `W-BIND` `model.bind_provider`;
`W-MECH` `model.add_mechanic`; `W-REMINT` §2.2 authority re-mint; `W-KIND` §4.4 proposed
wrapper; `W-OVL` overlay JSON_MODIFY; `W-EXEC` declared-change executor (kernel lane, no SQL).

| # | toolId | altitude | writeClass | SQL writer (full statement at) | admission kind |
| ---: | --- | --- | --- | --- | --- |
| 1 | `inventory.read` | shared | read | W-READ §4.1 | none |
| 2 | `capability.search` | shared | read | W-READ §4.1 | none |
| 3 | `capability.read` | shared | read | W-READ §4.1 | none |
| 4 | `contract.read` | shared | read | W-READ §4.1 (reader PROPOSED) | none |
| 5 | `preflight.run` | shared | read | W-EXEC (kernel lane) | per payload kind |
| 6 | `candidate.file` | shared | propose | W-CAND §4.2 | `capability-candidate` (EXISTING) |
| 7 | `candidate.read` | shared | read | W-READ §4.1 | none |
| 8 | `observation.read` | shared | read | W-READ §4.1 | none |
| 9 | `capability.document.install` | shared | content | W-DOC + W-REMINT §4.4 | `capability-authoring` (PROPOSED) |
| 10 | `intent.parse` | A1 | read | W-READ §4.1 | none |
| 11 | `feature.resolve` | A1 | read | W-READ §4.1 | none |
| 12 | `feature.pin` | A1 | content | W-FEAT + W-KIND §4.4 | `feature-binding-change` (PROPOSED) |
| 13 | `meaning.author` | A2 | content | W-MEAN + W-DOC §4.4 | `capability-authoring` (PROPOSED) |
| 14 | `scenario.author` | A3 | content | W-SCEN/W-DS + W-KIND §4.4 | `scenario-registration` (EXISTING, pinned) / `scenario-authoring` (PROPOSED) |
| 15 | `contract.author` | A4 | content | W-CON + W-KIND §4.4 | `contract-change` (PROPOSED) |
| 16 | `contract.validate` | A4 | read | W-READ §4.1 | none |
| 17 | `semantics.author` | A5 | content | W-PUT + W-KIND §4.4 | per-altitude kinds (PROPOSED) |
| 18 | `ast.author` | A6 | content | W-PUT + W-NORM + W-KIND §4.4 | `transformation-change` (PROPOSED) |
| 19 | `ast.normalize` | A6 | content | W-NORM §4.4 | rides `transformation-change` |
| 20 | `ast.repair` | A6 | content | W-NORM/W-PUT (unit AUTHOR_NEW) | `transformation-change` (PROPOSED) |
| 21 | `authority.author` | A7 | content | W-DS + W-BIND + W-KIND §4.4 | `execution-authority-change` (PROPOSED) |
| 22 | `port.bind` | A7 | content | W-BIND §4.4 | rides `capability-authoring`/`provider-binding` |
| 23 | `provider.author` | A8 | install | W-PROV §4.3 | `provider-binding` (EXISTING) |
| 24 | `provider.read` | A8 | read | W-READ §4.1 | none |
| 25 | `overlay.bind` | A8 | content | W-OVL §4.4 (DERIVED, no procedure) | none (must stay target data) |
| 26 | `interface.author` | A9 | content | W-IF + W-REMINT §4.4 | rides `capability-authoring` |
| 27 | `fixture.author` | A10 | content | W-FIX §4.4 | rides `scenario-authoring`/`capability-authoring` (today `scenario-registration`) |
| 28 | `proof.obligation.author` | A10 | evaluate | none (PROPOSED, deferred) | none |
| 29 | `alignment.evaluate` | A11 | evaluate | W-PUT AUTHORITY §4.5 | `alignment-evaluation` (PROPOSED) |
| 30 | `candidate.decide` | A11 | evaluate | W-PUT AUTHORITY §4.5 | `candidate-decision` (PROPOSED) |
| 31 | `alignment.broadcast` | A11 | read | W-READ §4.1 | none (execution is data) |

Mapping summary: **existing kinds** cover `provider.author` (`provider-binding`),
`scenario.author` partially (`scenario-registration`, pinned) and `candidate.file`
(`capability-candidate`, live). **PROPOSED kinds** cover the other 14 write-class tools plus
the registry (`tool-registration-change`). **12 tools are read-only.**

---

## 6. Validation log (all `ROLLBACK`, never `COMMIT`)

| Batch | Purpose | Result |
| --- | --- | --- |
| `26-verify-reads.sql` (prior research, rerun) | connectivity + schema baseline | 8 selected-view columns; placement A absent (`0`); slot tables present |
| `44-columns-procs.sql` (temp) | `INFORMATION_SCHEMA` columns + signatures | all columns/signatures used above verified |
| `50-tool-registry-validation.sql` (temp) | register 3 TOOLs; run `list-tools`; `admit-tool-call` match/mismatch; record call+result; chain | 3 tools listed (2 contracts resolved, 1 PROPOSED NULL); `ADMITTED []`; `HELD TOOL_INPUT_CONTRACT_MISMATCH`; chain `call_digest_match=1`, `call_bytes_preserved=1` |
| `53-authority-remint-validation.sql` (temp) | append `list-tools` + `tool-registration-change` rows; re-mint authority body; ground read | reads 9→10; kinds 3→4; contract key present; pointer digest `3f94ee30…` = `HASHBYTES(body)` |
| `40-46` probes | live authority/kind/telemetry state | 3 live kinds incl. `capability-candidate`; body has no self `contentDigest`; failure/`modelResponse` telemetry not live |

No statement in any batch committed; the database's committed state is unchanged.

## 7. What remains before a working tool loop

1. Phase 0 kernel schemas + `changeContracts` for the two envelopes and
   `tool-registration-change.v1` (`[PROPOSED]`, §3.4).
2. Install the registry (`TOOL` rows) and the `list-tools` read via the §2.2 re-mint; project
   the read into `build-agent-model-request` and replace the literal admission predicate.
3. Author the content-kind wrappers (§4.4) and the `admit-*` reads; the candidate filing and
   provider install paths are already live.
4. The scanner/denylist hardening for secret-shaped values and the Phase-5
   ACCEPTED-receipt gate are preconditions, not properties the estate has today
   (`SDA:docs/provider-extraction-flywheel-2026-09-20.md:223-317`;
   `SDA:.../candidate-admit-pipeline.md:574-586`).
