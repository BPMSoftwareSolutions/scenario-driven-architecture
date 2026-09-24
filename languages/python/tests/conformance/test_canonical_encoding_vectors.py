"""Drives the canonical semantic record and CE1 vector corpus.

``conformance/corpus/kernel/canonical-encoding.v1.json`` is the
specification: one vector per test, covering the normalize, roundtrip, decode
and refuse families byte for byte against the real
``scenario_kernel.adapters.canonical_record`` and
``scenario_kernel.adapters.ce1`` modules under the corpus's test-local
declarations. The laws exercised here are L1 (decode of encode), L2 (encode of
decode, with the named deprecated-id exception), L3 (equal records, equal
bytes) and L6 (an undeclared enum id fails closed).
"""

from __future__ import annotations

import hashlib
import json
from typing import Any

import pytest

from scenario_kernel.adapters import canonical_record, ce1

from .repository_paths import REPOSITORY_ROOT

CORPUS_PATH = REPOSITORY_ROOT / "conformance" / "corpus" / "kernel" / "canonical-encoding.v1.json"
CONFORMANCE_TYPE = "kernel-canonical-encoding-conformance.v1"


def _load_corpus() -> dict[str, Any]:
    payload: Any = json.loads(CORPUS_PATH.read_text(encoding="utf-8"))
    assert isinstance(payload, dict), f"{CORPUS_PATH.name} must contain a JSON object"
    assert payload.get("conformanceType") == CONFORMANCE_TYPE, (
        f"{CORPUS_PATH.name} must declare {CONFORMANCE_TYPE}"
    )
    vectors = payload.get("vectors")
    assert isinstance(vectors, list) and vectors, "the corpus must carry vectors"
    return payload


CORPUS = _load_corpus()
DECLARATIONS = canonical_record.Declarations.from_corpus(
    CORPUS["recordTypes"], CORPUS["dictionaries"]
)
VECTORS: list[dict[str, Any]] = CORPUS["vectors"]


def _input_bytes(vector: dict[str, Any]) -> bytes:
    if "inputHex" in vector:
        return bytes.fromhex(str(vector["inputHex"]))
    return str(vector["input"]).encode("utf-8")


def _refuse_normalize(vector_id: str, data: bytes, record_type: str, code: str) -> None:
    with pytest.raises(canonical_record.CanonicalRecordError) as info:
        canonical_record.read(data, record_type, DECLARATIONS)
    assert info.value.code == code, f"{vector_id}: expected {code}, got {info.value.code}"


def _normalize_family(vector: dict[str, Any], expected: dict[str, Any]) -> None:
    data = _input_bytes(vector)
    canonical = canonical_record.normalize(data, vector["recordType"], DECLARATIONS)
    assert canonical == expected["canonical"].encode("utf-8"), (
        f"{vector['vectorId']}: canonical bytes differ"
    )
    assert len(canonical) == expected["byteLength"], f"{vector['vectorId']}: byteLength differs"
    digest = "sha256:" + hashlib.sha256(canonical).hexdigest()
    assert digest == expected["sha256"], f"{vector['vectorId']}: sha256 differs"
    value = canonical_record.read(data, vector["recordType"], DECLARATIONS)
    assert canonical_record.write(value) == canonical
    encoded = ce1.encode(value, vector["recordType"], DECLARATIONS)
    assert encoded.hex() == expected["ce1Hex"], f"{vector['vectorId']}: ce1Hex differs"
    decoded = ce1.decode(bytes.fromhex(expected["ce1Hex"]), vector["recordType"], DECLARATIONS)
    assert canonical_record.write(decoded) == canonical
    assert canonical_record.normalize(canonical, vector["recordType"], DECLARATIONS) == canonical


def _roundtrip_family(vector: dict[str, Any], expected: dict[str, Any]) -> None:
    canonical = str(vector["canonical"]).encode("utf-8")
    value = canonical_record.read(canonical, vector["recordType"], DECLARATIONS)
    assert canonical_record.write(value) == canonical
    encoded = ce1.encode(value, vector["recordType"], DECLARATIONS)
    assert encoded.hex() == expected["ce1Hex"], f"{vector['vectorId']}: ce1Hex differs"
    decoded = ce1.decode(encoded, vector["recordType"], DECLARATIONS)
    assert canonical_record.write(decoded) == canonical
    assert ce1.encode(decoded, vector["recordType"], DECLARATIONS) == encoded
    assert canonical_record.normalize(canonical, vector["recordType"], DECLARATIONS) == canonical


def _decode_family(vector: dict[str, Any], expected: dict[str, Any]) -> None:
    data = bytes.fromhex(str(vector["ce1Hex"]))
    if "failureCode" in expected:
        with pytest.raises(ce1.Ce1Error) as info:
            ce1.decode(data, vector["recordType"], DECLARATIONS)
        assert info.value.code == expected["failureCode"], (
            f"{vector['vectorId']}: expected {expected['failureCode']}, got {info.value.code}"
        )
        return
    decoded = ce1.decode(data, vector["recordType"], DECLARATIONS)
    assert canonical_record.write(decoded) == str(expected["canonical"]).encode("utf-8")
    assert ce1.encode(decoded, vector["recordType"], DECLARATIONS).hex() == expected["reencodedHex"]


def _refuse_family(vector: dict[str, Any], expected: dict[str, Any]) -> None:
    if vector["stage"] == "normalize":
        _refuse_normalize(
            str(vector["vectorId"]),
            _input_bytes(vector),
            str(vector["recordType"]),
            str(expected["failureCode"]),
        )
        return
    with pytest.raises(ce1.Ce1Error) as info:
        ce1.decode(bytes.fromhex(str(vector["ce1Hex"])), vector["recordType"], DECLARATIONS)
    assert info.value.code == expected["failureCode"], (
        f"{vector['vectorId']}: expected {expected['failureCode']}, got {info.value.code}"
    )


@pytest.mark.parametrize("vector", VECTORS, ids=[str(vector["vectorId"]) for vector in VECTORS])
def test_canonical_encoding_vector(vector: dict[str, Any]) -> None:
    family = str(vector["family"])
    expected: dict[str, Any] = vector["expected"]
    if family == "normalize":
        _normalize_family(vector, expected)
    elif family == "roundtrip":
        _roundtrip_family(vector, expected)
    elif family == "decode":
        _decode_family(vector, expected)
    elif family == "refuse":
        _refuse_family(vector, expected)
    else:
        pytest.fail(f"{vector['vectorId']}: undeclared family {family!r}")


def test_corpus_counts_match_the_vectors() -> None:
    counts: dict[str, Any] = CORPUS["counts"]
    assert counts["total"] == len(VECTORS)
    by_family: dict[str, int] = {}
    by_category: dict[str, int] = {}
    for vector in VECTORS:
        family = str(vector["family"])
        category = str(vector["category"])
        by_family[family] = by_family.get(family, 0) + 1
        by_category[category] = by_category.get(category, 0) + 1
    assert counts["byFamily"] == by_family
    assert counts["byCategory"] == by_category
