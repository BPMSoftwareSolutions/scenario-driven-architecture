"""Drives the U2 shared kernel observation-filter corpus through the python
filter. The vector is the specification:
``conformance/corpus/kernel/observation-filter.v1.json``, authored by the U2
vector author. A per-input vector runs every input through a fresh filter; a
per-invocation vector runs every input through one filter instance in order, so
the invocationByteBudget state is exercised across events.
"""

from __future__ import annotations

import copy
import json
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap.observation import create_observation_filter

from .repository_paths import REPOSITORY_ROOT

CORPUS_PATH = REPOSITORY_ROOT / "conformance" / "corpus" / "kernel" / "observation-filter.v1.json"
CONFORMANCE_TYPE = "kernel-observation-filter-conformance.v1"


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
AUTHORITIES: dict[str, Any] = CORPUS["authorities"]
VECTORS: list[dict[str, Any]] = CORPUS["vectors"]


@pytest.mark.parametrize("vector", VECTORS, ids=[vector["vectorId"] for vector in VECTORS])
def test_observation_filter_vector(vector: dict[str, Any]) -> None:
    vector_id = str(vector["vectorId"])
    authority = AUTHORITIES[vector["authorityRef"]]
    inputs = vector["inputs"]
    expected = vector["expected"]
    assert isinstance(inputs, list) and isinstance(expected, list)
    assert len(inputs) == len(expected), f"{vector_id}: inputs and expected differ in length"
    originals = copy.deepcopy(inputs)
    lifetime = vector["filterLifetime"]
    if lifetime == "per-invocation":
        apply_filter = create_observation_filter(authority)
        results = [apply_filter(observation) for observation in inputs]
    elif lifetime == "per-input":
        results = [create_observation_filter(authority)(observation) for observation in inputs]
    else:
        pytest.fail(f"{vector_id}: undeclared filterLifetime {lifetime!r}")
    assert results == expected, f"{vector_id}: expected {expected!r}, got {results!r}"
    assert inputs == originals, f"{vector_id}: the filter must not mutate its input"
