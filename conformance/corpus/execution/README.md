# Execution vector conformance corpus

Five canonical behavioral vectors for the execution vector (`kernel/contracts/execution/scenario-kernel-execution-vector.json`). Each fixture here (`kernel/schemas/scenario-execution-vector-fixture.schema.json`) is paired with an expectation in `conformance/expectations/execution/` (`kernel/schemas/scenario-execution-vector-expectation.schema.json`), linked by `fixtureId`/`expectationId`. The two are kept as separate documents on purpose — the given and the then are authored and checked independently, not one fact that can drift out of sync inside a single edit.

Every conforming language embodiment must execute all five and produce the declared disposition. The test doubles only vary the three adapter-variable steps (`admit-input`, `execute-event-authority`, `admit-outcome`); `resolve-event-authority` and `resolve-disposition` are exercised for real.

## Coverage

| Fixture | Path | Disposition |
|---|---|---|
| Happy path | admit → succeed → admit, non-terminal | `completed` |
| Terminal outcome | same, but `scenario.outcome.terminal: true` | `terminated` |
| Input admission failure | `admit-input` rejects | `rejected` |
| Execution failure | `execute-event-authority` throws | `failed` |
| Outcome admission failure | `admit-outcome` rejects | `rejected` |

## Known gaps (not oversights — recorded deliberately)

**`RESOLUTION_FAILURE_DISPOSITION_UNSPECIFIED`** — `resolve-event-authority` failure has no vector here. Today's `ScenarioKernel.ExecuteAsync` doesn't wrap that call in a try/catch, so a resolution failure propagates as an unhandled exception rather than producing any `ScenarioExecution` disposition. The four-value disposition enum (`completed`/`terminated`/`rejected`/`failed`) has no natural slot for "the execution authority couldn't be found" — that's a kernel-law decision (does it become `failed`? a new disposition? does it stay a hard propagate?), not something a fixture or a single language's implementation should settle unilaterally.

**Cancellation is not modeled.** `ScenarioKernel.ExecuteAsync` deliberately lets `OperationCanceledException` propagate rather than mapping it to a disposition. Proving that behaviorally needs an expectation shape this schema doesn't have yet — "the kernel must not produce a `ScenarioExecution`, it must propagate" is a different kind of assertion than `expected.disposition`. A future expectation schema revision would need something like `expected.kind: execution-result | propagated-exception` before this can be added as a sixth vector.
