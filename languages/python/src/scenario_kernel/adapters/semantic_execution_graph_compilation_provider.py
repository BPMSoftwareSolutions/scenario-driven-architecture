"""Admitted provider boundary for sda-semantic-execution-graph-compilation-port.v1.

The compiler consumes a ``sources`` document. The estate declares authority in
its semantic-definition shape (capability + authorityGraph); this adapter maps
that shape to sources so the database stays the single source and no bespoke
sources document has to be authored.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, cast

from .compiled_plan_cache import COMPILED_PLAN_CACHE, CompiledPlanCache
from .semantic_execution_graph_compiler import SemanticExecutionGraphCompiler, canonical_graph_digest

_COMPILER = SemanticExecutionGraphCompiler()

# The declared sources members are exactly the members the compiler reads. The
# invocation carrier threads the request input through the graph source as a
# sibling ``input`` member (command_carrier.py:519); it is execution input,
# never authority, so the duck-typed fast path normalizes to the declared member
# set instead of returning the object whole.
_DECLARED_SOURCES_MEMBERS = (
    "scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
    "semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
    "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
    "readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry", "authorityDigest",
)


def _declared_sources(input_value: Mapping[str, Any], capability: Mapping[str, Any]) -> dict[str, Any]:
    sources: dict[str, Any] = {
        "capability": {
            "capabilityId": capability["capabilityId"],
            "rootScenarioId": capability.get("rootScenarioId"),
        },
    }
    for member in _DECLARED_SOURCES_MEMBERS:
        if input_value.get(member) is not None:
            sources[member] = input_value[member]
    return sources


def compilation_sources(input_value: object) -> Mapping[str, Any]:
    if not isinstance(input_value, Mapping):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID")
    capability = input_value.get("capability")
    if isinstance(capability, Mapping) and isinstance(capability.get("capabilityId"), str) and isinstance(input_value.get("scenarios"), list):
        return _declared_sources(cast(Mapping[str, Any], input_value), capability)
    graph_value = input_value.get("authorityGraph")
    graph = cast(Mapping[str, Any], graph_value) if isinstance(graph_value, Mapping) else cast(Mapping[str, Any], input_value)
    capability_id = capability.get("capabilityId") if isinstance(capability, Mapping) else input_value.get("capabilityId")
    root_scenario_id = graph.get("rootScenarioId")
    if not isinstance(capability_id, str) or not isinstance(root_scenario_id, str) or not isinstance(graph.get("scenarios"), list):
        raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID")
    sources: dict[str, Any] = {
        "capability": {"capabilityId": capability_id, "rootScenarioId": root_scenario_id},
        "scenarios": graph["scenarios"],
        "transitions": graph.get("transitions") or [],
        "executionAuthorities": graph.get("executionAuthorities") or [],
        "interfaceAuthority": graph.get("interfaceAuthority"),
    }
    for key in ("scenarioOutcomes", "edgeGroups", "recurrenceAuthorities"):
        if graph.get(key) is not None:
            sources[key] = graph[key]
    # Graph-v2 dispatch declarations pass through the declared-authority shape
    # untouched, so the compiler's v2 output path can preserve them.
    for key in ("graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration"):
        if graph.get(key) is not None:
            sources[key] = graph[key]
    transformations = graph.get("semanticTransformations") if graph.get("semanticTransformations") is not None else input_value.get("semanticTransformations")
    if transformations is not None:
        sources["semanticTransformations"] = transformations
    source_refs = graph.get("sourceRefs") if graph.get("sourceRefs") is not None else input_value.get("sourceRefs")
    if source_refs is not None:
        sources["sourceRefs"] = source_refs
    if input_value.get("authorityDigest") is not None:
        sources["authorityDigest"] = input_value["authorityDigest"]
    return sources


def compile_semantic_execution_graph(_configuration: object, input_value: object, _context: object = None) -> dict[str, Any]:
    return compile_through(COMPILED_PLAN_CACHE, input_value)


def compile_through(plans: CompiledPlanCache, input_value: object) -> dict[str, Any]:
    """One compile of the declared sources through ``plans``: a held plan, or the
    compiler's (compiled-plan cache rules P1-P4)."""

    sources = compilation_sources(input_value)

    def fresh() -> tuple[dict[str, Any], str]:
        built = _COMPILER.compile(sources)
        return built, canonical_graph_digest(built["graph"])

    compiled, digest = plans.resolve(sources, fresh)
    # The realization overlay must carry the canonical graph digest, so the
    # compile boundary returns the digest the data side binds into the overlay.
    # It also names the graph ``canonicalGraph`` and passes the invocation input
    # through, so a read -> compile -> execute chain threads one carrier value.
    result: dict[str, Any] = {
        **compiled,
        "canonicalGraph": compiled["graph"],
        "canonicalGraphDigest": digest,
    }
    if isinstance(input_value, Mapping) and "input" in input_value:
        result["input"] = input_value["input"]
    return result
