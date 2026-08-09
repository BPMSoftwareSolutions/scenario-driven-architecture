"""Embodies both admit-input and admit-outcome from the canonical
execution vector. Both steps are the same responsibility applied to a
different contract and value — validate/admit a runtime value against a
declared ContractReference — so one port serves both rather than two
near-identical protocols.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from ..contracts import ContractReference


class ContractAdmissionError(Exception):
    """Raised when a value does not satisfy a ContractReference. Translated
    to the "rejected" disposition by the kernel — never a domain-specific
    exception type, since the kernel has no domain to be specific about.
    """


@runtime_checkable
class ContractValidator(Protocol):
    async def admit(self, contract: ContractReference, value: object) -> object: ...
