# Observability coverage across six authoring capabilities

**Date:** 2026-09-21
**Status:** Analysis record — uncommitted; based on live runs through the `sfx` CLI with the observability lane enabled.
**Kernel under test:** `%LOCALAPPDATA%\sfx\kernel\7d0e606e2874d537886104875f4fdb174c6d1220998d625999d46ff6e3f81cbe\KernelEntry.exe` (developer mode: compact output, evidence off by default, surface law: CLI returns only the scenario output document).
**Observation sink:** `http://localhost:8787/events` (declared in `sfx.config.json`).
**Appendices:** [`run-findings.md`](run-findings.md) (live run analysis) and [`expected-findings.md`](expected-findings.md) (declaration audit) in this directory.

## Scope

Six estate capabilities selected by the consumer:

| capability_id | capability_pk | feature_pk |
| --- | ---: | ---: |
| author-capability-candidate-from-feature-reference | 20 | 136 |
| author-capability-scenario-conveyor | 21 | 137 |
| author-one-scenario-candidate | 22 | 138 |
| author-one-scenario-solution | 23 | 139 |
| author-tooling-capability-candidate | 24 | 140 |
| construct-capability-author-delegate-request | 33 | 149 |

Question: does the observation lane carry real execution shapes for these capabilities — cell inputs/outputs, provider exchange request/response, model request/response — while the CLI returns only the scenario output?

## Method

1. Each capability was invoked sequentially through the CLI, one at a time:
   `sfx capability observe <capabilityId> --input '<smallest plausible declared input>' --json`
2. A per-run SSE capture (`curl -N http://localhost:8787/events`) bounded each run's live events.
3. CLI stdout/stderr were measured independently; the lane was analyzed for event kinds, shapes, budgets, and gaps.
4. A parallel read-only audit derived the **expected** observability profile from each capability's declarations, to separate "capability executed nothing" from "lane failed to emit".
5. Raw captures were transient (temp); the full per-capability analysis and the declaration audit are preserved as the two appendices above.

## Environment facts (verified)

- Sink health: `{"status":"ok"}`; delivery root from `sfx.config.json` as above.
- Declared telemetry contract (`read-observation-telemetry-authority`): `payloadByteBound = 4096`, `eventByteBudget = 65536`, `invocationByteBudget = 524288`, five shape members, 20 denied members.
- `%LOCALAPPDATA%\sfx\observations` absent — no default trace files.
- Surface law held on every run: stdout carried only the scenario output; stderr was empty except the two engine-failure cases (below).

## Results (expected vs actual)

| capability | expected profile (declaration) | CLI result | lane verdict | key evidence |
| --- | --- | --- | --- | --- |
| author-capability-candidate-from-feature-reference | cells + nested author-tooling execution; no direct provider shapes; medium–long | exit 4, 0 B stdout, stderr `SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING` | **NONE** (of shapes) | 218 events: 208 timings, 8 phases incl. `executeDeclaredGraph:failed`; 0 shapes, 0 exchanges |
| author-capability-scenario-conveyor | cells only; model/testimony ports are authority transformations; long | exit 0, 163 B declared output, 0 B stderr | **FULL** (within declaration) | 227 events; 1 cell `in=…-request.v1 payload(161B) out=…-evidence.v1 payload(161B)`; full phases |
| author-one-scenario-candidate | cells + nested `obtain-governed-model-response` exchange (Gemini/OpenAI); long | exit 0, 93 B stdout `CELL_EXECUTION_FAILED / PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING`, 0 B stderr | **PARTIAL** | 229 events; 2 cells with in/out shapes; LLM call unreachable, so no model exchange |
| author-one-scenario-solution | same as candidate; representation-finding path still emits provider shapes; long | exit 0, 93 B stdout same failure document, 0 B stderr | **PARTIAL** | 229 events; 2 cells; 16,493 B shapes degrade correctly to `ref(sha256:5eab0ca10… 16493B)` |
| author-tooling-capability-candidate | many cells + model invocation via credential-requesting child; long | exit 4, 0 B stdout, stderr `GRAPH_COMPILER_INVALID_SCENARIO_EVENT` | **NONE** (of shapes) | 216 events: phases/timings only; 0 shapes |
| construct-capability-author-delegate-request | cells + nested repository observation + filesystem publish; no provider shapes by declaration; fast–medium | exit 0, 986 B constructed request, 0 B stderr | **FULL** (within declaration) | 227 events; 1 cell in/out (984 B) + full phases; model constructed but not invoked |

## Findings, ranked

1. **Engine/graph failures never reach the lane.** Two capabilities failed before any cell executed (`SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING`, `GRAPH_COMPILER_INVALID_SCENARIO_EVENT`). The lane shows `executeDeclaredGraph:failed` with no code, message, or failure testimony; the diagnostic exists only on stderr. A lane-only consumer cannot explain the failure.
2. **Domain failures exit 0 while the lane says `completed`.** `author-one-scenario-candidate` and `author-one-scenario-solution` returned `CELL_EXECUTION_FAILED` inside the scenario output document with exit code 0, and their phase events reported `completed`. Exit-code consumers and lane consumers both miss the failure.
3. **`modelResponse` is declared but never emitted.** The LLM answer travels only inside `provider-exchange-shape.responseShape.body` (base64, bounded). For the Gemini call this contained the actual answer (a JSON proposal) plus token usage metadata; there is no first-class model-response event as designed.
4. **The observation projection is deferred under developer compact output.** `observation-projection:deferred` appears on every observe run, so the projected execution (the second in-process graph) never streams. In evidence mode it executes and is now instrumented (30–40 s), but the default developer path loses that visibility.
5. **Default observation altitude is scenario-only.** Mechanic/provider cell shapes require `--observation-altitude`; nested scenario cells (capability 6) produced no separate testimony at the default altitude.
6. **Retired/missing projected bindings block several author capabilities.** The expected-profile audit traces four capabilities to retired projected bindings and one to a missing scenario-event declaration; the two zero-shape results follow directly. This is an estate declaration gap, not a lane failure.
7. **Bounds and redaction work.** A 16,493 B outcome was replaced by a digest ref; over-bound provider bodies were bounded; no credential material appeared in any event; request shapes carry query names and allowed headers only.

## What works

- The surface law holds: CLI stdout is the declared scenario output; stderr is empty except engine failures; no trace files by default.
- Executed cells stream input and output shapes (`in=`/`out=`) with contract ids and bounded payloads.
- Provider exchanges stream request/response shapes with method, host, path, query names, allowed headers, statuses, hashes, and bounded bodies — including the 429→429→200 fallback chain and a live Gemini 200 with the model's answer.
- Telemetry budgets, denied members, and digest fallback are enforced by the declared authority, not by ad hoc code.
- The previously blind 52 s window is attributed: observation projection plus finalization/teardown now emit phase events.

## Recommended next actions

1. **Emit failure testimony**: on admission/compile/cell failure, stream an event carrying code, message, and cell identity so the lane is self-explanatory.
2. **Align disposition**: make the lane disposition agree with the CLI exit/disposition for domain failures (no `completed` when a required cell failed).
3. **Promote model responses**: emit the declared `modelResponse` shape from the connector/exchange path (bounded), so the model answer is a first-class observation rather than a body blob.
4. **Decide projection visibility**: either run the projection observed under developer mode, or make the deferral explicit and declared with a reason code.
5. **Default altitude for authoring capabilities**: include provider/mechanic testimony by default (or declare altitude per capability) so authoring runs are diagnosable without extra flags.
6. **Estate repair**: address the retired projected bindings and the invalid scenario-event declaration so the affected capabilities can execute at all; until then their observability is necessarily untestable.

## Appendix

Full evidence: [`run-findings.md`](run-findings.md) (per-capability run sections, counts, representative lines) and [`expected-findings.md`](expected-findings.md) (declaration audit with SQL references and the environment/contract audit).
