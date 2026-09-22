# Compact altitude requests — implementation plan

**Date:** 2026-09-22
**Status:** Proposed; uncommitted. Fixes the `DELIVERY_TIMEOUT` / 24.8 MB envelope failure from the live-model re-point wave.

## 1. Problem and target

**Problem.** The re-point copied the lane's model-port configuration into eleven altitude placements. Each request materializes the full compiled estate context (~24.8 MB), so an eleven-altitude invocation exceeds the 600 s delivery budget during graph/plan assembly with zero model calls. It also violates the design rule: compact scheduling facts and bound document references, never repeated copies.

**Target.** Each altitude request is KB-scale:

```json
{
  "altitude": "04",
  "toolId": "contract.author",
  "objective": "<declared user objective>",
  "inputContractId": "authoring-altitude-request.v1",
  "contextRefs": [ { "kind": "contract|capability|transformation|precedent", "id": "<declared id>", "digest": "sha256:…" } ],
  "contextSlices": [ { "ref": "<digest>", "document": "<bounded selection>" } ]
}
```

Resolution rules: `contextRefs` are handles resolved under the pinned authority; only bounded `contextSlices` (via the existing bounded `document-select`) travel in the body; the total request has a hard cap of 256 KB with `ALTITUDE_REQUEST_OVERSIZED` on breach; the response remains the declared altitude output contract.

## 2. Database changes (CRUD)

All classified as in previous research: **EXISTING PROCEDURE**, **DERIVED DML** (from a cited pattern), or **PROPOSED** (new declaration).

| # | Change | Operation | Class |
| --- | --- | --- | --- |
| 1 | Declare compact request/response contracts | `model.declare_contract` for `altitude-model-request.v1` (shape above) and `altitude-model-response.v1` (altitude output wrapper) | EXISTING PROCEDURE |
| 2 | Compose the compact request (adapter) | `model.put_semantic_definition 'TRANSFORMATION'` for `compose-altitude-request.v1` (builds the object above from the altitude carrier; maps objective, input contract, and refs; emits no embedded context), then `model.normalize_transformation_expression` | EXISTING PROCEDURE |
| 3 | Bind the adapter to each altitude port | `model.replace_port_configuration(@portId, @newConfiguration, @reason)` per altitude: set `configuration.requestPath`/`requestTransformationRef` to `compose-altitude-request.v1`, remove the copied lane envelope keys, keep `LOC_GEMINI_API_KEY` + endpoint digest; new `port_version` per port; relink each operation's `operation_port_invocation` if the version pin is explicit | EXISTING PROCEDURE (body installed in window 1) |
| 4 | Enforce the cap | Admission read (or port request validation) that measures the composed request and refuses `ALTITUDE_REQUEST_OVERSIZED`; declared on the model port's request contract | DERIVED DML (admission-read pattern) |
| 5 | Context-by-reference resolution | Reuse declared reads/`document-select`; no new rows unless a stable read id is missing; where missing, one read row + boot re-mint | DERIVED DML |
| 6 | Retire the copied configuration | Keep prior `port_version` rows (history retained); confirm no altitude port still references the lane request path via inspection | EXISTING PROCEDURE (`replace_port_configuration`) |

Verification queries (inspection): per altitude port configuration JSON (`requestPath`, `requestTransformationRef`, credential reference, endpoint digest); `port_version` history; operation links; contract rows for the two new contracts; a composed-request probe (adapter output measured ≤ 256 KB).

## 3. sfx-provider changes (code bridge)

The local providers must match the same contract:

1. **Request validation**: accept only the compact request shape; reject embedded context (any `graphSource`/`authority`/`catalog` members) with `ALTITUDE_REQUEST_EMBEDDED_CONTEXT`.
2. **Size guard**: reject bodies over 256 KB with `ALTITUDE_REQUEST_OVERSIZED` before any model call.
3. **Context handling**: build the model prompt from `objective` + contract + bounded slices; resolve any additional context by id through a declared read only if the provider is given one (providers remain stateless HTTP services).
4. **Response**: keep the altitude output contract; include `providerExecution: "stub" | "model"` and `elapsedMs`.
5. **Docs/tests**: update `README.md` and add a per-provider request-shape test plus a size-limit test; keep zero npm deps.
6. Bindings documents (`bindings/altitude-NN.binding.json`): update `preflight.input` to the compact shape and re-run author/dry-run once the provider-binding blockers (B1–B5) are cleared; until then the A/C placement path is the live route.

## 4. Execution order and lanes

| Lane | Work | Depends on |
| --- | --- | --- |
| L1 | DB: contracts (1), adapter (2), cap (4), context reads (5) — dry-run only | — |
| L2 | sfx-providers: request shape, guards, tests, docs | — |
| L3 | DB executor: install L1 migrations, then apply `replace_port_configuration` (3, 6) for all 11 ports, flag completion | L1 |
| L4 | Verifier: poll flag; invoke all 11 altitudes; assert request sizes ≤ cap, 11 `provider-exchange-shape` + `model-response-shape` events, surface law intact, suite green | L3 |

Install windows: one (L3). All other lanes dry-run/authored. Evidence stays in temp; docs receive analysis only.

## 5. Acceptance

1. Each of the eleven altitudes makes a live model call (or an honest provider refusal), with the request measured ≤ 256 KB.
2. No `DELIVERY_TIMEOUT`; total wall time within the delivery budget.
3. Contracts unchanged except the two new request/response contracts; port history retained; unrelated graph digests unchanged.
4. C# suite green; `sfx-providers` tests green; observation lane shows the live calls.
5. A regression that re-embeds context fails fast with `ALTITUDE_REQUEST_OVERSIZED` / `ALTITUDE_REQUEST_EMBEDDED_CONTEXT`.

## 6. Out of scope

Dynamic per-invocation tool selection (needs the SDA mechanism decision), provider-binding installer generalization (B1–B5), alignment arithmetic, MCP hosting. This plan only removes the envelope bloat and wires the model port correctly.
