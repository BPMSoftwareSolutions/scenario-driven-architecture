from __future__ import annotations

import pytest

from scenario_kernel.platform.execution_graph import SemanticExecutionGraphScheduler, digest

DIGEST = "sha256:" + "a" * 64


def _plan() -> dict[str, object]:
    fold = {
        "cellId": "cell:for-each",
        "semanticAddress": "fixture/cell:for-each",
        "altitude": "mechanic",
        "parentCellId": None,
        "input": {"portId": "cell:for-each:input", "contractId": "request.v1"},
        "execution": {
            "kind": "mechanic",
            "authorityId": "operation:for-each",
            "authorityDigest": DIGEST,
            "protocolRef": "cell-execution-protocol.v1",
            "providerSlotId": "slot:fold:body",
            "configuration": {
                "collectionContractId": "cases.v1",
                "collectionValuePath": "/cases",
                "elementContractId": "case.v1",
                "bodyCapabilityId": "sda-memory-scenario-loader.v1",
                "maximumIterations": 10,
            },
        },
        "outcome": {
            "portId": "cell:for-each:outcome",
            "contractId": "results.v1",
            "variants": ["SUCCESS", "FAILURE"],
        },
        "sourcePointers": ["fixture.json#/cell:for-each"],
        "sourceAuthorityDigests": [DIGEST],
        "terminal": True,
    }
    graph = {
        "graphType": "sda-semantic-execution-graph.v1",
        "graphId": "graph:for-each",
        "graphVersion": "1.0.0",
        "rootCellId": "cell:for-each",
        "authority": {"capabilityId": "for-each", "authorityDigest": DIGEST, "sourceRefs": ["fixture.json"]},
        "cells": [fold],
        "edges": [],
        "decompositions": [],
        "edgeGroups": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": [
            {
                "slotId": "slot:fold:body",
                "cellId": "cell:for-each",
                "mechanicId": "sda-memory-scenario-loader.v1",
                "profileConstraints": ["deterministic"],
            }
        ],
    }
    graph_digest = digest(graph)
    return {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "canonicalGraph": graph,
        "canonicalGraphDigest": graph_digest,
        "realizationOverlay": {
            "overlayType": "execution-graph-realization-overlay.v1",
            "overlayId": "overlay:graph:for-each:python",
            "graphId": "graph:for-each",
            "canonicalGraphDigest": graph_digest,
            "targetId": "python",
            "providerBindings": [
                {
                    "slotId": "slot:fold:body",
                    "cellId": "cell:for-each",
                    "mechanicId": "sda-memory-scenario-loader.v1",
                    "providerProfileId": "provider:fold-body",
                    "providerProfileDigest": digest({}),
                    "implementationRef": "fixture-provider",
                }
            ],
            "physicalCells": [],
            "physicalEdges": [],
        },
    }


def _providers() -> dict[str, object]:
    return {"provider:fold-body": lambda element, context: {"outcomeValue": {"doubled": element["value"] * 2}}}


def test_for_each_folds_a_dynamic_collection_in_declared_order() -> None:
    scheduler = SemanticExecutionGraphScheduler(_plan(), _providers())
    result = scheduler.execute({"cases": [{"value": 1}, {"value": 2}, {"value": 3}]})
    assert result["disposition"] == "completed"
    assert result["outcome"] == [{"doubled": 2}, {"doubled": 4}, {"doubled": 6}]


def test_for_each_rejects_a_collection_over_its_declared_bound() -> None:
    scheduler = SemanticExecutionGraphScheduler(_plan(), _providers())
    with pytest.raises(RuntimeError, match="FOR_EACH_BOUND_EXCEEDED"):
        scheduler.execute({"cases": [{"value": 1}] * 11})


def test_for_each_rejects_a_non_collection_input() -> None:
    scheduler = SemanticExecutionGraphScheduler(_plan(), _providers())
    result = scheduler.execute({"cases": "not-an-array"})
    assert result["disposition"] == "failed"
    assert result["outcome"]["code"] == "FOR_EACH_COLLECTION_REJECTED"
