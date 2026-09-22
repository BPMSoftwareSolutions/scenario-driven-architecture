# Request trace — the full JSON-shape runway

**Date:** 2026-09-22. **Companion to:** `analysis.md` (§2–§5) and `inspection.sql` (probes 8a–8d) in this folder.
**Method:** static file evidence only; every shape below cites its source `file:line`. `[INFERENCE]` marks assembled examples (member values chosen for illustration; member *sets* are source-faithful).
**Classification vocabulary:** `EXISTING PROCEDURE` / `DERIVED DML` / `PROPOSED`, per the compact plan (SDA:docs/compact-altitude-request-plan-2026-09-22.md:27).

---

## 1. Hop A — adapter output (what the port actually receives)

**Source shape:** `compose-altitude-request.v1` maps exactly six members and emits nothing else (E:sql/migrations/compose-altitude-request-transformation.sql:8-17); absent collections compose as `[]` (E:sql/migrations/compose-altitude-request-transformation.sql:18-24); expression at (E:sql/migrations/compose-altitude-request-transformation.sql:87-95); normalized-fields proof at (E:sql/migrations/compose-altitude-request-transformation.sql:204-213).
**Contract:** `altitude-model-request.v1` — closed (`additionalProperties:false`), required `altitude`/`toolId`/`objective`/`inputContractId` (E:sql/migrations/declare-altitude-model-request-contracts.sql:86); cap/refusal/guard extensions at (E:sql/migrations/declare-altitude-model-request-contracts.sql:18-24); bridge-identical schema at (P:src/request-contract.mjs:24-62).
**Port mechanics:** `requestPath="."` selects the whole carrier (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:492-494) (SDA:languages/typescript/runtimes/node/native-mechanic-primitives.mjs:5-7), so this object is delivered whole to the child (analysis.md §2.1 hop 6).

```json
{
  "altitude": 4,
  "toolId": "contract.author",
  "objective": "Author the contract-change schemas for the capability under construction",
  "inputContractId": "contract-change.v1",
  "contextRefs": [
    { "kind": "contract", "id": "capability-feature-authoring-request.v1", "digest": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
  ],
  "contextSlices": [
    { "ref": "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "document": { "feature": "market-price", "symbol": "AVGO" } }
  ]
}
```

`[INFERENCE: values are illustrative for altitude 4 (`contract.author`, altitude-4 scenario at (E:sql/migrations/declare-authoring-altitude-model-stubs.sql:94-104)); the six-member set and the `contextRefs[{kind,id,digest}]` / `contextSlices[{ref,document}]` inner shapes are source-faithful.]`
**Status:** `EXISTING PROCEDURE` — the adapter is declared (E:sql/migrations/compose-altitude-request-transformation.sql:3-7) and installed in two namespaces per the wave-2 observation (SDA:docs/compact-altitude-request-verification-2026-09-22.md:59-62).

## 2. Hop B (bypassed) — what `construct` / `resolve` expect

**Source shapes:** `resolve-model-alias-embodiment.v1` reads `modelRequest.providerAuthorityId` / `modelRequest.modelAlias` (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27); `construct-projected-model-invocation.v1` reads `providerConveyor.providers`, `selectedProviderAuthorityId`, `modelRequest.modelAlias`, `modelRequest.interaction.messages`, `modelRequest.responsePolicy.*` and merges `currentInvocationRequest` (`execute-governed-model-invocation-input.v1` + `execute-projected-model-provider-attempt-input.v1`) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31). Both live in the `obtain-governed-model-response` namespace (E:sql/migrations/order-model-protocol-transformation-bindings.sql:26) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:30).
**Proven carrier:** `build-agent-model-request` envelope (`carrierType`, `requestId`, `requestHash`, `modelRequest`, `requestLineage`) (E:sql/migrations/declare-agent-capability.sql:58-90); live example at (E:examples/agent/model-invocation-request.json:2-31).

```json
{
  "carrierType": "governed-model-invocation-request.v1",
  "requestId": "altitude-4-contract.author",
  "requestHash": "sha256:0000000000000000000000000000000000000000000000000000000000000000",
  "modelRequest": {
    "$schema": "../../generic-llm-connector/authority/model-request.schema.v1.json",
    "requestId": "altitude-4-contract.author",
    "providerAuthorityId": "primary-cognitive-provider",
    "modelAlias": "instruction-capable-model",
    "interaction": {
      "mode": "structured-generation",
      "messages": [
        { "role": "system", "content": "SYSTEM_PROMPT_LITERAL" },
        { "role": "user", "content": "Altitude: 4\nTool: contract.author\nObjective: …\nInputContract: contract-change.v1" }
      ]
    },
    "responsePolicy": { "format": "json", "maximumOutputTokens": 4096, "temperature": 0, "schema": "RESPONSE_SCHEMA_LITERAL" },
    "executionPolicy": {
      "timeoutMilliseconds": 60000,
      "attemptAuthority": { "maximumAuthorizedAttempts": 1 },
      "providerSubstitution": { "allowed": false }
    },
    "evidencePolicy": {
      "captureRequestHash": true,
      "captureResponseHash": true,
      "captureResolvedProvider": true,
      "captureResolvedModel": true,
      "captureTokenUsage": true,
      "captureTiming": true
    }
  },
  "requestLineage": ["contract.author", "obtain-governed-model-response"]
}
```

`[INFERENCE: this is the translator *target* shape assembled from the proven builder field-by-field (analysis.md §5.2); `SYSTEM_PROMPT_LITERAL` / `RESPONSE_SCHEMA_LITERAL` are per-altitude literals; `providerConveyor` omitted because `resolve` defaults it (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27).]`
**Fit vs §1:** zero top-level members overlap (`carrierType`/`requestId`/`requestHash`/`modelRequest`/`requestLineage` vs the six compact members) — **MISMATCH** (analysis.md §3).
**Reachability:** unreachable on the current ports — the altitude path never enters `obtain` (analysis.md §2.1 hop 4).

## 3. Hop C (actual) — what `execute` admits at its root

**Source shapes:** root input contract `execute-governed-model-invocation-input.v1` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200678-200682); root outcome `governed-model-invocation-evidence.v1`, terminal (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200688-200693). Input schema requires `contractId` + `payload.attemptPlan` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201418-201432); attempt requires `contractId` const + 17 payload members (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201433-201530). Admission rejects non-conforming inputs; the port throws `PROJECTED_CAPABILITY_INVOCATION_FAILED` on non-`terminated`/`completed` (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:289-299) (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:150-155).

```json
{
  "contractId": "execute-governed-model-invocation-input.v1",
  "payload": {
    "attemptPlan": {
      "contractId": "execute-projected-model-provider-attempt-input.v1",
      "payload": {
        "requestId": "altitude-4-contract.author",
        "invocationIdentity": "altitude-4-contract.author",
        "providerAuthorityId": "primary-cognitive-provider",
        "providerKind": "gemini",
        "resolvedModel": "gemini-2.5-pro",
        "adapterIdentity": "gemini-generate-content.v1",
        "protocolProjectionIdentity": "project-model-provider-protocol",
        "protocolProjectionRequest": {
          "contractId": "project-model-provider-protocol-input.v1",
          "payload": {
            "adapterIdentity": "gemini-generate-content.v1",
            "context": {
              "maxTokens": 4096,
              "messages": [{ "role": "user", "content": "…" }],
              "model": "gemini-2.5-pro",
              "temperature": 0
            }
          }
        },
        "credentialReference": "LOC_GEMINI_API_KEY",
        "endpointAuthorityDigest": "sha256:57ab352b0978dca5e5ce33a28ccd7027c20df96da4138dbc7e8088f7c8fb0c04",
        "endpointUrl": "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
        "responseFormat": "json",
        "timeoutMilliseconds": 60000,
        "cancellationScopeReference": "caller-signal",
        "maxResponseBytes": 8388608,
        "allowedResponseHeaders": ["content-type", "x-goog-request-id"],
        "requestLineage": ["contract.author", "obtain-governed-model-response"]
      }
    }
  }
}
```

`[INFERENCE: values are the `construct` output vocabulary assembled from its `let` bindings and literals at (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31) — provider/model/credential/endpoint literals resolve through the default conveyor at (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27); `maxResponseBytes 8388608`, `cancellationScopeReference caller-signal`, `protocolProjectionIdentity project-model-provider-protocol` are `construct` literals on the same line. The 17-member set is source-faithful.]`
**Fit vs §1:** the compact object carries none of `contractId`/`payload`/`attemptPlan` — **MISMATCH** (analysis.md §3). Fail-closed at admission, before any attempt operation runs.

## 4. Translator transformation JSON (repair, option (a))

**Placement:** new `<scenario>.translate` operation between `.compose` and `.stub`, bound via `<scenario>-translate-port` (`sda-authority-transformation-port.v1` + `transformationId`) — authority re-mint pattern at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177); translator declared in the altitude namespace via `put_semantic_definition` + `normalize_transformation_expression` — adapter precedent at (E:sql/migrations/compose-altitude-request-transformation.sql:3-7); ports repointed from the `execute` declared application to the `obtain` projected application via `replace_port_configuration` — flip precedent at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:11-16). Without the repoint the translator output still hits `execute` admission (analysis.md §4.5).
**Expression vocabulary:** `object`/`path`/`literal`/`if`/`map`/`array` (E:sql/migrations/compose-altitude-request-transformation.sql:77-82) plus `format`/`find`/`merge`/`equals`/`let` as used at (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31).
**Classification:** the declaration *mechanism* is `EXISTING PROCEDURE`; the translator *content* (eleven per-altitude instantiations of the template below) is `PROPOSED`; the guard wiring between compose and translate is `DERIVED DML` (pattern) with `PROPOSED` wiring (analysis.md §5.1).

```json
{
  "id": "translate-altitude-request-to-governed-model-request.v1",
  "expression": {
    "op": "object",
    "fields": {
      "carrierType": { "op": "literal", "value": "governed-model-invocation-request.v1" },
      "requestId": {
        "op": "format",
        "template": "{altitude}-{toolId}",
        "values": {
          "altitude": { "op": "path", "from": "input", "path": "altitude" },
          "toolId": { "op": "path", "from": "input", "path": "toolId" }
        }
      },
      "requestHash": { "op": "literal", "value": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
      "modelRequest": {
        "op": "object",
        "fields": {
          "$schema": { "op": "literal", "value": "../../generic-llm-connector/authority/model-request.schema.v1.json" },
          "requestId": {
            "op": "format",
            "template": "{altitude}-{toolId}",
            "values": {
              "altitude": { "op": "path", "from": "input", "path": "altitude" },
              "toolId": { "op": "path", "from": "input", "path": "toolId" }
            }
          },
          "providerAuthorityId": { "op": "literal", "value": "primary-cognitive-provider" },
          "modelAlias": { "op": "literal", "value": "instruction-capable-model" },
          "interaction": {
            "op": "object",
            "fields": {
              "mode": { "op": "literal", "value": "structured-generation" },
              "messages": {
                "op": "array",
                "items": [
                  {
                    "op": "object",
                    "fields": {
                      "role": { "op": "literal", "value": "system" },
                      "content": { "op": "literal", "value": "SYSTEM_PROMPT_LITERAL" }
                    }
                  },
                  {
                    "op": "object",
                    "fields": {
                      "role": { "op": "literal", "value": "user" },
                      "content": {
                        "op": "format",
                        "template": "Altitude: {altitude}\nTool: {toolId}\nObjective: {objective}\nInputContract: {inputContractId}",
                        "values": {
                          "altitude": { "op": "path", "from": "input", "path": "altitude" },
                          "toolId": { "op": "path", "from": "input", "path": "toolId" },
                          "objective": { "op": "path", "from": "input", "path": "objective" },
                          "inputContractId": { "op": "path", "from": "input", "path": "inputContractId" }
                        }
                      }
                    }
                  }
                ]
              }
            }
          },
          "responsePolicy": {
            "op": "object",
            "fields": {
              "format": { "op": "literal", "value": "json" },
              "maximumOutputTokens": { "op": "literal", "value": 4096 },
              "temperature": { "op": "literal", "value": 0 },
              "schema": { "op": "literal", "value": "RESPONSE_SCHEMA_LITERAL" }
            }
          },
          "executionPolicy": {
            "op": "object",
            "fields": {
              "timeoutMilliseconds": { "op": "literal", "value": 60000 },
              "attemptAuthority": {
                "op": "object",
                "fields": {
                  "maximumAuthorizedAttempts": { "op": "literal", "value": 1 }
                }
              },
              "providerSubstitution": {
                "op": "object",
                "fields": {
                  "allowed": { "op": "literal", "value": false }
                }
              }
            }
          },
          "evidencePolicy": {
            "op": "object",
            "fields": {
              "captureRequestHash": { "op": "literal", "value": true },
              "captureResponseHash": { "op": "literal", "value": true },
              "captureResolvedProvider": { "op": "literal", "value": true },
              "captureResolvedModel": { "op": "literal", "value": true },
              "captureTokenUsage": { "op": "literal", "value": true },
              "captureTiming": { "op": "literal", "value": true }
            }
          }
        }
      },
      "requestLineage": {
        "op": "array",
        "items": [
          { "op": "path", "from": "input", "path": "toolId" },
          { "op": "literal", "value": "obtain-governed-model-response" }
        ]
      }
    }
  }
}
```

Field provenance: envelope from (E:sql/migrations/declare-agent-capability.sql:58-90); `$schema` from (E:sql/migrations/declare-agent-capability.sql:63); provider/alias from (E:sql/migrations/declare-agent-capability.sql:65-66); interaction from (E:sql/migrations/declare-agent-capability.sql:67-72); policies from (E:sql/migrations/declare-agent-capability.sql:73-88); lineage tail from (E:sql/migrations/declare-agent-capability.sql:89). `contextRefs`/`contextSlices` intentionally unmapped — open question analysis.md §9.3 (no stringify op in the cited vocabulary; governed `modelRequest` closed; `construct` ignores non-`messages` interaction members).

## 5. Expected lane events after repair (per live altitude call)

### 5a. `provider-exchange-shape.v1` (one per exchange)

Emitted by the governed HTTP effect port as a declared observation carrying redacted request/response shapes and lineage — never credential material, never on the evidence contract (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:282-291). Record members: `observationType`, `cellId`, `cellExecutionId`, `disposition`, `providerProfileId`, `observedAt`, `providerEvidence{transportDisposition,httpStatus,exchangeCount}`, plus `requestShape` when host present and `responseShape` when answered (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:289-306). Request URL shape keeps host/path/query-parameter names plus admitted safe headers only (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:320-328); request-shape builder at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:521-532) with `bodyHash` + `byteLength` over the request text (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:273-277); response-shape builder at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:584-599).

```json
{
  "observationType": "provider-exchange-shape.v1",
  "cellId": "altitude-4-contracts-schemas.live-model",
  "cellExecutionId": "…",
  "disposition": "completed",
  "providerProfileId": "primary-cognitive-provider",
  "observedAt": "2026-09-22T…Z",
  "providerEvidence": { "transportDisposition": "completed", "httpStatus": 200, "exchangeCount": 1 },
  "requestShape": {
    "method": "POST",
    "host": "generativelanguage.googleapis.com",
    "path": "/v1beta/models/gemini-2.5-pro:generateContent",
    "query": [],
    "bodyHash": "sha256:…",
    "byteLength": 1234
  },
  "responseShape": { "status": 200, "headers": {}, "byteLength": 5678 }
}
```

`[INFERENCE: cell/provider/URL values illustrate the §3 attempt plan (gemini `resolvedModel`, `adapterIdentity`, endpoint); the member set is source-faithful.]`
Acceptance wants 11 such events (SDA:docs/compact-altitude-request-plan-2026-09-22.md:58); both prior waves observed 0/11 (SDA:docs/compact-altitude-request-verification-2026-09-22.md:46-47).

### 5b. `model-response-shape.v1` (one per completed model exchange)

A governed exchange declaring a model provider publishes the normalized response shape as its own event beside the exchange event, only when disposition is `completed` (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:307-318). Type const at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:539); contract `model-response.v1` at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:541); emitted only when `exchangeKind` is `model-provider` and a body exists (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:562-578); shape is the observed shape of the parsed body (contract, decoded answer under the bound else digest+length) plus provider/lineage (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:534-560).

```json
{
  "observationType": "model-response-shape.v1",
  "cellId": "altitude-4-contracts-schemas.live-model",
  "cellExecutionId": "…",
  "providerProfileId": "primary-cognitive-provider",
  "observedAt": "2026-09-22T…Z",
  "modelResponse": {
    "contractId": "model-response.v1",
    "structuredValue": { "…": "altitude-4 candidate JSON under the declared observation bound" },
    "providerProfileId": "primary-cognitive-provider",
    "lineageId": "…",
    "effectLineage": ["…"]
  }
}
```

`[INFERENCE: payload illustrates a structured-generation answer; whether this distinct event appears on the altitude path is UNPROVEN — the plan asserts 11+11 (SDA:docs/compact-altitude-request-plan-2026-09-22.md:58) but separate research saw the answer base64-inside-`responseShape.body` with no pair on the runs studied (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:149).]`

## 6. Declaration checklist (what landing the repair requires)

| # | Declaration | Class |
|---|---|---|
| 1 | `translate-altitude-request-to-governed-model-request.v1` (×11 per-altitude literals for `SYSTEM_PROMPT_LITERAL` + `RESPONSE_SCHEMA_LITERAL`) via `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` | Mechanism `EXISTING PROCEDURE` (E:sql/migrations/compose-altitude-request-transformation.sql:3-7); content `PROPOSED` |
| 2 | `<scenario>-translate-port` ×11 (`sda-authority-transformation-port.v1` + `transformationId`) | `PROPOSED` (binding pattern `DERIVED DML` from (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177)) |
| 3 | Authority re-mint ×11 (`.compose` → `.translate` → `.stub`) with relinked `operation_port_invocation` | `PROPOSED` (re-mint pattern `DERIVED DML` from (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-192)) |
| 4 | `model.replace_port_configuration` ×11: live-model ports from the `execute` declared application to the `obtain` projected application (`bindingDigest`/`capabilityAuthorityDigest`/`declaredApplication` new; `requestPath="."` kept) | Mechanism `EXISTING PROCEDURE` (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:11-16); new digests/bytes `PROPOSED` (bundle location open, analysis.md §9.1) |
| 5 | Guard operation wiring (compose → guard → translate → model) reusing `enforce-altitude-request-cap` | Read `EXISTING PROCEDURE` (E:sql/migrations/enforce-altitude-request-cap.sql:3-7); wiring `DERIVED DML`/`PROPOSED` (never wired, analysis.md §2.2.3) |
| 6 | Per-altitude response shaping (`primaryModelEvidence` → `altitude-N-<name>-output.v1` / `altitude-model-response.v1`) | `PROPOSED` (gap at analysis.md §3 consequential mismatch; wrapper shape `EXISTING` at (E:sql/migrations/declare-altitude-model-request-contracts.sql:31-38)) |
| 7 | `contextRefs`/`contextSlices` carrier (prompt-inlining op, `interaction` extension, or provider-side `context-ref` resolution) | `PROPOSED` (read exists at (E:sql/migrations/declare-altitude-context-ref-read.sql:22-31); path wiring open, analysis.md §9.3) |
