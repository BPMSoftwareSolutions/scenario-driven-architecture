from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from scenario_kernel.adapters import execute_semantic_execution_graph
from scenario_kernel.adapters.declared_provider_operation import resolve_declared_provider

_REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
_FIXTURE = json.loads((
    _REPOSITORY_ROOT / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
).read_text())

_PROVIDER = {
    "providerProfileId": "constructor-profile",
    "language": "python",
    "module": "conformance/execution-graph/providers/declared_provider_fixture.py",
    "export": "connect",
    "factory": True,
    "operations": [{
        "operationId": "read",
        "parameters": [{"name": "input", "source": "input", "path": ""}],
        "program": [
            {
                "bind": "client",
                "invocation": "connect",
                "arguments": [{"op": "literal", "value": "fixture:"}],
                "release": {"invocation": "client.close"},
            },
            {
                "bind": "value",
                "invocation": "client.invoke",
                "arguments": [{"op": "path", "from": "scope", "path": "input"}],
            },
        ],
        "result": {"from": "value"},
    }],
}


def _configuration() -> tuple[dict, dict]:
    plan = copy.deepcopy(_FIXTURE["plan"])
    for binding in plan["realizationOverlay"]["providerBindings"]:
        binding["providerProfileId"] = "constructor-profile"
    return (
        {
            "rootExecutionId": _FIXTURE["rootExecutionId"],
            "providers": [
                _PROVIDER,
                {
                    "providerProfileId": "csharp-live-entry",
                    "language": "csharp",
                    "type": "Microsoft.Data.SqlClient.SqlConnection",
                    "method": ".ctor",
                    "assembly": "Microsoft.Data.SqlClient",
                    "factory": True,
                },
            ],
        },
        {"plan": plan, "input": copy.deepcopy(_FIXTURE["input"])},
    )


def test_carrier_shaped_declared_provider_merges_and_runs_a_constructor_operation() -> None:
    configuration, input_value = _configuration()

    result = execute_semantic_execution_graph(
        configuration,
        input_value,
        {
            "sdaRoot": str(_REPOSITORY_ROOT),
            "providers": {"registry-provider": lambda _input, _context=None: {"outcomeValue": None}},
        },
    )

    assert result["disposition"] == "completed"
    assert result["outcome"] == {"passed": True, "cases": ["alpha", "beta", "gamma"]}


def test_declared_provider_may_not_duplicate_a_registry_provider() -> None:
    configuration, input_value = _configuration()

    with pytest.raises(RuntimeError, match="PROVIDER_AUTHORITY_DUPLICATE:constructor-profile"):
        execute_semantic_execution_graph(
            configuration,
            input_value,
            {
                "sdaRoot": str(_REPOSITORY_ROOT),
                "providers": {"constructor-profile": lambda _input, _context=None: {"outcomeValue": None}},
            },
        )


def test_declared_provider_credential_resolves_from_the_input_data_source() -> None:
    entry = {
        "providerProfileId": "credential-profile",
        "language": "python",
        "module": "conformance/execution-graph/providers/declared_provider_fixture.py",
        "export": "connect",
        "factory": True,
        "operations": [{
            "operationId": "read",
            "parameters": [{
                "name": "connectionString",
                "source": "credential",
                "dataSource": {"idPath": "dataSource"},
                "connectionPath": "connection",
            }],
            "program": [
                {
                    "bind": "client",
                    "invocation": "connect",
                    "arguments": [{"op": "path", "from": "scope", "path": "connectionString"}],
                },
                {"bind": "value", "invocation": "client.read_prefix"},
            ],
            "result": {"from": "value"},
        }],
    }
    provider = resolve_declared_provider(entry, {}, {"sdaRoot": str(_REPOSITORY_ROOT)})

    outcome = provider({"dataSource": {"connection": "secret-connection"}}, None)

    assert outcome["outcomeValue"] == "secret-connection"


def test_declared_provider_resolves_an_installed_python_package() -> None:
    entry = {
        "providerProfileId": "pymysql-converters",
        "language": "python",
        "module": "pymysql.converters",
        "export": "escape_string",
        "operations": [{
            "operationId": "escape",
            "parameters": [{"name": "value", "source": "input", "path": "value"}],
            "program": [{
                "bind": "value",
                "invocation": "escape_string",
                "arguments": [{"op": "path", "from": "scope", "path": "value"}],
            }],
            "result": {"from": "value"},
        }],
    }
    provider = resolve_declared_provider(entry, {}, {})

    outcome = provider({"value": "O'R"}, None)

    assert outcome["outcomeValue"] == "O\\'R"


def _configuration_for(profile_id: str) -> tuple[dict, dict]:
    configuration, input_value = _configuration()
    for binding in input_value["plan"]["realizationOverlay"]["providerBindings"]:
        binding["providerProfileId"] = profile_id
    return configuration, input_value


def test_declared_provider_for_another_language_is_a_host_configuration_failure() -> None:
    configuration, input_value = _configuration_for("csharp-live-entry")

    with pytest.raises(RuntimeError, match="PROVIDER_LANGUAGE_UNAVAILABLE") as refusal:
        execute_semantic_execution_graph(
            configuration,
            input_value,
            {"sdaRoot": str(_REPOSITORY_ROOT)},
        )

    assert "csharp-live-entry" in str(refusal.value)
    assert "csharp" in str(refusal.value)
    assert "PROVIDER_BINDING_DIVERGENCE" not in str(refusal.value)


def test_missing_provider_entry_still_reports_binding_divergence() -> None:
    configuration, input_value = _configuration_for("missing-profile")

    with pytest.raises(RuntimeError, match="PROVIDER_BINDING_DIVERGENCE"):
        execute_semantic_execution_graph(
            configuration,
            input_value,
            {"sdaRoot": str(_REPOSITORY_ROOT)},
        )

_CONFIGURATION_SOURCE = json.loads((
    _REPOSITORY_ROOT / "conformance/execution-graph/fixtures/configuration-source.plan.v3.json"
).read_text())

# Each cell appends its own binding's statement to the trail it receives.
_TRAIL_OPERATION = {
    "parameters": [
        {"name": "trail", "source": "input", "path": ""},
        {"name": "statement", "source": "configuration"},
    ],
    "program": [
        {
            "bind": "client",
            "invocation": "connect",
            "arguments": [{
                "op": "join",
                "value": {"op": "array", "items": [
                    {"op": "path", "from": "scope", "path": "trail"},
                    {"op": "literal", "value": "/"},
                    {"op": "path", "from": "scope", "path": "statement"},
                ]},
            }],
        },
        {"bind": "value", "invocation": "client.read_prefix"},
    ],
    "result": {"from": "value"},
}

_ENCODED_OPERATION = {
    "parameters": [{"name": "statement", "source": "configuration", "encoding": "json-text"}],
    "program": [
        {
            "bind": "client",
            "invocation": "connect",
            "arguments": [{"op": "path", "from": "scope", "path": "statement"}],
        },
        {"bind": "value", "invocation": "client.read_prefix"},
    ],
    "result": {"from": "value", "encoding": "json-text"},
}


def _run_configuration_source_case(case_id: str, operation: dict) -> dict:
    declared = _CONFIGURATION_SOURCE["cases"][case_id]
    source = (
        {"plan": declared["plan"], "input": _CONFIGURATION_SOURCE["input"]}
        if "planFixture" not in declared
        else json.loads((
            _REPOSITORY_ROOT / "conformance/execution-graph/fixtures" / declared["planFixture"]
        ).read_text())
    )
    plan = copy.deepcopy(source["plan"])
    for binding in plan["realizationOverlay"]["providerBindings"]:
        binding["providerProfileId"] = _CONFIGURATION_SOURCE["providerProfileId"]
    provider = {**_PROVIDER, "providerProfileId": _CONFIGURATION_SOURCE["providerProfileId"],
                "operations": [{"operationId": "read", **operation}]}
    return execute_semantic_execution_graph(
        {"rootExecutionId": _CONFIGURATION_SOURCE["rootExecutionId"], "providers": [provider]},
        {"plan": plan, "input": copy.deepcopy(source["input"])},
        {"sdaRoot": str(_REPOSITORY_ROOT)},
    )


def _refusal_of(case_id: str, operation: dict) -> str:
    # A refusal reaches the caller as the failed run's outcome or, from a fold body, as the raised error.
    try:
        result = _run_configuration_source_case(case_id, operation)
    except RuntimeError as error:
        return str(error)
    assert result["disposition"] == "failed"
    return str(result["outcome"]["message"])


def test_configuration_source_runs_each_port_bindings_own_value() -> None:
    expected = _CONFIGURATION_SOURCE["cases"]["per-binding-value"]["expected"]

    result = _run_configuration_source_case("per-binding-value", _TRAIL_OPERATION)

    assert result["disposition"] == expected["disposition"]
    assert result["outcome"] == expected["outcome"]


def test_binding_without_the_declared_configuration_key_refuses() -> None:
    assert _refusal_of("missing-value", _TRAIL_OPERATION) == (
        _CONFIGURATION_SOURCE["cases"]["missing-value"]["expected"]["refusal"])


def test_configuration_object_declared_json_text_arrives_as_text() -> None:
    expected = _CONFIGURATION_SOURCE["cases"]["object-value"]["expected"]

    result = _run_configuration_source_case("object-value", _ENCODED_OPERATION)

    assert result["disposition"] == expected["disposition"]
    assert result["outcome"] == expected["outcome"]


def test_for_each_body_carries_no_binding_configuration_and_refuses() -> None:
    assert _refusal_of("fold-body", _TRAIL_OPERATION) == (
        _CONFIGURATION_SOURCE["cases"]["fold-body"]["expected"]["refusal"])
