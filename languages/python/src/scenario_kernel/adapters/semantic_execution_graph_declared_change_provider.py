"""Generic declared-change graph mechanic (profile ``sda-declared-change-graph-provider.v1``):
the cell's binding configuration and its input go to the host's change provider
through the generic dispatch, with the provider profile id as the operation, and
the provider's result envelope is the outcome, unchanged. The kernel interprets
no change kind, grant or receipt (KV-001; host-session port S4). With no change
provider bound the host session refuses ``HOST_SESSION_PORT_NOT_BOUND:change``.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from ..kernel.bootstrap.host_session import dispatch_declared_change, resolve_host_session
from ..platform.execution_graph import GraphExecutionContext, JsonValue, Provider


def create_declared_change_provider(host: Mapping[str, Any] | None = None) -> Provider:
    resolved_host = host or {}

    def write_declared(input_value: JsonValue, context: GraphExecutionContext) -> Mapping[str, Any]:
        session = resolve_host_session(resolved_host.get("sdaRoot"), resolved_host.get("providerAuthorityPath"))
        cell_configuration = context.configuration
        configuration = cell_configuration
        if isinstance(cell_configuration, Mapping):
            binding = cell_configuration.get("binding")
            if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping):
                configuration = cast(Mapping[str, Any], binding["configuration"])
        result = dispatch_declared_change(
            lambda change_configuration, envelope: session.change(None, envelope, change_configuration),  # type: ignore[arg-type]
            configuration, str(context.provider_profile_id), input_value)
        return {"outcomeValue": result}

    return cast(Provider, write_declared)
