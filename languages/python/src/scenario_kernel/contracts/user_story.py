"""Projected from kernel/schemas/user-story.schema.json."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class UserStory:
    actor: str
    intent: str
    outcome: str
