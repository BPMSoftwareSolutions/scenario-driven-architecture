"""Records every observation emitted by a ScenarioKernel run, in emission
order, for tests to inspect — the same shape a real telemetry sink would
receive, just held in memory instead of written anywhere.
"""

from __future__ import annotations

from scenario_kernel.execution import ExecutionStepObservation


class InMemoryExecutionObserver:
    def __init__(self) -> None:
        self.observations: list[ExecutionStepObservation] = []

    def observe(self, observation: ExecutionStepObservation) -> None:
        self.observations.append(observation)
