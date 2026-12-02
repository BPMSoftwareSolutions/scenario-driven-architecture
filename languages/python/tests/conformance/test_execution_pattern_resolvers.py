"""The execution-pattern cases that are not yet vectors.

Every other rule of the execute-mode and codegen-mode resolvers is a vector of
conformance/suites/execution-pattern*.v1.json, held on every kernel through its
bridge. What stays here:

- a walker that becomes cancelled after the first iteration: a declared stub
  answers cancelled() from a table matched by its (empty) arguments, so it
  cannot answer false and then true until stub answers can be selected by call
  index;
- codegen emit-and-run: the emitted python must be evaluated to show it runs to
  the execute outcome.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any, cast

import pytest

from scenario_kernel.platform.execution_pattern_resolvers import (
    codegen_recurrence,
    codegen_selection,
    codegen_sequence,
    execute_recurrence,
    execute_selection,
    execute_sequence,
)

Behavior = Callable[[Any, Any], dict[str, Any]]


def _outcome(value: Any, variant: str | None = None, disposition: str = "completed", routes: list[str] | None = None) -> dict[str, Any]:
    result: dict[str, Any] = {"value": value, "disposition": disposition, "routes": list(routes or [])}
    if variant is not None:
        result["variant"] = variant
    return result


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


class _FakeContext(dict[str, Any]):
    def __init__(self, handlers: dict[str, Behavior], cancelled: Callable[[], bool] | None = None) -> None:
        super().__init__()
        self._handlers = handlers
        self.calls: list[dict[str, Any]] = []
        self["step"] = self._step
        self["stepMany"] = self._step_many
        if cancelled is not None:
            self["cancelled"] = cancelled

    def _step(self, cell_id: str, input_value: Any, options: dict[str, Any] | None = None) -> dict[str, Any]:
        self.calls.append({"cellId": cell_id, "input": input_value, "options": options})
        handler = self._handlers.get(cell_id)
        if handler is None:
            raise AssertionError(f"UNEXPECTED_STEP: '{cell_id}'")
        return handler(input_value, options)

    def _step_many(self, cell_ids: list[str], input_value: Any) -> list[dict[str, Any]]:
        return [self._step(cell_id, input_value) for cell_id in cell_ids]


@pytest.mark.parametrize("policy", ["immediate", "route-cancelled"])
def test_recurrence_cancelled_after_an_iteration_stops_at_the_iteration_boundary(policy: str) -> None:
    state = {"cancelled": False}

    def loop(value: Any, _: Any) -> dict[str, Any]:
        state["cancelled"] = True
        return _outcome({"count": 1}, "continue")

    context = _FakeContext({"cell:loop": loop}, cancelled=lambda: state["cancelled"])
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["continue"],
            "stopVariant": "stop",
            "maximumIterations": 3,
            "cancellationPolicy": policy,
        },
    )
    result = execute_recurrence.execute(instance, {"count": 0}, context)
    assert result == _outcome({"count": 1}, "CANCELLED", "cancelled")
    assert len(context.calls) == 1


def _codegen_ref(cell_id: str) -> str:
    return "operations[%r]" % (cell_id,)


def _compile_emitted(emitted: str) -> Callable[..., dict[str, Any]]:
    namespace: dict[str, Any] = {}
    exec(emitted, namespace)
    return cast(Callable[..., dict[str, Any]], namespace["run_pattern"])


def test_sequence_codegen_emits_a_chain_that_runs_to_the_execute_outcome() -> None:
    instance = _pattern("sequence", participantCellIds=["cell:first", "cell:second"])
    emitted = codegen_sequence.emit(instance, {"language": "python", "operationRef": _codegen_ref})
    executed = execute_sequence.execute(
        instance,
        1,
        _FakeContext(
            {
                "cell:first": lambda value, _: _outcome(value + 1, "NEXT", "completed", ["route:first"]),
                "cell:second": lambda value, _: _outcome(value * 2, "NEXT"),
            }
        ),
    )
    compiled = _compile_emitted(emitted)(
        1,
        {
            "cell:first": lambda value: _outcome(value + 1, "NEXT", "completed", ["route:first"]),
            "cell:second": lambda value: _outcome(value * 2, "NEXT"),
        },
    )
    assert compiled == executed == _outcome(4, "NEXT")


def test_selection_codegen_emits_a_switch_with_the_declared_default_and_matches_execute() -> None:
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route", "cell:admit", "cell:hold"],
        decisions=[
            {"field": "cell:admit", "values": ["ADMIT"]},
            {"field": "cell:hold", "values": ["HOLD"]},
        ],
        selection={"defaultDecisionId": "cell:hold"},
    )
    emitted = codegen_selection.emit(instance, {"language": "python", "operationRef": _codegen_ref})
    executed = execute_selection.execute(
        instance,
        {"request": "x"},
        _FakeContext(
            {
                "cell:route": lambda value, _: _outcome(value, "ADMIT"),
                "cell:admit": lambda value, _: _outcome({"admitted": True}, "SUCCESS"),
                "cell:hold": lambda value, _: _outcome({"held": True}, "SUCCESS"),
            }
        ),
    )
    compiled = _compile_emitted(emitted)(
        {"request": "x"},
        {
            "cell:route": lambda value: _outcome(value, "ADMIT"),
            "cell:admit": lambda value: _outcome({"admitted": True}, "SUCCESS"),
            "cell:hold": lambda value: _outcome({"held": True}, "SUCCESS"),
        },
    )
    assert compiled == executed == _outcome({"admitted": True}, "SUCCESS", "completed", ["cell:admit"])

    defaulted = _compile_emitted(emitted)(
        {"request": "x"},
        {
            "cell:route": lambda value: _outcome(value, "OTHER"),
            "cell:hold": lambda value: _outcome({"held": True}, "SUCCESS"),
        },
    )
    executed_default = execute_selection.execute(
        instance,
        {"request": "x"},
        _FakeContext(
            {
                "cell:route": lambda value, _: _outcome(value, "OTHER"),
                "cell:hold": lambda value, _: _outcome({"held": True}, "SUCCESS"),
            }
        ),
    )
    assert defaulted == executed_default == _outcome({"held": True}, "SUCCESS", "completed", ["cell:hold"])


def test_selection_codegen_routes_a_non_participant_decision_to_the_routed_outcome() -> None:
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route"],
        decisions=[{"field": "route:right", "values": ["RIGHT"], "default": True}],
    )
    emitted = codegen_selection.emit(instance, {"language": "python", "operationRef": _codegen_ref})
    compiled = _compile_emitted(emitted)({}, {"cell:route": lambda value: _outcome({}, "OTHER")})
    executed = execute_selection.execute(
        instance,
        {},
        _FakeContext({"cell:route": lambda value, _: _outcome({}, "OTHER")}),
    )
    assert compiled == executed == _outcome({}, "OTHER", "completed", ["route:right"])


def test_selection_codegen_raises_at_runtime_without_a_default() -> None:
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route"],
        decisions=[{"field": "cell:admit", "values": ["ADMIT"]}],
    )
    emitted = codegen_selection.emit(instance, {"language": "python", "operationRef": _codegen_ref})
    with pytest.raises(RuntimeError, match="SELECTION_BRANCH_UNMATCHED"):
        _compile_emitted(emitted)({}, {"cell:route": lambda value: _outcome({}, "OTHER")})


def test_recurrence_codegen_emits_a_bounded_loop_and_matches_execute() -> None:
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["continue"],
            "stopVariant": "stop",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    emitted = codegen_recurrence.emit(instance, {"language": "python", "operationRef": _codegen_ref})

    def loop(value: Any, _: Any) -> dict[str, Any]:
        return _outcome({"count": value["count"] + 1}, "continue" if value["count"] < 2 else "stop")

    executed = execute_recurrence.execute(instance, {"count": 0}, _FakeContext({"cell:loop": loop}))
    compiled = _compile_emitted(emitted)({"count": 0}, {"cell:loop": lambda value: loop(value, None)})
    assert compiled == executed == _outcome({"count": 3}, "stop")

    with pytest.raises(RuntimeError, match="RECURRENCE_BOUND_EXCEEDED"):
        _compile_emitted(emitted)(
            {"count": 0},
            {"cell:loop": lambda value: _outcome({"count": value["count"] + 1}, "continue")},
        )


def test_recurrence_codegen_honours_immediate_and_complete_current_cancellation() -> None:
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["continue"],
            "stopVariant": "stop",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    executed_state = {"cancelled": False}

    def executed_step(value: Any, _: Any) -> dict[str, Any]:
        executed_state["cancelled"] = True
        return _outcome({"count": 1}, "continue")

    executed = execute_recurrence.execute(
        instance,
        {"count": 0},
        _FakeContext({"cell:loop": executed_step}, cancelled=lambda: executed_state["cancelled"]),
    )
    compiled_state = {"cancelled": False}

    def compiled_step(value: Any) -> dict[str, Any]:
        compiled_state["cancelled"] = True
        return _outcome({"count": 1}, "continue")

    compiled = _compile_emitted(codegen_recurrence.emit(instance, {"language": "python", "operationRef": _codegen_ref}))(
        {"count": 0},
        {"cell:loop": compiled_step},
        lambda: compiled_state["cancelled"],
    )
    assert compiled == executed == _outcome({"count": 1}, "CANCELLED", "cancelled")

    current = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["continue"],
            "stopVariant": "stop",
            "maximumIterations": 3,
            "cancellationPolicy": "complete-current",
        },
    )
    executed_current = execute_recurrence.execute(
        current,
        {"count": 0},
        _FakeContext({"cell:loop": lambda value, _: _outcome({"count": 9}, "stop")}, cancelled=lambda: True),
    )
    compiled_current = _compile_emitted(codegen_recurrence.emit(current, {"language": "python", "operationRef": _codegen_ref}))(
        {"count": 0},
        {"cell:loop": lambda value: _outcome({"count": 9}, "stop")},
        lambda: True,
    )
    assert compiled_current == executed_current == _outcome({"count": 9}, "CANCELLED", "cancelled")
