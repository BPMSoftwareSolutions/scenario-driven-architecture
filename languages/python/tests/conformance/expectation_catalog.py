"""Loads every conformance/expectations/execution/*.json once, keyed by
expectation_id — the "then" half a fixture's expectation_id resolves
through, kept independent of the fixture's own file.
"""

from __future__ import annotations

from functools import lru_cache

from .fixture import ExecutionVectorExpectation, load_expectation
from .repository_paths import EXPECTATIONS_EXECUTION_DIRECTORY


@lru_cache(maxsize=1)
def _load_catalog() -> dict[str, ExecutionVectorExpectation]:
    catalog: dict[str, ExecutionVectorExpectation] = {}
    for path in sorted(EXPECTATIONS_EXECUTION_DIRECTORY.glob("*.json")):
        expectation = load_expectation(path)
        catalog[expectation.expectation_id] = expectation
    return catalog


def resolve_expectation(expectation_id: str) -> ExecutionVectorExpectation:
    catalog = _load_catalog()
    if expectation_id not in catalog:
        raise LookupError(
            f"No expectation found for expectationId '{expectation_id}' under {EXPECTATIONS_EXECUTION_DIRECTORY}."
        )
    return catalog[expectation_id]
