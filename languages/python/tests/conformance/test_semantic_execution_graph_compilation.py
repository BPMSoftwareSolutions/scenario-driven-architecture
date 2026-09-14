from __future__ import annotations

import json
from pathlib import Path

from scenario_kernel.adapters import SemanticExecutionGraphCompiler, compile_semantic_execution_graph, canonical_graph_digest


def test_cross_target_graph_compilation_reproduces_the_canonical_graph_digest() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/graph-compilation.sources.json"
    ).read_text())

    compiled = SemanticExecutionGraphCompiler().compile(fixture["sources"])

    assert canonical_graph_digest(compiled["graph"]) == fixture["expectedGraphDigest"]
    assert len(compiled["graph"]["cells"]) == fixture["expectedCellCount"]
    assert len(compiled["graph"]["edges"]) == fixture["expectedEdgeCount"]


def test_provider_boundary_compiles_the_same_graph() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/graph-compilation.sources.json"
    ).read_text())

    compiled = compile_semantic_execution_graph({}, fixture["sources"])

    assert canonical_graph_digest(compiled["graph"]) == fixture["expectedGraphDigest"]


def test_compilation_provider_accepts_a_declared_authority_document() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    query = json.loads((
        repository_root / "examples/generic-capability/projected/query/conformance-query.json"
    ).read_text())

    compiled = compile_semantic_execution_graph(
        {}, {"capabilityId": query["capabilityId"], "authorityGraph": query["authorityGraph"]}
    )

    assert canonical_graph_digest(compiled["graph"]) == "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb"
    assert compiled["canonicalGraphDigest"] == "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb"
