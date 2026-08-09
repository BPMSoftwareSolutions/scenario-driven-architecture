"""Projected from kernel/schemas/scenario-outcome.schema.json.

This is outcome AUTHORITY — the contract a scenario produces — not the
runtime execution output. Runtime data belongs on ScenarioExecution.

``terminal`` is optional here, not defaulted to a fixed value, matching
the schema exactly (declared with "default": false but not in "required"
— a JSON instance may omit it entirely). Code reading it should treat
``None`` the same as ``False`` to get the schema's default.
"""

from __future__ import annotations

from dataclasses import dataclass

from .semantic_primitives import ContractReference


@dataclass(frozen=True)
class ScenarioOutcome:
    outcome_id: str
    contract: ContractReference
    semantic_type: str | None = None
    terminal: bool | None = None
