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
