"""The resolver's declaration cache (docs/request-declaration-generation-cache.md, section 5).

The corpus and the cache's own rules are conformance/suites/declaration-cache.v1.json.
What stays here is the cached-versus-uncached equivalence through the declared compile seam.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, cast

import pytest

from scenario_kernel.adapters.semantic_execution_graph_compilation_provider import (
    compile_semantic_execution_graph,
)
from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap.authority_read import read_authority
from scenario_kernel.kernel.bootstrap.command_carrier import execute_database_command
from scenario_kernel.kernel.bootstrap.declared_read_port import DeclaredReads
from scenario_kernel.kernel.bootstrap.declaration_cache import (
    DeclarationCache,
    DeclarationEnvelope,
    uncached_declarations,
)

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract

_IDENTITY = {
    "snapshotId": "snapshot:declaration-cache",
    "projectionDigest": "sha256:" + "0" * 64,
    "viewDefinitionDigest": "sha256:" + "1" * 64,
}


class _CountingSource:
    """Answers the declared reads and counts the capability-authority and
    execution-delivery reads it actually serves."""

    def __init__(self) -> None:
        self.source_reads = 0

    def reads(self, declarations: DeclarationEnvelope) -> DeclaredReads:
        def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
            if read_id == "capability-authority":
                self.source_reads += 1
                capability_id = cast(Mapping[str, Any], input_value).get("capabilityId")
                return {
                    "recordsets": [[{
                        "scenario_id": f"{capability_id}:root",
                        "graph_source": json.dumps({"capabilityId": capability_id}),
                    }]],
                    **_IDENTITY,
                }
            if read_id == "execution-delivery":
                self.source_reads += 1
                return {
                    "recordsets": [
                        [{
                            "configuration": json.dumps({
                                "capabilityId": "run-declared-graph",
                                "requestExpression": "request",
                                "resultExpression": "result",
                            }),
                            "provider_id": "declaration-cache-provider",
                        }],
                        [{"default_target": "declaration-cache-target"}],
                    ],
                    **_IDENTITY,
                }
            if read_id in ("capability-closure", "mechanic-definitions"):
                return {"recordsets": [[]], **_IDENTITY}
            raise RuntimeError("DECLARATION_CACHE_READ_NOT_DECLARED:" + read_id)

        return DeclaredReads(read=read, declarations=declarations)


# ---- Cached and uncached boots are equal (SLO-5). ----

_COMPILE_FIXTURE = json.loads(
    (REPOSITORY_ROOT / "conformance" / "execution-graph" / "fixtures"
     / "graph-compilation-capability-shaped.sources.json").read_text(encoding="utf-8")
)


def _capability_id(sources: Mapping[str, Any]) -> str:
    capability = sources.get("capability")
    return str(capability["capabilityId"]) if isinstance(capability, Mapping) else str(sources["capabilityId"])


def _root_scenario_id(sources: Mapping[str, Any]) -> str:
    capability = sources.get("capability")
    return str(capability["rootScenarioId"]) if isinstance(capability, Mapping) else str(sources["rootScenarioId"])


def _boot_reads(declarations: DeclarationEnvelope) -> DeclaredReads:
    sources = cast(Mapping[str, Any], _COMPILE_FIXTURE["sources"])

    def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        if read_id == "execution-delivery":
            return {
                "recordsets": [
                    [{
                        "configuration": json.dumps({
                            "capabilityId": "run-declared-graph",
                            "requestExpression": "request",
                            "resultExpression": "result",
                        }),
                        "provider_id": "test-provider",
                    }],
                    [{"default_target": "test-target"}],
                ],
                **_IDENTITY,
            }
        if read_id == "capability-authority":
            return {
                "recordsets": [[{"scenario_id": _root_scenario_id(sources), "graph_source": json.dumps(sources)}]],
                **_IDENTITY,
            }
        return {"recordsets": [[]], **_IDENTITY}

    return DeclaredReads(read=read, declarations=declarations)


def _compile_operations() -> dict[str, Any]:
    return {
        "operations": {
            "compile": {
                "object": "capability",
                "verb": "compile",
                "subject": True,
                "execution": "invocation",
                "subjectField": "capabilityId",
                "input": "optional",
                "inputType": True,
                "stopWhen": {"stateMember": "canonicalGraph"},
            }
        },
        "defaultView": "meaning",
        "defaultFormat": "text",
    }


def _boot(declarations: DeclarationEnvelope) -> tuple[dict[str, Any], dict[str, Any]]:
    result = execute_database_command(
        {
            "deliveryType": "sfx-command-delivery.v1",
            "operation": "capability compile",
            "request": {
                "object": "capability",
                "verb": "compile",
                "subject": _capability_id(cast(Mapping[str, Any], _COMPILE_FIXTURE["sources"])),
            },
        },
        sda_root=REPOSITORY_ROOT,
        reads=_boot_reads(declarations),
        command_operations=_compile_operations(),
        cli_invocation_contract=declared_cli_invocation_contract(),
    )
    return result, declarations.as_dict()


def _semantic(result: Mapping[str, Any]) -> dict[str, Any]:
    """Everything the caller receives except the evidence, which differs by design."""

    stripped = copy.deepcopy(dict(result))
    outcome = stripped.get("outcome")
    if isinstance(outcome, dict):
        outcome.pop("evidence", None)
    return stripped


def test_cached_and_uncached_boots_are_equal(monkeypatch: pytest.MonkeyPatch) -> None:
    def resolve_compile_mechanic(
        binding: Mapping[str, Any], sda_root: Path, *, invocation: str = "configuration"
    ) -> Callable[..., object]:
        return lambda configuration, state, port_context: compile_semantic_execution_graph(configuration, state)

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve_compile_mechanic)
    cache = DeclarationCache()
    generation = {"declarationGeneration": "g1", "snapshotId": _IDENTITY["snapshotId"]}
    uncached, _ = _boot(uncached_declarations())
    first, first_evidence = _boot(cache.begin(generation))
    cached, cached_evidence = _boot(cache.begin(copy.deepcopy(generation)))
    assert cached_evidence["generationReused"] is True
    assert cached_evidence["read"] == 0
    assert cached_evidence["reused"] > 0
    assert first_evidence["read"] > 0
    assert _semantic(first) == _semantic(uncached)
    assert _semantic(cached) == _semantic(uncached)
