"""Projected from kernel/schemas/scenario-input.schema.json.

This is input AUTHORITY — the contract a scenario admits — not the
runtime input payload. Runtime data belongs on ScenarioExecution.
"""

from __future__ import annotations

from dataclasses import dataclass

from .semantic_primitives import ContractReference


@dataclass(frozen=True)
class ScenarioInput:
    input_id: str
    contract: ContractReference
    semantic_type: str | None = None
