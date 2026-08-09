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
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

from ..contracts import Scenario, ScenarioExecution
from ..execution import (
    ContractAdmissionError,
    ContractValidator,
    DispositionResolver,
    ExecutionAuthorityResolver,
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
    ) -> None:
        self._contracts = contracts
        self._authority_resolver = authority_resolver
        self._executor = executor
        self._dispositions = dispositions

    async def execute(self, scenario: Scenario, options: ExecuteOptions) -> ScenarioExecution:
        try:
            admitted_input = await self._contracts.admit(scenario.input.contract, options.input)
        except asyncio.CancelledError:
            raise
        except ContractAdmissionError:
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

        try:
            candidate_outcome = await self._executor.execute(authority, admitted_input)
        except asyncio.CancelledError:
            raise
        except Exception:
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
        except asyncio.CancelledError:
            raise
        except ContractAdmissionError:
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
