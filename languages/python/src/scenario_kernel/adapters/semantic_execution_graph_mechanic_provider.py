"""Scheduler-shaped provider for the pure semantic-value mechanics.

Returns a factory rather than a singleton so the collection recurrence's per-run
occurrence state cannot leak between invocations.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from ..platform.execution_graph import GraphExecutionContext, JsonValue, Provider
from .semantic_transformation_evaluator import evaluate

_COLLECTION_OPERATORS = {"map", "flat-map", "filter", "find", "some", "every"}


def create_mechanic_provider(_host: object = None) -> Provider:
    occurrence: dict[str, int] = {}

    def evaluate_mechanic(input_value: JsonValue, context: GraphExecutionContext) -> JsonValue | Mapping[str, Any]:
        configuration = context.configuration
        expression: Any = configuration
        if isinstance(configuration, Mapping):
            binding = configuration.get("binding")
            if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping):
                expression = binding["configuration"].get("expression", configuration)
        if isinstance(expression, Mapping) and isinstance(expression.get("op"), str):
            transformation_input = context.decomposition_input if context.decomposition_input is not None else input_value
            root = context.root_input if context.root_input is not None else transformation_input
            try:
                outcome = evaluate(expression, {"input": transformation_input, "root": root})
            except Exception:
                return {"outcomeValue": input_value, "outcomeVariant": "VALUE"}
            if outcome is None:
                # Node parity: absence is one value across targets. An absent
                # path and a declared null both resolve to null; a nested AST
                # cell that references a lexical binding owned by an ancestor
                # reads the decomposition carrier the scheduler already mounted.
                # Only a literal with no operand at all is the lexical-binding
                # refusal (conformance/suites/value-graph-cell-outcome.v1.json).
                if expression["op"] == "literal" and "value" not in expression:
                    raise RuntimeError("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE")
                return {"outcomeValue": None}
            if expression["op"] in _COLLECTION_OPERATORS:
                count = occurrence.get(context.cell_id, 0)
                occurrence[context.cell_id] = count + 1
                source = evaluate(expression.get("from", {}), {"input": transformation_input, "root": root}) if expression.get("from") else []
                iterations = len(source) if isinstance(source, list) else 0
                return {"outcomeValue": outcome, "outcomeVariant": "CONTINUE" if count < iterations else "STOP"}
            return {"outcomeValue": outcome}
        # Identity and any other non-expression mechanic passes the carrier through.
        return {"outcomeValue": input_value, "outcomeVariant": "VALUE"}

    return cast(Provider, evaluate_mechanic)


def value_cell_outcome(expression: JsonValue, input_value: JsonValue, root: JsonValue) -> JsonValue:
    """The value one value-graph cell answers for its declared expression.

    Over the cell's input and the root input: the provider the scheduler
    invokes, called once on a fresh cell whose binding carries the expression as
    a realized graph binds an authority transformation. The JSON boundary of a
    value-graph cell's outcome (conformance/suites/value-graph-cell-outcome.v1.json).
    """

    context = GraphExecutionContext(
        "value-cell", "value-cell", "value-cell", "value-cell", None,
        {"binding": {"configuration": {"expression": expression}}}, root_input=root,
    )
    answered = cast(Mapping[str, Any], create_mechanic_provider()(input_value, context))
    return cast(JsonValue, answered["outcomeValue"])
