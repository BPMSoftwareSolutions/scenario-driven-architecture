"""The resolver's declaration cache (docs/request-declaration-generation-cache.md, section 5).

The shared corpus is replayed against a counting source double; the evidence
shape every language reports, mutation isolation, the resident session's
generation source and cached-versus-uncached equivalence through the declared
compile seam are asserted here.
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
from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.declaration_cache import (
    DeclarationCache,
    DeclarationEnvelope,
    uncached_declarations,
)
from scenario_kernel.kernel.bootstrap.delivery_read import read_execution_delivery
from scenario_kernel.kernel.bootstrap.resident_session import DECLARATION_GENERATION_COLUMN, ResidentReadSession

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract
from .test_kernel_resident_delivery import ENVELOPE, _authority, _FakeDatabase, _resultset

_CORPUS = json.loads(
    (REPOSITORY_ROOT / "conformance" / "corpus" / "declaration-cache" / "vectors.v1.json").read_text(encoding="utf-8")
)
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

    def data_access(self, declarations: DeclarationEnvelope) -> DataAccess:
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

        return DataAccess(authority={}, read=read, declarations=declarations)


def _resolve(data_access: DataAccess, step: Mapping[str, Any]) -> None:
    if step["read"] == "execution-delivery":
        read_execution_delivery(data_access)
        return
    options = cast(Mapping[str, Any], step.get("options") or {})
    read_authority(
        data_access,
        copy.deepcopy(step["selection"]),
        retain_objects=bool(options.get("retainObjects", False)),
        resolution=str(options.get("resolution", "closure")),
        documents=bool(options.get("documents", False)),
    )


@pytest.mark.parametrize("vector", _CORPUS["vectors"], ids=lambda vector: vector["vectorId"])
def test_corpus_vector_reports_the_declared_evidence(vector: Mapping[str, Any]) -> None:
    cache = DeclarationCache()
    source = _CountingSource()
    for index, envelope in enumerate(vector["envelopes"]):
        declarations = cache.begin(envelope["generation"])
        data_access = source.data_access(declarations)
        source.source_reads = 0
        for step in envelope["resolve"]:
            _resolve(data_access, step)
        evidence = declarations.as_dict()
        expect = envelope["expect"]
        label = f"{vector['vectorId']}[{index}]"
        assert evidence["generationReused"] == expect["generationReused"], label
        assert evidence["resolved"] == expect["resolved"], label
        assert evidence["reused"] == expect["reused"], label
        assert evidence["read"] == expect["read"], label
        assert source.source_reads == expect["sourceReads"], label
        assert (evidence["generationDigest"] is None) == (envelope["generation"] is None), label


def test_corpus_counts_match_the_declared_vectors() -> None:
    assert len(_CORPUS["vectors"]) == _CORPUS["counts"]["total"]


def _conforms(value: object, types: list[str]) -> bool:
    for kind in types:
        if kind == "null" and value is None:
            return True
        if kind == "boolean" and isinstance(value, bool):
            return True
        if kind == "string" and isinstance(value, str):
            return True
        if kind == "integer" and isinstance(value, int) and not isinstance(value, bool):
            return True
        if kind == "number" and isinstance(value, (int, float)) and not isinstance(value, bool):
            return True
    return False


def test_evidence_block_has_the_declared_shape_and_balances() -> None:
    cache = DeclarationCache()
    source = _CountingSource()
    generation = {"declarationGeneration": "g1", "snapshotId": "s1"}
    for declared in (generation, copy.deepcopy(generation), None):
        declarations = cache.begin(declared)
        read_authority(source.data_access(declarations), {"capabilityId": "alpha"}, retain_objects=False, documents=False)
        evidence = declarations.as_dict()
        assert sorted(evidence) == sorted(_CORPUS["evidenceShape"])
        for member, types in _CORPUS["evidenceShape"].items():
            assert _conforms(evidence[member], types), member
        assert evidence["resolved"] == evidence["reused"] + evidence["read"]


def test_mutating_a_served_bundle_leaves_the_cached_entry_unchanged() -> None:
    cache = DeclarationCache()
    source = _CountingSource()

    def read() -> tuple[Any, DeclarationEnvelope]:
        declarations = cache.begin({"declarationGeneration": "g1"})
        bundle = read_authority(
            source.data_access(declarations), {"capabilityId": "alpha"}, retain_objects=False, documents=False
        )
        return bundle, declarations

    first, _ = read()
    cast(dict[str, Any], first.graph_source)["mutated"] = "by the first caller"
    served, _ = read()
    assert "mutated" not in served.graph_source
    cast(dict[str, Any], served.graph_source)["mutated"] = "by the second caller"
    again, declarations = read()
    assert "mutated" not in again.graph_source
    assert declarations.as_dict()["read"] == 0


def test_supplied_mechanics_are_returned_as_supplied_on_a_hit() -> None:
    cache = DeclarationCache()
    source = _CountingSource()
    mechanics = {"recordsets": [[]], **_IDENTITY}
    for _ in range(2):
        declarations = cache.begin({"declarationGeneration": "g1"})
        bundle = read_authority(
            source.data_access(declarations), {"capabilityId": "alpha"},
            retain_objects=False, documents=False, mechanics=mechanics,
        )
        assert bundle.mechanics is mechanics


# ---- The resident session reports the generation from its reuse row. ----


class _GenerationDatabase(_FakeDatabase):
    def __init__(self) -> None:
        super().__init__(_authority())
        self.declaration_generation: object = "declaration-generation-1"
        self.snapshot_id = "sha256:" + "a" * 64

    def result_sets(self, statement: str) -> list[dict[str, object]]:
        if "current_model" in statement:
            return [_resultset(
                ["estate_model_pk", "snapshot_id", "projection_id"], [(1, self.snapshot_id, "sha256:" + "b" * 64)]
            )]
        if "reuse_key" in statement and self.declaration_generation is not None:
            return [_resultset(
                ["reuse_key", DECLARATION_GENERATION_COLUMN], [(self.reuse_key, self.declaration_generation)]
            )]
        return super().result_sets(statement)


def _envelope_evidence(session: ResidentReadSession) -> dict[str, Any]:
    def execute(session_state: Any, evidence: Any) -> dict[str, Any]:
        return cast(DeclarationEnvelope, session_state.declarations).as_dict()

    return session.run_envelope(ENVELOPE, execute=execute)


def test_resident_session_reports_the_declared_generation_joined_with_the_pin() -> None:
    database = _GenerationDatabase()
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000,
        declaration_cache=DeclarationCache(),
    )
    first = _envelope_evidence(session)
    second = _envelope_evidence(session)
    database.snapshot_id = "sha256:" + "c" * 64
    repinned = _envelope_evidence(session)
    database.declaration_generation = "declaration-generation-2"
    regenerated = _envelope_evidence(session)
    assert re.fullmatch(r"sha256:[0-9a-f]{64}", first["generationDigest"])
    assert first["generationReused"] is False
    assert second["generationReused"] is True
    assert second["generationDigest"] == first["generationDigest"]
    assert repinned["generationReused"] is False
    assert regenerated["generationReused"] is False
    assert regenerated["generationDigest"] != repinned["generationDigest"]


def test_a_reuse_row_without_the_declared_column_reports_no_generation() -> None:
    database = _GenerationDatabase()
    database.declaration_generation = None
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000,
        declaration_cache=DeclarationCache(),
    )
    for _ in range(2):
        evidence = _envelope_evidence(session)
        assert evidence["generationDigest"] is None
        assert evidence["generationReused"] is None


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


def _boot_data_access(declarations: DeclarationEnvelope) -> DataAccess:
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

    return DataAccess(authority={}, read=read, declarations=declarations)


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
        data_access=_boot_data_access(declarations),
        session_evidence=ReadSessionEvidence(),
        read_query=lambda statement, options=None: {},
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
