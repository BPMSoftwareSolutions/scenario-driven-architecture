# Conveyor evaluation trial — 2026-09-21

**Question:** can the authoring-evaluation circuit in [`capability-authoring-evaluation-circuit.md`](../../../sfx-embody/docs/capability-authoring-evaluation-circuit.md) be achieved on `author-capability-scenario-conveyor` today?

**Answer: no.** The conveyor accepts an external request, executes its declared units, and returns without authoring a candidate. The evaluation circuit needs estate work before it can run.

## Trial

Command (through the CLI, observation lane enabled):

```powershell
sfx capability observe author-capability-scenario-conveyor --json --input '{
  "capabilityId": "resolve-company-financial-position",
  "attemptBudget": 4,
  "featureBytes": "FEATURE: evaluate the financial position of a public company"
}'
```

Result:

- exit 0, 4.2 s, stdout 306 B, stderr 0 B (surface law holds)
- stdout: `{"capabilityId":"resolve-company-financial-position","lineageDigest":"d4ddbcae…","status":null}`
- `status: null` — no scenario advancement, no candidate, no alignment evidence.

## Why (from the declaration audit)

Per [`expected-findings.md`](expected-findings.md) §2:

- The conveyor is a downstream ledger: it "produces nothing at all unless an external caller drives it", and the declared state machine has model-free refusal/hold/rejection paths.
- Its model invocation is declared through authority transformations (`model-invoker-port`,
  `bounded-scenario-authoring-model-request`), not through an admitted model connector — so no model is
  ever called and no `modelResponse` can stream.
- Its only projected child (`delegate-scenario-route-resolution-port` →
  `resolve-governed-scenario-route`) is a retired projection (`compose-declared-projection-chain-bindings.sql:203343`) and fails closed, so no scenario can advance.
- Audit status before this trial: *Not exercised*.

The document's evaluation requires: model-authored candidates, alignment evaluation across ten dimensions, convergence distance, and correction data. None of those are produced by the conveyor as declared.

## Observability finding from the trial

The trial's SSE capture reported 4,456 events in a 4.2 s run, including 8 `provider-exchange-shape` events — impossible for this run. The observability server is shared and **replays its ring buffer to each new SSE client**, so naive per-run captures over-report and contaminate attribution. Per-run attribution needs `run-start`/`run-end` scoping or a per-invocation cursor; until then, run verdicts must be filtered by their own `cellExecutionId` prefix. This is a gap in the demo/observability tooling, not in the lane itself.

## What must be built to achieve the evaluation circuit

1. **Restore route resolution** — re-declare or replace the retired `resolve-governed-scenario-route` projection so the conveyor can advance scenarios.
2. **Wire a live model** — declare the model invocation through an admitted connector (governed HTTP exchange or the generic LLM connector port) so `model-invoker-port` actually calls a model, provider exchanges stream, and the declared `modelResponse` shape is emitted.
3. **Define the external driver** — the conveyor needs explicit resume/driver semantics (which `executionStatus` transitions advance it, how attempts and budgets progress) so a caller can drive a full authoring run through the CLI without inventing an entry point.
4. **Declare the alignment evaluation** — a capability that consumes candidate(s) and produces the ten alignment dimensions plus convergence distance and a receipt; multi-model authoring is a concurrent broadcast, which the concurrent-dispatch work already supports.
5. **Fix attribution in the demo server** — run-scoped SSE (no ring replay to per-run viewers) so trial evidence is trustworthy.

## Status

First trial recorded; no candidate produced. Steps 1–2 are estate declaration work; step 3 is a contract clarification; step 4 is new capability declaration leveraging the existing concurrent dispatch and observation work; step 5 is a small server change.
