"""Execute-mode resolvers for the lowered execution-pattern catalog.

Instances carry the frozen ExecutionPattern core plus the structured topology
the model declares: `selection.defaultDecisionId`, `join.policy`,
`join.requiredSlotIds`, `join.joinCellId`, `recurrence.continuationVariants`,
`recurrence.stopVariant`, `recurrence.maximumIterations`,
`recurrence.cancellationPolicy`, `decomposition.entryCellIds`,
`decomposition.exitCellIds`, `decomposition.returnBindingAuthorityId`,
`forEach.collectionValuePath`, `forEach.maximumIterations`,
`forEach.bodyCellId`. Selection `decisions` pair a route `field` with the
`values` that select it and an optional `default: true` route. The fold body is
`forEach.bodyCellId`; a recurrence body is every participant in order.

The walker a resolver steps cells through is the context: `step(cellId, input,
options)`, where options is None unless the resolver declares some (a fold's
`iterationId`); `stepMany(cellIds, input)`, optional, which a walker may
overlap; and `cancelled()`, optional, absent meaning never cancelled.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any, cast

_COMPLETED = "completed"
_DISPOSITIONS = frozenset({"completed", "failed", "rejected", "cancelled"})

Outcome = dict[str, Any]
Instance = Mapping[str, Any]
Context = Mapping[str, Any]
Execute = Callable[[Instance, Any, Context], Outcome]


class ExecutionPatternResolver:
    pattern_type: str
    mode: str
    execute: Execute

    def __init__(self, pattern_type: str, execute: Execute) -> None:
        self.pattern_type = pattern_type
        self.mode = "execute"
        self.execute = execute

    def __call__(self, instance: Instance, input_value: Any, context: Context) -> Outcome:
        return self.execute(instance, input_value, context)


def _outcome(
    value: Any,
    variant: str | None = None,
    disposition: str = _COMPLETED,
    routes: Sequence[str] = (),
) -> Outcome:
    outcome: Outcome = {"value": value, "disposition": disposition, "routes": list(routes)}
    if variant is not None:
        outcome["variant"] = variant
    return outcome


def _is_outcome(value: Any) -> bool:
    return (
        isinstance(value, Mapping)
        and value.get("disposition") in _DISPOSITIONS
        and "value" in value
    )


def _with_routes(outcome: Mapping[str, Any], routes: Sequence[str]) -> Outcome:
    return _outcome(
        outcome.get("value"),
        outcome.get("variant"),
        str(outcome.get("disposition") or _COMPLETED),
        routes,
    )


def _value_at(value: Any, declared_path: str) -> Any:
    segments = declared_path[1:].split("/") if declared_path.startswith("/") else declared_path.split(".")
    current: Any = value
    for raw in filter(None, segments):
        segment = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(current, list) and segment.isdigit():
            index = int(segment)
            current = current[index] if index < len(current) else None
        elif isinstance(current, Mapping):
            current = current.get(segment)
        else:
            return None
    return current


def _step(context: Context, cell_id: str, value: Any, options: Mapping[str, Any] | None = None) -> Outcome:
    step = cast(Callable[..., Outcome], context["step"])
    return step(cell_id, value, options)


def _step_through(cell_ids: Sequence[Any], input_value: Any, context: Context) -> Outcome:
    current = input_value
    outcome = _outcome(input_value)
    for cell_id in cell_ids:
        outcome = _step(context, str(cell_id), current)
        if outcome.get("disposition") != _COMPLETED:
            return outcome
        current = outcome.get("value")
    return outcome


def _cancelled(context: Context) -> bool:
    probe = context.get("cancelled")
    return bool(probe()) if callable(probe) else False


def _declared(instance: Instance, key: str) -> Mapping[str, Any]:
    value = instance.get(key)
    return value if isinstance(value, Mapping) else {}


def _select_decision(instance: Instance, variant: Any) -> Mapping[str, Any] | None:
    decisions = [decision for decision in instance.get("decisions") or []]
    for decision in decisions:
        values = decision.get("values")
        if isinstance(values, Sequence) and not isinstance(values, (str, bytes)) and variant in values:
            return cast(Mapping[str, Any], decision)
    for decision in decisions:
        if decision.get("default") is True:
            return cast(Mapping[str, Any], decision)
    default_decision_id = _declared(instance, "selection").get("defaultDecisionId")
    if isinstance(default_decision_id, str):
        for decision in decisions:
            if decision.get("field") == default_decision_id:
                return cast(Mapping[str, Any], decision)
    return None


def _execute_sequence(instance: Instance, input_value: Any, context: Context) -> Outcome:
    return _step_through(instance.get("participantCellIds") or [], input_value, context)


def _execute_selection(instance: Instance, input_value: Any, context: Context) -> Outcome:
    participants = [str(cell_id) for cell_id in instance.get("participantCellIds") or []]
    routed = _step(context, participants[0], input_value)
    if routed.get("disposition") != _COMPLETED:
        return routed
    decision = _select_decision(instance, routed.get("variant"))
    if decision is None:
        raise RuntimeError(f"SELECTION_BRANCH_UNMATCHED: '{instance['patternId']}'")
    branch_cell_id = decision.get("field") if decision.get("field") in participants else None
    branch = routed if branch_cell_id is None else _step(context, str(branch_cell_id), routed.get("value"))
    return _with_routes(branch, [str(decision.get("field")), *list(branch.get("routes") or [])])


def _execute_broadcast(instance: Instance, input_value: Any, context: Context) -> Outcome:
    participants = [str(cell_id) for cell_id in instance.get("participantCellIds") or []]
    step_many = context.get("stepMany")
    outcomes: list[Outcome]
    if callable(step_many):
        outcomes = list(step_many(participants, input_value))
    else:
        outcomes = [_step(context, cell_id, input_value) for cell_id in participants]
    return _outcome(
        [outcome.get("value") for outcome in outcomes],
        None,
        _COMPLETED,
        [route for outcome in outcomes for route in (outcome.get("routes") or [])],
    )


def _execute_join(instance: Instance, input_value: Any, context: Context) -> Outcome:
    declared = instance.get("join")
    if not isinstance(declared, Mapping):
        raise RuntimeError(f"JOIN_INPUT_UNSATISFIED: '{instance['patternId']}'")
    join_cell_id = declared.get("joinCellId")
    if join_cell_id is None:
        raise RuntimeError(f"JOIN_INPUT_UNSATISFIED: '{instance['patternId']}'")
    participants = [str(cell_id) for cell_id in instance.get("participantCellIds") or []]
    legs = [cell_id for cell_id in participants if cell_id != str(join_cell_id)]
    required = declared.get("requiredSlotIds")
    slot_ids = [str(slot) for slot in required] if required else [str(index) for index in range(len(legs))]
    if declared.get("policy") == "first-admitted":
        if not legs:
            return _step(context, str(join_cell_id), {})
        winner = _step(context, legs[0], input_value)
        if winner.get("disposition") != _COMPLETED:
            return winner
        slot_id = slot_ids[0] if slot_ids else "0"
        return _step(context, str(join_cell_id), {slot_id: winner.get("value")})
    step_many = context.get("stepMany")
    if callable(step_many):
        outcomes = [cast(Outcome, outcome) for outcome in step_many(legs, input_value)]
    else:
        outcomes = [_step(context, cell_id, input_value) for cell_id in legs]
    buffer: dict[str, Any] = {}
    for index, outcome in enumerate(outcomes):
        if outcome.get("disposition") != _COMPLETED:
            return outcome
        if index < len(slot_ids):
            buffer[slot_ids[index]] = outcome.get("value")
    if any(slot not in buffer for slot in slot_ids):
        raise RuntimeError(f"JOIN_INPUT_UNSATISFIED: '{instance['patternId']}'")
    return _step(context, str(join_cell_id), dict(sorted(buffer.items())))


def _execute_recurrence(instance: Instance, input_value: Any, context: Context) -> Outcome:
    declared = instance.get("recurrence")
    if not isinstance(declared, Mapping):
        raise RuntimeError(f"RECURRENCE_BOUND_EXCEEDED: '{instance['patternId']}'")
    participants = [str(cell_id) for cell_id in instance.get("participantCellIds") or []]
    policy = declared.get("cancellationPolicy") or "immediate"
    continuations = set(declared.get("continuationVariants") or [])
    maximum = declared.get("maximumIterations")
    current = input_value
    iterations = 0
    while True:
        if _cancelled(context):
            if policy == "complete-current":
                completed = _step_through(participants, current, context)
                return _outcome(completed.get("value"), "CANCELLED", "cancelled")
            return _outcome(current, "CANCELLED", "cancelled")
        outcome = _step_through(participants, current, context)
        if outcome.get("disposition") != _COMPLETED or outcome.get("variant") == declared.get("stopVariant"):
            return outcome
        if outcome.get("variant") not in continuations:
            return outcome
        if not isinstance(maximum, int) or isinstance(maximum, bool) or iterations >= maximum:
            raise RuntimeError(f"RECURRENCE_BOUND_EXCEEDED: '{instance['patternId']}'")
        iterations += 1
        current = outcome.get("value")


def _execute_return(instance: Instance, input_value: Any, context: Context) -> Outcome:
    source = (
        input_value
        if _is_outcome(input_value)
        else _step_through(instance.get("participantCellIds") or [], input_value, context)
    )
    return _outcome(
        source.get("value"),
        source.get("variant"),
        str(source.get("disposition") or _COMPLETED),
        source.get("routes") or [],
    )


def _execute_failure(instance: Instance, input_value: Any, context: Context) -> Outcome:
    participants = instance.get("participantCellIds") or []
    source = input_value if _is_outcome(input_value) else _step(context, str(participants[0]), input_value)
    return _outcome(source.get("value"), source.get("variant"), "failed", source.get("routes") or [])


def _execute_cancellation(instance: Instance, input_value: Any, context: Context) -> Outcome:
    participants = instance.get("participantCellIds") or []
    source = input_value if _is_outcome(input_value) else _step(context, str(participants[0]), input_value)
    return _outcome(source.get("value"), "CANCELLED", "cancelled", source.get("routes") or [])


def _execute_decomposition(instance: Instance, input_value: Any, context: Context) -> Outcome:
    declared = instance.get("decomposition")
    if not isinstance(declared, Mapping):
        raise RuntimeError(f"DECOMPOSITION_BINDING_MISSING: '{instance['patternId']}'")
    source = (
        input_value
        if _is_outcome(input_value)
        else _step_through([str(cell_id) for cell_id in declared.get("exitCellIds") or []], input_value, context)
    )
    return _outcome(
        source.get("value"),
        source.get("variant"),
        str(source.get("disposition") or _COMPLETED),
        source.get("routes") or [],
    )


def _execute_for_each(instance: Instance, input_value: Any, context: Context) -> Outcome:
    declared = instance.get("forEach")
    if not isinstance(declared, Mapping):
        raise RuntimeError(f"FOR_EACH_BOUND_EXCEEDED: '{instance['patternId']}'")
    path = str(declared.get("collectionValuePath") or "")
    collection = _value_at(input_value, path)
    if not isinstance(collection, list):
        return _outcome({"code": "FOR_EACH_COLLECTION_REJECTED", "path": path}, "FAILURE", "failed")
    maximum = declared.get("maximumIterations")
    if not isinstance(maximum, int) or isinstance(maximum, bool) or maximum < 1 or len(collection) > maximum:
        raise RuntimeError(f"FOR_EACH_BOUND_EXCEEDED: '{instance['patternId']}'")
    body_cell_id = str(declared.get("bodyCellId") or "")
    results: list[Any] = []
    for index, element in enumerate(collection):
        outcome = _step(context, body_cell_id, element, {"iterationId": f"fold:{index}"})
        results.append(outcome.get("value"))
    return _outcome(results, "SUCCESS", _COMPLETED)


execute_sequence = ExecutionPatternResolver("sequence", _execute_sequence)
execute_selection = ExecutionPatternResolver("selection", _execute_selection)
execute_broadcast = ExecutionPatternResolver("broadcast", _execute_broadcast)
execute_join = ExecutionPatternResolver("join", _execute_join)
execute_recurrence = ExecutionPatternResolver("recurrence", _execute_recurrence)
execute_return = ExecutionPatternResolver("return", _execute_return)
execute_failure = ExecutionPatternResolver("failure", _execute_failure)
execute_cancellation = ExecutionPatternResolver("cancellation", _execute_cancellation)
execute_decomposition = ExecutionPatternResolver("decomposition", _execute_decomposition)
execute_for_each = ExecutionPatternResolver("for-each", _execute_for_each)

execution_pattern_resolvers = (
    execute_sequence,
    execute_selection,
    execute_broadcast,
    execute_join,
    execute_recurrence,
    execute_return,
    execute_failure,
    execute_cancellation,
    execute_decomposition,
    execute_for_each,
)

EXECUTION_PATTERN_RESOLVERS: dict[str, ExecutionPatternResolver] = {
    resolver.pattern_type: resolver for resolver in execution_pattern_resolvers
}


def execute_pattern(instance: Instance, input_value: Any, context: Context) -> Outcome:
    resolver = EXECUTION_PATTERN_RESOLVERS.get(str(instance.get("patternType") or ""))
    if resolver is None:
        raise RuntimeError(f"UNDECLARED_EXECUTION_PATTERN: '{instance.get('patternType')}'")
    return resolver(instance, input_value, context)


Emit = Callable[[Instance, Mapping[str, Any]], str]


class CodegenPatternResolver:
    pattern_type: str
    mode: str
    emit: Emit

    def __init__(self, pattern_type: str, emit: Emit) -> None:
        self.pattern_type = pattern_type
        self.mode = "codegen"
        self.emit = emit

    def __call__(self, instance: Instance, context: Mapping[str, Any]) -> str:
        return self.emit(instance, context)


def _codegen_reference(context: Mapping[str, Any], cell_id: str) -> str:
    operation_ref = context.get("operationRef")
    if not callable(operation_ref):
        raise RuntimeError("CODEGEN_OPERATION_REFERENCE_MISSING")
    reference = operation_ref(cell_id)
    if not isinstance(reference, str) or not reference:
        raise RuntimeError(f"CODEGEN_OPERATION_REFERENCE_MISSING: '{cell_id}'")
    return reference


def _codegen_outcome_lines() -> list[str]:
    return [
        "    def pattern_outcome(value, variant=None, disposition=\"completed\", routes=()):",
        "        outcome = {\"value\": value, \"disposition\": disposition, \"routes\": list(routes)}",
        "        if variant is not None:",
        "            outcome[\"variant\"] = variant",
        "        return outcome",
    ]


def _codegen_branch_lines(
    participants: Sequence[Any],
    decision: Mapping[str, Any],
    context: Mapping[str, Any],
    indent: str,
) -> list[str]:
    field = decision.get("field")
    lines = [f"{indent}branch_field = {field!r}"]
    if field in participants:
        lines.append(f"{indent}branch = {_codegen_reference(context, str(field))}(routed.get(\"value\"))")
    else:
        lines.append(f"{indent}branch = routed")
    return lines


def _codegen_default_decision(
    instance: Instance,
    decisions: Sequence[Mapping[str, Any]],
) -> Mapping[str, Any] | None:
    for decision in decisions:
        if decision.get("default") is True:
            return decision
    selection = instance.get("selection")
    default_decision_id = selection.get("defaultDecisionId") if isinstance(selection, Mapping) else None
    if isinstance(default_decision_id, str):
        for decision in decisions:
            if decision.get("field") == default_decision_id:
                return decision
    return None


def _emit_sequence_code(instance: Instance, context: Mapping[str, Any]) -> str:
    lines = [
        "def run_pattern(input_value, operations, cancelled=None):",
        *_codegen_outcome_lines(),
        "    current = input_value",
        "    outcome = pattern_outcome(input_value)",
    ]
    for cell_id in instance.get("participantCellIds") or []:
        lines.extend(
            [
                f"    outcome = {_codegen_reference(context, str(cell_id))}(current)",
                "    if outcome.get(\"disposition\") != \"completed\":",
                "        return outcome",
                "    current = outcome.get(\"value\")",
            ]
        )
    lines.append("    return outcome")
    return "\n".join(lines)


def _emit_selection_code(instance: Instance, context: Mapping[str, Any]) -> str:
    participants = [str(cell_id) for cell_id in instance.get("participantCellIds") or []]
    pattern_id = instance.get("patternId")
    if not participants:
        raise RuntimeError(f"SELECTION_BRANCH_UNMATCHED: '{pattern_id}'")
    decisions = [decision for decision in instance.get("decisions") or []]
    lines = [
        "def run_pattern(input_value, operations, cancelled=None):",
        *_codegen_outcome_lines(),
        f"    routed = {_codegen_reference(context, participants[0])}(input_value)",
        "    if routed.get(\"disposition\") != \"completed\":",
        "        return routed",
    ]
    arms: list[tuple[Any, Mapping[str, Any]]] = []
    seen: set[str] = set()
    for decision in decisions:
        values = decision.get("values")
        if not isinstance(values, Sequence) or isinstance(values, (str, bytes)):
            continue
        for value in values:
            key = repr(value)
            if key in seen:
                continue
            seen.add(key)
            arms.append((value, decision))
    if arms:
        for index, (value, decision) in enumerate(arms):
            keyword = "if" if index == 0 else "elif"
            lines.append(f"    {keyword} routed.get(\"variant\") == {value!r}:")
            lines.extend(_codegen_branch_lines(participants, decision, context, "        "))
        lines.append("    else:")
        branch_indent = "        "
    else:
        branch_indent = "    "
    default_decision = _codegen_default_decision(instance, decisions)
    if default_decision is None:
        message = f"SELECTION_BRANCH_UNMATCHED: '{pattern_id}'"
        lines.append(f"{branch_indent}raise RuntimeError({message!r})")
    else:
        lines.extend(_codegen_branch_lines(participants, default_decision, context, branch_indent))
    lines.append(
        "    return pattern_outcome(branch.get(\"value\"), branch.get(\"variant\"), "
        "str(branch.get(\"disposition\") or \"completed\"), "
        "[branch_field, *(branch.get(\"routes\") or [])])"
    )
    return "\n".join(lines)


def _emit_recurrence_code(instance: Instance, context: Mapping[str, Any]) -> str:
    recurrence = instance.get("recurrence")
    pattern_id = instance.get("patternId")
    continuations = recurrence.get("continuationVariants") if isinstance(recurrence, Mapping) else None
    maximum = recurrence.get("maximumIterations") if isinstance(recurrence, Mapping) else None
    if (
        not isinstance(recurrence, Mapping)
        or not isinstance(continuations, list)
        or not continuations
        or not isinstance(recurrence.get("stopVariant"), str)
        or not isinstance(maximum, int)
        or isinstance(maximum, bool)
        or maximum < 1
        or recurrence.get("cancellationPolicy") not in ("immediate", "route-cancelled", "complete-current")
    ):
        raise RuntimeError(f"RECURRENCE_BOUND_EXCEEDED: '{pattern_id}'")
    participants = [str(cell_id) for cell_id in instance.get("participantCellIds") or []]
    operations = ", ".join(_codegen_reference(context, cell_id) for cell_id in participants)
    bound_message = f"RECURRENCE_BOUND_EXCEEDED: '{pattern_id}'"
    lines = [
        "def run_pattern(input_value, operations, cancelled=None):",
        *_codegen_outcome_lines(),
        f"    participant_operations = [{operations}]",
        "    def step_through(start):",
        "        value = start",
        "        result = pattern_outcome(start)",
        "        for operation in participant_operations:",
        "            result = operation(value)",
        "            if result.get(\"disposition\") != \"completed\":",
        "                return result",
        "            value = result.get(\"value\")",
        "        return result",
        f"    continuations = {list(continuations)!r}",
        f"    stop_variant = {recurrence.get('stopVariant')!r}",
        f"    maximum_iterations = {maximum}",
        f"    cancellation_policy = {recurrence.get('cancellationPolicy')!r}",
        "    current = input_value",
        "    iterations = 0",
        "    while True:",
        "        if callable(cancelled) and cancelled():",
        "            if cancellation_policy == \"complete-current\":",
        "                completed = step_through(current)",
        "                return pattern_outcome(completed.get(\"value\"), \"CANCELLED\", \"cancelled\")",
        "            return pattern_outcome(current, \"CANCELLED\", \"cancelled\")",
        "        outcome = step_through(current)",
        "        if outcome.get(\"disposition\") != \"completed\" or outcome.get(\"variant\") == stop_variant:",
        "            return outcome",
        "        if outcome.get(\"variant\") not in continuations:",
        "            return outcome",
        "        if iterations >= maximum_iterations:",
        f"            raise RuntimeError({bound_message!r})",
        "        iterations += 1",
        "        current = outcome.get(\"value\")",
    ]
    return "\n".join(lines)


codegen_sequence = CodegenPatternResolver("sequence", _emit_sequence_code)
codegen_selection = CodegenPatternResolver("selection", _emit_selection_code)
codegen_recurrence = CodegenPatternResolver("recurrence", _emit_recurrence_code)

codegen_execution_pattern_resolvers = (
    codegen_sequence,
    codegen_selection,
    codegen_recurrence,
)

CODEGEN_PATTERN_RESOLVERS: dict[str, CodegenPatternResolver] = {
    resolver.pattern_type: resolver for resolver in codegen_execution_pattern_resolvers
}


def emit_pattern(instance: Instance, context: Mapping[str, Any]) -> str:
    resolver = CODEGEN_PATTERN_RESOLVERS.get(str(instance.get("patternType") or ""))
    if resolver is None:
        raise RuntimeError(f"CODEGEN_PATTERN_UNSUPPORTED: '{instance.get('patternType')}'")
    return resolver(instance, context)
