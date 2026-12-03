"""The canonical execution vector, mechanically:
admit-input -> resolve-event-authority -> execute-event-authority ->
admit-outcome -> resolve-disposition.
See kernel/contracts/execution/scenario-kernel-execution-vector.json.

No domain routing, no provider logic, no child-scenario hardcoding —
every decision that isn't purely structural is delegated to one of the
four ports. The four disposition literals below ("completed",
"terminated", "rejected", "failed") are canonical kernel vocabulary from
scenario-execution.schema.json's own closed enum, not invented domain
authority — the same category as "narrowing"/"termination" on
ScenarioTransition.semantic_progress.

Cancellation is Python-native: asyncio.CancelledError is explicitly
re-raised rather than mapped to "failed" — cancellation is not a
semantic outcome unless the kernel specification says it is. This is
the direct analog of C#'s OperationCanceledException passthrough and
Node's AbortError check, adapted to how asyncio actually signals task
cancellation.

Each step, on completing or on the failure that ends the run early,
emits exactly one scenario-execution-observation.v1 via the injected
ExecutionObserver — see
kernel/schemas/scenario-execution-observation.schema.json and governance
rules K011-K013. This is execution testimony, not application logging:
the kernel emits it unconditionally, so no consumer can produce a
conforming execution without also producing its telemetry.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from collections.abc import Callable
from datetime import datetime, timezone

from ..contracts import Scenario, ScenarioExecution
from ..execution import (
    ContractAdmissionError,
    ContractValidator,
    DispositionResolver,
    ExecutionAuthorityResolver,
    ExecutionObserver,
    ExecutionStepObservation,
    SemanticExecutor,
)


@dataclass(frozen=True)
class ExecuteOptions:
    execution_id: str
    root_execution_id: str
    input: object
    parent_execution_id: str | None = None


class ScenarioKernel:
    def __init__(
        self,
        contracts: ContractValidator,
        authority_resolver: ExecutionAuthorityResolver,
        executor: SemanticExecutor,
        dispositions: DispositionResolver,
        observer: ExecutionObserver,
        clock: Callable[[], str] | None = None,
    ) -> None:
        self._contracts = contracts
        self._authority_resolver = authority_resolver
        self._executor = executor
        self._dispositions = dispositions
        self._observer = observer
        # The host's clock: a callable answering an RFC 3339 instant. Absent, the
        # process's own wall clock is read (KV-006 debt).
        self._clock = clock if clock is not None else lambda: datetime.now(timezone.utc).isoformat()

    async def execute(self, scenario: Scenario, options: ExecuteOptions) -> ScenarioExecution:
        def observe(step_id: str, sequence: int, status: str) -> None:
            self._observer.observe(
                ExecutionStepObservation(
                    execution_id=options.execution_id,
                    root_execution_id=options.root_execution_id,
                    parent_execution_id=options.parent_execution_id,
                    scenario_id=scenario.scenario_id,
                    step_id=step_id,
                    sequence=sequence,
                    status=status,
                    observed_at=self._clock(),
                )
            )

        try:
            admitted_input = await self._contracts.admit(scenario.input.contract, options.input)
            observe("admit-input", 0, "observed")
        except asyncio.CancelledError:
            raise
        except ContractAdmissionError:
            observe("admit-input", 0, "admission-rejected")
            return ScenarioExecution(
                execution_id=options.execution_id,
                scenario_id=scenario.scenario_id,
                root_execution_id=options.root_execution_id,
                parent_execution_id=options.parent_execution_id,
                input=options.input,
                event=scenario.event,
                outcome=None,
                disposition="rejected",
            )

        authority = await self._authority_resolver.resolve(scenario.event)
        observe("resolve-event-authority", 1, "observed")

        try:
            candidate_outcome = await self._executor.execute(authority, admitted_input)
            observe("execute-event-authority", 2, "observed")
        except asyncio.CancelledError:
            raise
        except Exception:
            observe("execute-event-authority", 2, "execution-failed")
            return ScenarioExecution(
                execution_id=options.execution_id,
                scenario_id=scenario.scenario_id,
                root_execution_id=options.root_execution_id,
                parent_execution_id=options.parent_execution_id,
                input=admitted_input,
                event=scenario.event,
                outcome=None,
                disposition="failed",
            )

        try:
            admitted_outcome = await self._contracts.admit(scenario.outcome.contract, candidate_outcome)
            observe("admit-outcome", 3, "observed")
        except asyncio.CancelledError:
            raise
        except ContractAdmissionError:
            observe("admit-outcome", 3, "admission-rejected")
            return ScenarioExecution(
                execution_id=options.execution_id,
                scenario_id=scenario.scenario_id,
                root_execution_id=options.root_execution_id,
                parent_execution_id=options.parent_execution_id,
                input=admitted_input,
                event=scenario.event,
                outcome=candidate_outcome,
                disposition="rejected",
            )

        disposition = self._dispositions.resolve(scenario, admitted_outcome)
        observe("resolve-disposition", 4, "observed")

        return ScenarioExecution(
            execution_id=options.execution_id,
            scenario_id=scenario.scenario_id,
            root_execution_id=options.root_execution_id,
            parent_execution_id=options.parent_execution_id,
            input=admitted_input,
            event=scenario.event,
            outcome=admitted_outcome,
            disposition=disposition,
        )
