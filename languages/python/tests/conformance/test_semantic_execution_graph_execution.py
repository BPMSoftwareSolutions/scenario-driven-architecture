from __future__ import annotations

import copy
import hashlib
import json
from pathlib import Path
from typing import Any

from scenario_kernel.adapters import (
    SemanticExecutionGraphCompiler,
    build_semantic_execution_graph_overlay,
    canonical_graph_digest,
    create_declared_read_provider,
    create_mechanic_provider,
    create_platform_effect_provider,
    execute_semantic_execution_graph,
)
from scenario_kernel.platform.execution_graph import GraphExecutionContext

_PARITY_OVERLAY_RULE = [
    {
        "mechanicId": mechanic_id,
        "providerProfileId": profile_id,
        "providerProfileDigest": "sha256:" + "0" * 64,
        "implementationRef": "fixture",
    }
    for mechanic_id, profile_id in [
        ("sda-memory-scenario-loader.v1", "provider:parity.fold:body"),
        ("parity-compare", "provider:parity.compare"),
    ]
]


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


def test_carrier_callable_entry_executes_a_declared_graph() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())

    def body(element: object, _context: object) -> dict[str, object]:
        assert isinstance(element, dict)
        return {"outcomeValue": {"caseId": element["caseId"], "actual": element["actual"], "expected": element["expected"]}}

    def compare(results: object, _context: object) -> dict[str, object]:
        assert isinstance(results, list)
        return {
            "outcomeValue": {
                "passed": all(item["actual"] == item["expected"] for item in results),
                "cases": [item["caseId"] for item in results],
            }
        }

    result = execute_semantic_execution_graph(
        {},
        {"plan": fixture["plan"], "input": fixture["input"]},
        {
            "providers": {"provider:parity.fold:body": body, "provider:parity.compare": compare},
            "rootExecutionId": fixture["rootExecutionId"],
        },
    )

    assert result["disposition"] == "completed"
    assert result["outcome"] == {"passed": True, "cases": ["alpha", "beta", "gamma"]}
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


def test_nested_scenario_root_is_the_executing_scenario_input() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/graph-compilation-root-scope.sources.json"
    ).read_text())
    compiled = SemanticExecutionGraphCompiler().compile(fixture["sources"])
    graph = compiled["graph"]
    rule = [
        {
            "mechanicId": mechanic_id,
            "providerProfileId": "provider:root-scope",
            "providerProfileDigest": "sha256:" + "0" * 64,
            "implementationRef": "fixture-provider",
        }
        for mechanic_id in sorted({slot["mechanicId"] for slot in graph["requiredProviderSlots"]})
    ]

    result = execute_semantic_execution_graph(
        {"overlayBindings": rule, "rootExecutionId": fixture["execution"]["rootExecutionId"]},
        {"canonicalGraph": graph, "input": fixture["execution"]["input"]},
        {"providers": {"provider:root-scope": create_mechanic_provider()}},
    )

    assert result["disposition"] == "completed"
    assert result["outcome"] == fixture["execution"]["expectedOutcome"]
    assert result["observedPathDigest"] == fixture["execution"]["expectedObservedPathDigest"]


def test_a_step_entered_on_null_computes_from_null() -> None:
    # A decomposed transformation port is re-entered on the input it entered with,
    # a recorded null included, on the serial loop and the graph-v2 coordinator.
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/graph-execution-null-entering-input.sources.json"
    ).read_text(encoding="utf-8"))
    for declared in fixture["graphs"]:
        graph = SemanticExecutionGraphCompiler().compile({**fixture["sources"], **declared["declaration"]})["graph"]
        assert graph["graphType"] == declared["graphType"]
        assert canonical_graph_digest(graph) == declared["expectedGraphDigest"]
        assert len(graph["cells"]) == declared["expectedCellCount"]
        assert len(graph["edges"]) == declared["expectedEdgeCount"]
        rule = [
            {
                "mechanicId": mechanic_id,
                "providerProfileId": "provider:null-entering-input",
                "providerProfileDigest": "sha256:" + "0" * 64,
                "implementationRef": "fixture-provider",
            }
            for mechanic_id in sorted({slot["mechanicId"] for slot in graph["requiredProviderSlots"]})
        ]
        for execution in fixture["executions"]:
            result = execute_semantic_execution_graph(
                {"overlayBindings": rule, "rootExecutionId": fixture["rootExecutionId"]},
                {"canonicalGraph": graph, "input": execution["input"]},
                {"providers": {"provider:null-entering-input": create_mechanic_provider()}},
            )
            assert result["disposition"] == "completed", (declared["graphType"], execution["label"])
            assert result["outcome"] == execution["expectedOutcome"], (declared["graphType"], execution["label"], result["outcome"])


def test_execute_entry_backfills_a_missing_overlay_digest() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())
    plan = copy.deepcopy(fixture["plan"])
    del plan["realizationOverlay"]["canonicalGraphDigest"]
    configuration = {
        "rootExecutionId": fixture["rootExecutionId"],
        "providers": [
            {"providerProfileId": "provider:parity.fold:body", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "fold_body"},
            {"providerProfileId": "provider:parity.compare", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "compare"},
        ],
    }

    result = execute_semantic_execution_graph(
        configuration, {"plan": plan, "input": fixture["input"]}, {"sdaRoot": str(repository_root)}
    )

    assert result["disposition"] == "completed"
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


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


def test_overlay_builder_materializes_one_binding_per_required_slot() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())

    overlay = build_semantic_execution_graph_overlay(
        {"targetId": "python", "bindings": _PARITY_OVERLAY_RULE},
        {"canonicalGraph": fixture["plan"]["canonicalGraph"], "canonicalGraphDigest": fixture["plan"]["canonicalGraphDigest"]},
    )

    assert overlay["canonicalGraphDigest"] == fixture["plan"]["canonicalGraphDigest"]
    assert [
        (binding["slotId"], binding["cellId"], binding["mechanicId"]) for binding in overlay["providerBindings"]
    ] == [
        (slot["slotId"], slot["cellId"], slot["mechanicId"]) for slot in fixture["plan"]["canonicalGraph"]["requiredProviderSlots"]
    ]
    assert sorted(binding["providerProfileId"] for binding in overlay["providerBindings"]) == [
        "provider:parity.compare",
        "provider:parity.fold:body",
    ]


def test_execute_entry_builds_the_overlay_from_the_declared_binding_rule() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())
    plan = copy.deepcopy(fixture["plan"])
    del plan["realizationOverlay"]
    configuration = {
        "rootExecutionId": fixture["rootExecutionId"],
        "overlayBindings": _PARITY_OVERLAY_RULE,
        "providers": [
            {"providerProfileId": "provider:parity.fold:body", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "fold_body"},
            {"providerProfileId": "provider:parity.compare", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "compare"},
        ],
    }

    result = execute_semantic_execution_graph(
        configuration, {"plan": plan, "input": fixture["input"]}, {"sdaRoot": str(repository_root)}
    )

    assert result["disposition"] == "completed"
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


def test_execute_entry_accepts_a_compile_result_and_threads_the_case_input() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())
    configuration = {
        "rootExecutionId": fixture["rootExecutionId"],
        "overlayBindings": _PARITY_OVERLAY_RULE,
        "providers": [
            {"providerProfileId": "provider:parity.fold:body", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "fold_body"},
            {"providerProfileId": "provider:parity.compare", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "compare"},
        ],
    }
    compile_result = {
        "graph": fixture["plan"]["canonicalGraph"],
        "canonicalGraph": fixture["plan"]["canonicalGraph"],
        "canonicalGraphDigest": fixture["plan"]["canonicalGraphDigest"],
        "sourceMap": {},
        "input": fixture["input"],
    }

    carried = execute_semantic_execution_graph(configuration, compile_result, {"sdaRoot": str(repository_root)})
    assert carried["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"

    without_input = {key: value for key, value in compile_result.items() if key != "input"}
    from_context = execute_semantic_execution_graph(
        configuration, without_input, {"sdaRoot": str(repository_root), "rootInput": fixture["input"]}
    )
    assert from_context["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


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


def test_carrier_entry_admits_from_the_plan_catalog_for_the_kernel_native_contract_admission_mechanic() -> None:
    authority_digest = "sha256:" + "a" * 64
    admit: dict[str, Any] = {
        "cellId": "cell:admit",
        "semanticAddress": "fixture/cell:admit",
        "altitude": "mechanic",
        "parentCellId": None,
        "input": {"portId": "cell:admit:input", "contractId": "input.v1"},
        "execution": {
            "kind": "mechanic",
            "authorityId": "operation:sda-schema-contract-admission.v1",
            "authorityDigest": authority_digest,
            "protocolRef": "cell-execution-protocol.v1",
            "providerSlotId": "slot:cell:admit",
            "configuration": {
                "kind": "invoke-port",
                "portId": "admit",
                "binding": {
                    "platformCapabilityId": "sda-schema-contract-admission.v1",
                    "configuration": {"expression": {"op": "literal", "value": {"admitted": True}}},
                },
            },
        },
        "outcome": {"portId": "cell:admit:outcome", "contractId": "semantic-value.v1", "variants": ["SUCCESS"]},
        "sourcePointers": ["fixture.json#/cell:admit"],
        "sourceAuthorityDigests": [authority_digest],
        "terminal": True,
    }
    source: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v1",
        "graphId": "graph:native-admission",
        "graphVersion": "1.0.0",
        "rootCellId": "cell:admit",
        "authority": {
            "capabilityId": "native-admission",
            "authorityDigest": authority_digest,
            "sourceRefs": ["fixture.json"],
        },
        "cells": [admit],
        "edges": [],
        "decompositions": [],
        "edgeGroups": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": [{
            "slotId": "slot:cell:admit",
            "cellId": "cell:admit",
            "mechanicId": "sda-schema-contract-admission.v1",
            "profileConstraints": ["profile-bound"],
        }],
    }
    schema: dict[str, Any] = {
        "type": "object",
        "required": ["value"],
        "additionalProperties": False,
        "properties": {"value": {"type": "string", "minLength": 1}},
    }
    plan: dict[str, Any] = {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "target": "node",
        "canonicalGraph": source,
        "canonicalGraphDigest": canonical_graph_digest(source),
        "contractCatalog": {
            "contracts": {
                "input.v1": {
                    "schema": schema,
                    "schemaDigest": hashlib.sha256(
                        json.dumps(schema, separators=(",", ":")).encode("utf-8")
                    ).hexdigest(),
                }
            }
        },
    }
    configuration = {"targetId": "node", "overlayBindings": []}

    accepted = execute_semantic_execution_graph(configuration, {"plan": plan, "input": {"value": "ok"}})
    assert accepted["disposition"] == "completed"
    assert accepted["outcome"] == {"admitted": True}

    rejected = execute_semantic_execution_graph(configuration, {"plan": plan, "input": {"value": 7}})
    assert rejected["disposition"] == "rejected"
    assert rejected["outcomeVariant"] == "INPUT_REJECTED"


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
