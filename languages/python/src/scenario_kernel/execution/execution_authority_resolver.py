"""The resolved target of a ScenarioEvent's execution_authority_id.
``handler`` is intentionally untyped — the kernel does not know what shape
a resolved authority takes; only an adapter implementation does.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol, runtime_checkable

from ..contracts import ScenarioEvent


@dataclass(frozen=True)
class ExecutionAuthority:
    execution_authority_id: str
    handler: object


@runtime_checkable
class ExecutionAuthorityResolver(Protocol):
    """Embodies resolve-event-authority from the canonical execution vector."""

    async def resolve(self, scenario_event: ScenarioEvent) -> ExecutionAuthority: ...
