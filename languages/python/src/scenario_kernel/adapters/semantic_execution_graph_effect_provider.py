"""Scheduler-shaped platform-effect provider, symmetric to the pure factory.

Dispatches the cell's declared mechanic to a host-supplied effect port (or a
host platform-effect dispatcher) and returns ``{ outcomeValue }``.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, cast

from ..platform.execution_graph import GraphExecutionContext, JsonValue, Provider
from ..platform.governed_effect_ports import create_governed_effect_context


def create_platform_effect_provider(host: Mapping[str, Any] | None = None) -> Provider:
    resolved_host = host or {}
    effects = resolved_host.get("effects")
    dispatcher = resolved_host.get("invokePlatformEffect")
    # One governed effect context serves the whole graph execution: the
    # credential binding port mints a one-use binding the exchange port then
    # consumes. A host that supplies an explicit context keeps it; otherwise the
    # declared overrides (e.g. the host credential-store realization) seed one.
    effect_context = resolved_host.get("effectContext")
    if effect_context is None:
        overrides = resolved_host.get("effectContextOverrides")
        effect_context = create_governed_effect_context(overrides if isinstance(overrides, Mapping) else None)

    def invoke_platform_effect(input_value: JsonValue, context: GraphExecutionContext) -> JsonValue | Mapping[str, Any]:
        cell_configuration = context.configuration
        binding = cell_configuration.get("binding") if isinstance(cell_configuration, Mapping) else None
        configuration = (
            cast(Mapping[str, Any], binding["configuration"])
            if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping)
            else (cell_configuration if isinstance(cell_configuration, Mapping) else {})
        )
        mechanic_id = str(binding.get("platformCapabilityId")) if isinstance(binding, Mapping) and binding.get("platformCapabilityId") is not None else None
        port = effects.get(mechanic_id) if isinstance(effects, Mapping) and mechanic_id is not None else None
        if callable(port):
            declared_options = resolved_host.get("options")
            options = dict(declared_options) if isinstance(declared_options, Mapping) else {}
            options["rootExecutionId"] = context.root_execution_id
            outcome = port(configuration, input_value, options, effect_context)
            return {"outcomeValue": outcome}
        if callable(dispatcher):
            operation_kind = configuration.get("operationKind") or mechanic_id
            outcome = dispatcher(operation_kind, {"input": input_value, "configuration": configuration, "options": resolved_host})
            return {"outcomeValue": outcome}
        raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: '{mechanic_id}'")

    return cast(Provider, invoke_platform_effect)
