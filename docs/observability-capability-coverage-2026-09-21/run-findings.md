# Observation-lane coverage findings — six capability runs through `sfx`

- **Estate:** `C:\lab\repos\sfx-embody` (git clean before and after; no repo file, config, kernel or server modified; no commits; tests untouched)
- **Runs performed:** 2026-09-21, 21:50–21:57 UTC (17:50–17:57 EDT), one capability at a time, in the requested order, each with a live SSE capture
- **Method for every run:** `sfx capability reveal <id> --as meaning --json` to learn the declared input; the declared verification-vector input (fixture) of that capability was extracted and passed to `sfx capability observe <id> --input @file --json` while `curl.exe -N http://localhost:8787/events` streamed to a per-run file. All captures are in `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\obs-coverage\`.
- **Definition used for the verdicts:** the executed part streams live events (cell `in=`/`out=` shapes, `provider-exchange-shape.v1` request/response with status, bounded body and hashes, model exchange for LLM calls, delivery phases) to the sink, while CLI stdout carries only the declared scenario output and stderr is empty. A refusal that still streams truthful events is PARTIAL, not NONE.
- **Note on reveals:** in this environment every human-mode (non-`--json`) CLI invocation fails with `OPTION_NOT_APPLICABLE` (the launcher injects `display=true`; the selected authority does not offer display for `list`/`reveal`). All reveals above were therefore run with `--json` and still exited 0 with the full meaning document.

## 1. author-capability-candidate-from-feature-reference — PARTIAL

- **Identity:** `sidefx:capabilities`, root `author-capability-candidate-from-feature-reference`.
- **Input used:** declared fixture `selects-first-eligible-cell-under-approved-blueprint` from `fixtures.authority.json`, contract `blueprint-bound-capability-authoring-request.v1` (57,427 B, `examples`-style fixture: featureReference + approved blueprint + review digests).
- **CLI result:** exit **4**; stdout **0 B**; stderr **197 B**; duration ~5.2 s.
  - stderr: `{"error":{"code":"SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING","message":"SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: 'sda-canonical-capability-feature-resolution-port.v1'"}}`
  - stdout is empty, so nothing of the lane leaked to the operator surface.
- **Observability verdict: PARTIAL** — refusal after authority read, before any cell. 218 live events (window 21:50:55.894–21:50:58.249): run-start 1, `command-timing.v1` 208, `delivery-phase` 8, run-end 1 (exitCode 4).
  - Phases seen: `readExecutionDelivery started/completed`, `readAuthority started/completed`, `executeDeclaredGraph started/failed`, `session-teardown started/completed`.
  - Cell `in=`/`out=` shapes: **0**. `provider-exchange-shape.v1`: **0**. Model request/response: **0**. HTTP statuses: none.
  - Representative: `delivery-phase phase=executeDeclaredGraph status=failed dur=445.227ms`; `delivery-phase phase=readAuthority status=completed dur=217.0ms`.
  - Max gap between events: 651 ms.
- **Limitations / honesty:** the lane carried the *fact* of failure (phase + status) but not the failure code or the missing overlay binding; the cause reached the caller only through native stderr. No cell was executed, so no input/output shapes could exist.

## 2. author-capability-scenario-conveyor — FULL (for the executed graph)

- **Identity:** `sidefx:capabilities`, root `author-capability-scenario-conveyor`.
- **Input used:** declared fixture `nominal-closed-capability-route` (141 B): `{"attemptBudget":4,"capabilityId":"author-capability-scenario-conveyor","executionStatus":"INITIALIZING","featureBytes":"…"}` (contract `capability-scenario-authoring-conveyor-request.v1`).
- **CLI result:** exit **0**; stdout **163 B**; stderr **0 B**; duration ~5.2 s.
  - stdout (entire): `{"capabilityId":"author-capability-scenario-conveyor","lineageDigest":"1e681935…","status":"INITIALIZING"}` — the declared scenario output only.
- **Observability verdict: FULL** (no external provider is declared on this graph, so exchange/model shapes are not applicable). 227 live events (21:51:46.721–21:51:48.893): run-start 1, timing 212, `delivery-phase` 11, `cell-execution-testimony.v1` 1, `edge-execution-testimony.v1` 1, run-end 1.
  - Cell shape (representative, ~300 chars): `cell-execution-testimony.v1 cell=cell:scenario:author-capability-scenario-conveyor address=author-capability-scenario-conveyor/scenario/author-capability-scenario-conveyor disp=completed in=capability-scenario-authoring-conveyor-request.v1 payload(161B) out=capability-scenario-authoring-conveyor-evidence.v1 payload(161B) dur=0.0332ms`
  - Phases: `readExecutionDelivery`, `readAuthority`, `executeDeclaredGraph completed`, `observation-projection:deferred`, `delivery-finalization started/completed`, `session-teardown started/completed`.
  - HTTP statuses: none. Max gap: 669 ms.
- **Limitations:** the `observation-projection` phase is a deferred marker only, not a projected execution.

## 3. author-one-scenario-candidate — PARTIAL

- **Identity:** `sidefx:capabilities`, root `author-one-scenario-candidate`.
- **Input used:** declared fixture `complete-scenario-meaning-is-conformant` (3,583 B, contract `bounded-scenario-meaning-request.v1` via the CLI map).
- **CLI result:** exit **0**; stdout **93 B**; stderr **0 B**; duration ~5.2 s.
  - stdout (entire): `{"code":"CELL_EXECUTION_FAILED","message":"PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING"}`. The CLI still exited 0 (delivery completed, domain disposition is the failure document).
- **Observability verdict: PARTIAL** — two cells executed truthfully and streamed shapes; the LLM call was never reached (the projected-capability binding reference is missing in this kernel/estate), so no model exchange existed to observe. 229 live events (21:52:11.090–21:52:13.569): run-start 1, timing 212, phases 11, cell 2, edge 2, run-end 1.
  - Cell 1: `…cell:scenario:admit-scenario-meaning-boundary disp=completed in=bounded-scenario-meaning-request.v1 payload(3652B) out=admitted-scenario-meaning-boundary.v1 payload(3652B)`
  - Cell 2: `…cell:scenario:construct-scenario-meaning-request disp=completed in=admitted-scenario-meaning-boundary.v1 payload(3877B) out=bounded-scenario-meaning-invocation.v1 payload(3877B)`
  - Phases: `executeDeclaredGraph completed` (the graph completed with the failure as its outcome); `observation-projection:deferred`; teardown phases present. `provider-exchange-shape.v1`: 0. HTTP statuses: none. Max gap: 648 ms.
- **Limitations:** the failure cause (`PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`) is *not* an event — it appears only in stdout as the scenario output. A lane reader cannot distinguish "graph completed successfully" from "graph halted on binding failure" without the CLI stdout.

## 4. author-one-scenario-solution — PARTIAL

- **Identity:** `sidefx:capabilities`, root `author-one-scenario-solution`.
- **Input used:** declared fixture `complete-candidate-is-produced` (16,424 B, contract `bounded-scenario-solution-request.v1`).
- **CLI result:** exit **0**; stdout **93 B**; stderr **0 B**; duration ~5.2 s.
  - stdout (entire): `{"code":"CELL_EXECUTION_FAILED","message":"PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING"}`.
- **Observability verdict: PARTIAL** — same shape as #3, and the bound exceeded 4 KiB here, so the lane exercised `payloadRef`: 229 live events (21:52:55.290–21:52:57.794), 2 cells, 2 edges, 11 phases.
  - Cell 1 (bounded-ref form, representative): `cell-execution-testimony.v1 … cell:scenario:admit-scenario-solution-boundary disp=completed in=bounded-scenario-solution-request.v1 ref(sha256:5eab0ca10… 16493B) out=admitted-scenario-solution-boundary.v1 ref(sha256:5eab0ca10… 16493B) dur=1.1282ms`
  - `provider-exchange-shape.v1`: 0; HTTP statuses: none; max gap 631 ms. Phases identical to #3 including `observation-projection:deferred`.
- **Limitations:** identical binding-missing refusal; the declared LLM port (`sda-projected-capability-invocation-port.v2`, binding digest `sha256:e1c9285f…`) is unresolved in this estate, so the model request/response part of the lane was unreachable.

## 5. author-tooling-capability-candidate — PARTIAL

- **Identity:** `sidefx:capabilities`, root `author-tooling-capability-candidate`.
- **Input used:** declared fixture `clean-first-pass-success` (432 B, contract `capability-authoring-context.v1`).
- **CLI result:** exit **4**; stdout **0 B**; stderr **110 B**; duration ~5.1 s.
  - stderr: `{"error":{"code":"GRAPH_COMPILER_INVALID_SCENARIO_EVENT","message":"GRAPH_COMPILER_INVALID_SCENARIO_EVENT"}}`
- **Observability verdict: PARTIAL** — graph-compile refusal; the lane reported the attempt and its failure but no cell ever ran. 216 live events (21:53:17.467–21:53:19.597): run-start 1, timing 206, phases 8, run-end 1.
  - Phases: `readExecutionDelivery`, `readAuthority`, `executeDeclaredGraph failed` (139.3 ms), `session-teardown`; no `delivery-finalization`, no projection phase.
  - Cell `in=`/`out=`: 0; exchanges: 0; model: 0; HTTP statuses: none; max gap 638 ms.
- **Limitations:** the invalid-scenario-event detail is not on the lane at all (only stderr), and `delivery-finalization` never streams on this refusal path.

## 6. construct-capability-author-delegate-request — FULL (for the executed graph)

- **Identity:** `sidefx:capabilities`, root `construct-capability-author-delegate-request`.
- **Input used:** declared fixture `constructs-from-feature-reference-only` (359 B, carrier `capability-author-delegate-construction-request.v1`, feature reference `features/construct-capability-author-delegate-request.feature`).
- **CLI result:** exit **0**; stdout **986 B**; stderr **0 B**; duration ~5.1 s.
  - stdout (head): `{"authoringProfileId":"gemini-sda-eleven-artifact-author.v1","carrierType":"capability-author-delegate-construction-request.v1","featureReference":{"relativePath":"features/construct-capability-author-delegate-request.feature"},"repositoryObservationRequest":…}` — the constructed delegate request document, only.
- **Observability verdict: FULL** (the capability constructs the model request but declares `modelInvoked:false`, so no exchange exists). 227 live events (21:53:51.719–21:53:53.875): run-start 1, timing 212, phases 11, cell 1, edge 1, run-end 1.
  - Cell: `cell-execution-testimony.v1 cell=cell:scenario:construct-capability-author-delegate-request disp=completed in=capability-author-delegate-construction-request.v1 payload(984B) out=capability-author-delegate-construction-request.v1 payload(984B) dur=0.0474ms`
  - Phases: full set including `executeDeclaredGraph completed`, `observation-projection:deferred`, `delivery-finalization`, `session-teardown`.
  - Exchanges/model: 0; HTTP statuses: none; max gap 647 ms.
- **Limitations:** only the root scenario cell emitted testimony (nested scenario cells did not appear as separate `cell-execution-testimony.v1` events at the default scenario altitude).

## Control runs (outside the six, to test the provider/model half of the lane)

- **Control A — `resolve-equity-market-price-evidence` (`examples/equity-market-price-evidence.request.json`, 112 B):** exit 0, stdout 441 B (the declared `equity-market-price-evidence.v1` output), stderr 0. 230 live events; **3 `provider-exchange-shape.v1`** events with statuses **200 ×1, 429 ×2**, bounded bodies (172–3,011 B), body hashes and request shapes (method/host/path/query names/allowed headers only). Representative: `provider-exchange-shape.v1 cell=cell:provider:resolve-equity-market-price-evidence.operation.4 disp=retained-non-success req=GET yahoo-finance166.p.rapidapi.com/api/stock/get-price q=2 h=1 rsp=429 172B h=1 body(232b64)`.
- **Control B — `request-capability-from-objective` (raw text objective, `--input-type text`):** exit 0, stdout 432 B (AVGO price evidence), stderr 0, 23 s. 273 live events; 14 cells with `in=`/`out=` shapes, 10 edges, **4 provider-exchange shapes (200 ×2, 429 ×2)**, including the LLM call: `POST generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent`, request `bodyHash sha256:3a1bea12…` (984 B), response `status 200`, `byteLength 663`, `bodyHash sha256:f9039c67…`, response body is the model's actual answer (`{"capability":"resolve-equity-market-price-evidence","input":"AVGO"}`) plus usage metadata, and `effectLineage` carries `agent-objective → obtain-governed-model-response → visibility:{objective:"What is Broadcom's current market price?", tokens:[…], matchedKeywords:[market,price]}`.
- **Control B (error path, first accidental input):** objective arrived empty; Gemini answered `400` with a 203-byte bounded error body and hash — the lane captured the provider error faithfully while CLI stdout was the declared refusal document (`agent-refusal-evidence.v1`) and stderr stayed empty.
- **Credential check:** searches for the vault/env secret values across every capture returned **0** matches; the only headers retained are `content-type` and `X-RapidAPI-Host`; the authority declares `authorization`/`x-api-key`/`token`/… as recursively stripped denied members.

## Environment

- **Observability server:** `http://localhost:8787` — health `{"status":"ok"}` before the first run and after the last. PID 19120, `node "C:\lab\repos\sfx-embody\demo\dispatch-pair\observe-server.mjs"`, serving SSE `/events` on both loopback families; no restart was needed.
- **Kernel delivery root (from `sfx.config.json`):** `C:\Users\Sidney Jones\AppData\Local\sfx\kernel\7d0e606e2874d537886104875f4fdb174c6d1220998d625999d46ff6e3f81cbe` (`KernelEntry.exe --stdin-envelope --config kernel-host.json`, kind `database-memory`, kernel revision `6ac35c1f6c3b…`, vault realization DPAPI/CNG).
- **Observability config:** `observability.url = http://localhost:8787/events`, `enabled = true`; `developer.compactOutput = true`; `cli.output.profile = human`.
- **CLI:** `C:\nvm4w\nodejs\sfx.ps1` launcher → installed kernel; stdout captured through `cmd /c` to preserve native bytes.
- **Date/time:** 2026-09-21, runs 21:50:54–21:57:03 UTC (5 capability runs + 1 control in ~7 min; the six took ~25 s total wall time).
- **Repo hygiene:** `git status --porcelain` empty before and after; no evidence, fixture, config or kernel artifact was written by the runs.

## Ranked observability gaps observed

1. **Kernel/graph failures are not carried by the lane.** `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING` (cap 1), `GRAPH_COMPILER_INVALID_SCENARIO_EVENT` (cap 5) and `PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING` (caps 3/4) appear only on stderr or as the stdout scenario output. The lane shows `executeDeclaredGraph:failed` (or even `completed` in caps 3/4) with no code, no message and no failed-cell testimony. A lane-only consumer cannot diagnose why a run failed.
2. **The declared `modelResponse` shape is never emitted.** `read-observation-telemetry-authority` declares `modelResponse` (`contractId`/`payload`/`payloadRef`/`providerProfileId`/`lineageId`/`effectLineage`), but no LLM run in this kernel populated it; the model exchange arrives only as `provider-exchange-shape.v1` `requestShape`/`responseShape` with the answer buried in a base64 `responseShape.body`. There is no distinct model-request/model-response event pair.
3. **`observation-projection` is deferred on every observe run** under `developer.compactOutput=true`; the projected/display execution of the observation itself is never streamed (only the phase marker). The "second in-process graph execution" the previous verification described does not appear in these captures.
4. **Mechanic-altitude cell shapes are absent by default.** Default observation altitude is `scenario`; provider cells appear only as `provider-exchange-shape.v1` and mechanic-altitude cells do not emit `cell-execution-testimony.v1` shapes unless `--observation-altitude mechanic`/`--trace` is passed. The six runs therefore show scenario-level `in=`/`out=` only.
5. **Human-mode CLI is unusable in this environment.** `sfx capability list|reveal|observe` without `--json` (and `reveal --as meaning`) fails `OPTION_NOT_APPLICABLE` because the launcher injects `display=true` for a vocabulary that does not offer display on those operations. Only `--json` reaches the declared output; this also means the CLI's "human display" path is untested here.
6. **Domain failures exit 0.** `CELL_EXECUTION_FAILED` was returned with exit code 0 (caps 3/4). The kernel documents "exit 0 means delivery completed; inspect the domain disposition", but any pipeline keying on exit code will mistake a failed authoring run for success, while the observation lane marks the graph `completed`.
7. **Failures after readAuthority lose the finalization phases.** On `executeDeclaredGraph:failed` (caps 1/5) `delivery-finalization` never streams; only `session-teardown` follows, so lane lifecycle is not uniform across refusal paths.

## Artifacts

Per-run captures (SSE, stdout, stderr, meta, analysis) under `C:\Users\SIDNEY~1\AppData\Local\Temp\opencode\obs-coverage\`:

- `author-capability-candidate-from-feature-reference.*`, `author-capability-scenario-conveyor.*`, `author-one-scenario-candidate.*`, `author-one-scenario-solution.*`, `author-tooling-capability-candidate.*`, `construct-capability-author-delegate-request.*`
- Controls: `resolve-equity-market-price-evidence.*`, `request-capability-from-objective.*` (contract-envelope and text variants), `control2c-text.*`
- Analysis helpers: `analyze.js`, `digest.js`, `gaps.js`, `fixture-out.js`, `entry.js`, `inspect.js`, `run-cap.ps1`
