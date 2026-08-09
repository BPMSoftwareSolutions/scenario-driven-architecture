"""Projected from kernel/schemas/capability.schema.json."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .interface_binding import InterfaceBinding
from .scenario import Scenario
from .scenario_transition import ScenarioTransition
from .user_story import UserStory

CapabilityMode = Literal["feature", "capability", "system"]

CAPABILITY_TYPE: Literal["scenario-driven-capability.v1"] = "scenario-driven-capability.v1"


@dataclass(frozen=True)
class CapabilityBackground:
    reference: str


@dataclass(frozen=True)
class ScenarioReference:
    """The schema's "scenarios" array is oneOf[Scenario, {scenarioId}] — a
    reference-or-inline union. Modeled here as one plain type with an
    optional inline scenario, mirroring the C#/Node embodiments'
    ScenarioReference rather than a discriminated union: the semantic
    model is canonical, the language embodiment is language-specific, and
    a manufactured union type isn't justified yet for something this
    shallow.
    """

    scenario_id: str
    scenario: Scenario | None = None


@dataclass(frozen=True)
class Capability:
    capability_id: str
    user_story: UserStory
    scenarios: tuple[ScenarioReference, ...]
    name: str | None = None
    mode: tuple[CapabilityMode, ...] | None = None
    background: CapabilityBackground | None = None
    interfaces: tuple[InterfaceBinding, ...] | None = None
    transitions: tuple[ScenarioTransition, ...] | None = None
    root_scenario_id: str | None = None
