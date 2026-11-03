from __future__ import annotations

import asyncio
import hashlib

import pytest

from scenario_kernel.adapters import load_memory_scenario


def _digest(content: str) -> str:
    return "sha256:" + hashlib.sha256(content.encode("utf-8")).hexdigest()


def _file(relative_path: str, content: str) -> dict[str, str]:
    return {"relativePath": relative_path, "content": content, "digest": _digest(content)}


BASE = "embodiments/cap-one/scenarios/demo-scenario/python"
BODY = BASE + "/body"


def _plan() -> dict[str, object]:
    return {
        "files": [
            _file(
                BODY + "/composition.py",
                "from .scenario import SCENARIO\n\n\ndef create_scenario(context):\n    return {'scenario': SCENARIO, 'context': context}\n",
            ),
            _file(BODY + "/scenario.py", "SCENARIO = 'demo'\n"),
        ],
        "receipts": [{"base": BASE, "plan": {"scenarioId": "demo"}}],
        "selectedScenarioId": "demo",
    }


def test_load_memory_scenario_compiles_a_body_from_the_resource_map() -> None:
    result = asyncio.run(load_memory_scenario(_plan()))
    assert result["create_scenario"]({"observer": None}) == {"scenario": "demo", "context": {"observer": None}}
    assert [access["id"] for access in result["accesses"]] == [
        "sidefx-memory://body/" + BODY + "/composition.py",
        "sidefx-memory://body/" + BODY + "/scenario.py",
    ]
    assert {module["id"] for module in result["modules"]} == {
        "sidefx-memory://body/" + BODY + "/composition.py",
        "sidefx-memory://body/" + BODY + "/scenario.py",
    }
    assert result["external_dependencies"] == []


def test_load_memory_scenario_rejects_a_digest_mismatch() -> None:
    plan = _plan()
    plan["files"][1]["digest"] = "sha256:" + "0" * 64
    with pytest.raises(RuntimeError, match="MEMORY_RESOURCE_DIGEST_MISMATCH"):
        asyncio.run(load_memory_scenario(plan))


def test_load_memory_scenario_rejects_a_duplicate_resource() -> None:
    plan = _plan()
    files = plan["files"]
    assert isinstance(files, list)
    files.append(dict(files[0]))
    with pytest.raises(RuntimeError, match="MEMORY_RESOURCE_COLLISION"):
        asyncio.run(load_memory_scenario(plan))


def test_load_memory_scenario_rejects_a_missing_selected_scenario() -> None:
    plan = _plan()
    plan["selectedScenarioId"] = "absent"
    with pytest.raises(RuntimeError, match="MEMORY_SELECTED_SCENARIO_MISSING"):
        asyncio.run(load_memory_scenario(plan))


def test_load_memory_scenario_rejects_an_unadmitted_declared_dependency() -> None:
    plan = _plan()
    files = plan["files"]
    assert isinstance(files, list)
    files.append(_file(BODY + "/pyproject.toml", '[project]\ndependencies = ["jsonschema==4.23.0"]\n'))
    with pytest.raises(RuntimeError, match="MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:jsonschema"):
        asyncio.run(load_memory_scenario(plan))


def test_load_memory_scenario_requires_the_admitted_dependency_to_be_installed() -> None:
    plan = _plan()
    files = plan["files"]
    assert isinstance(files, list)
    files.append(_file(BODY + "/pyproject.toml", '[project]\ndependencies = ["sda-conformance-not-installed"]\n'))
    plan["admittedExternalDependencies"] = [{"name": "sda-conformance-not-installed"}]
    with pytest.raises(RuntimeError, match="MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:sda-conformance-not-installed"):
        asyncio.run(load_memory_scenario(plan))
