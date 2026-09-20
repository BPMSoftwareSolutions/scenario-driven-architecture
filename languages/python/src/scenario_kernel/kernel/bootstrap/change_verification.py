"""Bounded declared-change verification recipes for the Python resolver home.

The Python twin of ``languages/typescript/src/kernel/bootstrap/change-verification.mjs``.
A bounded recipe vocabulary, independent of change kinds: paths and the route
come from pinned authority; invocation inputs/fixtures come from the admitted
document. No caller-supplied command or verification override is executed.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from .declared_change import _fail

_PATH_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$")


def _object(value: object) -> bool:
    return isinstance(value, dict)


def _at(value: object, path: str) -> object:
    node: object = value
    for key in path.split("."):
        if not _object(node) or key not in node:
            return None
        node = node[key]  # type: ignore[index]
    return node


def resolve_change_verification(recipe: object, payload: object) -> list[dict[str, Any]]:
    if not _object(recipe):
        _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
    kind = recipe.get("kind")  # type: ignore[union-attr]
    allowed = (
        ["kind", "capabilityPath", "scenarioPath", "fixturesPath"]
        if kind == "capability-fixtures"
        else ["kind", "capabilityPath", "inputPath", "expectedPath", "dispositionPath"]
        if kind == "capability-invocation"
        else []
    )
    if (
        not allowed
        or any(key not in allowed for key in recipe)  # type: ignore[union-attr]
        or any(
            key != "kind" and (not isinstance(value, str) or not _PATH_PATTERN.fullmatch(value))
            for key, value in recipe.items()  # type: ignore[union-attr]
        )
        or not recipe.get("capabilityPath")  # type: ignore[union-attr]
    ):
        _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
    capability_id = _at(payload, str(recipe["capabilityPath"]))  # type: ignore[index]
    if not isinstance(capability_id, str) or not capability_id:
        _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
    if kind == "capability-invocation":
        if not recipe.get("inputPath") or not recipe.get("dispositionPath"):  # type: ignore[union-attr]
            _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
        input_value = _at(payload, str(recipe["inputPath"]))  # type: ignore[index]
        disposition = _at(payload, str(recipe["dispositionPath"]))  # type: ignore[index]
        expected = _at(payload, str(recipe["expectedPath"])) if recipe.get("expectedPath") else None  # type: ignore[union-attr]
        if (
            not _object(input_value)
            or not isinstance(disposition, str)
            or not disposition
            or (
                expected is not None
                and (
                    not _object(expected)
                    or not expected  # type: ignore[truthy-bool]
                    or any(not _PATH_PATTERN.fullmatch(key) for key in expected)  # type: ignore[union-attr]
                    or (expected.get("disposition") is not None and expected.get("disposition") != disposition)  # type: ignore[union-attr]
                )
            )
        ):
            _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
        merged: dict[str, Any] = dict(expected or {})  # type: ignore[arg-type]
        merged["disposition"] = disposition
        return [{"capabilityId": capability_id, "input": input_value, "expected": merged}]
    if not recipe.get("scenarioPath") or not recipe.get("fixturesPath"):  # type: ignore[union-attr]
        _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
    scenario_id = _at(payload, str(recipe["scenarioPath"]))  # type: ignore[index]
    fixtures = _at(payload, str(recipe["fixturesPath"]))  # type: ignore[index]
    if not isinstance(scenario_id, str) or not scenario_id or not isinstance(fixtures, list) or not fixtures:
        _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
    identifiers: set[str] = set()
    resolved: list[dict[str, Any]] = []
    for fixture in fixtures:
        if (
            not _object(fixture)
            or any(key not in ("fixtureId", "input", "expected") for key in fixture)  # type: ignore[union-attr]
            or not isinstance(fixture.get("fixtureId"), str)  # type: ignore[union-attr]
            or not fixture.get("fixtureId")  # type: ignore[union-attr]
            or fixture.get("fixtureId") in identifiers  # type: ignore[operator]
            or not _object(fixture.get("input"))  # type: ignore[union-attr]
        ):
            _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
        identifiers.add(str(fixture["fixtureId"]))  # type: ignore[index]
        expected = fixture.get("expected")  # type: ignore[union-attr]
        if (
            not _object(expected)
            or any(key not in ("disposition", "outcomeAssertions", "scenarioSequence", "terminalScenarioId") for key in expected)  # type: ignore[union-attr]
            or expected.get("disposition") != "terminated"  # type: ignore[union-attr]
            or expected.get("terminalScenarioId") != scenario_id  # type: ignore[union-attr]
            or expected.get("scenarioSequence") != [scenario_id]  # type: ignore[union-attr]
            or not isinstance(expected.get("outcomeAssertions"), list)  # type: ignore[union-attr]
            or not expected["outcomeAssertions"]  # type: ignore[index]
        ):
            _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
        for condition in expected["outcomeAssertions"]:  # type: ignore[index]
            if (
                not _object(condition)
                or any(key not in ("conditionId", "operator", "path", "value") for key in condition)  # type: ignore[union-attr]
                or condition.get("operator") != "equals"  # type: ignore[union-attr]
                or not isinstance(condition.get("path"), str)  # type: ignore[union-attr]
                or not _PATH_PATTERN.fullmatch(str(condition.get("path")))  # type: ignore[union-attr]
                or "value" not in condition  # type: ignore[operator]
            ):
                _fail("DECLARED_CHANGE_VERIFICATION_REQUIRED")
        resolved.append({"capabilityId": capability_id, "scenarioId": scenario_id, "input": fixture["input"], "fixture": fixture})  # type: ignore[index]
    return resolved


def verify_declared_change(plan: Any, invoke: Callable[..., Mapping[str, Any]]) -> list[dict[str, Any]]:
    """Run every declared verification through the caller's invocation port.

    The port returns the same execution shape the kernel invocation surfaces
    (``disposition``, ``outcome`` with ``scenarioId``/``result``). A mismatch
    raises the neutral verification code.
    """

    results: list[dict[str, Any]] = []
    for verification in resolve_change_verification(plan.kind.get("verification"), plan.change.get("payload")):
        request: dict[str, Any] = {"subject": verification["capabilityId"], "input": verification["input"]}
        if verification.get("scenarioId"):
            request["scenarioId"] = verification["scenarioId"]
        execution = invoke(request)
        result = (execution.get("outcome") or {}).get("result") if isinstance(execution.get("outcome"), Mapping) else None
        if not isinstance(result, Mapping) or result.get("disposition") not in ("completed", "terminated"):
            _fail("DECLARED_CHANGE_VERIFICATION_EXECUTION_FAILED")
        outcome = result.get("outcome")
        fixture = verification.get("fixture")
        if fixture is not None:
            if execution.get("disposition") != fixture["expected"]["disposition"]:
                _fail("DECLARED_CHANGE_VERIFICATION_EXECUTION_FAILED")
            if execution.get("outcome", {}).get("scenarioId") != verification["scenarioId"]:  # type: ignore[union-attr]
                _fail("DECLARED_CHANGE_VERIFICATION_SCENARIO_MISMATCH")
            testimony = result.get("cellTestimony") or []
            sequence = [
                str(cell.get("cellId", "")).removeprefix("cell:scenario:")
                for cell in sorted(
                    (cell for cell in testimony if isinstance(cell, Mapping) and cell.get("cellAltitude") == "scenario"),
                    key=lambda cell: cell.get("logicalOrder", 0),  # type: ignore[return-value,arg-type]
                )
            ]
            if sequence != fixture["expected"]["scenarioSequence"]:
                _fail("DECLARED_CHANGE_VERIFICATION_SCENARIO_SEQUENCE")
            if sequence[-1:] != [fixture["expected"]["terminalScenarioId"]]:
                _fail("DECLARED_CHANGE_VERIFICATION_SCENARIO_SEQUENCE")
            for condition in fixture["expected"]["outcomeAssertions"]:
                if _at(outcome, condition["path"]) != condition["value"]:
                    _fail("DECLARED_CHANGE_VERIFICATION_OUTCOME_ASSERTION")
        else:
            for path, expected in verification["expected"].items():
                if _at(outcome, path) != expected:
                    _fail("DECLARED_CHANGE_VERIFICATION_EXPECTED_PATH")
        results.append({
            "fixtureId": (fixture or {}).get("fixtureId"),
            "scenarioId": execution.get("outcome", {}).get("scenarioId"),  # type: ignore[union-attr]
            "disposition": "PASSED",
            "result": result,
        })
    return results


__all__ = ["resolve_change_verification", "verify_declared_change"]
