"""Generic "apply a declared change" graph mechanic: the cell's input is one
generic provider operation (host-session port S4).

The cell's binding declares the operation name and, optionally, the path in the
carrier at which the operation's input lives; the host's declared-change provider
(host['declaredChange'], called as (configuration, {operation, input}))
answers with its result envelope, which is the cell's outcome value unchanged.
The kernel interprets no change kind, receipt shape, transaction or grant, and no
writer, capability, scenario, contract or table is named here.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from ..kernel.bootstrap.host_session import dispatch_declared_change
from ..platform.execution_graph import GraphExecutionContext, JsonValue, Provider
from .semantic_transformation_evaluator import value_at


def create_declared_change_provider(host: Mapping[str, Any] | None = None) -> Provider:
    resolved_host = host or {}

    def write_declared(input_value: JsonValue, context: GraphExecutionContext) -> Mapping[str, Any]:
        configuration: Mapping[str, Any] = {}
        cell_configuration = context.configuration
        if isinstance(cell_configuration, Mapping):
            binding = cell_configuration.get("binding")
            if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping):
                configuration = cast(Mapping[str, Any], binding["configuration"])
            else:
                configuration = cell_configuration
        operation = configuration.get("operation")
        if not isinstance(operation, str) or not operation:
            raise RuntimeError("DECLARED_CHANGE_OPERATION_MISSING")
        path = configuration.get("inputPath")
        operation_input = value_at(input_value, path) if isinstance(path, str) and path else input_value
        provider = resolved_host.get("declaredChange")
        if not callable(provider):
            raise RuntimeError("DECLARED_CHANGE_PORT_NOT_BOUND:" + operation)
        return {"outcomeValue": dispatch_declared_change(provider, configuration, operation, operation_input)}

    return cast(Provider, write_declared)
