"""Projected from kernel/schemas/scenario-event.schema.json."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ScenarioEvent:
    event_id: str
    execution_authority_id: str
    execution_authority_version: str | None = None
    execution_authority_digest: str | None = None
