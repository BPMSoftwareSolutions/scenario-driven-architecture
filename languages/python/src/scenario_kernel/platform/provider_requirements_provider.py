"""The kernel's built-in provider-requirements port (provider requirements Q1).

Bound through the built-in registry's overlay rule, sda-kernel-provider-requirements.v1
answers what a capability's plan binds before anything executes it: the kernel
compiles the capability exactly as a delivery does, through the declared graph
runner on the current delivery's session, generation and pin, and stops at the
compiled plan as the compile-only verb does, so no cell runs and no effect
happens. It realizes the plan's overlay with the rules a delivery realizes it
with: the runner's execution configuration, read and not invoked, and the
registry's rules (D15).
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from scenario_kernel.adapters.core import _matches_schema
from scenario_kernel.adapters.semantic_execution_graph_execution_provider import realize_overlay

PROVIDER_REQUIREMENTS_REQUEST_SCHEMA = "kernel/schemas/provider-requirements-request.v1.schema.json"
_STOP_MEMBER = "canonicalGraph"
# What the compile reaches of the carrier's host: its read session, effect seams and authorities.
_CARRIED_HOST = ("readQuery", "effects", "effectContext", "resolveDeclaredApplication", "sessionEvidence",
                 "dataAccess", "providerAuthorityPath", "builtInRead", "executeDeclaredChange")


def _admit(sda_root: object, request: object) -> Mapping[str, Any]:
    schema = json.loads((Path(str(sda_root)) / PROVIDER_REQUIREMENTS_REQUEST_SCHEMA).read_text(encoding="utf-8"))
    try:
        admitted = isinstance(request, Mapping) and _matches_schema(schema, request)
    except NotImplementedError:
        admitted = False
    if not admitted:
        raise RuntimeError("PROVIDER_REQUIREMENTS_REQUEST_INVALID")
    return request  # type: ignore[return-value]


def provider_requirements(request: Mapping[str, Any], host: Mapping[str, Any]) -> dict[str, Any]:
    """The capability's provider requirements (provider-requirements.v1)."""

    from scenario_kernel.kernel.bootstrap.authority_read import read_authority
    from scenario_kernel.kernel.bootstrap.declared_operation_carrier import (
        DECLARED_GRAPH_RUNNER,
        CarrierContext,
        execute_declared_capability,
        read_execution_configuration,
    )
    from scenario_kernel.kernel.bootstrap.delivery_read import read_execution_delivery
    from scenario_kernel.kernel.bootstrap.mechanic_registry import read_python_mechanic_registry

    data_access = host["dataAccess"]
    # The scheduler's host carries the SDA root as text; the carrier and the
    # registry read it as a path.
    sda_root = Path(str(host["sdaRoot"])) if host.get("sdaRoot") is not None else None
    authority_path = host.get("providerAuthorityPath")
    capability_id = str(request["capabilityId"])
    delivery = read_execution_delivery(data_access)
    selection: dict[str, Any] = {"capabilityId": capability_id, "target": delivery["defaultTarget"]}
    if request.get("namespaceId") is not None:
        selection["namespaceId"] = request["namespaceId"]
    bundle = read_authority(data_access, selection, retain_objects=False, documents=False)
    recordsets = bundle.authority.get("recordsets")
    if not isinstance(recordsets, list) or not recordsets or not recordsets[0]:
        raise RuntimeError("CAPABILITY_NOT_FOUND")
    graph_source: dict[str, Any] = copy.deepcopy(dict(bundle.graph_source))
    graph_source["input"] = None
    context = CarrierContext(
        sda_root=sda_root,
        data_access=data_access,
        delivery_target=delivery["defaultTarget"],
        host={key: host[key] for key in _CARRIED_HOST if key in host},
        mechanics=bundle.mechanics,
        stop_when=lambda state: isinstance(state, Mapping) and isinstance(state.get(_STOP_MEMBER), Mapping),
        invocation_chain=(capability_id,),
        provider_authority_path=authority_path,
    )
    compiled = execute_declared_capability(DECLARED_GRAPH_RUNNER, graph_source, context)
    graph = compiled.get(_STOP_MEMBER) if isinstance(compiled, Mapping) else None
    digest = compiled.get("canonicalGraphDigest") if isinstance(compiled, Mapping) else None
    if not isinstance(graph, Mapping) or not isinstance(digest, str) or not digest:
        raise RuntimeError("CAPABILITY_PLAN_NOT_COMPILED")
    configuration = read_execution_configuration(DECLARED_GRAPH_RUNNER, context) or {}
    registry = (read_python_mechanic_registry(sda_root, authority_path) if authority_path is not None
                else read_python_mechanic_registry(sda_root))
    rules = registry.get("overlayBindings")
    overlay = realize_overlay(graph, digest, configuration,
                              {"declaredOverlayBindings": rules} if isinstance(rules, list) else {})
    if not isinstance(overlay, Mapping):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING")
    bindings = [
        {"slotId": binding["slotId"], "cellId": binding["cellId"], "mechanicId": binding["mechanicId"],
         "providerProfileId": binding["providerProfileId"]}
        for binding in overlay.get("providerBindings") or []
    ]
    declared = [
        *(entry for entry in configuration.get("providers") or [] if isinstance(entry, Mapping)),
        *(entry for entry in registry.get("declaredProviders") or [] if isinstance(entry, Mapping)),
    ]
    scheduler = {entry.get("providerProfileId") for entry in registry.get("schedulerProviders") or []
                 if isinstance(entry, Mapping)}
    providers = []
    for profile_id in sorted({binding["providerProfileId"] for binding in bindings}):
        languages = sorted({entry["language"] for entry in declared
                            if entry.get("providerProfileId") == profile_id
                            and isinstance(entry.get("language"), str) and entry["language"]})
        providers.append({"providerProfileId": profile_id, "languages": languages,
                          "kernelProvided": profile_id in scheduler})
    return {"capabilityId": capability_id, "canonicalGraphDigest": digest, "bindings": bindings, "providers": providers}


def create_provider_requirements_provider(host: Mapping[str, Any]) -> Callable[..., object]:
    def provide(input_value: object, context: object = None) -> dict[str, object]:
        if not isinstance(host, Mapping) or host.get("dataAccess") is None:
            raise RuntimeError("PROVIDER_REQUIREMENTS_NOT_BOUND")
        request = _admit(host.get("sdaRoot"), input_value)
        return {"outcomeValue": provider_requirements(request, host)}

    return provide
