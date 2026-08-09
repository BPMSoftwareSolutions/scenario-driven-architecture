"""Projected from kernel/schemas/scenario-execution.schema.json.

This is runtime TESTIMONY, not definition authority — the one place
actual input and outcome payload data belongs. The schema leaves
"input"/"outcome" open ({}), so they're intentionally untyped here too
(``object``, not ``Any`` — callers must narrow/cast before use, the same
discipline as the C# embodiment's ``object?`` and the Node embodiment's
``unknown``), not something this project should narrow on its own.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .scenario_event import ScenarioEvent

Disposition = Literal["completed", "terminated", "rejected", "failed"]


@dataclass(frozen=True)
class ScenarioExecution:
    execution_id: str
    scenario_id: str
    root_execution_id: str
    input: object
    event: ScenarioEvent
    parent_execution_id: str | None = None
    outcome: object | None = None
    disposition: Disposition | None = None
