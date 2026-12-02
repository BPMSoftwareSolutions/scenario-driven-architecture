"""The CLI invocation contract is declared authority.

It is resolved from its retained row through the same declared
``provider-authority`` read the operation vocabulary uses. The contract carries
the delivery's type and members, the request, delivery observation and operation
shapes as admitted JSON Schemas, the operation resolution as a declared
expression, and the vocabularies the carrier applies; this module holds no
vocabulary of its own. A new value or shape is a contract edit, never a language
change. The schema engine and the transformation engine are the native
mechanics.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Mapping
from typing import Any

from scenario_kernel.adapters.core import _matches_schema
from scenario_kernel.adapters.semantic_transformation_evaluator import evaluate

from .data_access import DataAccess, content_bytes

CLI_INVOCATION_CONTRACT_AUTHORITY_ID = "sda-kernel-cli-invocation-contract.v1"
CLI_INVOCATION_CONTRACT_READ_ID = "provider-authority"

_REQUIRED_MEMBERS = (
    "deliveryType", "deliveryMembers", "requestSchemaId", "requestSchema",
    "operationSchemaId", "operationSchema", "resolution",
    "operationsAuthorityId", "requestFields", "inputTypes", "observationAltitudes",
    "defaultObservationAltitudes", "traceObservationAltitudes", "formatStyles", "identityPatterns",
)
_REQUIRED_ARRAYS = (
    "deliveryMembers", "requestFields", "inputTypes", "observationAltitudes",
    "defaultObservationAltitudes", "traceObservationAltitudes", "formatStyles",
)


def contract_document(authority: object) -> dict[str, Any]:
    """The admitted contract document: every member the carrier applies is declared."""

    if not isinstance(authority, Mapping):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + CLI_INVOCATION_CONTRACT_AUTHORITY_ID)
    for member in _REQUIRED_MEMBERS:
        if authority.get(member) is None:
            raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:" + member)
    for member in _REQUIRED_ARRAYS:
        if not isinstance(authority.get(member), list) or not authority[member]:
            raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:" + member)
    for member in ("requestSchema", "operationSchema", "identityPatterns"):
        if not isinstance(authority.get(member), Mapping) or not authority[member]:
            raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:" + member)
    transport = authority.get("transport")
    if (not isinstance(transport, Mapping) or not isinstance(transport.get("envelopeIdSchema"), Mapping)
            or not all(isinstance(transport.get(member), str)
                       for member in ("deliveryType", "observationMember", "envelopeIdMember"))):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:transport")
    resolution = authority.get("resolution")
    if (not isinstance(resolution, Mapping) or not isinstance(resolution.get("resolveOperation"), Mapping)
            or not isinstance(resolution.get("admitRequest"), Mapping)):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:resolution")
    telemetry = authority.get("observationTelemetry")
    if (not isinstance(telemetry, Mapping) or not isinstance(telemetry.get("operation"), str)
            or not isinstance(telemetry.get("request"), Mapping)):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:observationTelemetry")
    return dict(authority)


def _read_declared_contract(data_access: DataAccess) -> dict[str, Any]:
    result = data_access.read(
        CLI_INVOCATION_CONTRACT_READ_ID,
        {"authorityId": CLI_INVOCATION_CONTRACT_AUTHORITY_ID},
        {"retainObjects": False, "rowLimit": 10},
    )
    recordsets = result.get("recordsets") if isinstance(result, Mapping) else None
    record = recordsets[0][0] if isinstance(recordsets, list) and recordsets and recordsets[0] else None
    if not isinstance(record, Mapping):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + CLI_INVOCATION_CONTRACT_AUTHORITY_ID)
    try:
        document = json.loads(content_bytes(record.get("content_bytes")).decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:" + CLI_INVOCATION_CONTRACT_AUTHORITY_ID) from error
    return contract_document(document)


def read_cli_invocation_contract(data_access: DataAccess) -> dict[str, Any]:
    """The declared contract, once per generation and pin through the envelope's declarations."""

    return data_access.declarations.resolve(
        {"read": "cli-invocation-contract", "authorityId": CLI_INVOCATION_CONTRACT_AUTHORITY_ID},
        lambda: _read_declared_contract(data_access),
        lambda contract: contract_document(copy.deepcopy(contract)),
    )


def _admits(schema: object, value: object) -> bool:
    try:
        return isinstance(schema, Mapping) and _matches_schema(schema, value)
    except NotImplementedError:
        return False


def is_declared_delivery(envelope: object, contract: Mapping[str, Any]) -> bool:
    """The delivery's type and members are the contract's."""

    return (
        isinstance(envelope, Mapping)
        and envelope.get("deliveryType") == contract["deliveryType"]
        and all(key in contract["deliveryMembers"] for key in envelope)
    )


def admits_request(request: object, contract: Mapping[str, Any]) -> bool:
    """Whether the request is inside the contract's admitted request schema."""

    return _admits(contract["requestSchema"], request)


def admits_delivery_observation(member: object, contract: Mapping[str, Any]) -> bool:
    """Whether the delivery's observation member is inside the contract's delivery observation schema."""

    schema = contract.get("deliveryObservationSchema")
    if not isinstance(schema, Mapping):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_MALFORMED:deliveryObservationSchema")
    return _admits(schema, member)


def admit_command_operations(command_operations: object, contract: Mapping[str, Any]) -> None:
    """The operation vocabulary is shape-checked against the contract's operation schema before any row is consulted."""

    if not _admits(contract["operationSchema"], command_operations):
        raise RuntimeError("COMMAND_OPERATIONS_AUTHORITY_MALFORMED")


def resolve_operation(command_operations: Mapping[str, Any], request: object,
                      contract: Mapping[str, Any]) -> dict[str, Any] | None:
    """The declared operation resolution: the contract's expression selects the
    operation entry for the requested (object, verb) from the declared
    vocabulary. The selection is data; the transformation engine is the only
    interpreter. Returns the entry's key and row, or None."""

    resolution = contract.get("resolution")
    expression = resolution.get("resolveOperation") if isinstance(resolution, Mapping) else None
    if not isinstance(expression, Mapping):
        raise RuntimeError("CLI_INVOCATION_CONTRACT_NOT_DECLARED:resolution")
    operations = command_operations.get("operations") if isinstance(command_operations, Mapping) else None
    found = evaluate(dict(expression), {
        "operations": copy.deepcopy(operations) if isinstance(operations, Mapping) else {},
        "request": copy.deepcopy(request) if isinstance(request, Mapping) else None,
    })
    return found if isinstance(found, dict) else None


def request_refusal(envelope: Mapping[str, Any], request: Mapping[str, Any], spec: Mapping[str, Any],
                    command_operations: Mapping[str, Any], contract: Mapping[str, Any]) -> str | None:
    """The declared request admission: the contract's expression yields the
    refusal code of the first rule the request breaks, or None. The rules are
    data; the transformation engine is the only interpreter."""

    operation = envelope.get("operation")
    refusal = evaluate(dict(contract["resolution"]["admitRequest"]), {
        "request": copy.deepcopy(dict(request)),
        "spec": copy.deepcopy(dict(spec)),
        "vocabulary": copy.deepcopy(dict(command_operations)),
        "contract": copy.deepcopy(dict(contract)),
        "operation": operation if isinstance(operation, str) else None,
    })
    return refusal if isinstance(refusal, str) else None


def telemetry_envelope(contract: Mapping[str, Any]) -> dict[str, Any]:
    """The delivery the carrier sends to resolve the declared observation telemetry."""

    return {
        "deliveryType": contract["deliveryType"],
        "operation": contract["observationTelemetry"]["operation"],
        "request": copy.deepcopy(dict(contract["observationTelemetry"]["request"])),
    }


def input_type_offered(value: object, contract: Mapping[str, Any]) -> bool:
    """The declared input types the entry admits."""

    return isinstance(value, str) and value in contract["inputTypes"]


def observation_altitudes_offered(altitudes: object, contract: Mapping[str, Any]) -> bool:
    """Declared altitudes only."""

    return isinstance(altitudes, list) and all(
        isinstance(altitude, str) and altitude in contract["observationAltitudes"] for altitude in altitudes)


def declared_identity(contract: Mapping[str, Any], object_name: object) -> re.Pattern[str]:
    """The declared identity expression for an addressed object. An object the
    contract does not name is admitted by the declared capability expression."""

    patterns = contract["identityPatterns"]
    pattern = patterns.get(object_name) if isinstance(object_name, str) else None
    return re.compile(str(pattern or patterns["capability"]))


def declared_identity_admitted(contract: Mapping[str, Any], object_name: object, value: object) -> bool:
    """Whether the declared identity expression for an addressed object admits a
    value: the entry's subject admission, as a JSON answer. Only a string is an
    identity, and the expression must match all of it."""

    return isinstance(value, str) and declared_identity(contract, object_name).fullmatch(value) is not None


def is_format_style(name: object, contract: Mapping[str, Any]) -> bool:
    """The contract's document rendering styles."""

    return isinstance(name, str) and name in contract["formatStyles"]
