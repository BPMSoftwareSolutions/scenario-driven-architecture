"""Test double for execute-event-authority, configured per fixture. Real
domain execution mechanisms don't exist yet (that's
languages/python/src/scenario_kernel/adapters/, not built), so this is
driven entirely by the fixture's prescribed behavior, never invented.
"""

from __future__ import annotations

from scenario_kernel.execution import ExecutionAuthority

from .fixture import ExecutionBehavior


class FixtureDrivenSemanticExecutor:
    def __init__(self, behavior: ExecutionBehavior) -> None:
        self._behavior = behavior

    async def execute(self, authority: ExecutionAuthority, admitted_input: object) -> object:
        if self._behavior.outcome == "succeed":
            return self._behavior.candidate_outcome
        if self._behavior.outcome == "throw":
            raise RuntimeError("Fixture-prescribed execution failure.")
        raise RuntimeError(f"Unknown execution outcome '{self._behavior.outcome}'.")
