"""Runtime testimony for one canonical execution-vector step — see
kernel/schemas/scenario-execution-observation.schema.json. The kernel
constructs and emits these itself as it performs each step; nothing
upstream of ExecutionObserver.observe ever hand-assembles one.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol, runtime_checkable


@dataclass(frozen=True)
class ExecutionStepObservation:
    execution_id: str
    root_execution_id: str
    parent_execution_id: str | None
    scenario_id: str
    step_id: str
    sequence: int
    status: str
    observed_at: str
    observation_type: str = "scenario-execution-observation.v1"


@runtime_checkable
class ExecutionObserver(Protocol):
    """Embodies execution testimony for every canonical execution-vector
    step (see governance rules K011-K013). A no-op ExecutionObserver is a
    legitimate implementation choice for a consumer that doesn't want
    telemetry recorded anywhere — but the kernel always calls it, so the
    choice to discard testimony is explicit at the adapter, never a gap in
    the kernel body.
    """

    def observe(self, observation: ExecutionStepObservation) -> None: ...
