"""Generic declared-read mechanic, symmetric to the pure factory.

The statement and result column are data carried in the cell's port binding; the
executor is the host query runner (``host['readQuery']``). Domain resolvers are
never imported or referenced.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any, cast

from ..platform.execution_graph import GraphExecutionContext, JsonValue, Provider


def create_declared_read_provider(host: Mapping[str, Any] | None = None) -> Provider:
    resolved_host = host or {}

    def read_declared(input_value: JsonValue, context: GraphExecutionContext) -> JsonValue | Mapping[str, Any]:
        configuration: Mapping[str, Any] = {}
        cell_configuration = context.configuration
        if isinstance(cell_configuration, Mapping):
            binding = cell_configuration.get("binding")
            if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping):
                configuration = cast(Mapping[str, Any], binding["configuration"])
            else:
                configuration = cell_configuration
        statement = configuration.get("statement")
        if not isinstance(statement, str) or statement == "":
            raise RuntimeError("DECLARED_READ_STATEMENT_MISSING")
        query = resolved_host.get("readQuery")
        if not callable(query):
            raise RuntimeError("DECLARED_READ_EXECUTOR_MISSING")
        result = query(statement, {"input": input_value, "rowLimit": 1, "retainObjects": False})
        if (
            not isinstance(result, Mapping)
            or result.get("truncated")
            or not isinstance(result.get("recordsets"), list)
            or len(result["recordsets"]) != 1
            or len(result["recordsets"][0]) != 1
        ):
            raise RuntimeError("DECLARED_READ_AUTHORITY_NOT_COHERENT")
        record = result["recordsets"][0][0]
        value: Any = record if configuration.get("resultColumn") is None else record.get(configuration["resultColumn"])
        if isinstance(value, str):
            value = json.loads(value)
        return {"outcomeValue": value}

    return cast(Provider, read_declared)
