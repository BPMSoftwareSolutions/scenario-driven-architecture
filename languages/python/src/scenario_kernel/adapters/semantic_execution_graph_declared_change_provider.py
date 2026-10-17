"""Generic "apply a declared change" graph mechanic: the write counterpart of
the declared-read factory, riding the governed circuit under the Governed
Read/Write Execution Law.

The change kind is declared data carried in the cell's port binding; the
payload is declared inline or read from the running carrier at a declared path,
so an upstream transformation constructs the change from the target state. The
executor is the host's governed declared-change runner (authority-resolved kind
and admission, explicit serializable transaction, guard suspension with
restore-required, RPC-bound parameters, declared result-contract validation).
It returns the mutation receipt carrying the admitted before-state and the
installer's post-write recordsets. No writer, capability, scenario, contract or
table is named here.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping
from typing import Any, cast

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
        change_kind = configuration.get("changeKind")
        if not isinstance(change_kind, str) or not change_kind:
            path = configuration.get("changeKindPath")
            resolved = value_at(input_value, path) if isinstance(path, str) and path else None
            change_kind = resolved if isinstance(resolved, str) and resolved else None
        if not change_kind:
            raise RuntimeError("DECLARED_CHANGE_KIND_MISSING")
        if "payload" in configuration:
            payload = copy.deepcopy(configuration.get("payload"))
        elif isinstance(configuration.get("payloadPath"), str) and configuration["payloadPath"]:
            payload = copy.deepcopy(value_at(input_value, configuration["payloadPath"]))
        else:
            payload = copy.deepcopy(input_value)
        if not isinstance(payload, Mapping):
            raise RuntimeError("DECLARED_CHANGE_PAYLOAD_MISSING")
        grant_declared = "grantExecuteOn" in configuration
        grant_targets: Any = configuration.get("grantExecuteOn") if grant_declared else None
        if not grant_declared:
            grant_path = configuration.get("grantExecuteOnPath")
            if isinstance(grant_path, str) and grant_path:
                grant_declared = True
                grant_targets = value_at(input_value, grant_path)
        if grant_declared:
            if (
                not isinstance(grant_targets, list)
                or len(grant_targets) == 0
                or not all(isinstance(target, str) for target in grant_targets)
            ):
                raise RuntimeError("DECLARED_CHANGE_GRANT_TARGET_INVALID")
            grant_targets = copy.deepcopy(grant_targets)
        execute = resolved_host.get("executeDeclaredChange")
        if not callable(execute):
            raise RuntimeError("DECLARED_CHANGE_EXECUTOR_MISSING")
        envelope: dict[str, Any] = {"contractId": "declared-change.v1", "changeKind": change_kind, "payload": payload}
        if grant_declared:
            envelope["grantExecuteOn"] = grant_targets
        receipt = execute(envelope)
        if not isinstance(receipt, Mapping):
            raise RuntimeError("DECLARED_CHANGE_RECEIPT_MISSING")
        return {"outcomeValue": receipt}

    return cast(Provider, write_declared)
