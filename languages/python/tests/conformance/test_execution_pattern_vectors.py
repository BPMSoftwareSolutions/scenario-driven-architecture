"""Drives the shared execution-pattern parity corpus through the python
resolvers. The shared corpus lives at
conformance/execution-patterns/vectors.v1.json (binder workstream); an
in-memory corpus of the same shape keeps this runner verified until it lands.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Any

import pytest

from scenario_kernel.platform.execution_pattern_resolvers import execute_pattern

from .repository_paths import REPOSITORY_ROOT

SHARED_VECTOR_PATH = REPOSITORY_ROOT / "conformance" / "execution-patterns" / "vectors.v1.json"
CORPUS_TYPE = "execution-pattern-vectors.v1"
DISPOSITIONS = frozenset({"completed", "failed", "rejected", "cancelled"})


def _pattern(pattern_type: str, **fields: Any) -> dict[str, Any]:
    instance: dict[str, Any] = {
        "patternId": f"pattern:{pattern_type}",
        "patternType": pattern_type,
        "participantCellIds": [],
        "inputContractId": "input.v1",
        "outputContractId": "output.v1",
        "decisions": [],
        "invariants": [],
        "dataRefs": [],
    }
    instance.update(fields)
    return instance


IN_MEMORY_VECTORS: list[dict[str, Any]] = [
    {
        "vectorId": "sequence-threads-every-participant",
        "pattern": _pattern("sequence", participantCellIds=["cell:first", "cell:second"]),
        "input": 1,
        "stepsByCell": {
            "cell:first": [{"value": 2, "variant": "NEXT"}],
            "cell:second": [{"value": 4, "variant": "NEXT"}],
        },
        "expected": {"value": 4, "variant": "NEXT", "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "selection-dispatches-on-variant",
        "pattern": _pattern(
            "selection",
            participantCellIds=["cell:route", "cell:admit", "cell:hold"],
            decisions=[
                {"field": "cell:admit", "values": ["ADMIT"]},
                {"field": "cell:hold", "values": ["HOLD"]},
            ],
        ),
        "input": {"request": "x"},
        "stepsByCell": {
            "cell:route": [{"value": {"request": "x"}, "variant": "ADMIT"}],
            "cell:admit": [{"value": {"admitted": True}, "variant": "SUCCESS"}],
        },
        "expected": {
            "value": {"admitted": True},
            "variant": "SUCCESS",
            "disposition": "completed",
            "routes": ["cell:admit"],
        },
    },
    {
        "vectorId": "selection-uses-structured-default-decision",
        "pattern": _pattern(
            "selection",
            participantCellIds=["cell:route"],
            decisions=[
                {"field": "route:left", "values": ["LEFT"]},
                {"field": "route:right", "values": ["RIGHT"]},
            ],
            selection={"defaultDecisionId": "route:right"},
        ),
        "input": {},
        "stepsByCell": {"cell:route": [{"value": {}, "variant": "OTHER"}]},
        "expected": {"value": {}, "variant": "OTHER", "disposition": "completed", "routes": ["route:right"]},
    },
    {
        "vectorId": "selection-refuses-unmatched-decision",
        "pattern": _pattern(
            "selection",
            participantCellIds=["cell:route"],
            decisions=[{"field": "cell:admit", "values": ["ADMIT"]}],
        ),
        "input": {},
        "stepsByCell": {"cell:route": [{"value": {}, "variant": "OTHER"}]},
        "expected": {"refused": "SELECTION_BRANCH_UNMATCHED"},
    },
    {
        "vectorId": "selection-returns-non-completed-router",
        "pattern": _pattern("selection", participantCellIds=["cell:route"]),
        "input": {},
        "stepsByCell": {
            "cell:route": [{"value": {"code": "NO"}, "variant": "INPUT_REJECTED", "disposition": "rejected"}],
        },
        "expected": {"value": {"code": "NO"}, "variant": "INPUT_REJECTED", "disposition": "rejected", "routes": []},
    },
    {
        "vectorId": "broadcast-folds-values",
        "pattern": _pattern("broadcast", participantCellIds=["cell:a", "cell:b"]),
        "input": {"seed": 0},
        "stepsByCell": {"cell:a": [{"value": 1}], "cell:b": [{"value": 2}]},
        "expected": {"value": [1, 2], "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "join-all-required-buffers-slots",
        "pattern": _pattern(
            "join",
            participantCellIds=["cell:leg-b", "cell:leg-a"],
            join={"policy": "all-required", "requiredSlotIds": ["b", "a"], "joinCellId": "cell:join"},
        ),
        "input": "input",
        "stepsByCell": {
            "cell:leg-b": [{"value": 2}],
            "cell:leg-a": [{"value": 1}],
            "cell:join": [{"value": {"joined": True}}],
        },
        "expected": {"value": {"joined": True}, "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "join-excludes-the-declared-join-cell-from-its-legs",
        "pattern": _pattern(
            "join",
            participantCellIds=["cell:leg-a", "cell:join"],
            join={"policy": "all-required", "requiredSlotIds": ["a"], "joinCellId": "cell:join"},
        ),
        "input": "input",
        "stepsByCell": {"cell:leg-a": [{"value": 1}], "cell:join": [{"value": {"a": 1}}]},
        "expected": {"value": {"a": 1}, "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "join-first-admitted-follows-declared-order",
        "pattern": _pattern(
            "join",
            participantCellIds=["cell:first", "cell:second"],
            join={"policy": "first-admitted", "requiredSlotIds": ["first", "second"], "joinCellId": "cell:join"},
        ),
        "input": "input",
        "stepsByCell": {
            "cell:first": [{"value": "first"}],
            "cell:second": [{"value": "second"}],
            "cell:join": [{"value": {"first": "first"}}],
        },
        "expected": {"value": {"first": "first"}, "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "join-refuses-an-unsatisfied-required-slot",
        "pattern": _pattern(
            "join",
            participantCellIds=["cell:leg"],
            join={"policy": "all-required", "requiredSlotIds": ["a", "b"], "joinCellId": "cell:join"},
        ),
        "input": "input",
        "stepsByCell": {"cell:leg": [{"value": 1}]},
        "expected": {"refused": "JOIN_INPUT_UNSATISFIED"},
    },
    {
        "vectorId": "join-steps-the-join-cell-with-walker-buffered-slots",
        "pattern": _pattern(
            "join",
            participantCellIds=[],
            join={
                "policy": "all-required",
                "requiredSlotIds": ["a", "b"],
                "joinCellId": "cell:join",
                "slotValues": {"b": 2, "a": 1},
            },
        ),
        "input": {"a": 1, "b": 2},
        "stepsByCell": {"cell:join": [{"value": {"joined": True}}]},
        "expected": {"value": {"joined": True}, "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "recurrence-loops-until-the-stop-variant",
        "pattern": _pattern(
            "recurrence",
            participantCellIds=["cell:loop"],
            recurrence={
                "continuationVariants": ["CONTINUE"],
                "stopVariant": "STOP",
                "maximumIterations": 3,
                "cancellationPolicy": "immediate",
            },
        ),
        "input": {"count": 0},
        "stepsByCell": {
            "cell:loop": [
                {"value": {"count": 1}, "variant": "CONTINUE"},
                {"value": {"count": 2}, "variant": "STOP"},
            ],
        },
        "expected": {"value": {"count": 2}, "variant": "STOP", "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "recurrence-refuses-past-the-declared-bound",
        "pattern": _pattern(
            "recurrence",
            participantCellIds=["cell:loop"],
            recurrence={
                "continuationVariants": ["CONTINUE"],
                "stopVariant": "STOP",
                "maximumIterations": 3,
                "cancellationPolicy": "immediate",
            },
        ),
        "input": {"count": 0},
        "stepsByCell": {
            "cell:loop": [
                {"value": {"count": 1}, "variant": "CONTINUE"},
                {"value": {"count": 2}, "variant": "CONTINUE"},
                {"value": {"count": 3}, "variant": "CONTINUE"},
                {"value": {"count": 4}, "variant": "CONTINUE"},
            ],
        },
        "expected": {"refused": "RECURRENCE_BOUND_EXCEEDED"},
    },
    {
        "vectorId": "recurrence-cancellation-immediate-returns-the-carried-input",
        "pattern": _pattern(
            "recurrence",
            participantCellIds=["cell:loop"],
            recurrence={
                "continuationVariants": ["CONTINUE"],
                "stopVariant": "STOP",
                "maximumIterations": 3,
                "cancellationPolicy": "immediate",
            },
        ),
        "input": {"cancelled": True, "count": 0},
        "stepsByCell": {},
        "expected": {
            "value": {"cancelled": True, "count": 0},
            "variant": "CANCELLED",
            "disposition": "cancelled",
            "routes": [],
        },
    },
    {
        "vectorId": "recurrence-cancellation-complete-current-finishes-the-body",
        "pattern": _pattern(
            "recurrence",
            participantCellIds=["cell:loop"],
            recurrence={
                "continuationVariants": ["CONTINUE"],
                "stopVariant": "STOP",
                "maximumIterations": 3,
                "cancellationPolicy": "complete-current",
            },
        ),
        "input": {"cancelled": True, "count": 0},
        "stepsByCell": {"cell:loop": [{"value": {"count": 1}, "variant": "STOP"}]},
        "expected": {"value": {"count": 1}, "variant": "CANCELLED", "disposition": "cancelled", "routes": []},
    },
    {
        "vectorId": "return-propagates-the-exit-outcome",
        "pattern": _pattern("return", participantCellIds=["cell:exit"]),
        "input": "child",
        "stepsByCell": {"cell:exit": [{"value": {"done": True}, "variant": "STOP"}]},
        "expected": {"value": {"done": True}, "variant": "STOP", "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "failure-disposes-the-source-as-failed",
        "pattern": _pattern("failure", participantCellIds=["cell:source"]),
        "input": "input",
        "stepsByCell": {
            "cell:source": [{"value": {"code": "CELL_EXECUTION_FAILED"}, "variant": "FAILURE", "disposition": "rejected"}],
        },
        "expected": {"value": {"code": "CELL_EXECUTION_FAILED"}, "variant": "FAILURE", "disposition": "failed", "routes": []},
    },
    {
        "vectorId": "cancellation-disposes-the-source-as-cancelled",
        "pattern": _pattern("cancellation", participantCellIds=["cell:source"]),
        "input": "input",
        "stepsByCell": {"cell:source": [{"value": {"work": "stopped"}, "variant": "STOP"}]},
        "expected": {"value": {"work": "stopped"}, "variant": "CANCELLED", "disposition": "cancelled", "routes": []},
    },
    {
        "vectorId": "decomposition-steps-the-exit-cells-and-propagates-the-return-outcome",
        "pattern": _pattern(
            "decomposition",
            participantCellIds=["cell:exit"],
            decomposition={
                "entryCellIds": ["cell:enter"],
                "exitCellIds": ["cell:exit"],
                "returnBindingAuthorityId": "binding:return:parent",
            },
        ),
        "input": "child",
        "stepsByCell": {"cell:exit": [{"value": {"done": True}, "variant": "STOP"}]},
        "expected": {"value": {"done": True}, "variant": "STOP", "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "decomposition-propagates-an-already-resolved-outcome",
        "pattern": _pattern(
            "decomposition",
            participantCellIds=["cell:exit"],
            decomposition={
                "entryCellIds": ["cell:enter"],
                "exitCellIds": ["cell:exit"],
                "returnBindingAuthorityId": "binding:return:parent",
            },
        ),
        "input": {"value": {"done": True}, "variant": "STOP", "disposition": "completed", "routes": ["route:exit"]},
        "stepsByCell": {},
        "expected": {
            "value": {"done": True},
            "variant": "STOP",
            "disposition": "completed",
            "routes": ["route:exit"],
        },
    },
    {
        "vectorId": "decomposition-refuses-a-missing-binding",
        "pattern": _pattern("decomposition"),
        "input": "child",
        "stepsByCell": {},
        "expected": {"refused": "DECOMPOSITION_BINDING_MISSING"},
    },
    {
        "vectorId": "for-each-folds-the-declared-collection",
        "pattern": _pattern(
            "for-each",
            participantCellIds=["cell:body"],
            forEach={
                "collectionValuePath": "/cases",
                "elementContractId": "case.v1",
                "maximumIterations": 4,
                "bodyCellId": "cell:body",
            },
        ),
        "input": {"cases": [1, 2]},
        "stepsByCell": {"cell:body": [{"value": 2}, {"value": 4}]},
        "expected": {"value": [2, 4], "variant": "SUCCESS", "disposition": "completed", "routes": []},
    },
    {
        "vectorId": "for-each-refuses-a-non-array-collection",
        "pattern": _pattern(
            "for-each",
            participantCellIds=["cell:body"],
            forEach={
                "collectionValuePath": "/cases",
                "elementContractId": "case.v1",
                "maximumIterations": 4,
                "bodyCellId": "cell:body",
            },
        ),
        "input": {"cases": "not-an-array"},
        "stepsByCell": {},
        "expected": {
            "value": {"code": "FOR_EACH_COLLECTION_REJECTED", "path": "/cases"},
            "variant": "FAILURE",
            "disposition": "failed",
            "routes": [],
        },
    },
    {
        "vectorId": "for-each-refuses-a-collection-over-the-declared-bound",
        "pattern": _pattern(
            "for-each",
            participantCellIds=["cell:body"],
            forEach={
                "collectionValuePath": "/cases",
                "elementContractId": "case.v1",
                "maximumIterations": 2,
                "bodyCellId": "cell:body",
            },
        ),
        "input": {"cases": [1, 2, 3]},
        "stepsByCell": {},
        "expected": {"refused": "FOR_EACH_BOUND_EXCEEDED"},
    },
    {
        "vectorId": "undeclared-pattern-type-is-refused",
        "pattern": _pattern("teleport"),
        "input": None,
        "stepsByCell": {},
        "expected": {"refused": "UNDECLARED_EXECUTION_PATTERN"},
    },
]


def _load_shared_vectors() -> list[dict[str, Any]]:
    if not SHARED_VECTOR_PATH.is_file():
        return []
    payload: Any = json.loads(SHARED_VECTOR_PATH.read_text(encoding="utf-8"))
    assert isinstance(payload, Mapping), f"{SHARED_VECTOR_PATH.name} must contain a JSON object"
    assert payload.get("corpusType") == CORPUS_TYPE, f"{SHARED_VECTOR_PATH.name} must declare {CORPUS_TYPE}"
    vectors = payload.get("vectors")
    assert isinstance(vectors, Sequence) and not isinstance(vectors, (str, bytes)), "vectors must be an array"
    return [dict(vector) for vector in vectors]


SHARED_VECTORS = _load_shared_vectors()


class _CorpusContext(dict[str, Any]):
    def __init__(self, steps_by_cell: Mapping[str, Sequence[Mapping[str, Any]]], cancelled: bool = False) -> None:
        super().__init__()
        self._queues = {str(cell_id): [dict(step) for step in steps] for cell_id, steps in steps_by_cell.items()}
        self.calls: list[dict[str, Any]] = []
        self["step"] = self._step
        self["stepMany"] = self._step_many
        self["cancelled"] = lambda: cancelled

    def _step(self, cell_id: str, input_value: Any, options: Mapping[str, Any] | None = None) -> dict[str, Any]:
        self.calls.append({"cellId": cell_id, "input": input_value, "options": options})
        queue = self._queues.get(str(cell_id))
        assert queue, f"UNSCRIPTED_STEP: '{cell_id}'"
        scripted = queue.pop(0)
        disposition = str(scripted.get("disposition") or "completed")
        assert disposition in DISPOSITIONS, f"UNDECLARED_DISPOSITION: '{disposition}'"
        outcome: dict[str, Any] = {"value": scripted.get("value"), "disposition": disposition, "routes": []}
        if "variant" in scripted:
            outcome["variant"] = scripted["variant"]
        return outcome

    def _step_many(self, cell_ids: Sequence[str], input_value: Any) -> list[dict[str, Any]]:
        return [self._step(str(cell_id), input_value) for cell_id in cell_ids]


def _assert_vector(vector: Mapping[str, Any]) -> None:
    vector_id = str(vector.get("vectorId"))
    expected_value = vector.get("expected") or {}
    assert isinstance(expected_value, Mapping), f"{vector_id}: expected must be an object"
    expected: Mapping[str, Any] = expected_value
    input_value = vector.get("input")
    cancelled = bool(input_value.get("cancelled")) if isinstance(input_value, Mapping) else False
    context = _CorpusContext(vector.get("stepsByCell") or {}, cancelled=cancelled)
    try:
        result = execute_pattern(vector["pattern"], input_value, context)
    except RuntimeError as error:
        refused = expected.get("refused")
        assert refused is not None, f"{vector_id}: unexpected refusal {error}"
        assert str(refused) in str(error), f"{vector_id}: expected refusal {refused}, got {error}"
        return
    assert "refused" not in expected, f"{vector_id}: expected refusal {expected['refused']}"
    for field in ("value", "variant", "disposition", "routes"):
        if field in expected:
            assert result.get(field) == expected[field], (
                f"{vector_id}: expected {field} {expected[field]!r}, got {result.get(field)!r}"
            )


VECTOR_ORIGINS = [(vector, "shared") for vector in SHARED_VECTORS] + [
    (vector, "in-memory") for vector in IN_MEMORY_VECTORS
]


@pytest.mark.parametrize(
    "vector",
    [vector for vector, _origin in VECTOR_ORIGINS],
    ids=[f"{origin}:{vector.get('vectorId')}" for vector, origin in VECTOR_ORIGINS],
)
def test_execution_pattern_vector(vector: dict[str, Any]) -> None:
    _assert_vector(vector)


def test_shared_execution_pattern_corpus_is_consumed() -> None:
    if not SHARED_VECTORS:
        pytest.skip(f"{SHARED_VECTOR_PATH.relative_to(REPOSITORY_ROOT)} awaits the binder workstream")
