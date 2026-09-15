from __future__ import annotations

from collections.abc import Callable
from typing import Any, cast

import pytest

from scenario_kernel.platform.execution_pattern_resolvers import (
    EXECUTION_PATTERN_RESOLVERS,
    codegen_execution_pattern_resolvers,
    codegen_recurrence,
    codegen_selection,
    codegen_sequence,
    execute_broadcast,
    execute_cancellation,
    execute_decomposition,
    execute_failure,
    execute_for_each,
    execute_join,
    execute_pattern,
    execute_recurrence,
    execute_return,
    execute_selection,
    execute_sequence,
    execution_pattern_resolvers,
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


def test_registers_one_execute_mode_resolver_per_pattern_type() -> None:
    assert [resolver.pattern_type for resolver in execution_pattern_resolvers] == [
        "sequence",
        "selection",
        "broadcast",
        "join",
        "recurrence",
        "return",
        "failure",
        "cancellation",
        "decomposition",
        "for-each",
    ]
    for resolver in execution_pattern_resolvers:
        assert resolver.mode == "execute"
        assert callable(resolver.execute)
    assert set(EXECUTION_PATTERN_RESOLVERS) == {resolver.pattern_type for resolver in execution_pattern_resolvers}


def test_sequence_threads_input_through_every_participant_and_returns_the_last_outcome() -> None:
    context = _FakeContext(
        {
            "cell:first": lambda value, _: _outcome(value + 1, "NEXT", "completed", ["route:first"]),
            "cell:second": lambda value, _: _outcome(value * 2, "NEXT"),
        }
    )
    instance = _pattern("sequence", participantCellIds=["cell:first", "cell:second"])
    result = execute_sequence.execute(instance, 1, context)
    assert result == _outcome(4, "NEXT")
    assert [call["cellId"] for call in context.calls] == ["cell:first", "cell:second"]
    assert [call["input"] for call in context.calls] == [1, 2]


@pytest.mark.parametrize("disposition", ["failed", "rejected", "cancelled"])
def test_sequence_stops_at_a_non_completed_outcome(disposition: str) -> None:
    context = _FakeContext(
        {
            "cell:first": lambda value, _: _outcome(value, "NEXT"),
            "cell:stop": lambda value, _: _outcome({"code": "STOPPED"}, "FAILURE", disposition),
            "cell:unreached": lambda value, _: _outcome("unreached"),
        }
    )
    instance = _pattern("sequence", participantCellIds=["cell:first", "cell:stop", "cell:unreached"])
    result = execute_sequence.execute(instance, "seed", context)
    assert result == _outcome({"code": "STOPPED"}, "FAILURE", disposition)
    assert [call["cellId"] for call in context.calls] == ["cell:first", "cell:stop"]


def test_selection_dispatches_on_the_routed_variant_and_carries_the_route_id() -> None:
    context = _FakeContext(
        {
            "cell:route": lambda value, _: _outcome({"request": "x"}, "ADMIT"),
            "cell:admit": lambda value, _: _outcome({"admitted": True}, "SUCCESS"),
        }
    )
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route", "cell:admit", "cell:hold"],
        decisions=[
            {"field": "cell:admit", "values": ["ADMIT"]},
            {"field": "cell:hold", "values": ["HOLD"], "default": True},
        ],
    )
    result = execute_selection.execute(instance, {"request": "x"}, context)
    assert result == _outcome({"admitted": True}, "SUCCESS", "completed", ["cell:admit"])
    assert [call["cellId"] for call in context.calls] == ["cell:route", "cell:admit"]
    assert context.calls[1]["input"] == {"request": "x"}


def test_selection_uses_the_declared_default_when_no_variant_matches() -> None:
    context = _FakeContext(
        {
            "cell:route": lambda value, _: _outcome({"request": "x"}, "OTHER"),
            "cell:hold": lambda value, _: _outcome({"held": True}, "SUCCESS"),
        }
    )
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route", "cell:admit", "cell:hold"],
        decisions=[
            {"field": "cell:admit", "values": ["ADMIT"]},
            {"field": "cell:hold", "values": ["HOLD"], "default": True},
        ],
    )
    result = execute_selection.execute(instance, {"request": "x"}, context)
    assert result == _outcome({"held": True}, "SUCCESS", "completed", ["cell:hold"])
    assert [call["cellId"] for call in context.calls] == ["cell:route", "cell:hold"]


def test_selection_uses_the_declared_default_decision_id() -> None:
    context = _FakeContext({"cell:route": lambda value, _: _outcome({}, "OTHER")})
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route"],
        decisions=[
            {"field": "route:left", "values": ["LEFT"]},
            {"field": "route:right", "values": ["RIGHT"]},
        ],
        selection={"defaultDecisionId": "route:right"},
    )
    result = execute_selection.execute(instance, {}, context)
    assert result == _outcome({}, "OTHER", "completed", ["route:right"])
    assert len(context.calls) == 1


def test_selection_refuses_an_unmatched_decision_without_a_declared_default() -> None:
    context = _FakeContext({"cell:route": lambda value, _: _outcome({}, "OTHER")})
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route"],
        decisions=[{"field": "cell:admit", "values": ["ADMIT"]}],
    )
    with pytest.raises(RuntimeError, match="SELECTION_BRANCH_UNMATCHED"):
        execute_selection.execute(instance, {}, context)


def test_selection_returns_a_non_completed_selector_outcome_without_dispatching() -> None:
    rejected = _outcome({"code": "NO"}, "INPUT_REJECTED", "rejected")
    context = _FakeContext({"cell:route": lambda value, _: rejected})
    instance = _pattern(
        "selection",
        participantCellIds=["cell:route", "cell:admit"],
        decisions=[{"field": "cell:admit", "values": ["ADMIT"]}],
    )
    result = execute_selection.execute(instance, {}, context)
    assert result is rejected
    assert len(context.calls) == 1


def test_broadcast_steps_every_participant_with_the_same_input_and_folds_the_values() -> None:
    context = _FakeContext(
        {
            "cell:a": lambda value, _: _outcome({**value, "a": 1}, "SUCCESS", "completed", ["route:a"]),
            "cell:b": lambda value, _: _outcome({**value, "b": 2}, "SUCCESS", "completed", ["route:b"]),
        }
    )
    instance = _pattern("broadcast", participantCellIds=["cell:a", "cell:b"])
    result = execute_broadcast.execute(instance, {"seed": 0}, context)
    assert result == _outcome(
        [{"seed": 0, "a": 1}, {"seed": 0, "b": 2}],
        None,
        "completed",
        ["route:a", "route:b"],
    )
    assert [call["input"] for call in context.calls] == [{"seed": 0}, {"seed": 0}]


def test_join_buffers_required_slots_and_steps_the_join_cell_with_the_sorted_buffer() -> None:
    context = _FakeContext(
        {
            "cell:leg-b": lambda value, _: _outcome(2),
            "cell:leg-a": lambda value, _: _outcome(1),
            "cell:join": lambda value, _: _outcome({"joined": value}),
        }
    )
    instance = _pattern(
        "join",
        participantCellIds=["cell:leg-b", "cell:leg-a"],
        join={"policy": "all-required", "requiredSlotIds": ["b", "a"], "joinCellId": "cell:join"},
    )
    result = execute_join.execute(instance, "input", context)
    assert [call["cellId"] for call in context.calls] == ["cell:leg-b", "cell:leg-a", "cell:join"]
    assert context.calls[2]["input"] == {"a": 1, "b": 2}
    assert result == _outcome({"joined": {"a": 1, "b": 2}})


def test_join_steps_the_join_cell_with_walker_buffered_slot_values() -> None:
    context = _FakeContext({"cell:join": lambda value, _: _outcome({"joined": value})})
    instance = _pattern(
        "join",
        participantCellIds=[],
        join={
            "policy": "all-required",
            "requiredSlotIds": ["a", "b"],
            "joinCellId": "cell:join",
            "slotValues": {"b": 2, "a": 1},
        },
    )
    result = execute_join.execute(instance, {"a": 1, "b": 2}, context)
    assert [call["cellId"] for call in context.calls] == ["cell:join"]
    assert context.calls[0]["input"] == {"a": 1, "b": 2}
    assert result == _outcome({"joined": {"a": 1, "b": 2}})


def test_join_refuses_when_the_instance_declares_no_join() -> None:
    context = _FakeContext({"cell:leg": lambda value, _: _outcome(7)})
    instance = _pattern("join", participantCellIds=["cell:leg"])
    with pytest.raises(RuntimeError, match="JOIN_INPUT_UNSATISFIED"):
        execute_join.execute(instance, "input", context)
    assert context.calls == []


def test_join_refuses_when_the_declared_join_carries_no_join_cell() -> None:
    context = _FakeContext({"cell:leg": lambda value, _: _outcome(7)})
    instance = _pattern(
        "join",
        participantCellIds=["cell:leg"],
        join={"policy": "all-required", "requiredSlotIds": ["value"]},
    )
    with pytest.raises(RuntimeError, match="JOIN_INPUT_UNSATISFIED"):
        execute_join.execute(instance, "input", context)
    assert context.calls == []


def test_join_excludes_the_declared_join_cell_from_its_legs() -> None:
    context = _FakeContext(
        {
            "cell:leg": lambda value, _: _outcome(7),
            "cell:join": lambda value, _: _outcome(value),
        }
    )
    instance = _pattern(
        "join",
        participantCellIds=["cell:leg", "cell:join"],
        join={"policy": "all-required", "requiredSlotIds": ["value"], "joinCellId": "cell:join"},
    )
    result = execute_join.execute(instance, "input", context)
    assert result == _outcome({"value": 7})
    assert [call["cellId"] for call in context.calls] == ["cell:leg", "cell:join"]


def test_join_first_admitted_admits_the_first_completed_leg_and_ignores_later_legs() -> None:
    context = _FakeContext(
        {
            "cell:first": lambda value, _: _outcome("first"),
            "cell:second": lambda value, _: _outcome("second"),
            "cell:join": lambda value, _: _outcome(value),
        }
    )
    instance = _pattern(
        "join",
        participantCellIds=["cell:first", "cell:second"],
        join={"policy": "first-admitted", "requiredSlotIds": ["first", "second"], "joinCellId": "cell:join"},
    )
    result = execute_join.execute(instance, "input", context)
    assert result == _outcome({"first": "first"})
    assert [call["cellId"] for call in context.calls] == ["cell:first", "cell:join"]


def test_join_first_admitted_returns_a_non_completed_first_arrival() -> None:
    rejected = _outcome({}, "INPUT_REJECTED", "rejected")
    context = _FakeContext(
        {
            "cell:first": lambda value, _: rejected,
            "cell:second": lambda value, _: _outcome("second"),
            "cell:join": lambda value, _: _outcome(value),
        }
    )
    instance = _pattern(
        "join",
        participantCellIds=["cell:first", "cell:second"],
        join={"policy": "first-admitted", "requiredSlotIds": ["first", "second"], "joinCellId": "cell:join"},
    )
    result = execute_join.execute(instance, "input", context)
    assert result is rejected
    assert [call["cellId"] for call in context.calls] == ["cell:first"]


def test_join_refuses_a_required_slot_that_no_leg_delivers() -> None:
    context = _FakeContext(
        {
            "cell:leg": lambda value, _: _outcome(1),
            "cell:join": lambda value, _: _outcome("unreached"),
        }
    )
    instance = _pattern(
        "join",
        participantCellIds=["cell:leg"],
        join={"policy": "all-required", "requiredSlotIds": ["a", "b"], "joinCellId": "cell:join"},
    )
    with pytest.raises(RuntimeError, match="JOIN_INPUT_UNSATISFIED"):
        execute_join.execute(instance, "input", context)
    assert [call["cellId"] for call in context.calls] == ["cell:leg"]


def test_join_returns_a_non_completed_leg_outcome() -> None:
    rejected = _outcome({}, "INPUT_REJECTED", "rejected")
    context = _FakeContext(
        {
            "cell:leg": lambda value, _: rejected,
            "cell:join": lambda value, _: _outcome("unreached"),
        }
    )
    instance = _pattern(
        "join",
        participantCellIds=["cell:leg"],
        join={"policy": "all-required", "requiredSlotIds": ["a"], "joinCellId": "cell:join"},
    )
    result = execute_join.execute(instance, "input", context)
    assert result is rejected
    assert [call["cellId"] for call in context.calls] == ["cell:leg"]


def test_recurrence_loops_on_the_continuation_variant_until_the_stop_variant() -> None:
    def loop(value: Any, _: Any) -> dict[str, Any]:
        count = value["count"]
        return _outcome({"count": count + 1}, "CONTINUE" if count < 2 else "STOP")

    context = _FakeContext({"cell:loop": loop})
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    result = execute_recurrence.execute(instance, {"count": 0}, context)
    assert result == _outcome({"count": 3}, "STOP")
    assert [call["input"]["count"] for call in context.calls] == [0, 1, 2]


def test_recurrence_continues_on_every_declared_continuation_variant() -> None:
    variants = ["RETRY", "REGENERATE", "STOP"]

    def loop(value: Any, _: Any) -> dict[str, Any]:
        index = value["step"]
        return _outcome({"step": index + 1}, variants[index])

    context = _FakeContext({"cell:loop": loop})
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["RETRY", "REGENERATE"],
            "stopVariant": "STOP",
            "maximumIterations": 5,
            "cancellationPolicy": "immediate",
        },
    )
    result = execute_recurrence.execute(instance, {"step": 0}, context)
    assert result == _outcome({"step": 3}, "STOP")
    assert len(context.calls) == 3


def test_recurrence_throws_recurrence_bound_exceeded_past_the_declared_maximum() -> None:
    context = _FakeContext({"cell:loop": lambda value, _: _outcome({"count": value["count"] + 1}, "CONTINUE")})
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    with pytest.raises(RuntimeError, match="RECURRENCE_BOUND_EXCEEDED"):
        execute_recurrence.execute(instance, {"count": 0}, context)
    assert len(context.calls) == 4


def test_recurrence_immediate_cancellation_returns_the_carried_value_without_a_further_step() -> None:
    state = {"cancelled": False}

    def loop(value: Any, _: Any) -> dict[str, Any]:
        state["cancelled"] = True
        return _outcome({"count": 1}, "CONTINUE")

    context = _FakeContext({"cell:loop": loop}, cancelled=lambda: state["cancelled"])
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    result = execute_recurrence.execute(instance, {"count": 0}, context)
    assert result == _outcome({"count": 1}, "CANCELLED", "cancelled")
    assert len(context.calls) == 1


def test_recurrence_route_cancelled_cancellation_stops_at_the_iteration_boundary() -> None:
    state = {"cancelled": False}

    def loop(value: Any, _: Any) -> dict[str, Any]:
        state["cancelled"] = True
        return _outcome({"count": 1}, "CONTINUE")

    context = _FakeContext({"cell:loop": loop}, cancelled=lambda: state["cancelled"])
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "route-cancelled",
        },
    )
    result = execute_recurrence.execute(instance, {"count": 0}, context)
    assert result == _outcome({"count": 1}, "CANCELLED", "cancelled")
    assert len(context.calls) == 1


def test_recurrence_complete_current_finishes_the_current_iteration_before_cancelling() -> None:
    context = _FakeContext({"cell:loop": lambda value, _: _outcome({"count": 9}, "STOP")}, cancelled=lambda: True)
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "complete-current",
        },
    )
    result = execute_recurrence.execute(instance, {"count": 0}, context)
    assert result == _outcome({"count": 9}, "CANCELLED", "cancelled")
    assert len(context.calls) == 1


def test_return_propagates_a_stepped_outcome_to_the_parent_scope() -> None:
    context = _FakeContext({"cell:exit": lambda value, _: _outcome({"done": True}, "STOP", "completed", ["route:exit"])})
    instance = _pattern("return", participantCellIds=["cell:exit"])
    result = execute_return.execute(instance, "child", context)
    assert result == _outcome({"done": True}, "STOP", "completed", ["route:exit"])
    assert len(context.calls) == 1


def test_return_propagates_an_already_resolved_outcome_without_stepping() -> None:
    context = _FakeContext({})
    instance = _pattern("return", participantCellIds=["cell:exit"])
    source = _outcome({"done": True}, "STOP", "completed", ["route:exit"])
    result = execute_return.execute(instance, source, context)
    assert result == _outcome({"done": True}, "STOP", "completed", ["route:exit"])
    assert len(context.calls) == 0


def test_failure_disposes_the_source_outcome_as_failed_with_its_value_and_variant() -> None:
    context = _FakeContext(
        {"cell:source": lambda value, _: _outcome({"code": "CELL_EXECUTION_FAILED"}, "FAILURE", "rejected", ["route:failure"])}
    )
    instance = _pattern("failure", participantCellIds=["cell:source"])
    result = execute_failure.execute(instance, "input", context)
    assert result == _outcome({"code": "CELL_EXECUTION_FAILED"}, "FAILURE", "failed", ["route:failure"])


def test_cancellation_produces_a_cancelled_outcome_carrying_the_source_value() -> None:
    context = _FakeContext(
        {"cell:source": lambda value, _: _outcome({"work": "stopped"}, "STOP", "completed", ["route:cancel"])}
    )
    instance = _pattern("cancellation", participantCellIds=["cell:source"])
    result = execute_cancellation.execute(instance, "input", context)
    assert result == _outcome({"work": "stopped"}, "CANCELLED", "cancelled", ["route:cancel"])


def test_decomposition_steps_the_exit_cells_and_propagates_the_return_outcome() -> None:
    context = _FakeContext(
        {"cell:exit": lambda value, _: _outcome({"done": True}, "STOP", "completed", ["route:exit"])}
    )
    instance = _pattern(
        "decomposition",
        participantCellIds=["cell:exit"],
        decomposition={
            "entryCellIds": ["cell:enter"],
            "exitCellIds": ["cell:exit"],
            "returnBindingAuthorityId": "binding:return:parent",
        },
    )
    result = execute_decomposition.execute(instance, "child", context)
    assert result == _outcome({"done": True}, "STOP", "completed", ["route:exit"])
    assert [call["cellId"] for call in context.calls] == ["cell:exit"]


def test_decomposition_propagates_an_already_resolved_outcome_without_stepping() -> None:
    context = _FakeContext({})
    instance = _pattern(
        "decomposition",
        participantCellIds=["cell:exit"],
        decomposition={
            "entryCellIds": ["cell:enter"],
            "exitCellIds": ["cell:exit"],
            "returnBindingAuthorityId": "binding:return:parent",
        },
    )
    source = _outcome({"done": True}, "STOP", "completed", ["route:exit"])
    result = execute_decomposition.execute(instance, source, context)
    assert result == _outcome({"done": True}, "STOP", "completed", ["route:exit"])
    assert context.calls == []


def test_decomposition_returns_a_non_completed_exit_outcome() -> None:
    rejected = _outcome({"code": "NO"}, "INPUT_REJECTED", "rejected")
    context = _FakeContext({"cell:exit": lambda value, _: rejected})
    instance = _pattern(
        "decomposition",
        participantCellIds=["cell:exit"],
        decomposition={
            "entryCellIds": ["cell:enter"],
            "exitCellIds": ["cell:exit"],
            "returnBindingAuthorityId": "binding:return:parent",
        },
    )
    result = execute_decomposition.execute(instance, "child", context)
    assert result == rejected
    assert [call["cellId"] for call in context.calls] == ["cell:exit"]


def test_decomposition_refuses_a_missing_binding() -> None:
    context = _FakeContext({})
    with pytest.raises(RuntimeError, match="DECOMPOSITION_BINDING_MISSING"):
        execute_decomposition.execute(_pattern("decomposition"), "child", context)
    assert context.calls == []


def test_recurrence_refuses_a_missing_recurrence_declaration() -> None:
    context = _FakeContext({})
    with pytest.raises(RuntimeError, match="RECURRENCE_BOUND_EXCEEDED"):
        execute_recurrence.execute(_pattern("recurrence", participantCellIds=["cell:loop"]), "input", context)
    assert context.calls == []


def test_for_each_refuses_a_missing_for_each_declaration() -> None:
    context = _FakeContext({})
    with pytest.raises(RuntimeError, match="FOR_EACH_BOUND_EXCEEDED"):
        execute_for_each.execute(_pattern("for-each", participantCellIds=["cell:body"]), "input", context)
    assert context.calls == []


def test_for_each_folds_a_declared_collection_with_its_fold_index_per_element() -> None:
    context = _FakeContext(
        {"cell:body": lambda element, options: _outcome({"doubled": element["value"] * 2, "step": options["iterationId"]})}
    )
    instance = _pattern(
        "for-each",
        participantCellIds=["cell:body"],
        forEach={
            "collectionValuePath": "/nested/cases",
            "elementContractId": "case.v1",
            "maximumIterations": 4,
            "bodyCellId": "cell:body",
        },
    )
    result = execute_for_each.execute(instance, {"nested": {"cases": [{"value": 1}, {"value": 2}]}}, context)
    assert result == _outcome(
        [{"doubled": 2, "step": "fold:0"}, {"doubled": 4, "step": "fold:1"}],
        "SUCCESS",
    )
    assert [call["input"] for call in context.calls] == [{"value": 1}, {"value": 2}]
    assert [call["options"] for call in context.calls] == [{"iterationId": "fold:0"}, {"iterationId": "fold:1"}]


def test_for_each_uses_the_structured_collection_path_over_declared_data_refs() -> None:
    context = _FakeContext({"cell:body": lambda element, _: _outcome(element * 2)})
    instance = _pattern(
        "for-each",
        participantCellIds=["cell:body"],
        dataRefs=["/other"],
        forEach={
            "collectionValuePath": "/cases",
            "elementContractId": "case.v1",
            "maximumIterations": 2,
            "bodyCellId": "cell:body",
        },
    )
    result = execute_for_each.execute(instance, {"cases": [1, 2], "other": [9]}, context)
    assert result == _outcome([2, 4], "SUCCESS")


def test_for_each_reads_escaped_json_pointer_segments_like_the_scheduler() -> None:
    context = _FakeContext({"cell:body": lambda element, _: _outcome(element * 10)})
    instance = _pattern(
        "for-each",
        participantCellIds=["cell:body"],
        forEach={
            "collectionValuePath": "/a~1b/cases",
            "elementContractId": "case.v1",
            "maximumIterations": 2,
            "bodyCellId": "cell:body",
        },
    )
    result = execute_for_each.execute(instance, {"a/b": {"cases": [1, 2]}}, context)
    assert result == _outcome([10, 20], "SUCCESS")


def test_for_each_refuses_a_collection_that_is_not_an_array() -> None:
    context = _FakeContext({"cell:body": lambda element, _: _outcome("unreached")})
    instance = _pattern(
        "for-each",
        participantCellIds=["cell:body"],
        forEach={
            "collectionValuePath": "/cases",
            "elementContractId": "case.v1",
            "maximumIterations": 4,
            "bodyCellId": "cell:body",
        },
    )
    result = execute_for_each.execute(instance, {"cases": "not-an-array"}, context)
    assert result == _outcome({"code": "FOR_EACH_COLLECTION_REJECTED", "path": "/cases"}, "FAILURE", "failed")
    assert len(context.calls) == 0


def test_for_each_throws_for_each_bound_exceeded_when_the_collection_exceeds_the_declared_bound() -> None:
    context = _FakeContext({"cell:body": lambda element, _: _outcome("unreached")})
    instance = _pattern(
        "for-each",
        participantCellIds=["cell:body"],
        forEach={
            "collectionValuePath": "/cases",
            "elementContractId": "case.v1",
            "maximumIterations": 2,
            "bodyCellId": "cell:body",
        },
    )
    with pytest.raises(RuntimeError, match="FOR_EACH_BOUND_EXCEEDED"):
        execute_for_each.execute(instance, {"cases": [1, 2, 3]}, context)
    assert len(context.calls) == 0


def test_execute_pattern_dispatches_and_refuses_undeclared_pattern_types() -> None:
    context = _FakeContext({"cell:a": lambda value, _: _outcome(value)})
    result = execute_pattern(_pattern("sequence", participantCellIds=["cell:a"]), 2, context)
    assert result == _outcome(2)
    with pytest.raises(RuntimeError, match="UNDECLARED_EXECUTION_PATTERN"):
        execute_pattern(_pattern("teleport", participantCellIds=["cell:a"]), 2, context)


def _codegen_ref(cell_id: str) -> str:
    return "operations[%r]" % (cell_id,)


def _compile_emitted(emitted: str) -> Callable[..., dict[str, Any]]:
    namespace: dict[str, Any] = {}
    exec(emitted, namespace)
    return cast(Callable[..., dict[str, Any]], namespace["run_pattern"])


def test_registers_one_codegen_resolver_for_sequence_selection_and_recurrence() -> None:
    assert [resolver.pattern_type for resolver in codegen_execution_pattern_resolvers] == [
        "sequence",
        "selection",
        "recurrence",
    ]
    for resolver in codegen_execution_pattern_resolvers:
        assert resolver.mode == "codegen"
        assert callable(resolver.emit)


def test_sequence_codegen_emits_a_chain_that_runs_to_the_execute_outcome() -> None:
    instance = _pattern("sequence", participantCellIds=["cell:first", "cell:second"])
    emitted = codegen_sequence.emit(instance, {"language": "python", "operationRef": _codegen_ref})
    assert 'outcome = operations[\'cell:first\'](current)' in emitted
    assert 'outcome = operations[\'cell:second\'](current)' in emitted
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
    assert 'if routed.get("variant") == \'ADMIT\':' in emitted
    assert "else:" in emitted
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


def test_selection_codegen_refuses_emit_without_a_routing_participant_and_raises_without_a_default() -> None:
    with pytest.raises(RuntimeError, match="SELECTION_BRANCH_UNMATCHED"):
        codegen_selection.emit(
            _pattern("selection", participantCellIds=[]),
            {"language": "python", "operationRef": _codegen_ref},
        )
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
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    emitted = codegen_recurrence.emit(instance, {"language": "python", "operationRef": _codegen_ref})
    assert "while True:" in emitted
    assert "RECURRENCE_BOUND_EXCEEDED" in emitted

    def loop(value: Any, _: Any) -> dict[str, Any]:
        return _outcome({"count": value["count"] + 1}, "CONTINUE" if value["count"] < 2 else "STOP")

    executed = execute_recurrence.execute(instance, {"count": 0}, _FakeContext({"cell:loop": loop}))
    compiled = _compile_emitted(emitted)({"count": 0}, {"cell:loop": lambda value: loop(value, None)})
    assert compiled == executed == _outcome({"count": 3}, "STOP")

    unbounded = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    bound_run = _compile_emitted(codegen_recurrence.emit(unbounded, {"language": "python", "operationRef": _codegen_ref}))
    with pytest.raises(RuntimeError, match="RECURRENCE_BOUND_EXCEEDED"):
        bound_run(
            {"count": 0},
            {"cell:loop": lambda value: _outcome({"count": value["count"] + 1}, "CONTINUE")},
        )


def test_recurrence_codegen_honours_immediate_and_complete_current_cancellation() -> None:
    instance = _pattern(
        "recurrence",
        participantCellIds=["cell:loop"],
        recurrence={
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "immediate",
        },
    )
    executed_state = {"cancelled": False}

    def executed_step(value: Any, _: Any) -> dict[str, Any]:
        executed_state["cancelled"] = True
        return _outcome({"count": 1}, "CONTINUE")

    executed = execute_recurrence.execute(
        instance,
        {"count": 0},
        _FakeContext({"cell:loop": executed_step}, cancelled=lambda: executed_state["cancelled"]),
    )
    compiled_state = {"cancelled": False}

    def compiled_step(value: Any) -> dict[str, Any]:
        compiled_state["cancelled"] = True
        return _outcome({"count": 1}, "CONTINUE")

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
            "continuationVariants": ["CONTINUE"],
            "stopVariant": "STOP",
            "maximumIterations": 3,
            "cancellationPolicy": "complete-current",
        },
    )
    executed_current = execute_recurrence.execute(
        current,
        {"count": 0},
        _FakeContext({"cell:loop": lambda value, _: _outcome({"count": 9}, "STOP")}, cancelled=lambda: True),
    )
    compiled_current = _compile_emitted(codegen_recurrence.emit(current, {"language": "python", "operationRef": _codegen_ref}))(
        {"count": 0},
        {"cell:loop": lambda value: _outcome({"count": 9}, "STOP")},
        lambda: True,
    )
    assert compiled_current == executed_current == _outcome({"count": 9}, "CANCELLED", "cancelled")


def test_codegen_refuses_malformed_instances_and_unresolved_operation_references() -> None:
    with pytest.raises(RuntimeError, match="RECURRENCE_BOUND_EXCEEDED"):
        codegen_recurrence.emit(
            _pattern("recurrence", participantCellIds=["cell:loop"]),
            {"language": "python", "operationRef": _codegen_ref},
        )
    with pytest.raises(RuntimeError, match="CODEGEN_OPERATION_REFERENCE_MISSING"):
        codegen_sequence.emit(
            _pattern("sequence", participantCellIds=["cell:first"]),
            {"language": "python", "operationRef": lambda cell_id: ""},
        )
