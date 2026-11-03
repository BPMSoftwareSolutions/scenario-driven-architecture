"""The compiled-plan cache.

Rules P1-P5 of kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json:
a plan served from the cache equals a fresh compile with the envelope's own
input, a change to the declared sources is another plan, and the plans held stay
within the byte budget, least recently used first out.
"""

from __future__ import annotations

import copy
import json
import sys
from typing import Any

from scenario_kernel.adapters.compiled_plan_cache import CompiledPlanCache
from scenario_kernel.adapters.semantic_execution_graph_compilation_provider import compile_through

from .repository_paths import REPOSITORY_ROOT


def _sources() -> dict[str, Any]:
    return json.loads((REPOSITORY_ROOT / "conformance" / "execution-graph" / "fixtures"
                       / "graph-compilation.sources.json").read_text(encoding="utf-8"))["sources"]


def _with_input(declared: dict[str, Any], input_value: object) -> dict[str, Any]:
    return {**copy.deepcopy(declared), "input": copy.deepcopy(input_value)}


def _changed(declared: dict[str, Any]) -> dict[str, Any]:
    changed = copy.deepcopy(declared)
    changed["capability"]["capabilityId"] = "graph-compilation-fixture-changed"
    return changed


def _fresh(input_value: dict[str, Any]) -> dict[str, Any]:
    return compile_through(CompiledPlanCache(0), input_value)


def test_a_compiled_plan_is_served_from_the_cache_for_the_same_declared_sources() -> None:
    plans = CompiledPlanCache(sys.maxsize)
    declared = _sources()

    compile_through(plans, _with_input(declared, {"envelope": 1}))
    served = compile_through(plans, _with_input(declared, {"envelope": 2}))

    assert plans.misses == 1
    assert plans.hits == 1
    assert served == _fresh(_with_input(declared, {"envelope": 2}))
    assert served["input"] == {"envelope": 2}


def test_a_change_to_the_declared_sources_is_another_plan() -> None:
    plans = CompiledPlanCache(sys.maxsize)
    declared = _sources()

    first = compile_through(plans, declared)
    other = compile_through(plans, _changed(declared))

    assert plans.misses == 2
    assert plans.hits == 0
    assert other == _fresh(_changed(declared))
    assert first["canonicalGraphDigest"] != other["canonicalGraphDigest"]


def test_the_cache_holds_plans_within_its_budget_the_least_recently_used_out() -> None:
    declared = _sources()
    measure = CompiledPlanCache(sys.maxsize)
    compile_through(measure, declared)
    first = measure.held_bytes
    compile_through(measure, _changed(declared))
    second = measure.held_bytes - first

    plans = CompiledPlanCache(max(first, second) + 1)
    compile_through(plans, declared)
    compile_through(plans, _changed(declared))
    compile_through(plans, _changed(declared))
    compile_through(plans, declared)

    assert plans.count == 1
    assert plans.hits == 1
    assert plans.misses == 3
    assert plans.held_bytes <= max(first, second) + 1


def test_a_plan_larger_than_the_budget_is_compiled_and_never_held() -> None:
    plans = CompiledPlanCache(0)
    declared = _sources()

    once = compile_through(plans, declared)
    twice = compile_through(plans, declared)

    assert plans.count == 0
    assert plans.misses == 2
    assert once == twice
