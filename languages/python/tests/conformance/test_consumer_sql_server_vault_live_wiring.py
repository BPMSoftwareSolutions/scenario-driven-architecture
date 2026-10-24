from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from scenario_kernel.adapters import execute_semantic_execution_graph
from scenario_kernel.adapters.semantic_execution_graph_compiler import canonical_graph_digest
from scenario_kernel.kernel.bootstrap.credential_realization import create_platform_credential_store_realization
from scenario_kernel.kernel.bootstrap.credential_store import invoke_secret_vault
from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context

_REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
_CONNECTION_STRING = os.environ.get("SDA_PYODBC_TEST_CONNECTION")


class _IdentityKeystore:
    @staticmethod
    def wrap(key_bytes: bytes) -> bytes:
        return key_bytes

    @staticmethod
    def unwrap(wrapped_bytes: bytes) -> bytes:
        return wrapped_bytes


def _vault_context(tmp_path: Path, declared_locator: str):
    host_locator = tmp_path / "host" / "sfx" / "vault"
    context = create_governed_effect_context()
    context.vault_locator_bindings = {declared_locator: str(host_locator)}
    context.credential_store_realization = create_platform_credential_store_realization(
        keystore=_IdentityKeystore(), key_root=tmp_path / "keys", platform="conformance")
    return context


def _single_provider_plan() -> dict:
    digest = "sha256:" + "a" * 64
    graph = {
        "graphType": "sda-semantic-execution-graph.v1",
        "graphId": "graph:consumer-sql-live",
        "graphVersion": "1.0.0",
        "rootCellId": "cell:provider",
        "authority": {"capabilityId": "consumer-sql-live", "authorityDigest": digest, "sourceRefs": ["fixture.json"]},
        "cells": [{
            "cellId": "cell:provider",
            "semanticAddress": "fixture/cell:provider",
            "altitude": "provider",
            "parentCellId": None,
            "input": {"portId": "cell:provider:input", "contractId": "fixture-input.v1"},
            "execution": {
                "kind": "invoke-port",
                "authorityId": "authority:cell:provider",
                "authorityDigest": digest,
                "protocolRef": "cell-execution-protocol.v1",
                "providerSlotId": "slot:cell:provider",
                "configuration": {
                    "kind": "invoke-port",
                    "portId": "provider",
                    "binding": {"platformCapabilityId": "fixture-provider.v1", "configuration": {}},
                },
            },
            "outcome": {"portId": "cell:provider:outcome", "contractId": "fixture-outcome.v1", "variants": ["SUCCESS"]},
            "sourcePointers": ["fixture.json#/cell:provider"],
            "sourceAuthorityDigests": [digest],
            "terminal": True,
        }],
        "edges": [],
        "decompositions": [],
        "edgeGroups": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": [{
            "slotId": "slot:cell:provider",
            "cellId": "cell:provider",
            "mechanicId": "fixture-provider.v1",
            "profileConstraints": ["profile-bound"],
        }],
    }
    canonical_digest = canonical_graph_digest(graph)
    return {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "target": "python",
        "canonicalGraph": graph,
        "canonicalGraphDigest": canonical_digest,
        "realizationOverlay": {
            "overlayType": "execution-graph-realization-overlay.v1",
            "overlayId": "overlay:consumer-sql-live",
            "graphId": "graph:consumer-sql-live",
            "canonicalGraphDigest": canonical_digest,
            "targetId": "python",
            "providerBindings": [{
                "slotId": "slot:cell:provider",
                "cellId": "cell:provider",
                "mechanicId": "fixture-provider.v1",
                "providerProfileId": "sql-server-client",
                "providerProfileDigest": "sha256:" + "b" * 64,
                "implementationRef": "fixture",
            }],
            "physicalCells": [],
            "physicalEdges": [],
        },
    }


@pytest.mark.skipif(not _CONNECTION_STRING, reason="Set SDA_PYODBC_TEST_CONNECTION to run the live SQL Server consumer wiring test.")
def test_consumer_reads_from_sql_server_with_the_vault_connection_string(tmp_path: Path) -> None:
    declaration = json.loads((
        _REPOSITORY_ROOT / "conformance/corpus/declared-provider-credential/host-credential-authority.v1.json"
    ).read_text())
    declared = declaration["credentials"][0]
    declared_locator = declared["connection"]["storeLocator"]
    context = _vault_context(tmp_path, declared_locator)
    stored = invoke_secret_vault({
        "operation": "store",
        "storeLocator": declared_locator,
        "allowedReferenceNames": [declared["credentialReference"]],
        "maximumSecretBytes": 4096,
    }, {
        "referenceName": declared["credentialReference"],
        "secret": _CONNECTION_STRING,
    }, context)
    assert stored["disposition"] == "CREDENTIAL_STORED"
    applied = invoke_secret_vault({
        "operation": "apply",
        "storeLocator": declared_locator,
        "allowedReferenceNames": [declared["credentialReference"]],
        "referencePolicy": [{
            "referenceName": declared["credentialReference"],
            "requestingCapabilityIds": ["consumer-sql-live"],
            "endpointAuthorityDigests": ["consumer-sql-live-endpoint"],
            "effectScopes": ["consumer-sql-live-effect"],
            "injectionRule": {"id": "consumer-sql-live-rule", "headerName": "X-Consumer-Sql-Live"},
        }],
    }, {
        "credentialReference": declared["credentialReference"],
        "invocationIdentity": "consumer-sql-live-invocation",
        "requestingCapabilityId": "consumer-sql-live",
        "endpointAuthorityDigest": "consumer-sql-live-endpoint",
        "effectScope": "consumer-sql-live-effect",
    }, context)
    assert applied["disposition"] == "CREDENTIAL_BOUND"
    vault_value = context.credential_bindings[str(applied["opaqueBindingId"])]["credential"]
    assert vault_value == _CONNECTION_STRING

    provider_entry = {
        "providerProfileId": "sql-server-client",
        "language": "python",
        "module": "pyodbc",
        "export": "connect",
        "factory": True,
        "operations": [{
            "operationId": "read",
            "parameters": [
                {
                    "name": "connectionString",
                    "source": "credential",
                    "dataSource": {
                        "objectKind": "DATA_SOURCE",
                        "namespace": "sidefx:data-sources",
                        "idPath": "dataSource",
                    },
                    "connectionPath": "connection",
                },
                {"name": "statement", "source": "input", "path": "statement"},
                {"name": "input", "source": "input", "path": "input", "encoding": "json-text"},
                {"name": "resultColumn", "source": "input", "path": "resultColumn"},
            ],
            "program": [
                {
                    "bind": "connection",
                    "invocation": "connect",
                    "arguments": [{"op": "path", "from": "scope", "path": "connectionString"}],
                    "release": {"invocation": "connection.close"},
                },
                {
                    "bind": "cursor",
                    "invocation": "connection.cursor",
                    "release": {"invocation": "cursor.close"},
                },
                {
                    "invocation": "cursor.execute",
                    "arguments": [
                        {"op": "path", "from": "scope", "path": "statement"},
                        {"op": "path", "from": "scope", "path": "input"},
                    ],
                },
                {"bind": "row", "invocation": "cursor.fetchone"},
                {
                    "bind": "value",
                    "invocation": "row.$computed.$read",
                    "selector": {"op": "path", "from": "scope", "path": "resultColumn"},
                },
            ],
            "result": {"from": "value", "encoding": "json-text"},
        }],
    }
    sql_input = json.dumps({"principalId": "565de6d4-ebcd-408b-9359-04d21dc62183"}, separators=(",", ":"))
    plan = _single_provider_plan()

    def resolve_credential(parameter, input_value):
        connection = (input_value or {}).get("dataSource", {}).get("connection", {})
        assert connection.get("credentialReference") == declared["credentialReference"]
        assert connection.get("storeLocator") == declared["connection"]["storeLocator"]
        return vault_value

    result = execute_semantic_execution_graph(
        {"rootExecutionId": "consumer-sql-live.execution", "providers": [provider_entry]},
        {
            "plan": plan,
            "input": {
                "statement": "SELECT ? AS value",
                "input": sql_input,
                "resultColumn": 0,
                "dataSource": {"connection": declared["connection"]},
            },
        },
        {"sdaRoot": str(_REPOSITORY_ROOT), "resolveProviderCredential": resolve_credential},
    )

    assert result["disposition"] == "completed"
    assert result["outcome"]["principalId"] == "565de6d4-ebcd-408b-9359-04d21dc62183"
