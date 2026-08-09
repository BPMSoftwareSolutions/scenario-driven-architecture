"""Embodies execute-event-authority from the canonical execution vector.
Consumes the resolved authority and the admitted input, produces a
candidate outcome that has not yet been admitted against the scenario's
outcome contract.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from .execution_authority_resolver import ExecutionAuthority


@runtime_checkable
class SemanticExecutor(Protocol):
    async def execute(self, authority: ExecutionAuthority, admitted_input: object) -> object: ...
