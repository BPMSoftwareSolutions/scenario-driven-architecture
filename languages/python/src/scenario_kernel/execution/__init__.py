"""Scenario Kernel execution ports — the four seams the kernel delegates to.

Modeled as ``typing.Protocol`` rather than ``abc.ABC``: structural typing,
matching the C# embodiment's interfaces and the Node embodiment's
TypeScript interfaces more closely than nominal-inheritance ABCs would —
a concrete implementation satisfies a port by having the right shape, not
by explicitly declaring ``class Foo(ContractValidator)``.
"""

from .contract_validator import ContractAdmissionError, ContractValidator
from .disposition_resolver import DispositionResolver
from .execution_authority_resolver import ExecutionAuthority, ExecutionAuthorityResolver
from .execution_observer import ExecutionObserver, ExecutionStepObservation
from .semantic_executor import SemanticExecutor

__all__ = [
    "ContractAdmissionError",
    "ContractValidator",
    "ExecutionAuthority",
    "ExecutionAuthorityResolver",
    "ExecutionObserver",
    "ExecutionStepObservation",
    "SemanticExecutor",
    "DispositionResolver",
]
