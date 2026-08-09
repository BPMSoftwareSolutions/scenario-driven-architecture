"""Projected from kernel/schemas/scenario.schema.json.

Scenario = Input + Event + Outcome, exactly one of each.
"""

from __future__ import annotations

from dataclasses import dataclass

from .gherkin_binding import GherkinBinding
from .scenario_event import ScenarioEvent
from .scenario_input import ScenarioInput
from .scenario_outcome import ScenarioOutcome


@dataclass(frozen=True)
class Scenario:
    scenario_id: str
    input: ScenarioInput
    event: ScenarioEvent
    outcome: ScenarioOutcome
    name: str | None = None
    description: str | None = None
    gherkin: GherkinBinding | None = None
