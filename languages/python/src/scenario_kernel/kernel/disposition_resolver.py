"""The canonical disposition resolution: purely mechanical, driven by
scenario.outcome.terminal. Unlike ContractValidator,
ExecutionAuthorityResolver, or SemanticExecutor — where the mechanism
legitimately varies by adapter (JSON Schema vs. something else, DI/
registry lookup vs. a lookup table, in-process vs. remote dispatch) —
there is exactly one correct answer here with no infrastructure
dependency, so it lives in the kernel itself rather than being left for
an adapter to supply.
"""

from __future__ import annotations

from ..contracts import Disposition, Scenario


class DispositionResolver:
    """Concrete. Deliberately does not declare
    ``execution.DispositionResolver`` as a base class — it satisfies the
    Protocol structurally, the same way the C# and Node embodiments'
    concrete resolvers satisfy their respective port abstractions.
    """

    def resolve(self, scenario: Scenario, admitted_outcome: object) -> Disposition:
        return "terminated" if scenario.outcome.terminal else "completed"
