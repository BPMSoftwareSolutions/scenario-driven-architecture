"""Carrier-callable entry for sda-semantic-execution-graph-execution-port.v1.

The scheduler is a class bound to a loaded plan; this adapts the declared graph
plus the declared or carrier-resolved providers into that class, so the estate
carrier can invoke a capability's graph by function rather than by materialized
plan file. The carrier passes ``configuration`` through untouched; provider
modules declared in ``configuration["providers"]`` are imported under
``context["sdaRoot"]``.
"""

from __future__ import annotations

import importlib
import importlib.util
from collections.abc import Mapping
from pathlib import Path
from typing import Any, cast

from ..platform.execution_graph import BindingProjector, JsonValue, Provider, SemanticExecutionGraphScheduler
from .semantic_execution_graph_compiler import canonical_graph_digest
from .semantic_execution_graph_overlay_provider import build_semantic_execution_graph_overlay


def _plan_from(input_value: object, configuration: object) -> Mapping[str, Any]:
    carrier: object = input_value
    if isinstance(input_value, Mapping) and isinstance(input_value.get("plan"), Mapping):
        carrier = input_value.get("plan")
    if not isinstance(carrier, Mapping):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING")
    graph_value = carrier.get("canonicalGraph") if carrier.get("canonicalGraph") is not None else carrier.get("graph")
    if not isinstance(graph_value, Mapping):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING")
    graph = cast(Mapping[str, Any], graph_value)
    digest_value = carrier.get("canonicalGraphDigest")
    digest = digest_value if isinstance(digest_value, str) else canonical_graph_digest(graph)
    overlay = carrier.get("realizationOverlay")
    if not isinstance(overlay, Mapping):
        bindings = configuration.get("overlayBindings") if isinstance(configuration, Mapping) else None
        if not isinstance(bindings, list):
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING")
        declared_target = configuration.get("targetId") if isinstance(configuration, Mapping) else None
        declared_overlay_id = configuration.get("overlayId") if isinstance(configuration, Mapping) else None
        overlay = build_semantic_execution_graph_overlay(
            {"targetId": declared_target, "overlayId": declared_overlay_id, "bindings": bindings},
            {"canonicalGraph": graph, "canonicalGraphDigest": digest},
        )
    merged_overlay = {**overlay, "canonicalGraphDigest": overlay.get("canonicalGraphDigest") or digest}
    return {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "target": str(carrier.get("target") or "node"),
        "canonicalGraph": graph,
        "canonicalGraphDigest": digest,
        "realizationOverlay": merged_overlay,
    }


def _load_provider(module_ref: str, export: str, sda_root: str) -> Provider:
    provider: Any = None
    candidate = Path(sda_root) / module_ref
    if candidate.is_file():
        spec = importlib.util.spec_from_file_location(f"_sda_provider_{abs(hash((module_ref, sda_root)))}", candidate)
        if spec is None or spec.loader is None:
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_MODULE_MISSING:" + module_ref)
        provider_module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(provider_module)
        provider = getattr(provider_module, export, None)
    if provider is None:
        dotted = module_ref[:-3].replace("/", ".") if module_ref.endswith(".py") else module_ref
        provider = getattr(importlib.import_module(dotted), export, None)
    if not callable(provider):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + export)
    return cast(Provider, provider)


def _resolve_providers(
    plan: Mapping[str, Any], configuration: object, context: Mapping[str, Any] | None
) -> dict[str, Provider]:
    if isinstance(context, Mapping) and context.get("providers") is not None:
        return cast(dict[str, Provider], context["providers"])
    declared = configuration.get("providers") if isinstance(configuration, Mapping) else None
    if isinstance(declared, list):
        sda_root = context.get("sdaRoot") if isinstance(context, Mapping) else None
        if not isinstance(sda_root, str) or sda_root == "":
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_SDA_ROOT_MISSING")
        providers: dict[str, Provider] = {}
        for raw in declared:
            entry = cast(Mapping[str, Any], raw)
            provider = _load_provider(str(entry["module"]), str(entry["export"]), sda_root)
            # A factory export builds one provider per invocation, which keeps
            # collection-recurrence occurrence state from leaking between runs. The
            # host context is passed so a generic declared-read provider can execute
            # its statement without importing a domain resolver.
            if entry.get("factory") is True:
                provider = cast(Provider, cast(Any, provider)(context))
            providers[str(entry["providerProfileId"])] = provider
        return providers
    resolver = context.get("resolve_provider") if isinstance(context, Mapping) else None
    if callable(resolver):
        bindings = (plan.get("realizationOverlay") or {}).get("providerBindings") or []
        return {str(binding["providerProfileId"]): cast(Provider, resolver(binding, configuration)) for binding in bindings}
    raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING")


def execute_semantic_execution_graph(
    configuration: object, input_value: object, context: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    plan = _plan_from(input_value, configuration)
    providers = _resolve_providers(plan, configuration, context)
    if isinstance(input_value, Mapping) and "input" in input_value:
        case_input = input_value["input"]
    elif isinstance(context, Mapping) and context.get("rootInput") is not None:
        case_input = context["rootInput"]
    else:
        case_input = input_value
    project_binding = cast(BindingProjector | None, context.get("project_binding") if isinstance(context, Mapping) else None)
    on_testimony = context.get("on_testimony") if isinstance(context, Mapping) else None
    now = context.get("now") if isinstance(context, Mapping) else None
    monotonic = context.get("monotonic") if isinstance(context, Mapping) else None
    # The run identity may be declared by the database Port configuration, since
    # the estate carrier supplies only `configuration`.
    root_execution_id = context.get("rootExecutionId") if isinstance(context, Mapping) else None
    if not isinstance(root_execution_id, str) and isinstance(configuration, Mapping):
        declared_root = configuration.get("rootExecutionId")
        root_execution_id = declared_root if isinstance(declared_root, str) else None
    return SemanticExecutionGraphScheduler(
        plan, providers, project_binding,
        on_testimony=on_testimony, now=now, monotonic=monotonic,
    ).execute(cast(JsonValue, case_input), root_execution_id)
