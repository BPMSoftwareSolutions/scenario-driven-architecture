"""Overlay builder for sda-semantic-execution-graph-overlay-port.v1.

Materializes a realization overlay from a compiled graph and a declared binding
rule: one provider binding per ``requiredProviderSlots`` entry, matched by
``mechanicId``. The rule is data; the builder is the kernel interpretation.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from .semantic_execution_graph_compiler import canonical_graph_digest


def build_semantic_execution_graph_overlay(configuration: object, input_value: object, _context: object = None) -> dict[str, Any]:
    graph: object = None
    if isinstance(input_value, Mapping):
        graph = input_value.get("canonicalGraph") if input_value.get("canonicalGraph") is not None else input_value.get("graph")
        plan = input_value.get("plan")
        if graph is None and isinstance(plan, Mapping):
            graph = plan.get("canonicalGraph")
    if not isinstance(graph, Mapping):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_GRAPH_MISSING")
    digest_value = input_value.get("canonicalGraphDigest") if isinstance(input_value, Mapping) else None
    digest = digest_value if isinstance(digest_value, str) else canonical_graph_digest(graph)
    declared_target = configuration.get("targetId") if isinstance(configuration, Mapping) else None
    carrier_target = input_value.get("targetId") if isinstance(input_value, Mapping) else None
    target_id = str(declared_target or carrier_target or "node")
    bindings = configuration.get("bindings") if isinstance(configuration, Mapping) else None
    if not isinstance(bindings, list):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDINGS_MISSING")
    by_mechanic = {str(cast(Mapping[str, Any], entry)["mechanicId"]): cast(Mapping[str, Any], entry) for entry in bindings}
    provider_bindings: list[dict[str, Any]] = []
    for slot in cast(list[Mapping[str, Any]], graph.get("requiredProviderSlots") or []):
        rule = by_mechanic.get(str(slot["mechanicId"]))
        if rule is None:
            raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING:" + str(slot["mechanicId"]))
        provider_bindings.append({
            "slotId": slot["slotId"],
            "cellId": slot["cellId"],
            "mechanicId": slot["mechanicId"],
            "providerProfileId": rule["providerProfileId"],
            "providerProfileDigest": rule["providerProfileDigest"],
            "implementationRef": rule["implementationRef"],
        })
    overlay_id = (configuration.get("overlayId") if isinstance(configuration, Mapping) else None) or f"overlay:{graph['graphId']}:{target_id}"
    return {
        "overlayType": "execution-graph-realization-overlay.v1",
        "overlayId": overlay_id,
        "graphId": graph["graphId"],
        "canonicalGraphDigest": digest,
        "targetId": target_id,
        "providerBindings": provider_bindings,
        "physicalCells": [],
        "physicalEdges": [],
    }
