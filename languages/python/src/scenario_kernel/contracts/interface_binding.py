"""Projected from kernel/schemas/interface-binding.schema.json."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

InterfaceKind = Literal[
    "semantic", "cli", "http", "sdk", "ui", "mcp", "agent", "message", "rpc", "other"
]


@dataclass(frozen=True)
class InterfaceBinding:
    interface_id: str
    scenario_ids: tuple[str, ...]
    kind: InterfaceKind | None = None
