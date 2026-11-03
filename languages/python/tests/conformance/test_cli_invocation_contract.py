"""The shared CLI invocation contract corpus, as every target replays it.

conformance/corpus/kernel/cli-invocation-contract.v1.json: the contract document
is read from its admitted home; the operation rows are the corpus fixture. The
carrier's admission and the entry's vocabularies are the contract's, never a
table in this kernel.
"""

from __future__ import annotations

import copy
import json
from typing import Any

from scenario_kernel.kernel.bootstrap.cli_invocation_contract import (
    declared_identity,
    input_type_offered,
    observation_altitudes_offered,
)
from scenario_kernel.adapters.core import _matches_schema
from scenario_kernel.kernel.bootstrap import delivery_transport
from scenario_kernel.kernel.bootstrap.command_carrier import validate_database_command

from .repository_paths import REPOSITORY_ROOT


def _read(path: str) -> dict[str, Any]:
    return json.loads((REPOSITORY_ROOT / path).read_text(encoding="utf-8"))


_CORPUS = _read("conformance/corpus/kernel/cli-invocation-contract.v1.json")
_CONTRACT = _read(_CORPUS["authorities"]["contractRef"])


def _operations() -> dict[str, Any]:
    return copy.deepcopy(_CORPUS["authorities"]["operations"])


def _refusal(envelope: dict[str, Any]) -> str | None:
    try:
        validate_database_command(envelope, _operations(), _CONTRACT)
    except Exception as error:  # noqa: BLE001 - the refusal code is the observable
        return str(error)
    return None


def test_the_corpus_and_the_admitted_contract_agree() -> None:
    assert _CORPUS["conformanceType"] == "kernel-cli-invocation-contract-conformance.v1"
    assert _CONTRACT["contractType"] == "cli-invocation-contract.v1"
    assert _CONTRACT["requestSchemaId"] == _read("kernel/schemas/cli-invocation-request.v1.schema.json")["$id"]
    assert _CONTRACT["requestFields"] == list(_CONTRACT["requestSchema"]["properties"])
    # The contract is admitted by its own schema.
    assert _matches_schema(_read("kernel/schemas/cli-invocation-contract.v1.schema.json"), _CONTRACT)


def test_the_transport_ground_is_the_declared_contract_s() -> None:
    # What the transport reads before any declared read is the contract's
    # transport member, value for value.
    transport = _CONTRACT["transport"]
    assert delivery_transport.DELIVERY_TYPE == _CONTRACT["deliveryType"] == transport["deliveryType"]
    assert delivery_transport.OBSERVATION_MEMBER == transport["observationMember"]
    assert delivery_transport.ENVELOPE_ID_MEMBER == transport["envelopeIdMember"]
    assert delivery_transport.ENVELOPE_ID_PATTERN == transport["envelopeIdSchema"]["pattern"]
    assert {delivery_transport.OBSERVATION_MEMBER, delivery_transport.ENVELOPE_ID_MEMBER} <= set(_CONTRACT["deliveryMembers"])


def test_carrier_admission_vectors() -> None:
    for vector in _CORPUS["vectors"]:
        envelope = vector.get("envelope") or {
            "deliveryType": _CONTRACT["deliveryType"], "operation": vector.get("operation"),
            "request": vector.get("request"),
        }
        if vector["expect"].get("admission") == "ADMITTED":
            admitted = validate_database_command(copy.deepcopy(envelope), _operations(), _CONTRACT)
            assert admitted["object"] == vector["request"]["object"], vector["vectorId"]
            assert admitted["verb"] == vector["request"]["verb"], vector["vectorId"]
        else:
            assert _refusal(copy.deepcopy(envelope)) == vector["expect"]["refusal"], vector["vectorId"]


def test_declared_vocabulary_vectors() -> None:
    for vector in _CORPUS["vocabularyVectors"]:
        if "inputType" in vector:
            assert input_type_offered(vector["inputType"], _CONTRACT) == (vector["expect"] == "OFFERED"), vector["vectorId"]
        if "observationAltitudes" in vector:
            assert observation_altitudes_offered(vector["observationAltitudes"], _CONTRACT) == (
                vector["expect"] == "OFFERED"), vector["vectorId"]
        if "identity" in vector:
            matched = declared_identity(_CONTRACT, vector["identity"]["object"]).match(vector["identity"]["value"])
            assert (matched is not None) == (vector["expect"] == "ADMITTED"), vector["vectorId"]


def test_a_vocabulary_change_is_a_contract_edit_never_a_language_change() -> None:
    # The delivery's members, the request's fields and the entry's input types
    # follow the declared contract: an edit there is admitted here.
    contract = copy.deepcopy(_CONTRACT)
    contract["deliveryMembers"].append("conformanceFrame")
    contract["requestSchema"]["properties"]["conformanceField"] = {"type": "string"}
    contract["inputTypes"].append("conformance-type")
    envelope = {
        "deliveryType": contract["deliveryType"], "operation": "find", "conformanceFrame": "declared",
        "request": {"object": "capability", "verb": "find", "query": "hello", "conformanceField": "declared"},
    }

    assert validate_database_command(copy.deepcopy(envelope), _operations(), contract)["verb"] == "find"
    assert input_type_offered("conformance-type", contract)
    assert _refusal(copy.deepcopy(envelope)) == "DELIVERY_PROTOCOL_REJECTED"

