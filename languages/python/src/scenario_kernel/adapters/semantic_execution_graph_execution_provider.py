"""Carrier-callable entry for sda-semantic-execution-graph-execution-port.v1.

The scheduler is a class bound to a loaded plan; this adapts the declared graph
plus the carrier-resolved providers into that class, so the estate carrier can
invoke a capability's graph by function rather than by materialized plan file.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from ..platform.execution_graph import BindingProjector, JsonValue, Provider, SemanticExecutionGraphScheduler
from .semantic_execution_graph_compiler import canonical_graph_digest


def _plan_from(input_value: object) -> Mapping[str, Any]:
    if isinstance(input_value, Mapping):
        plan = input_value.get("plan")
        if isinstance(plan, Mapping):
            return cast(Mapping[str, Any], plan)
        graph = input_value.get("canonicalGraph")
        overlay = input_value.get("realizationOverlay")
        if isinstance(graph, Mapping) and isinstance(overlay, Mapping):
            digest = input_value.get("canonicalGraphDigest") or canonical_graph_digest(graph)
            merged_overlay = {**overlay, "canonicalGraphDigest": overlay.get("canonicalGraphDigest") or digest}
            return {
                "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
                "target": str(input_value.get("target") or "node"),
                "canonicalGraph": graph,
                "canonicalGraphDigest": digest,
                "realizationOverlay": merged_overlay,
            }
    raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING")


def _resolve_providers(
    plan: Mapping[str, Any], configuration: object, context: Mapping[str, Any] | None
) -> dict[str, Provider]:
    if isinstance(context, Mapping) and context.get("providers") is not None:
        return cast(dict[str, Provider], context["providers"])
    bindings = (plan.get("realizationOverlay") or {}).get("providerBindings") or []
    resolver = context.get("resolve_provider") if isinstance(context, Mapping) else None
    if not callable(resolver):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING")
    return {str(binding["providerProfileId"]): cast(Provider, resolver(binding, configuration)) for binding in bindings}


def execute_semantic_execution_graph(
    configuration: object, input_value: object, context: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    plan = _plan_from(input_value)
    providers = _resolve_providers(plan, configuration, context)
    case_input = input_value["input"] if isinstance(input_value, Mapping) and "input" in input_value else input_value
    project_binding = cast(BindingProjector | None, context.get("project_binding") if isinstance(context, Mapping) else None)
    root_execution_id = context.get("rootExecutionId") if isinstance(context, Mapping) else None
    return SemanticExecutionGraphScheduler(plan, providers, project_binding).execute(
        cast(JsonValue, case_input), root_execution_id if isinstance(root_execution_id, str) else None
    )
