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


def test_declared_outcome_variant_classifications_match_the_node_compiled_graph() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/graph-compilation-classification.sources.json"
    ).read_text())

    compiled = SemanticExecutionGraphCompiler().compile(fixture["sources"])
    graph = compiled["graph"]

    assert canonical_graph_digest(graph) == fixture["expectedGraphDigest"]
    assert len(graph["cells"]) == fixture["expectedCellCount"]
    assert len(graph["edges"]) == fixture["expectedEdgeCount"]
    classified = {
        cell["cellId"]: cell["outcome"]["variantClassifications"]
        for cell in graph["cells"]
        if "variantClassifications" in cell["outcome"]
    }
    assert classified == {
        "cell:mechanic:root.fold": {"SUCCESS": "success", "FAILURE": "failure", "CANCELLED": "failure"},
        "cell:scenario:root": {"SUCCESS": "success", "FAILURE": "failure"},
    }


def test_provider_boundary_compiles_the_same_graph() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/graph-compilation.sources.json"
    ).read_text())

    compiled = compile_semantic_execution_graph({}, fixture["sources"])

    assert canonical_graph_digest(compiled["graph"]) == fixture["expectedGraphDigest"]


def test_compiler_inlines_a_referenced_transformation_into_the_operation_cell() -> None:
    expression = {"op": "object", "fields": {"value": {"op": "literal", "value": 1}}}
    sources = {
        "capability": {"capabilityId": "referenced-transform", "rootScenarioId": "root"},
        "scenarios": [{
            "scenarioId": "root",
            "input": {"inputId": "in", "contract": {"contractId": "in.v1"}},
            "event": {"eventId": "event", "executionAuthorityId": "root.v1"},
            "outcome": {"outcomeId": "out", "contract": {"contractId": "out.v1"}, "terminal": True},
        }],
        "transitions": [],
        "executionAuthorities": [{
            "id": "root.v1",
            "owningScenarioId": "root",
            "operations": [{"kind": "invoke-port", "operationId": "root.op", "cellId": "cell:mechanic:root.op", "portId": "transform-port", "providerSlotId": "slot:root.op"}],
        }],
        "interfaceAuthority": {
            "interfaceAuthorityType": "consumer-interface-authority.v1",
            "portBindings": [{
                "portId": "transform-port",
                "platformCapabilityId": "sda-authority-transformation-port.v1",
                "configuration": {"transformationAuthorityRef": "semantic-transformation.authority.json", "transformationId": "t.v1"},
            }],
        },
        "semanticTransformations": [{"id": "t.v1", "expression": expression}],
    }

    compiled = SemanticExecutionGraphCompiler().compile(sources)

    cell = next(item for item in compiled["graph"]["cells"] if item["cellId"] == "cell:mechanic:root.op")
    assert cell["execution"]["configuration"]["binding"]["configuration"]["expression"] == expression
    assert canonical_graph_digest(compiled["graph"]) == "sha256:9e029bdb8a66d4f055525e5d68cf7c40f15733819a66ee7ceb923e9b041dba65"


def test_compilation_provider_accepts_a_declared_authority_document() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    query = json.loads((
        repository_root / "examples/generic-capability/projected/query/conformance-query.json"
    ).read_text())

    compiled = compile_semantic_execution_graph(
        {}, {"capabilityId": query["capabilityId"], "authorityGraph": query["authorityGraph"], "input": {"case": "alpha"}}
    )

    assert canonical_graph_digest(compiled["graph"]) == "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb"
    assert compiled["canonicalGraphDigest"] == "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb"
    assert compiled["canonicalGraph"] == compiled["graph"]
    assert compiled["input"] == {"case": "alpha"}
