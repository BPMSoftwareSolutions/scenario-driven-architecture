"""resolve-event-authority is exercised for real in every fixture — none
of the five vectors prescribes a resolution failure (see
conformance/corpus/execution/README.md,
RESOLUTION_FAILURE_DISPOSITION_UNSPECIFIED), so this test double always
succeeds, wrapping the declared execution_authority_id as the resolved
handle.
"""

from __future__ import annotations

from scenario_kernel.contracts import ScenarioEvent
from scenario_kernel.execution import ExecutionAuthority


class PassthroughExecutionAuthorityResolver:
    async def resolve(self, scenario_event: ScenarioEvent) -> ExecutionAuthority:
        return ExecutionAuthority(execution_authority_id=scenario_event.execution_authority_id, handler=scenario_event)
