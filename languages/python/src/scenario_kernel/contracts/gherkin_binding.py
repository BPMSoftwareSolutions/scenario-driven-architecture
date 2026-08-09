"""Projected from kernel/schemas/gherkin-binding.schema.json."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class GherkinStep:
    semantic_ref: str
    text: str


@dataclass(frozen=True)
class GherkinBinding:
    given: GherkinStep
    when: GherkinStep
    then: GherkinStep
    feature_id: str | None = None
