"""The CLI invocation contract: what no suite holds yet.

Carrier admission, offered input types and observation altitudes, and the
edited-contract vectors are conformance suites
(conformance/suites/cli-*.v1.json); the contract document is a manifest source
held to its own schema (docs/testing.md). What remains here: the contract's
cross-member agreement, the transport ground the kernel reads before any
declared read, and the declared identity patterns, which return a pattern
rather than a JSON value.
"""

from __future__ import annotations

import json
from typing import Any

from scenario_kernel.kernel.bootstrap.cli_invocation_contract import declared_identity
from scenario_kernel.kernel.bootstrap import delivery_transport

from .repository_paths import REPOSITORY_ROOT


def _read(path: str) -> dict[str, Any]:
    return json.loads((REPOSITORY_ROOT / path).read_text(encoding="utf-8"))


_CORPUS = _read("conformance/corpus/kernel/cli-invocation-contract.v1.json")
_CONTRACT = _read(_CORPUS["authorities"]["contractRef"])


def test_the_corpus_and_the_admitted_contract_agree() -> None:
    assert _CONTRACT["requestSchemaId"] == _read("kernel/schemas/cli-invocation-request.v1.schema.json")["$id"]
    assert _CONTRACT["requestFields"] == list(_CONTRACT["requestSchema"]["properties"])


def test_the_transport_ground_is_the_declared_contract_s() -> None:
    # What the transport reads before any declared read is the contract's
    # transport member, value for value.
    transport = _CONTRACT["transport"]
    assert delivery_transport.DELIVERY_TYPE == _CONTRACT["deliveryType"] == transport["deliveryType"]
    assert delivery_transport.OBSERVATION_MEMBER == transport["observationMember"]
    assert delivery_transport.ENVELOPE_ID_MEMBER == transport["envelopeIdMember"]
    assert delivery_transport.ENVELOPE_ID_PATTERN == transport["envelopeIdSchema"]["pattern"]
    assert {delivery_transport.OBSERVATION_MEMBER, delivery_transport.ENVELOPE_ID_MEMBER} <= set(_CONTRACT["deliveryMembers"])


def test_declared_identity_vectors() -> None:
    for vector in _CORPUS["vocabularyVectors"]:
        if "identity" in vector:
            matched = declared_identity(_CONTRACT, vector["identity"]["object"]).match(vector["identity"]["value"])
            assert (matched is not None) == (vector["expect"] == "ADMITTED"), vector["vectorId"]
