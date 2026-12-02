"""Carrier-callable entry for sda-semantic-execution-graph-execution-port.v1.

The scheduler is a class bound to a loaded plan; this adapts the declared graph
plus the declared or carrier-resolved providers into that class, so the estate
carrier can invoke a capability's graph by function rather than by materialized
plan file. The carrier passes ``configuration`` through untouched; provider
modules declared in ``configuration["providers"]`` are imported under
``context["sdaRoot"]``.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any, cast

from ..platform.execution_graph import BindingProjector, JsonValue, Provider, SemanticExecutionGraphScheduler
from .declared_provider_operation import resolve_declared_providers
from .semantic_execution_graph_compiler import canonical_graph_digest
from .semantic_execution_graph_mechanic_provider import create_mechanic_provider
from .semantic_execution_graph_overlay_provider import build_semantic_execution_graph_overlay

# Contract admission is kernel-native: the scheduler enforces it through
# `admit_contract`, so the graph must not require a bindable provider for it.
_NATIVE_CONTRACT_ADMISSION_ID = "sda-schema-contract-admission.v1"


def realize_overlay(
    graph: Mapping[str, Any], digest: str, configuration: object, context: Mapping[str, Any] | None
) -> Mapping[str, Any] | None:
    """The overlay a graph runner realizes for a plan that carries none.

    From its own overlayBindings and the registry's (declared-read port rule
    D15) in ``context``, or None when neither declares a rule. Every realization
    of a delivery's plan uses this, so the plan that runs and the plan its
    evidence names are one.
    """

    bindings = configuration.get("overlayBindings") if isinstance(configuration, Mapping) else None
    registry_rules = context.get("declaredOverlayBindings") if isinstance(context, Mapping) else None
    registry_rules = registry_rules if isinstance(registry_rules, list) else []
    if not isinstance(bindings, list):
        if not registry_rules:
            return None
        bindings = []
    # The registry's rules join the runner's; a mechanic both bind is a
    # conflict, never a silent override (declared-read port rule D15).
    bindings = list(bindings)
    ruled = {entry.get("mechanicId") for entry in bindings if isinstance(entry, Mapping)}
    for entry in registry_rules:
        mechanic_id = entry.get("mechanicId") if isinstance(entry, Mapping) else None
        if not isinstance(mechanic_id, str):
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_INVALID")
        if mechanic_id in ruled:
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:" + mechanic_id)
        ruled.add(mechanic_id)
        bindings.append(entry)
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
    return build_semantic_execution_graph_overlay(
        {"targetId": declared_target, "overlayId": declared_overlay_id, "bindings": bindings},
        {"canonicalGraph": graph, "canonicalGraphDigest": digest},
    )


def _plan_from(input_value: object, configuration: object, context: Mapping[str, Any] | None = None) -> Mapping[str, Any]:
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
        overlay = realize_overlay(graph, digest, configuration, context)
        if overlay is None:
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING")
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


def _resolve_base_providers(
    plan: Mapping[str, Any], configuration: object, context: Mapping[str, Any] | None
) -> dict[str, Provider]:
    has_base = isinstance(context, Mapping) and context.get("providers") is not None
    base = cast(Mapping[str, Provider], context.get("providers") or {}) if isinstance(context, Mapping) else {}
    declared = configuration.get("providers") if isinstance(configuration, Mapping) else None
    bindings = cast(list[Mapping[str, Any]], (plan.get("realizationOverlay") or {}).get("providerBindings") or [])
    required_profiles = {
        str(binding["providerProfileId"])
        for binding in bindings
        if isinstance(binding.get("providerProfileId"), str)
    }
    if has_base or isinstance(declared, list):
        return resolve_declared_providers(
            configuration if isinstance(configuration, Mapping) else None, context, base, required_profiles)
    resolver = context.get("resolve_provider") if isinstance(context, Mapping) else None
    if callable(resolver):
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
    # The registry's declared providers join the runner's own; a profile both
    # declare is refused as a duplicate by the declared-provider resolver.
    declared_providers = context.get("declaredProviders") if isinstance(context, Mapping) else None
    if isinstance(declared_providers, list) and declared_providers:
        own = configuration.get("providers") if isinstance(configuration, Mapping) else None
        configuration = {**(configuration if isinstance(configuration, Mapping) else {}),
                         "providers": [*(own if isinstance(own, list) else []), *declared_providers]}
    plan = _plan_from(input_value, configuration, context)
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


def _provider_context(context: object) -> dict[str, Any]:
    """What a host provider operation is told of the cell it serves: its identity,
    the executing scenario's root input and the entering decomposition input,
    None when absent."""
    return {
        "cellId": getattr(context, "cell_id", None),
        "rootInput": getattr(context, "root_input", None),
        "decompositionInput": getattr(context, "decomposition_input", None),
    }


def execute_semantic_execution_graph_plan(
    plan: Mapping[str, Any],
    input_value: object,
    root_execution_id: str | None,
    invoke_provider: Callable[[str, object, dict[str, Any]], object],
    project_binding: Callable[[str, object], object] | None = None,
    admit_contract: Callable[[str, object], bool] | None = None,
) -> dict[str, Any]:
    """The plan entry: executes a materialized plan whose every bound provider
    profile is invoked through one host-supplied generic provider operation,
    ``invoke_provider(provider_profile_id, input, context)``, answering a provider result
    envelope ({outcomeValue, outcomeVariant?, disposition?}) or a bare value. A
    refusal of the operation is the cell's failure, as any provider's is. The
    host may also bind edge projection, ``project_binding(binding_authority_id,
    input)``, and contract admission, ``admit_contract(contract_id, value)``; a
    collaborator it does not bind is absent, as it is to the scheduler."""

    def bound(profile_id: str) -> Provider:
        return lambda value, context: cast(Any, invoke_provider(profile_id, value, _provider_context(context)))

    overlay = plan.get("realizationOverlay") if isinstance(plan, Mapping) else None
    bindings = overlay.get("providerBindings") if isinstance(overlay, Mapping) else None
    providers: dict[str, Provider] = {}
    for binding in bindings if isinstance(bindings, list) else []:
        if isinstance(binding, Mapping) and isinstance(binding.get("providerProfileId"), str):
            providers[binding["providerProfileId"]] = bound(binding["providerProfileId"])
    projector = (
        cast(BindingProjector, lambda binding_authority_id, value: project_binding(binding_authority_id, value))
        if callable(project_binding) else None
    )
    admission = (lambda contract_id, value: bool(admit_contract(contract_id, value))) if callable(admit_contract) else None
    return SemanticExecutionGraphScheduler(plan, providers, projector, admit_contract=admission).execute(
        cast(JsonValue, input_value), root_execution_id if isinstance(root_execution_id, str) else None
    )


def execute_semantic_execution_graph_through(
    configuration: object,
    input_value: object,
    context: Mapping[str, Any] | None,
    invoke_provider: Callable[[str, object, dict[str, Any]], object],
) -> dict[str, Any]:
    """The carrier entry with its providers supplied by one host-supplied
    generic provider operation: every profile the realized plan binds, except
    the kernel-native contract admission, is invoked as
    ``invoke_provider(provider_profile_id, input, context)``, exactly as the plan
    entry's are."""

    declared_context: Mapping[str, Any] = context if isinstance(context, Mapping) else {}
    plan = _plan_from(input_value, configuration, declared_context)

    def bound(profile_id: str) -> Provider:
        return lambda value, context: cast(Any, invoke_provider(profile_id, value, _provider_context(context)))

    providers: dict[str, Provider] = {}
    for binding in cast(list[Mapping[str, Any]], (plan.get("realizationOverlay") or {}).get("providerBindings") or []):
        profile_id = binding.get("providerProfileId")
        if isinstance(profile_id, str) and profile_id != _NATIVE_CONTRACT_ADMISSION_ID:
            providers[profile_id] = bound(profile_id)
    return execute_semantic_execution_graph(configuration, input_value, {**declared_context, "providers": providers})
