"""Provider requirements Q1, as every kernel replays it.

conformance/corpus/provider-requirements/provider-requirements.v1.json: the
kernel's own sda-kernel-provider-requirements.v1 provider compiles a capability
as a delivery does, stops at the compiled plan, realizes its overlay with the
runner's execution configuration and the registry's rules, and answers each
provider binding and each bound profile's declared languages. The carrier's data
access is the declared compile harness's: the capability-authority read answers
the fixture's sources for every capability but run-declared-graph.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.mechanic_registry import read_python_mechanic_registry, resolve_scheduler_providers
from scenario_kernel.platform.provider_requirements_provider import create_provider_requirements_provider

from .repository_paths import REPOSITORY_ROOT

_CORPUS = json.loads((REPOSITORY_ROOT / "conformance" / "corpus" / "provider-requirements"
                      / "provider-requirements.v1.json").read_text(encoding="utf-8"))
_FIXTURE = json.loads((REPOSITORY_ROOT / "conformance" / "execution-graph" / "fixtures"
                       / "graph-compilation.sources.json").read_text(encoding="utf-8"))
_RUNNER = "run-declared-graph"
_SESSION_IDENTITY: dict[str, Any] = {
    "snapshotId": "snapshot:provider-requirements",
    "projectionDigest": "sha256:" + ("0" * 64),
    "viewDefinitionDigest": "sha256:" + ("1" * 64),
}


def _root_scenario_id(sources: dict[str, Any]) -> str:
    capability = sources.get("capability")
    return str(capability["rootScenarioId"]) if isinstance(capability, dict) else str(sources["rootScenarioId"])


def _runner(vector: dict[str, Any]) -> dict[str, Any]:
    return {
        "capabilityId": _RUNNER,
        "rootScenarioId": _RUNNER,
        "executionAuthorities": [{"owningScenarioId": _RUNNER, "operations": [
            {"kind": "invoke-port", "portId": "compile"}, {"kind": "invoke-port", "portId": "run"}]}],
        "interfaceAuthority": {"portBindings": [
            {"portId": "compile", "platformCapabilityId": "sda-semantic-execution-graph-compilation-port.v1",
             "configuration": {}},
            {"portId": "run", "platformCapabilityId": "sda-semantic-execution-graph-execution-port.v1",
             "configuration": {"overlayBindings": vector["runOverlayBindings"], "providers": vector["runProviders"]}}]},
    }


def _data_access(vector: dict[str, Any]) -> DataAccess:
    sources = _FIXTURE["sources"]
    runner = _runner(vector)

    def read(read_id: str, input_value: object = None, options: object = None) -> object:
        if read_id == "execution-delivery":
            return {"recordsets": [[{"configuration": json.dumps({"capabilityId": _RUNNER, "requestExpression": "request",
                                                                  "resultExpression": "result"}),
                                     "provider_id": "provider-requirements"}],
                                   [{"default_target": "provider-requirements-target"}]],
                    **_SESSION_IDENTITY}
        if read_id == "capability-authority":
            capability_id = input_value.get("capabilityId") if isinstance(input_value, dict) else None
            graph_source = runner if capability_id == _RUNNER else sources
            return {"recordsets": [[{"scenario_id": _root_scenario_id(graph_source),
                                     "graph_source": json.dumps(graph_source)}]], **_SESSION_IDENTITY}
        return {"recordsets": [[]], **_SESSION_IDENTITY}

    return DataAccess(authority={}, read=read)


@pytest.mark.parametrize("vector", _CORPUS["vectors"], ids=lambda vector: vector["vectorId"])
def test_provider_requirements(vector: dict[str, Any], tmp_path: Path) -> None:
    authority = tmp_path / "provider-authority.json"
    authority.write_text(json.dumps({"declaredProviders": vector["hostDeclaredProviders"]}), encoding="utf-8")
    provide = create_provider_requirements_provider({
        "dataAccess": _data_access(vector),
        "sdaRoot": str(REPOSITORY_ROOT),
        "providerAuthorityPath": str(authority),
    })
    expect = vector["expect"]
    if "errorCode" in expect:
        with pytest.raises(RuntimeError) as refusal:
            provide(json.loads(json.dumps(vector["request"])), None)
        assert str(refusal.value).split(":")[0] == expect["errorCode"], str(refusal.value)
        return
    answer = provide(json.loads(json.dumps(vector["request"])), None)["outcomeValue"]
    assert answer == expect["answer"]


def test_outside_a_deliverys_carrier_the_port_refuses() -> None:
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    with pytest.raises(RuntimeError, match="^PROVIDER_REQUIREMENTS_NOT_BOUND$"):
        providers["sda-kernel-provider-requirements.v1"]({"capabilityId": "graph-compilation-fixture"}, None)


def test_the_built_in_registry_binds_the_port_by_its_overlay_rule() -> None:
    rules = read_python_mechanic_registry(REPOSITORY_ROOT).get("overlayBindings", [])
    mechanic = "sda-kernel-provider-requirements.v1"
    assert any(rule.get("mechanicId") == mechanic and rule.get("providerProfileId") == mechanic for rule in rules)
