"""Embodies the happy-path half of resolve-disposition: given an admitted
outcome, is this execution "completed" (a transition may follow, at a
capability-orchestration layer this project doesn't own yet) or
"terminated" (scenario.outcome.terminal). The other two canonical
dispositions — "rejected" (admission failure) and "failed" (execution
failure) — aren't resolution decisions; they're the direct result of
ContractValidator/SemanticExecutor raising, handled in the kernel itself
rather than through this port.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from ..contracts import Disposition, Scenario


@runtime_checkable
class DispositionResolver(Protocol):
    def resolve(self, scenario: Scenario, admitted_outcome: object) -> Disposition: ...
