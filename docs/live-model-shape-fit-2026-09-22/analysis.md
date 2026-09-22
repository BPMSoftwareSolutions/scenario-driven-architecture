# Live-model shape fit — does the compact altitude request flow through the governed chain?

**Date:** 2026-09-22.
**Surface:** read-only static file evidence from the estate repo (cited `E:` = `C:\lab\repos\sfx-embody`) and the SDA repo (cited `SDA:` = `C:\lab\repos\scenario-driven-architecture`); the provider bridge repo (cited `P:` = `C:\lab\repos\sfx-providers`) only where the estate migration names it. No DB writes, no installs, no commits; no DB query was run for this report (all claims are file-evidence; `inspection.sql` in this folder is the SELECT-only probe set for live confirmation).
**Question:** does the compact altitude request shape actually flow through the estate's governed model-invocation chain? The altitude live-model ports (mechanism C projected invocation of `execute-governed-model-invocation`) now receive `altitude-model-request.v1` (`altitude`, `toolId`, `objective`, `inputContractId`, `contextRefs`, `contextSlices`) via `requestPath="."`, but `construct-projected-model-invocation` reads `modelRequest.modelAlias` / `modelRequest.interaction.messages` (`governed-model-invocation-request.v1` shape).
**Result:** **MISMATCH.** The compact 6-member shape fits the provider bridge contract and the adapter output, but it matches neither governed-chain input it would meet: not `governed-model-invocation-request.v1` (the `construct`/`resolve` input) and not `execute-governed-model-invocation-input.v1` (the actual direct child input of the mechanism C ports). The single most load-bearing fact is that each altitude live-model port is a verbatim copy of the `obtain-governed-model-response-port` envelope whose child is `execute-governed-model-invocation` with `requestPath="currentInvocationRequest"` (later `"."`), so the port delivers its extracted request straight to `execute` whose root input contract is `execute-governed-model-invocation-input.v1` (`contractId` + `payload.attemptPlan` with 17 required attempt fields) — a shape the compact request does not carry — while the `obtain` transformations that normally build that `currentInvocationRequest` from a governed request are bypassed entirely.

---

## 1. Scope and method

1. This report is read-only: it reads estate, SDA and bridge files and writes only this folder (`SDA:docs/live-model-shape-fit-2026-09-22/`), following the lane rule that evidence stays in temp and docs receive analysis only (SDA:docs/compact-altitude-request-plan-2026-09-22.md:60).
2. Every factual claim cites `file:line`; `[INFERENCE]` marks a conclusion drawn from cited facts rather than a directly stated fact.
3. No observation run was made for this report; live state citations below are to the two prior verification reports, with independently-observed vs executor-claimed separated in §8.
4. Classification vocabulary for §5 and `request-trace.md` is the plan's own: `EXISTING PROCEDURE` / `DERIVED DML` / `PROPOSED` (SDA:docs/compact-altitude-request-plan-2026-09-22.md:27).

## 2. Request-path trace

### 2.1 The two lanes side by side

| Hop | Proven governed lane (agent) | Compact altitude lane (as declared) |
|---|---|---|
| 0. Entry carrier | `agent-objective-request.v1` (`contractId` + `payload.objective`) (E:sql/migrations/declare-agent-capability.sql:37) | Shared altitude request `authoring-altitude-model-stubs-request.v1` (`objective`, `additionalProperties:true`) (E:sql/migrations/declare-authoring-altitude-model-stubs.sql:114); at runtime the carrier also transports the compiled estate context (~24.8 MB envelope that caused the `DELIVERY_TIMEOUT`/600 s failure) (SDA:docs/compact-altitude-request-plan-2026-09-22.md:8) |
| 1. Request-building transformation | `build-agent-model-request` emits `governed-model-invocation-request.v1` (`carrierType`, `requestId`, `requestHash`, `modelRequest`, `requestLineage`) (E:sql/migrations/declare-agent-capability.sql:58-90); id at (E:sql/migrations/declare-agent-capability.sql:115) | `compose-altitude-request.v1` maps exactly six members (`altitude`, `toolId`, `objective`, `inputContractId`, `contextRefs[{kind,id,digest}]`, `contextSlices[{ref,document}]`) and emits nothing else (E:sql/migrations/compose-altitude-request-transformation.sql:8-17); unrecognised members dropped by construction, absent collections compose as `[]` (E:sql/migrations/compose-altitude-request-transformation.sql:18-24); expression at (E:sql/migrations/compose-altitude-request-transformation.sql:87-95) |
| 2. Adapter operation | `decide-agent-route.build` invokes `build-agent-model-request-port` (`sda-authority-transformation-port.v1` + `transformationId`) (E:sql/migrations/declare-agent-capability.sql:165-166) | `<scenario>.compose` invokes `<scenario>-compose-port` (`sda-authority-transformation-port.v1` + `transformationId: compose-altitude-request.v1`) as ordinal 0 (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:6-10); binding JSON at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177); ordinal proof at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:252-283) |
| 3. Governed-chain entry | `invoke-scenario obtain-governed-model-response` directly after the build port in the composed `decide-agent-route.v1` authority (E:sql/migrations/declare-agent-capability.sql:326-341); the `obtain` root is itself four `invoke-scenario` operations and executes live (E:docs/agent-lane-declaration.md:28-30) | No `obtain` entry: the next operation is `<scenario>.stub` invoking `<scenario>-live-model-port` as ordinal 1 (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:6-10); ops JSON at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177) |
| 4. In-`obtain` shaping | `resolve-model-alias-embodiment.v1` reads `modelRequest.providerAuthorityId` / `modelRequest.modelAlias` (+ `providerConveyor`) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27); `construct-projected-model-invocation.v1` reads `providerConveyor.providers`, `selectedProviderAuthorityId`, `modelRequest.modelAlias`, `modelRequest.interaction.messages`, `modelRequest.responsePolicy.*` and merges a `currentInvocationRequest` (`contractId: execute-governed-model-invocation-input.v1`, `payload.attemptPlan` with `execute-projected-model-provider-attempt-input.v1`) onto the carrier (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31); both live in the `obtain-governed-model-response` namespace (E:sql/migrations/order-model-protocol-transformation-bindings.sql:26) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:30) | Bypassed: no altitude authority declares `resolve` or `construct` operations, and the live-model port holds no `transformationId` — it is a `sda-projected-capability-invocation-port.v2` whose configuration carries `bindingDigest`/`capabilityAuthorityDigest`/`requestPath`/`lineageMode`/`resultMode`/`resultPath`/`declaredApplication` (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:3-13); the installed port mechanics resolve a transformation only through `configuration.transformationId` (E:sql/migrations/compose-altitude-request-transformation.sql:26-37) [INFERENCE: a projected-invocation port therefore cannot run `construct` inline] |
| 5. Projected invocation (port) | `obtain-governed-model-response-port` → `execute-governed-model-invocation` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:20-21); envelope is `requestPath: currentInvocationRequest`, `resultMode: bind-outcome`, `resultPath: primaryModelEvidence`, `lineageMode: retain-nested-execution` + `declaredApplication` with `LOC_GEMINI_API_KEY` and endpoint digest `sha256:57ab352b…c04` (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:3-13) | Each `<scenario>-live-model-port` is that envelope verbatim (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:3-13), then flipped to `requestPath="."` with `invocationCondition` dropped while `bindingDigest`, `capabilityAuthorityDigest`, `lineageMode`, `resultMode`, `resultPath` and the declared application (credential + endpoint digest) are preserved (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:11-23); flip code at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:180-192); port-state proof at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:286-309) |
| 6. `requestPath` extraction | `ValueAt(input,"currentInvocationRequest")` selects the `construct`-built sub-object (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:134-135); Node identical (SDA:languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:80-81) | `ValueAt(input,".")` returns the whole input carrier because `"."` splits to zero segments and the reduce returns the source (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:492-494); Node `valueAt` is `split(".").filter(Boolean).reduce(...)` so `"."` likewise yields the source (SDA:languages/typescript/runtimes/node/native-mechanic-primitives.mjs:5-7) [INFERENCE: with chained operations the second operation's input is the first operation's output, so the child receives the 6-member adapter output whole — chaining at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:249-277)] |
| 7. Child admission | `execute-governed-model-invocation` root input contract is `execute-governed-model-invocation-input.v1` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200678-200682); root outcome is `governed-model-invocation-evidence.v1`, terminal (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200688-200693); the kernel admits `admittedInput` against the input contract and `produced` against the outcome contract, returning `rejected` on either failure (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:289-299); a non-`terminated`/`completed` child disposition throws `PROJECTED_CAPABILITY_INVOCATION_FAILED` (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:150-155) | Same child, same admission gate, but the admitted input is now the compact 6-member object instead of the `construct`-built `currentInvocationRequest` [INFERENCE from hops 5–6 plus the admission rule] |
| 8. `resultPath` binding | `bind-outcome` at `primaryModelEvidence`: child outcome bound into a clone of the port input (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:156-157); `BindValueAt` requires a non-empty path and rejects `__proto__`/`prototype`/`constructor` (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:496-514); Node identical (SDA:languages/typescript/runtimes/node/native-mechanic-primitives.mjs:91-109) | Same `resultMode`/`resultPath` preserved across the compact flip (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:18-23), so the post-port carrier is the compact request plus `primaryModelEvidence` [INFERENCE from the preserved `resultPath` plus the bind rule] |
| 9. Attempt | `model-invocation-execution-port` (`execute-governed-model-invocation`) → `execute-projected-model-provider-attempt` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:14); attempt input requires 17 payload members (`requestId`, `invocationIdentity`, `providerAuthorityId`, `providerKind`, `resolvedModel`, `adapterIdentity`, `protocolProjectionIdentity`, `protocolProjectionRequest`, `credentialReference`, `endpointAuthorityDigest`, `endpointUrl`, `responseFormat`, `timeoutMilliseconds`, `cancellationScopeReference`, `maxResponseBytes`, `allowedResponseHeaders`, `requestLineage`) (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201444-201530) | Unreached on the compact shape: admission at hop 7 fails before any attempt operation runs [INFERENCE, see §4] |

### 2.2 The guard that is declared but not in the path

1. The guard capability `enforce-altitude-request-cap` measures the composed request as UTF-8 JSON bytes and refuses `ALTITUDE_REQUEST_OVERSIZED` over 262144 bytes and `ALTITUDE_REQUEST_EMBEDDED_CONTEXT` when `graphSource`/`authority`/`catalog`/`plan`/`currentInvocationRequest` is present, else returns an `altitude-request-admission.v1` receipt (E:sql/migrations/enforce-altitude-request-cap.sql:10-14); statement at (E:sql/migrations/enforce-altitude-request-cap.sql:89-109).
2. The installed projected-port mechanics expose no admission-read member — only `bindingDigest`/`capabilityAuthorityDigest`/`requestPath`/`lineageMode`/`resultMode`/`resultPath`/`declaredApplication` — so the guard is a read capability the L3 executor was to add as an operation before each live model operation (E:sql/migrations/enforce-altitude-request-cap.sql:16-25).
3. The compact re-point adds only the compose operation ahead of the model operation (`<scenario>.compose` then `<scenario>.stub`) (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:6-10); no guard operation appears in the re-point ops JSON (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177) [INFERENCE: the cap/embedded-context refusals are declared as contract extensions (E:sql/migrations/declare-altitude-model-request-contracts.sql:18-24) but are not executed in the altitude path as declared].

## 3. Shape-fit verdict per hop

| Hop (from §2.1) | Verdict | Reason (exact member comparison) |
|---|---|---|
| 0→1 altitude carrier → adapter | **FITS** | The adapter reads only the six compact members from `input` and drops everything else by fixed-object-literal construction (E:sql/migrations/compose-altitude-request-transformation.sql:18-24); the normalized root `fields` node carries exactly those six members (E:sql/migrations/compose-altitude-request-transformation.sql:204-213). |
| 1→2 adapter output → `altitude-model-request.v1` | **FITS** | Adapter output members are exactly the bridge/contract members (`altitude`, `toolId`, `objective`, `inputContractId`, `contextRefs`, `contextSlices`) (E:sql/migrations/compose-altitude-request-transformation.sql:8-17); the contract requires the first four, closes with `additionalProperties:false`, and declares the cap/refusals/guard extensions (E:sql/migrations/declare-altitude-model-request-contracts.sql:86) (E:sql/migrations/declare-altitude-model-request-contracts.sql:18-24); the bridge schema is identical (`additionalProperties:false`, same four required) (P:src/request-contract.mjs:24-62). |
| 2→5 compose-port output → live-model-port `requestPath="."` extraction | **FITS (mechanically)** | `requestPath="."` is a value path into the invocation carrier (E:sql/migrations/compose-altitude-request-transformation.sql:26-37); both runtimes resolve `"."` to the whole input object (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:492-494) (SDA:languages/typescript/runtimes/node/native-mechanic-primitives.mjs:5-7), and throw only when the selected value is null/undefined (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:134-137) (SDA:languages/typescript/runtimes/node/projected-capability-invocation-provider.mjs:80-81). The extraction succeeds; what it delivers is the problem (next row). |
| 5→7 port request → child input (`execute-governed-model-invocation-input.v1`) | **MISMATCHES** | The child root demands `execute-governed-model-invocation-input.v1` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200678-200682) whose schema requires `contractId` + `payload.attemptPlan` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201418-201432) with the attempt `contractId` const and 17 required payload members (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201433-201530). The delivered object carries `altitude`/`toolId`/`objective`/`inputContractId`/`contextRefs`/`contextSlices` and none of `contractId`/`payload`/`attemptPlan` [INFERENCE by member-set comparison]. Contract admission therefore returns `rejected`, and the port throws `PROJECTED_CAPABILITY_INVOCATION_FAILED` instead of binding an outcome (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:289-299) (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:150-155). |
| 4 (bypassed) compact shape → `construct`/`resolve` input (`governed-model-invocation-request.v1`) | **MISMATCHES (and unreachable)** | `construct` reads `modelRequest.modelAlias`, `modelRequest.interaction.messages` (plus `providerConveyor.providers`, `selectedProviderAuthorityId`, `modelRequest.responsePolicy.*`) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31); `resolve` reads `modelRequest.providerAuthorityId`/`modelRequest.modelAlias` (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27); the proven carrier shows the full required shape (`carrierType`, `requestId`, `requestHash`, `modelRequest{$schema`, `requestId`, `providerAuthorityId`, `modelAlias`, `interaction{mode,messages[{role,content}]}`, `responsePolicy`, `executionPolicy`, `evidencePolicy}`, `requestLineage`) (E:sql/migrations/declare-agent-capability.sql:58-90) with a live example at (E:examples/agent/model-invocation-request.json:2-31). The compact object carries none of `carrierType`/`requestId`/`requestHash`/`modelRequest`/`requestLineage` [INFERENCE by member-set comparison]. Reachability is separately `UNPROVEN`/absent: both transformations live in the `obtain` namespace (E:sql/migrations/order-model-protocol-transformation-bindings.sql:26) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:30) while the altitude port invokes `execute` directly (E:sql/migrations/compose-declared-projection-chain-bindings.sql:20-21), and no altitude authority declares those operations (§2.1 hop 4). |
| 8→outcome post-port carrier → altitude output contract | **MISMATCHES (consequential)** | The preserved `resultMode bind-outcome` / `resultPath primaryModelEvidence` (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:18-23) yields a carrier of compact-request-plus-`primaryModelEvidence` [INFERENCE, §2.1 hop 8], but each altitude scenario outcome contract is its `altitude-N-<name>-output.v1` canned shape (`contractId`, `altitude`, `altitudeId`, `altitudeName`, `stub:true`, `shapeSource`, `canned`) (E:sql/migrations/declare-authoring-altitude-model-stubs.sql:122-123). No shaping operation from `primaryModelEvidence` (`governed-model-invocation-evidence.v1`) to the altitude output is declared in the altitude authority (only `.compose` + `.stub`) (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177) [INFERENCE: even a successful model call would leave the scenario outcome admission without a conforming `produced` value under the rule at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:289-299)]. The intended wrapper for that gap is `altitude-model-response.v1` (`altitude`, `toolId`, `disposition`, `candidate`, `providerExecution`, `elapsedMs`, `requestBytes`, …) (E:sql/migrations/declare-altitude-model-request-contracts.sql:31-38) (E:sql/migrations/declare-altitude-model-request-contracts.sql:88), but nothing in the altitude path constructs it [INFERENCE]. |
| Guard enforcement in-path | **UNPROVEN (declared, not wired)** | Guard exists and its statement/refusals are declared (E:sql/migrations/enforce-altitude-request-cap.sql:89-109), and the request contract records the guard id/cap/codes (E:sql/migrations/declare-altitude-model-request-contracts.sql:18-24), but the re-point wires no guard operation (§2.2.3), so in-path enforcement has never been observed; both verifications record zero graph execution (§8). |
| End-to-end live call | **UNPROVEN (0/11 observed)** | Both prior verifications record zero provider exchanges and zero model responses for all 11 altitudes because the runs failed pre-graph (SDA:docs/compact-altitude-request-verification-2026-09-22.md:32-33) (SDA:docs/compact-altitude-request-verification-2026-09-22.md:46-47); 0/11 live calls have ever been observed across both waves [INFERENCE by conjunction, also stated at (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:3)]. |

## 4. Why the mismatch is load-bearing

1. Mechanism C is a direct-to-`execute` placement: the altitude ports copy the `obtain-governed-model-response-port` envelope verbatim and that envelope is the projected invocation of `execute-governed-model-invocation` (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:3-13); the chain mapping confirms both `obtain` ports target `execute-governed-model-invocation` (E:sql/migrations/compose-declared-projection-chain-bindings.sql:20-21).
2. In the proven lane the `obtain` port's `requestPath="currentInvocationRequest"` selects the sub-object that `construct` built from a governed request (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31); the agent lane builds that governed request first and then `invoke-scenario obtain-governed-model-response` (E:sql/migrations/declare-agent-capability.sql:58-90) (E:sql/migrations/declare-agent-capability.sql:326-341).
3. The compact lane keeps the direct-to-`execute` target (binding/authority digests, lineage, result mode/path and declared application preserved) (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:18-23) but replaces the extracted value with the whole 6-member adapter output via `requestPath="."` (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:11-16).
4. `execute` admits only `execute-governed-model-invocation-input.v1` at its root (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200678-200682) with the `attemptPlan` requirements quoted in §3; the compact object has no `contractId`/`payload` envelope at all [INFERENCE]. The failure mode is therefore fail-closed at admission (`rejected` → `PROJECTED_CAPABILITY_INVOCATION_FAILED`), not a malformed provider call [INFERENCE from (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:289-299) plus (SDA:languages/csharp/src/ScenarioKernel.Adapters/Consumer/ProjectedConsumerPlatform.cs:150-155)].
5. A translator that only reshapes compact→governed is necessary but not sufficient while the ports still target `execute`: the governed shape must additionally pass through `resolve`+`construct` (the `obtain` capability) before `execute` admits it [INFERENCE from hops 3–5]. The two coherent repairs are (a) translate compact→governed **and** repoint the altitude ports to the `obtain` projected application (governed repair, preserves `resolve`/`construct` authority), or (b) translate compact→`execute`-input directly (bypass repair, duplicates `resolve`+`construct` logic outside its namespace). §5 specifies (a) and sketches (b) as the rejected alternative.

## 5. Translator design (mismatch repair, option (a) recommended)

### 5.1 Placement in the authority

1. Insert one transformation operation between the existing compose and model operations per altitude: `<scenario>.compose` → `<scenario>.translate` → `<scenario>.stub` [PROPOSED authority re-mint; pattern is the compose-then-model two-op authority at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177)].
2. Bind `<scenario>-translate-port` to `sda-authority-transformation-port.v1` with `configuration.transformationId = translate-altitude-request-to-governed-model-request.v1` [PROPOSED port; binding pattern at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:173-177)].
3. Declare the translator transformation in the altitude capability namespace `sidefx:capability:authoring-altitude-model-stubs` via `model.put_semantic_definition 'TRANSFORMATION'` + `model.normalize_transformation_expression` [EXISTING PROCEDURE per the adapter precedent at (E:sql/migrations/compose-altitude-request-transformation.sql:3-7)].
4. Repoint each `<scenario>-live-model-port` from the `execute` declared application to the `obtain-governed-model-response` projected application (new `bindingDigest`/`capabilityAuthorityDigest`/`declaredApplication`, `requestPath="."` kept, `resultPath` kept or re-selected to the `obtain` outcome) via `model.replace_port_configuration` [EXISTING PROCEDURE per the compact flip at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:11-16)]. Without this step the translator output still hits `execute` admission and fails [INFERENCE, §4.5].
5. Optionally wire `enforce-altitude-request-cap` as an operation between compose and translate [DERIVED DML from the admission-read pattern already declared at (E:sql/migrations/enforce-altitude-request-cap.sql:3-7); the wiring itself is PROPOSED because the re-point never added it (§2.2.3)].

### 5.2 Exact transformation JSON (generic template; 11 per-altitude instantiations required)

The expression uses only the vocabulary the estate already binds for the node target (`object`, `path`, `literal`, `if`, `map`, `array` per (E:sql/migrations/compose-altitude-request-transformation.sql:77-82), plus `format`/`find`/`merge`/`equals`/`let` as used by the governed transformations at (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31)). `SYSTEM_PROMPT_LITERAL` and `RESPONSE_SCHEMA_LITERAL` are per-altitude literals resolved live from the altitude's declared meaning and output contract at declaration time; `requestId` is `format("{altitude}-{toolId}")`; `requestHash` follows the proven zero-hash placeholder until a canonical-hash recipe is declared (proven placeholder at (E:sql/migrations/declare-agent-capability.sql:61)).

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

Field-by-field provenance: `carrierType`/`requestId`/`requestHash`/`modelRequest`/`requestLineage` envelope from the proven builder (E:sql/migrations/declare-agent-capability.sql:58-90); `$schema` literal from (E:sql/migrations/declare-agent-capability.sql:63); `providerAuthorityId`/`modelAlias` literals from (E:sql/migrations/declare-agent-capability.sql:65-66) (both resolve in the default conveyor at (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27)); `interaction.mode`/`messages[{system},{user}]` shape from (E:sql/migrations/declare-agent-capability.sql:67-72); `responsePolicy`/`executionPolicy`/`evidencePolicy` literals from (E:sql/migrations/declare-agent-capability.sql:73-88); `requestLineage` second element from (E:sql/migrations/declare-agent-capability.sql:89). `providerConveyor` is deliberately omitted: `resolve` defaults it when `providerConveyor.authorityType` is absent (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27) [INFERENCE: omission is admissible].

### 5.3 What the template does not carry (open by design)

1. `contextRefs`/`contextSlices` are not mapped into the governed shape above: the governed `modelRequest` is closed (`additionalProperties:false` at the `modelRequest` node) (E:docs/research/scenario-experiences/contract-taxonomy.json:36384-36386 — cited as estate research evidence, not migration law), `construct` reads only `messages`/`responsePolicy` from `modelRequest` (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31), and the transformation vocabulary has no JSON-stringify op in the cited set (§5.2) [INFERENCE]. Options: (i) drop slices (lossy); (ii) pre-serialize slices into the user `content` via a new pure op or an upstream shaping read [PROPOSED]; (iii) resolve refs provider-side through the declared `context-ref` boot read (E:sql/migrations/declare-altitude-context-ref-read.sql:22-31) [EXISTING read; provider wiring PROPOSED]. See §9.3.
2. `RESPONSE_SCHEMA_LITERAL` must be the altitude's declared output JSON schema object per altitude; a single shared translator cannot literal-carry eleven schemas, hence eleven instantiations (or one translator plus an eleven-way schema lookup, which the vocabulary cannot express without new ops) [INFERENCE].
3. The `requestHash` zero placeholder matches the proven agent value (E:sql/migrations/declare-agent-capability.sql:61) but the `preserve-canonical-model-request-identity` downstream scenario exists in the `execute` plan (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200712-200716); whether a zero hash passes it on this estate is UNPROVEN (§9.4) [INFERENCE].

### 5.4 Rejected alternative (b): compact→`execute`-input directly

A single translator could emit `execute-governed-model-invocation-input.v1` (`contractId` + `payload.attemptPlan` with the 17 required members) (E:sql/migrations/compose-declared-projection-chain-bindings.sql:201418-201530) and keep the direct-to-`execute` ports. It is rejected because it duplicates the `resolve` provider/alias resolution and the `construct` endpoint/protocol-projection assembly (E:sql/migrations/order-model-protocol-transformation-bindings.sql:27) (E:sql/migrations/order-model-protocol-transformation-bindings.sql:31) outside the `obtain` namespace, creating a second governed-logic owner that drifts from the conveyor/credential/endpoint authority [INFERENCE]. It is recorded here only so a future lane does not re-derive it as novel.

## 6. Surface-recovery checklist (after the hung-transaction incidents)

Precedent: both prior verifications died pre-graph with `Cannot pin inspection model` after ~30 s and zero graph execution while an executor dry-run transaction held the estate (wave 1: PID 65688/session 52 `open_transaction_count=1`, X locks on `source.content_object` ~570 s; wave 2: PID 75260/session 86 `open_transaction_count=2`, `PAGEIOLATCH_EX` ~19+ min) (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:41-43). Gate order is locks → flags → smoke → compact state; any NO-GO stops the run (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:87). Run `inspection.sql` in this folder with a short lock timeout so a held estate yields fast refusal evidence instead of a second hung session (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:74).

- [ ] L1 — no executor migration process holds the estate: no `run-migration.mjs` / `run-batches.mjs` / `invoke-from-transaction.mjs` process older than the verification window with an open `sidefx:model-write` applock (applock taken by every migration at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:44-46) (E:sql/migrations/repoint-altitude-stubs-to-live-model.sql:31-33)); GO is no such process, or process present but session probe shows `open_transaction_count=0` (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:80).
- [ ] L2 — no open transactions besides the verifier's own session (`inspection.sql` probe 1); wave signatures were session 52 `=1` and session 86 `=2` (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:81).
- [ ] L3 — no model-write/applock or X rows on `source.content_object` in `sys.dm_tran_locks` (`inspection.sql` probe 2); wave-1 signature was an `Exclusive` applock / X rows held ~570 s (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:82).
- [ ] F — done flag present with mtime inside the install window (`%TEMP%\opencode\compact-request-applied.done` for the compact lane); both prior flags were never written despite 40-min/~100-min polls (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:83).
- [ ] S — surface smoke passes: `sfx capability observe say-hello-world --input '{}' --json` exits 0 with scenario output on stdout and empty stderr; the failure signature is exit 4 + 77-byte `SIDEFX_FAILURE` + ~30 s `session-setup-pin-and-reader` (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:84). The canary set is `say-hello-world`, `resolve-equity-market-price-evidence`, `route-two-child-proof` (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:66-82).
- [ ] C — compact state known: `inspection.sql` probes 3–4 report model ports with `requestPath="."` + `invocationCondition` removed and relinked operations; 11/11 is GO for full-live, 2/11 (altitudes 2–3 pilot) is GO only for the quota-hedge with an explicit waiver (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:85); expected-state definition at (E:sql/migrations/repoint-altitude-live-model-to-compact-request.sql:299-309).
- [ ] Shape gate (new from this report): `inspection.sql` probe 8 reports the translator decision — compact members vs governed/execute required members — so the next verifier does not spend live calls on the §4 mismatch [INFERENCE: no prior gate checked request-shape conformance].
- [ ] Ring hygiene: the observer replays its whole ring (~2000 records) regardless of the `run` selector, so every run must be sliced by its run-start/run-end boundaries (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:73); captures stay under `%TEMP%\opencode\<run>\`, docs receive analysis only (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:138).

## 7. First-live-invoke runbook (exact commands, in order)

Conventions: real-surface invocation is `sfx capability invoke <identity> --input ... --json`; streamed telemetry is `sfx capability observe <identity> --input ...`; `--json` output must be captured through `cmd /c` because PowerShell 5.1 corrupts native stderr (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:142). The SSE sink is `http://localhost:8787/events?run=last` (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:142). Captures below use `%TEMP%\opencode\live-shape\<name>`; create the folder first. Do not proceed past any NO-GO gate (§6).

1. `mkdir %TEMP%\opencode\live-shape` — capture root [INFERENCE: temp-only rule at (SDA:docs/compact-altitude-request-plan-2026-09-22.md:60)].
2. `Test-Path $env:TEMP\opencode\compact-request-applied.done; Test-Path $env:TEMP\opencode\compact-request-authored.done` — flag gate F (SDA:docs/compact-altitude-request-verification-2026-09-22.md:10-16).
3. `Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*run-migration*' -or $_.CommandLine -like '*run-batches*' }` (or host-equivalent process list) — executor-process gate L1 (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:80). [INFERENCE: exact process-list spelling is host-dependent; the gate is no holder of `sidefx:model-write`.]
4. Run `inspection.sql` probes 1–2 (sessions/locks) with the file's `LOCK_TIMEOUT` — gates L2/L3 (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:81-82).
5. `cmd /c sfx capability observe say-hello-world --input '{}' --json > %TEMP%\opencode\live-shape\smoke.stdout.json 2> %TEMP%\opencode\live-shape\smoke.stderr.txt` — smoke gate S; expect exit 0, stdout > 0 B, stderr 0 B (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:84).
6. Run `inspection.sql` probes 3–7 (compact ports, links, versions, contracts, baselines) — gate C plus baselines (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:85); capture to `%TEMP%\opencode\live-shape\db-state.out.txt`.
7. Run `inspection.sql` probe 8 (shape-conformance: adapter members vs governed/execute required members) — §6 shape gate [INFERENCE: this probe is new in this folder].
8. `cmd /c sfx capability observe authoring-altitude-model-stubs --input '{}' --json > %TEMP%\opencode\live-shape\authoring-altitude-model-stubs.stdout.json 2> %TEMP%\opencode\live-shape\authoring-altitude-model-stubs.stderr.txt` — the observation run both prior verifiers used (SDA:docs/compact-altitude-request-verification-2026-09-22.md:25).
9. `curl.exe -N http://localhost:8787/events?run=last > %TEMP%\opencode\live-shape\runlast.sse.txt` (and the live-stream capture per the verifier runbook) — SSE lane; slice by run-start/run-end, count `provider-exchange-shape` + `model-response-shape` per altitude (SDA:docs/compact-altitude-request-verification-2026-09-22.md:32-33) (SDA:docs/compact-altitude-request-plan-2026-09-22.md:58).
10. `dotnet test languages\csharp\tests\ScenarioKernel.ConformanceTests\ScenarioKernel.ConformanceTests.csproj --nologo -v quiet > %TEMP%\opencode\live-shape\csharp-suite.txt 2>&1` — C# suite; both prior waves recorded Passed 99 / Failed 0 (SDA:docs/compact-altitude-request-verification-2026-09-22.md:83-84).
11. `npm test` (in `C:\lab\repos\sfx-providers`) — provider bridge tests per acceptance item 4 (SDA:docs/compact-altitude-request-plan-2026-09-22.md:67). [INFERENCE: command spelling from the bridge README's zero-dependency test note at (P:README.md:140).]

## 8. Prior findings: independently observed vs executor-claimed

1. **Completion flag never appeared (observed).** `%TEMP%\opencode\compact-request-applied.done` polled ~100 min plus a final check, still absent (SDA:docs/compact-altitude-request-verification-2026-09-22.md:10-12).
2. **Compact re-point not installed as 11/11 (observed).** The re-point file is a `ROLLBACK` dry-run twin with no committed copy at report time (SDA:docs/compact-altitude-request-verification-2026-09-22.md:15-16); committed compact state is 2/11 (altitudes 2–3, port versions 3600/3603, `requestPath="."`, condition dropped, digests/lineage/result/application retained; compose ports 3598/3601) while the other nine keep `currentInvocationRequest` + preserved-carrier condition (SDA:docs/compact-altitude-request-verification-2026-09-22.md:63-68); operations relinked 2/11 likewise (SDA:docs/compact-altitude-request-verification-2026-09-22.md:69-71); prior versions retained (SDA:docs/compact-altitude-request-verification-2026-09-22.md:72-73).
3. **L1 rows installed (observed).** Two contracts (`altitude-model-request.v1` `9b3378a8…`, `altitude-model-response.v1` `520007a0…`, count 859), the adapter transformation in two namespaces, the guard capability, and boot at 23 reads (SDA:docs/compact-altitude-request-verification-2026-09-22.md:56-62).
4. **Observation run failed pre-graph (observed).** Exit 4, 0-B stdout, 77-B `SIDEFX_FAILURE: Cannot pin inspection model`; `session-setup-pin-and-reader` failed after 30,263 ms; zero cells/edges/exchanges/responses (SDA:docs/compact-altitude-request-verification-2026-09-22.md:27-34); live calls 0/11 (SDA:docs/compact-altitude-request-verification-2026-09-22.md:46-47); C# suite green 99/99 (SDA:docs/compact-altitude-request-verification-2026-09-22.md:83-84).
5. **Adapter 623-byte claim (executor-claimed, NOT independently observed).** The executor's dry-run evidence claims the adapter composes a 623-byte request from a 1,536,913-byte carrier; the verifier explicitly notes that is the executor's capture, not independently observed, because no lane `requestBytes` exists without emitted events (SDA:docs/compact-altitude-request-verification-2026-09-22.md:42-45).
6. **Contract/graph invariance (partially or not verified).** "All 857 others byte-identical" rests on row count + migration-side guards, not an independent diff (no pre-wave baseline) (SDA:docs/compact-altitude-request-verification-2026-09-22.md:74-76); unrelated graph digests unverified because graph-source/PORT reads timed out at 60–300 s under the executor's locks (SDA:docs/compact-altitude-request-verification-2026-09-22.md:78-79).
7. **Model-response event duality (open).** The plan asserts 11 `provider-exchange-shape` + 11 `model-response-shape` events (SDA:docs/compact-altitude-request-plan-2026-09-22.md:58), but separate observability research reports the model answer riding base64 inside `provider-exchange-shape.v1.responseShape.body` with no distinct pair on the runs studied (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:149). The C# effect ports do define both events (`provider-exchange-shape.v1` at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:291) and `model-response-shape.v1` at (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:539) emitted beside the exchange only when disposition is `completed` and `exchangeKind` is `model-provider` (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:310-318) (SDA:languages/csharp/src/ScenarioKernel.Adapters/Graph/GovernedEffectPorts.cs:562-578)) — whether both appear on the altitude path is UNPROVEN until a live run slices the lane.

## 9. Open questions

1. **Target of the altitude ports after repair: `obtain` or `execute`?** §5 recommends repointing to the `obtain` projected application so `resolve`+`construct` stay in the governed path, but the `obtain` binding/plan/fixtures/sterility bytes for a `declaredApplication` have not been located in static files [INFERENCE: the chain file declares the `execute` child bytes for the `obtain` ports (E:sql/migrations/compose-declared-projection-chain-bindings.sql:20-21), not an `obtain` parent bundle]. Where is the authoritative `obtain` application bundle, and what are its `bindingDigest`/`capabilityAuthorityDigest`?
2. **Who shapes `primaryModelEvidence` into the altitude output?** No operation maps `governed-model-invocation-evidence.v1` (or the `obtain` outcome) to `altitude-N-<name>-output.v1` / `altitude-model-response.v1` (§3, consequential mismatch). Is the missing piece a per-altitude shaping transformation [PROPOSED], a provider-bridge mapping [PROPOSED], or a different `resultMode`/`resultPath` selection [DERIVED DML]?
3. **How do `contextRefs`/`contextSlices` cross the governed chain?** See §5.3.1. The `context-ref` boot read resolves one handle to canonical bytes (E:sql/migrations/declare-altitude-context-ref-read.sql:22-31), and `document-select` is the bounded slice carrier (E:sql/migrations/declare-altitude-context-ref-read.sql:6-12), but neither is wired into the altitude→model path. Is the intended carrier prompt-inlining (needs serialization), an `interaction` extension (needs `construct`/protocol-projection changes), or provider-side resolution (needs bridge read wiring)?
4. **Does the zero `requestHash` placeholder pass `preserve-canonical-model-request-identity`?** The proven agent builder uses the zero hash (E:sql/migrations/declare-agent-capability.sql:61) and the agent lane is declared live (E:docs/agent-lane-declaration.md:3-11), but the identity-preservation scenario in the `execute` plan (E:sql/migrations/compose-declared-projection-chain-bindings.sql:200712-200716) has no static-file acceptance rule located in this review [INFERENCE]. What is its exact check, and does an altitude `requestId` of `"{altitude}-{toolId}"` satisfy it?
5. **`responsePolicy.schema` source per altitude.** §5.2 requires eleven literals. Can they be resolved live from the selected `altitude-N-<name>-output.v1` contract schemas at declaration time via the `content_object` join pattern (E:sql/migrations/declare-altitude-model-request-contracts.sql:121-126), or does the altitude output schema exceed a sane literal bound and require a by-reference response policy instead [INFERENCE]?
6. **Pilot-first or full-repair-first?** The committed pilot is altitudes 2–3 (SDA:docs/compact-altitude-request-verification-2026-09-22.md:63-71). Should the translator + `obtain`-repoint + shaping be proven on the pilot pair before the remaining nine are touched (quota-hedge at (SDA:docs/altitude-live-verifier-2026-09-22/analysis.md:126-134)), or does the `obtain`-bundle question (Q1) block even the pilot [INFERENCE]?
