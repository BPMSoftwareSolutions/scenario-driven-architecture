"""Conformance for the governed platform-effect ports.

Mirrors the node and csharp effect-port conformance cases: the credential
binding port mints a one-use opaque binding from the governed effect context and
refuses unauthorized references; the exchange port refuses an unadmitted
endpoint before any transport.
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from scenario_kernel.adapters import create_platform_effect_provider
from scenario_kernel.platform.execution_graph import SemanticExecutionGraphScheduler, digest
from scenario_kernel.platform.governed_effect_ports import (
    bind_external_credential_reference,
    create_governed_effect_context,
    observe_governed_http_exchange,
)


def _context(credential: str = "secret"):
    return create_governed_effect_context({
        "credentialReader": lambda _reference: credential,
        "randomId": lambda: "fixed",
        "now": lambda: datetime(1970, 1, 1, tzinfo=timezone.utc),
    })


def _binding_request() -> dict[str, object]:
    return {
        "credentialReference": "RAPID_API_KEY",
        "invocationIdentity": "equity-market-price-evidence.v1",
        "requestingCapabilityId": "resolve-equity-market-price-evidence",
        "endpointAuthorityDigest": "sha256:endpoint",
        "effectScope": "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
        "effectLineage": [],
    }


def _credential_configuration() -> dict[str, object]:
    return {
        "credentialAuthorities": [{
            "referenceName": "RAPID_API_KEY",
            "source": "environment",
            "requestingCapabilityIds": ["resolve-equity-market-price-evidence"],
            "endpointAuthorityDigests": ["sha256:endpoint"],
            "effectScopes": ["ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY"],
            "injectionRule": {"id": "rapidapi-x-rapidapi-key.v1", "headerName": "X-RapidAPI-Key"},
        }]
    }


def test_credential_binding_mints_a_one_use_binding_from_the_effect_context() -> None:
    effect_context = _context()
    evidence = bind_external_credential_reference(
        _credential_configuration(), _binding_request(), {}, effect_context
    )
    assert evidence["disposition"] == "BOUND"
    assert evidence["credentialInjectionRuleId"] == "rapidapi-x-rapidapi-key.v1"
    binding_id = evidence["opaqueBindingId"]
    assert binding_id.startswith("opaque-credential-binding:")
    assert effect_context.credential_bindings[binding_id]["credential"] == "secret"


def test_credential_binding_rejects_an_unauthorized_reference() -> None:
    payload = _binding_request()
    payload["requestingCapabilityId"] = "some-other-capability"
    evidence = bind_external_credential_reference(
        _credential_configuration(), payload, {}, _context()
    )
    assert evidence["disposition"] == "IDENTITY_MISMATCH"


def test_governed_exchange_rejects_an_unadmitted_endpoint_without_network() -> None:
    payload = {
        "requestUrl": "not-a-url",
        "method": "GET",
        "endpointAuthorityDigest": "sha256:endpoint",
        "requestBodyText": "",
        "timeoutMilliseconds": 1000,
        "maxResponseBytes": 1024,
        "safeHeaders": {},
        "allowedResponseHeaders": [],
    }
    evidence = observe_governed_http_exchange({"endpointAuthorities": []}, payload, {}, _context())
    assert evidence["disposition"] == "rejected-endpoint"
    assert evidence["reachedStage"] == "endpoint-admission"


def _effect_plan() -> dict[str, Any]:
    authority_digest = "sha256:" + "c" * 64

    def cell(cell_id: str, altitude: str, *, terminal: bool = False) -> dict[str, Any]:
        return {
            "cellId": cell_id,
            "semanticAddress": f"fixture/{cell_id}",
            "altitude": altitude,
            "parentCellId": None,
            "input": {"portId": f"{cell_id}:input", "contractId": "governed-http-exchange-input.v1"},
            "execution": {
                "kind": "invoke-port",
                "authorityId": f"authority:{cell_id}",
                "authorityDigest": authority_digest,
                "protocolRef": "cell-execution-protocol.v1",
                "providerSlotId": f"slot:{cell_id}",
                "configuration": {
                    "kind": "invoke-port",
                    "portId": "exchange",
                    "binding": {
                        "platformCapabilityId": "sda-governed-http-exchange-port.v1",
                        "configuration": {"endpointAuthorities": []},
                    },
                },
            },
            "outcome": {"portId": f"{cell_id}:outcome", "contractId": "governed-http-exchange-evidence.v1", "variants": ["SUCCESS"]},
            "sourcePointers": [f"fixture.json#/{cell_id}"],
            "sourceAuthorityDigests": [authority_digest],
            **({"terminal": True} if terminal else {}),
        }

    graph: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v1",
        "graphId": "graph:governed-exchange",
        "graphVersion": "1.0.0",
        "rootCellId": "cell:provider-exchange",
        "authority": {"capabilityId": "governed-exchange", "authorityDigest": authority_digest, "sourceRefs": ["fixture.json"]},
        "cells": [
            cell("cell:provider-exchange", "provider"),
            cell("cell:physical-exchange", "physical", terminal=True),
        ],
        "edges": [{
            "edgeId": "edge:provider-to-physical",
            "kind": "sequence",
            "from": {"cellId": "cell:provider-exchange", "portId": "cell:provider-exchange:outcome"},
            "to": {"cellId": "cell:physical-exchange", "portId": "cell:physical-exchange:input"},
            "edgeContractId": "governed-http-exchange-evidence.v1",
            "authorityDigest": authority_digest,
            "sourcePointers": ["fixture.json#/edge:provider-to-physical"],
        }],
        "decompositions": [],
        "edgeGroups": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": [],
    }
    graph_digest = digest(graph)
    return {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "canonicalGraph": graph,
        "canonicalGraphDigest": graph_digest,
        "realizationOverlay": {
            "overlayType": "execution-graph-realization-overlay.v1",
            "overlayId": "overlay:graph:governed-exchange:python",
            "graphId": "graph:governed-exchange",
            "canonicalGraphDigest": graph_digest,
            "targetId": "python",
            "providerBindings": [
                {
                    "slotId": f"slot:{cell_id}",
                    "cellId": cell_id,
                    "mechanicId": "sda-governed-http-exchange-port.v1",
                    "providerProfileId": "effect:exchange",
                    "providerProfileDigest": digest({}),
                    "implementationRef": "conformance-effect-provider",
                }
                for cell_id in ("cell:provider-exchange", "cell:physical-exchange")
            ],
            "physicalCells": [],
            "physicalEdges": [],
        },
    }


def test_provider_and_physical_testimony_carries_only_the_bounded_exchange_evidence() -> None:
    payload: dict[str, Any] = {
        "requestUrl": "not-a-url",
        "method": "GET",
        "endpointAuthorityDigest": "sha256:endpoint",
        "requestBodyText": "super-secret-credential",
        "timeoutMilliseconds": 1000,
        "maxResponseBytes": 1024,
        "safeHeaders": {"authorization": "super-secret-credential"},
        "allowedResponseHeaders": [],
    }
    provider = create_platform_effect_provider({
        "effects": {"sda-governed-http-exchange-port.v1": observe_governed_http_exchange},
        "effectContext": _context(),
    })

    result = SemanticExecutionGraphScheduler(_effect_plan(), {"effect:exchange": provider}).execute(payload)

    cells = result["cellTestimony"]
    assert [item["cellAltitude"] for item in cells] == ["provider", "physical"]
    assert [item["providerEvidence"] for item in cells] == [{
        "reachedStage": "endpoint-admission",
        "exchangeCount": 0,
        "transportDisposition": "denied",
        "redactionVerified": True,
        "httpStatus": 0,
    }] * 2

    serialized = json.dumps(cells)
    assert "super-secret-credential" not in serialized
    for excluded in (
        "allowedResponseHeaders", "effectLineage", "lineageId",
        "requestBodyHash", "responseBodyBytes", "contractId", "timing",
    ):
        assert excluded not in serialized
