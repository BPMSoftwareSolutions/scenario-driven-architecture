from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from scenario_kernel.adapters import (
    canonical_graph_digest,
    create_declared_read_provider,
    create_mechanic_provider,
    create_platform_effect_provider,
    execute_semantic_execution_graph,
)
from scenario_kernel.platform.execution_graph import GraphExecutionContext


def test_pure_mechanic_provider_evaluates_scheduler_shaped_cells() -> None:
    provider = create_mechanic_provider()
    read = provider(
        {"carrier": {"value": 7}},
        GraphExecutionContext("g", "cell:path", "e", "re", None, {"op": "path", "from": "input", "path": "carrier.value"}),
    )
    assert read["outcomeValue"] == 7  # type: ignore[index]
    built = provider(
        {"value": 2},
        GraphExecutionContext(
            "g", "cell:object", "e", "re", None,
            {"op": "object", "fields": {"doubled": {"op": "path", "from": "input", "path": "value"}}},
            decomposition_input={"value": 2}, root_input={"value": 2},
        ),
    )
    assert built["outcomeValue"] == {"doubled": 2}  # type: ignore[index]
    identity = provider({"kept": True}, GraphExecutionContext("g", "cell:identity", "e", "re", None, None))
    assert identity["outcomeValue"] == {"kept": True}  # type: ignore[index]


def test_platform_effect_provider_dispatches_the_declared_effect_port() -> None:
    provider = create_platform_effect_provider({
        "effects": {"sda-governed-http-exchange-port.v1": lambda configuration, input_value, options, effect_context: {"observed": input_value}}
    })
    outcome = provider(
        {"request": 1},
        GraphExecutionContext(
            "g", "cell:effect", "e", "re", None,
            {"kind": "invoke-port", "portId": "p", "binding": {"platformCapabilityId": "sda-governed-http-exchange-port.v1", "configuration": {}}},
        ),
    )
    assert outcome["outcomeValue"] == {"observed": {"request": 1}}  # type: ignore[index]

    try:
        provider({}, GraphExecutionContext("g", "cell:unknown", "e", "re", None, {"kind": "invoke-port", "portId": "p", "binding": {"platformCapabilityId": "sda-unknown.v1"}}))
        raise AssertionError("expected MISSING_SDA_PLATFORM_CAPABILITY")
    except RuntimeError as error:
        assert "MISSING_SDA_PLATFORM_CAPABILITY" in str(error)


def test_declared_read_provider_executes_a_statement_declared_in_the_cell_binding() -> None:
    provider = create_declared_read_provider({
        "readQuery": lambda statement, options: {"truncated": False, "recordsets": [[{"graph_source": '{"answer":42}'}]]}
    })
    outcome = provider(
        {"payload": {"name": "alpha"}},
        GraphExecutionContext(
            "g", "cell:read", "e", "re", None,
            {"kind": "invoke-port", "portId": "p", "binding": {"configuration": {"statement": "SELECT graph_source", "resultColumn": "graph_source"}}},
        ),
    )
    assert outcome["outcomeValue"] == {"answer": 42}  # type: ignore[index]

    try:
        provider({}, GraphExecutionContext("g", "cell:empty", "e", "re", None, {}))
        raise AssertionError("expected DECLARED_READ_STATEMENT_MISSING")
    except RuntimeError as error:
        assert "DECLARED_READ_STATEMENT_MISSING" in str(error)


def test_carrier_callable_entry_resolves_providers_declared_in_the_configuration() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())
    configuration = {
        "rootExecutionId": fixture["rootExecutionId"],
        "providers": [
            {"providerProfileId": "provider:parity.fold:body", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "fold_body"},
            {"providerProfileId": "provider:parity.compare", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "compare"},
        ],
    }

    result = execute_semantic_execution_graph(
        configuration,
        {"plan": fixture["plan"], "input": fixture["input"]},
        {"sdaRoot": str(repository_root)},
    )

    assert result["disposition"] == "completed"
    assert result["outcome"] == {"passed": True, "cases": ["alpha", "beta", "gamma"]}
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


def test_carrier_entry_forwards_the_observation_sink() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json"
    ).read_text())

    def choose(value: object, _context: object) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": value, "outcomeVariant": value["route"]}

    def left(value: object, _context: object) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"selected": "LEFT", "requestId": value["requestId"]}}

    def right(value: object, _context: object) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"selected": "RIGHT", "requestId": value["requestId"]}}

    providers = {"portable:cell:choose": choose, "portable:cell:left": left, "portable:cell:right": right}
    observed: list[dict[str, object]] = []

    execute_semantic_execution_graph(
        {},
        {"plan": fixture["plan"], "input": fixture["input"]},
        {
            "providers": providers,
            "rootExecutionId": fixture["rootExecutionId"],
            "on_testimony": observed.append,
            "now": lambda: "2026-09-14T12:00:00.000000+00:00",
            "monotonic": lambda: 1.5,
        },
    )

    assert [entry.get("cellId") or entry.get("edgeId") for entry in observed] == [
        "cell:choose", "edge:left", "cell:left",
    ]
    assert observed[0]["startedAt"] == "2026-09-14T12:00:00.000000+00:00"
    assert observed[0]["durationMilliseconds"] == 0.0
    assert observed[0]["cellAltitude"] == "mechanic"


def test_carrier_entry_streams_redacted_provider_evidence_from_effect_cells() -> None:
    authority_digest = "sha256:" + "d" * 64
    effect_cell = {
        "cellId": "cell:exchange",
        "semanticAddress": "fixture/cell:exchange",
        "altitude": "provider",
        "parentCellId": None,
        "input": {"portId": "cell:exchange:input", "contractId": "exchange-input.v1"},
        "execution": {
            "kind": "invoke-port",
            "authorityId": "authority:cell:exchange",
            "authorityDigest": authority_digest,
            "protocolRef": "cell-execution-protocol.v1",
            "providerSlotId": "slot:cell:exchange",
            "configuration": {
                "kind": "invoke-port",
                "portId": "exchange",
                "binding": {"platformCapabilityId": "sda-governed-http-exchange-port.v1", "configuration": {}},
            },
        },
        "outcome": {"portId": "cell:exchange:outcome", "contractId": "exchange-evidence.v1", "variants": ["SUCCESS"]},
        "sourcePointers": ["fixture.json#/cell:exchange"],
        "sourceAuthorityDigests": [authority_digest],
        "terminal": True,
    }
    source: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v1",
        "graphId": "graph:governed-exchange",
        "graphVersion": "1.0.0",
        "rootCellId": "cell:exchange",
        "authority": {"capabilityId": "governed-exchange", "authorityDigest": authority_digest, "sourceRefs": ["fixture.json"]},
        "cells": [effect_cell],
        "edges": [],
        "decompositions": [],
        "edgeGroups": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": [{
            "slotId": "slot:cell:exchange",
            "cellId": "cell:exchange",
            "mechanicId": "sda-governed-http-exchange-port.v1",
            "profileConstraints": ["profile-bound"],
        }],
    }
    graph_digest = canonical_graph_digest(source)
    plan = {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "target": "python",
        "canonicalGraph": source,
        "canonicalGraphDigest": graph_digest,
        "realizationOverlay": {
            "overlayType": "execution-graph-realization-overlay.v1",
            "overlayId": "overlay:graph:governed-exchange:python",
            "graphId": "graph:governed-exchange",
            "canonicalGraphDigest": graph_digest,
            "targetId": "python",
            "providerBindings": [{
                "slotId": "slot:cell:exchange",
                "cellId": "cell:exchange",
                "mechanicId": "sda-governed-http-exchange-port.v1",
                "providerProfileId": "effect:exchange",
                "providerProfileDigest": "sha256:" + "0" * 64,
                "implementationRef": "conformance-effect-provider",
            }],
            "physicalCells": [],
            "physicalEdges": [],
        },
    }
    provider = create_platform_effect_provider({
        "effects": {
            "sda-governed-http-exchange-port.v1": lambda configuration, input_value, options, effect_context: {
                "reachedStage": "response-complete",
                "exchangeCount": 1,
                "transportDisposition": "completed",
                "redactionVerified": True,
                "httpStatus": 429,
                "allowedResponseHeaders": {"set-cookie": "super-secret-credential"},
                "responseBodyBytes": "super-secret-credential",
            }
        }
    })
    observed: list[dict[str, Any]] = []

    result = execute_semantic_execution_graph(
        {},
        {"plan": plan, "input": {"request": 1}},
        {
            "providers": {"effect:exchange": provider},
            "on_testimony": observed.append,
            "rootExecutionId": "governed-exchange.execution",
        },
    )

    assert result["disposition"] == "completed"
    assert len(observed) == 1
    assert observed[0]["cellAltitude"] == "provider"
    assert observed[0]["providerEvidence"] == {
        "reachedStage": "response-complete",
        "exchangeCount": 1,
        "transportDisposition": "completed",
        "redactionVerified": True,
        "httpStatus": 429,
    }
    assert "super-secret-credential" not in json.dumps(observed)
