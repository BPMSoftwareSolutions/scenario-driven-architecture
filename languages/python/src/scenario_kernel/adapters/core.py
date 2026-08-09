"""Admitted, domain-neutral physical mechanics for the Python kernel.

Consumers supply authority data and callables. They do not subclass these
adapters or add local routing, validation, execution, or telemetry mechanics.
"""

from __future__ import annotations

import inspect
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import TextIO

from ..contracts import ContractReference, ScenarioEvent
from ..execution import ContractAdmissionError, ExecutionAuthority, ExecutionStepObservation

ContractPredicate = Callable[[object], bool]
ExecutionHandler = Callable[[object], object]


class JsonDocumentMechanics:
    """Reads, writes, and canonicalizes canonical JSON documents."""

    @staticmethod
    def read(source: str | Path) -> object:
        return json.loads(Path(source).read_text(encoding="utf-8"))

    @staticmethod
    def write(value: object) -> str:
        return json.dumps(value, separators=(",", ":"), ensure_ascii=False)

    @staticmethod
    def canonicalize(value: object) -> str:
        return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def _matches_schema(schema: Mapping[str, object], value: object) -> bool:
    supported = {"type", "required", "properties", "additionalProperties", "minLength"}
    unsupported = set(schema) - supported
    if unsupported:
        raise NotImplementedError(
            f"MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics {sorted(unsupported)}"
        )
    expected_type = schema.get("type")
    type_matches = {
        "object": isinstance(value, dict),
        "array": isinstance(value, list),
        "string": isinstance(value, str),
        "integer": isinstance(value, int) and not isinstance(value, bool),
        "number": isinstance(value, (int, float)) and not isinstance(value, bool),
        "boolean": isinstance(value, bool),
        "null": value is None,
    }
    if expected_type is not None and not type_matches.get(str(expected_type), False):
        return False
    if isinstance(value, str) and "minLength" in schema:
        minimum_length = schema["minLength"]
        if not isinstance(minimum_length, int) or len(value) < minimum_length:
            return False
    if isinstance(value, dict):
        required = schema.get("required", [])
        if not isinstance(required, list) or not all(str(name) in value for name in required):
            return False
        properties = schema.get("properties", {})
        if not isinstance(properties, dict):
            return False
        if schema.get("additionalProperties") is False and any(key not in properties for key in value):
            return False
        for key, child_schema in properties.items():
            if key in value and isinstance(child_schema, dict) and not _matches_schema(child_schema, value[key]):
                return False
    return True


class JsonSchemaContractValidator:
    """Fail-closed admission against the generic supported JSON Schema subset."""

    def __init__(self, schemas: Mapping[str, Mapping[str, object]]) -> None:
        self._schemas = dict(schemas)

    async def admit(self, contract: ContractReference, value: object) -> object:
        schema = self._schemas.get(contract.contract_id)
        if schema is None:
            raise ContractAdmissionError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: no schema for '{contract.contract_id}'"
            )
        try:
            admitted = _matches_schema(schema, value)
        except NotImplementedError as error:
            raise ContractAdmissionError(str(error)) from error
        if not admitted:
            raise ContractAdmissionError(f"Value rejected by '{contract.contract_id}'")
        return value


class PredicateContractValidator:
    """Admits values through predicates registered by canonical contract id."""

    def __init__(self, predicates: Mapping[str, ContractPredicate]) -> None:
        self._predicates = dict(predicates)

    async def admit(self, contract: ContractReference, value: object) -> object:
        predicate = self._predicates.get(contract.contract_id)
        if predicate is None:
            raise ContractAdmissionError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: no validator for '{contract.contract_id}'"
            )
        if not predicate(value):
            raise ContractAdmissionError(f"Value rejected by '{contract.contract_id}'")
        return value


class InMemoryExecutionAuthorityResolver:
    """Resolves canonical authority ids from an immutable registration map."""

    def __init__(self, handlers: Mapping[str, ExecutionHandler]) -> None:
        self._handlers = dict(handlers)

    async def resolve(self, scenario_event: ScenarioEvent) -> ExecutionAuthority:
        handler = self._handlers.get(scenario_event.execution_authority_id)
        if handler is None:
            raise KeyError(
                f"MISSING_SDA_PLATFORM_CAPABILITY: no authority '{scenario_event.execution_authority_id}'"
            )
        return ExecutionAuthority(scenario_event.execution_authority_id, handler)


class InMemorySemanticExecutor:
    """Executes only handlers supplied by the admitted authority resolver."""

    async def execute(self, authority: ExecutionAuthority, admitted_input: object) -> object:
        if not callable(authority.handler):
            raise TypeError(f"Authority '{authority.execution_authority_id}' has no callable handler")
        result = authority.handler(admitted_input)
        return await result if inspect.isawaitable(result) else result


class InMemoryExecutionObserver:
    """Records canonical execution testimony in observation order."""

    def __init__(self) -> None:
        self.observations: list[ExecutionStepObservation] = []

    def observe(self, observation: ExecutionStepObservation) -> None:
        self.observations.append(observation)


class DeclarativeConsumerMechanics:
    """Language-native delivery and projection mechanics driven only by authority data."""

    @staticmethod
    async def invoke(invoker: Callable[[object], object], value: object) -> object:
        result = invoker(value)
        return await result if inspect.isawaitable(result) else result

    @staticmethod
    def project_transition(binding: Mapping[str, object], _outcome: object) -> object:
        if "output" not in binding:
            raise KeyError("MISSING_SDA_PLATFORM_CAPABILITY: transition binding has no output authority")
        return binding["output"]

    @staticmethod
    def project_runtime(authority: Mapping[str, object]) -> Mapping[str, object]:
        return dict(authority)

    @staticmethod
    async def deliver_interface(encoded_input: str, invoker: Callable[[object], object]) -> str:
        outcome = await DeclarativeConsumerMechanics.invoke(invoker, json.loads(encoded_input))
        return JsonDocumentMechanics.write(outcome)

    @staticmethod
    def deliver_artifact(outcome: object, destination: TextIO) -> None:
        destination.write(JsonDocumentMechanics.write(outcome))
        destination.write("\n")
