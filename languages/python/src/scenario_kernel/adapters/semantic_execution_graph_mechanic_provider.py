"""Scheduler-shaped provider for the pure semantic-value mechanics.

Returns a factory rather than a singleton so the collection recurrence's per-run
occurrence state cannot leak between invocations.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from ..platform.execution_graph import GraphExecutionContext, JsonValue, Provider
from .semantic_transformation_evaluator import DeclaredRefusal, evaluate

_COLLECTION_OPERATORS = {"map", "flat-map", "filter", "find", "some", "every"}


def create_mechanic_provider(_host: object = None) -> Provider:
    def evaluate_mechanic(input_value: JsonValue, context: GraphExecutionContext) -> JsonValue | Mapping[str, Any]:
        configuration = context.configuration
        expression: Any = configuration
        if isinstance(configuration, Mapping):
            binding = configuration.get("binding")
            if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping):
                expression = binding["configuration"].get("expression", configuration)
        # The port's cell binds the port's whole expression; a mechanic cell of its decomposition is configured with one node.
        port = expression is not configuration
        if isinstance(expression, Mapping) and isinstance(expression.get("op"), str):
            transformation_input = context.decomposition_input if context.decomposition_input is not None else input_value
            root = context.root_input if context.root_input is not None else transformation_input
            try:
                outcome = evaluate(expression, {"input": transformation_input, "root": root})
            except DeclaredRefusal:
                # A declared refuse refuses the port's cell, which evaluates the whole expression, and the scheduler
                # fails it. A mechanic cell evaluates its node apart from its enclosing bindings and branch selections,
                # so a refuse it reaches is not its refusal (conformance/execution-graph/value-graph-cell-outcomes.v1.json).
                if port:
                    raise
                return {"outcomeValue": input_value, "outcomeVariant": "VALUE"}
            except Exception:
                return {"outcomeValue": input_value, "outcomeVariant": "VALUE"}
            if outcome is None:
                # Node parity: absence is one value across targets. An absent
                # path and a declared null both resolve to null; a nested AST
                # cell that references a lexical binding owned by an ancestor
                # reads the decomposition carrier the scheduler already mounted.
                # Only a literal with no operand at all is the lexical-binding
                # refusal (conformance/execution-graph/value-graph-cell-outcomes.v1.json).
                if expression["op"] == "literal" and "value" not in expression:
                    raise RuntimeError("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE")
                return {"outcomeValue": None}
            if expression["op"] in _COLLECTION_OPERATORS:
                # Evaluated whole in its first occurrence, so that occurrence answers STOP: the outcome is the complete
                # collection result and the recurrence is never re-entered to carry it once per item.
                return {"outcomeValue": outcome, "outcomeVariant": "STOP"}
            return {"outcomeValue": outcome}
        # Identity and any other non-expression mechanic passes the carrier through.
        return {"outcomeValue": input_value, "outcomeVariant": "VALUE"}

    return cast(Provider, evaluate_mechanic)
