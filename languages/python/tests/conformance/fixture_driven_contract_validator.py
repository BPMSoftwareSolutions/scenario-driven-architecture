"""Test double for the one adapter-variable step the vector calls twice
(admit-input, then admit-outcome). Configured with the fixture's
prescribed behaviors in call order and dequeues one per call — never
invents behavior independently of the fixture, since a real
ContractValidator implementation (JSON Schema or otherwise) doesn't exist
yet.
"""

from __future__ import annotations

from collections import deque

from scenario_kernel.contracts import ContractReference
from scenario_kernel.execution import ContractAdmissionError

from .fixture import AdmissionBehavior


class FixtureDrivenContractValidator:
    def __init__(self, behaviors: list[AdmissionBehavior]) -> None:
        self._behaviors: deque[AdmissionBehavior] = deque(behaviors)

    async def admit(self, contract: ContractReference, value: object) -> object:
        if not self._behaviors:
            raise RuntimeError(
                "FixtureDrivenContractValidator received more admission calls than the fixture prescribed."
            )
        behavior = self._behaviors.popleft()
        if behavior.outcome == "admit":
            return behavior.admitted_value
        if behavior.outcome == "reject":
            raise ContractAdmissionError(f"Fixture-prescribed rejection for contract '{contract.contract_id}'.")
        raise RuntimeError(f"Unknown admission outcome '{behavior.outcome}'.")
