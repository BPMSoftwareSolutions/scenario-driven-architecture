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
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, cast

from ..platform.execution_graph import BindingProjector, JsonValue, Provider, SemanticExecutionGraphScheduler
from .semantic_execution_graph_compiler import canonical_graph_digest
from .semantic_execution_graph_mechanic_provider import create_mechanic_provider
from .semantic_execution_graph_overlay_provider import build_semantic_execution_graph_overlay

# Contract admission is kernel-native: the scheduler enforces it through
# `admit_contract`, so the graph must not require a bindable provider for it.
_NATIVE_CONTRACT_ADMISSION_ID = "sda-schema-contract-admission.v1"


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
        # Contract admission is scheduler-native. Synthesize its binding so a
        # compiled graph that declares the mechanic does not fail for want of a
        # provider row.
        if not any(
            isinstance(entry, Mapping) and entry.get("mechanicId") == _NATIVE_CONTRACT_ADMISSION_ID
            for entry in bindings
        ):
            bindings = [
                *bindings,
                {
                    "mechanicId": _NATIVE_CONTRACT_ADMISSION_ID,
                    "providerProfileId": _NATIVE_CONTRACT_ADMISSION_ID,
                    "providerProfileDigest": "sha256:" + "0" * 64,
                    "implementationRef": "kernel:native-contract-admission",
                },
            ]
        overlay = build_semantic_execution_graph_overlay(
            {"targetId": declared_target, "overlayId": declared_overlay_id, "bindings": bindings},
            {"canonicalGraph": graph, "canonicalGraphDigest": digest},
        )
    merged_overlay = {**overlay, "canonicalGraphDigest": overlay.get("canonicalGraphDigest") or digest}
    # The accepted graph/plan pairs are exact: graph-v2 carriers carry plan v4,
    # graph-v1 carriers carry plan v3. A carrier that declares its own plan type
    # keeps it, so the scheduler's exact-pair gate still rules.
    declared_plan_type = carrier.get("executionEmbodimentPlanType")
    plan_type = declared_plan_type if isinstance(declared_plan_type, str) else (
        "consumer-execution-embodiment-plan.v4"
        if graph.get("graphType") == "sda-semantic-execution-graph.v2"
        else "consumer-execution-embodiment-plan.v3"
    )
    plan: dict[str, Any] = {
        "executionEmbodimentPlanType": plan_type,
        "target": str(carrier.get("target") or "node"),
        "canonicalGraph": graph,
        "canonicalGraphDigest": digest,
        "realizationOverlay": merged_overlay,
    }
    contract_catalog = carrier.get("contractCatalog")
    if isinstance(contract_catalog, Mapping):
        plan["contractCatalog"] = contract_catalog
    return plan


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


def _resolve_base_providers(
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


def _resolve_providers(
    plan: Mapping[str, Any], configuration: object, context: Mapping[str, Any] | None
) -> dict[str, Provider]:
    bindings = cast(list[Mapping[str, Any]], (plan.get("realizationOverlay") or {}).get("providerBindings") or [])
    native_required = any(str(binding["providerProfileId"]) == _NATIVE_CONTRACT_ADMISSION_ID for binding in bindings)
    try:
        base = _resolve_base_providers(plan, configuration, context)
    except RuntimeError as error:
        # A graph whose only provider needs are kernel-native (contract admission)
        # resolves without a declared provider list.
        native_only = len(bindings) > 0 and all(
            str(binding["providerProfileId"]) == _NATIVE_CONTRACT_ADMISSION_ID for binding in bindings
        )
        if native_only and "SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING" in str(error):
            base = {}
        else:
            raise
    providers = dict(base)
    # A graph that declares the contract-admission mechanic resolves it to the
    # kernel-native provider; admission itself is enforced through admit_contract.
    if native_required and _NATIVE_CONTRACT_ADMISSION_ID not in providers:
        providers[_NATIVE_CONTRACT_ADMISSION_ID] = create_mechanic_provider()
    return providers


def _resolve_contract_admission(
    plan: Mapping[str, Any], context: Mapping[str, Any] | None
) -> Callable[[str, object], bool] | None:
    if isinstance(context, Mapping):
        for key in ("admit_contract", "admitContract"):
            candidate = context.get(key)
            if callable(candidate):
                return cast(Callable[[str, object], bool], candidate)
    catalog = plan.get("contractCatalog")
    contracts = catalog.get("contracts") if isinstance(catalog, Mapping) else None
    if isinstance(contracts, Mapping) and len(contracts) > 0:
        # Imported lazily: the adapters package reaches the platform package
        # through this provider, so a top-level import is circular.
        from ..platform.consumer import _plan_contract_admission

        return _plan_contract_admission(plan)
    return None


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
    admit_contract = _resolve_contract_admission(plan, context)
    return SemanticExecutionGraphScheduler(
        plan, providers, project_binding,
        admit_contract=admit_contract,
        on_testimony=on_testimony, now=now, monotonic=monotonic,
    ).execute(cast(JsonValue, case_input), root_execution_id)
