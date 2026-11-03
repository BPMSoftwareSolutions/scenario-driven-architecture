"""The Python physical entry's carrier contract and live parity."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.boot_credential import release_boot_credential
from scenario_kernel.kernel.bootstrap.observation import create_observation_filter, create_testimony_sink
from scenario_kernel.kernel.bootstrap.runtime_configuration import read_kernel_boot_configuration

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract

SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST = (
    "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba"
)
SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST = (
    "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931"
)
SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST = (
    "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de"
)

def _connection_available() -> bool:
    try:
        boot = read_kernel_boot_configuration()
        release_boot_credential(
            reference_name=boot.connection_credential_reference, vault=boot.credential_vault
        )
        return True
    except Exception:  # noqa: BLE001 - the marker only gates the live tests
        return False


requires_connection = pytest.mark.skipif(
    not _connection_available(),
    reason="the declared credential vault does not release the boot credential",
)


@requires_connection
@pytest.mark.parametrize("profile,json_output,full", [("human", False, False), ("evidence", False, True), ("human", True, True)])
def test_output_policy_defers_only_unused_projections_and_keeps_testimony(profile, json_output, full):
    from scenario_kernel.kernel.bootstrap.command_timeline import CommandTimeline

    timeline = CommandTimeline(io.StringIO(), False)
    with timeline.open("test-command"):
        delivery = bootstrap_entry.execute_kernel_command(
            {"deliveryType": "sfx-command-delivery.v1", "operation": "observe",
             "request": {"object": "capability", "verb": "observe", "subject": "say-hello-world", "input": {}, "display": True}},
            boot_configuration=read_kernel_boot_configuration(),
            output_context={"profile": profile, "json": json_output, "trace": True})
    outcome = delivery["outcome"]
    assert "hello-world-greeting" in json.dumps(outcome["display"]["document"])
    assert outcome["result"]["outcome"]["payload"]["message"] == "Hello, World!"
    assert outcome["result"]["cellTestimony"]
    assert outcome["result"]["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    assert ("overlay" in outcome) == full
    assert ("story" in outcome) == full
    assert outcome["evidence"]["outputExperience"]["materialize"]["observationProjection"] == full
    phases = [row["phase"] for row in timeline.snapshot()]
    assert ("observation-projection" in phases) == full
    assert ("observation-projection:deferred" in phases) == (not full)
    assert "session-rollback-and-close" in phases


@requires_connection
@pytest.mark.parametrize("verb,expected_exit", [("observe", 0), ("unknown-operation", 2)])
def test_machine_presentation_without_capture_emits_no_timing(verb, expected_exit, monkeypatch):
    monkeypatch.delenv("SFX_TIMING_CAPTURE", raising=False)
    output, errors = io.StringIO(), io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["capability", verb, "say-hello-world", "--input", "{}", "--json", "--trace"],
        stdout=output, stderr=errors)
    assert code == expected_exit, errors.getvalue()
    assert not any(line.startswith("SFX_TIMING ") for line in errors.getvalue().splitlines())
    if expected_exit == 0:
        value = json.loads(output.getvalue())
        assert value["result"]["outcome"]["payload"]["message"] == "Hello, World!"
        assert value["result"]["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    else:
        assert "COMMAND_REJECTED" in errors.getvalue()


@requires_connection
@pytest.mark.parametrize("verb,expected_exit", [("observe", 0), ("unknown-operation", 2)])
def test_human_grammar_and_delivery_hold_one_pin_and_close_it_on_denial(verb, expected_exit, monkeypatch):
    monkeypatch.setenv("SFX_TIMING_CAPTURE", "1")
    output, errors = io.StringIO(), io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["capability", verb, "say-hello-world", "--input", "{}", "--json", "--trace"],
        stdout=output, stderr=errors)
    assert code == expected_exit, errors.getvalue()
    spans = [json.loads(line[11:]) for line in errors.getvalue().splitlines() if line.startswith("SFX_TIMING ")]
    completed = [row for row in spans if row["status"] != "started"]
    for phase in ("database-connect", "session-setup-pin-and-reader", "session-rollback-and-close", "command-vocabulary"):
        assert sum(row["phase"] == phase for row in completed) == 1
    session = next(row for row in completed if row["phase"] == "database-session")
    grammar = next(row for row in completed if row["phase"] == "command-vocabulary")
    assert grammar["parentSpanId"] == session["spanId"]
    if expected_exit == 0:
        value = json.loads(output.getvalue())
        assert value["result"]["outcome"]["payload"]["message"] == "Hello, World!"
        assert value["result"]["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    else:
        assert not any(row["phase"] == "executeDeclaredGraph" for row in completed)


_DECLARED_OPERATIONS = {
    "operations": {
        "invoke": {
            "object": "capability", "subject": True, "input": "required",
            "inputType": True, "display": True,
        },
        "observe": {
            "object": "capability", "subject": True, "input": "required",
            "inputType": True, "display": True, "observationAltitudes": True, "formats": True,
        },
    },
    "defaultView": "meaning",
    "defaultFormat": "text",
}


def _entry_command(*arguments: str) -> list[str]:
    return [sys.executable, "-m", "scenario_kernel.kernel.bootstrap.entry", *arguments]


def _entry_environment(*, observe: bool = False) -> dict[str, str]:
    environment = dict(os.environ)
    source_root = str(REPOSITORY_ROOT / "languages" / "python" / "src")
    existing = environment.get("PYTHONPATH")
    environment["PYTHONPATH"] = source_root if not existing else source_root + os.pathsep + existing
    if observe:
        environment["SIDEFX_OBSERVE"] = "1"
    else:
        environment.pop("SIDEFX_OBSERVE", None)
    return environment


def test_physical_entry_writes_utf8_even_with_legacy_redirected_streams() -> None:
    environment = _entry_environment()
    environment["PYTHONIOENCODING"] = "cp1252:strict"
    script = """
import sys
from scenario_kernel.kernel.bootstrap import entry
entry.restrict_memory_process = lambda root: {}
def deliver(argv):
    print('\\u2713 \\u96ea')
    print('\\u2717 \\u96ea', file=sys.stderr)
    return 0
entry.run_kernel_entry = deliver
raise SystemExit(entry.main([]))
"""
    result = subprocess.run([sys.executable, "-c", script], env=environment, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    assert result.stdout.decode("utf-8").strip() == "\u2713 \u96ea"
    assert result.stderr.decode("utf-8").strip() == "\u2717 \u96ea"


def test_observation_filter_keeps_only_declared_telemetry_members() -> None:
    authority = {
        "observationFields": ["observationType", "cellId", "durationMilliseconds"],
        "entryFields": ["status", "text"],
        "objectFields": {"display": ["entry"], "providerEvidence": ["reachedStage", "exchangeCount"]},
    }
    apply_filter = create_observation_filter(authority)
    filtered = apply_filter(
        {
            "observationType": "cell-execution-testimony.v1",
            "cellId": "cell:test",
            "durationMilliseconds": 0.5,
            "inputDigest": "sha256:secret",
            "display": {"entry": {"status": "completed", "text": "cell:test", "admission": "admitted"}},
            "providerEvidence": {"reachedStage": "response-complete", "secret": "credential"},
        }
    )
    assert filtered == {
        "observationType": "cell-execution-testimony.v1",
        "cellId": "cell:test",
        "durationMilliseconds": 0.5,
        "display": {"entry": {"status": "completed", "text": "cell:test"}},
        "providerEvidence": {"reachedStage": "response-complete"},
    }
    assert "secret" not in json.dumps(filtered)


def test_testimony_sink_admits_only_selected_altitudes_and_declared_edges() -> None:
    observed: list[dict[str, object]] = []
    altitudes = {"scenario"}
    sink = create_testimony_sink(
        altitudes,
        {"cell:scenario": "scenario", "cell:mechanic": "mechanic"},
        lambda: False,
        observed.append,
    )
    sink({"testimonyType": "cell-execution-testimony.v1", "cellId": "cell:mechanic", "cellAltitude": "mechanic"})
    sink({"testimonyType": "cell-execution-testimony.v1", "cellId": "cell:scenario", "cellAltitude": "scenario"})
    sink(
        {
            "testimonyType": "edge-execution-testimony.v1",
            "edgeId": "edge:mechanic",
            "destinationCellId": "cell:mechanic",
            "admissionDisposition": "admitted",
        }
    )
    sink(
        {
            "testimonyType": "edge-execution-testimony.v1",
            "edgeId": "edge:scenario",
            "destinationCellId": "cell:scenario",
            "admissionDisposition": "admitted",
        }
    )
    assert [entry.get("cellId") or entry.get("edgeId") for entry in observed] == ["cell:scenario", "edge:scenario"]
    assert all(entry.get("observedAt") for entry in observed)


def test_carrier_grammar_matches_the_declared_command_vocabulary() -> None:
    parsed = bootstrap_entry.parse_carrier(
        ["capability", "invoke", "say-hello-world", "--input", "{}", "--json"],
        _DECLARED_OPERATIONS,
        declared_cli_invocation_contract(),
    )
    assert parsed.verb == "invoke"
    assert parsed.request is not None
    assert parsed.request["object"] == "capability"
    assert parsed.request["subject"] == "say-hello-world"
    assert parsed.values["json"] is True
    assert "input" not in parsed.request


def test_carrier_grammar_admits_observe_altitudes_and_rejects_misuse() -> None:
    parsed = bootstrap_entry.parse_carrier(
        ["capability", "observe", "say-hello-world", "--input", "{}", "--trace"],
        _DECLARED_OPERATIONS,
        declared_cli_invocation_contract(),
    )
    assert parsed.request is not None
    assert parsed.request["observationAltitudes"] == declared_cli_invocation_contract()["traceObservationAltitudes"]
    with pytest.raises(bootstrap_entry.KernelCarrierError) as error:
        bootstrap_entry.parse_carrier(
            ["capability", "invoke", "say-hello-world", "--trace"], _DECLARED_OPERATIONS, declared_cli_invocation_contract()
        )
    assert error.value.code == "OPTION_NOT_APPLICABLE"
    assert error.value.exit_code == 2


def test_usage_failures_exit_two_without_a_connection() -> None:
    assert bootstrap_entry.run_kernel_entry(["--help"]) == 0
    assert bootstrap_entry.run_kernel_entry(["--not-an-option"]) == 2
    with pytest.raises(bootstrap_entry.KernelCarrierError) as error:
        bootstrap_entry.parse_carrier(["capability", "invoke"], _DECLARED_OPERATIONS, declared_cli_invocation_contract())
    assert error.value.exit_code == 2
    with pytest.raises(bootstrap_entry.KernelCarrierError) as rejected:
        bootstrap_entry.parse_carrier(["capability", "fly", "say-hello-world"], _DECLARED_OPERATIONS, declared_cli_invocation_contract())
    assert rejected.value.code == "COMMAND_REJECTED"


# The host-style JSON input binding (U13): the declared CLI input mapping and
# the declared input contract admission, mirrored across the three carriers.

HELLO_CONTRACT = "hello-world-request.v1"
HELLO_SCHEMA = {
    "$id": "https://schemas.example/hello-world-request.v1.schema.json",
    "type": "object",
    "required": ["contractId", "payload"],
    "additionalProperties": False,
    "properties": {
        "contractId": {"const": HELLO_CONTRACT},
        "payload": {
            "type": "object",
            "required": ["name"],
            "additionalProperties": False,
            "properties": {"name": {"type": "string", "minLength": 1}},
        },
    },
}
EQUITY_CONTRACT = "live-equity-price-request.v1"
EQUITY_SCHEMA = {
    "$id": "https://schemas.example/live-equity-price-request.v1.schema.json",
    "type": "object",
    "required": ["contractId", "payload"],
    "properties": {
        "contractId": {"const": EQUITY_CONTRACT},
        "payload": {
            "type": "object",
            "required": ["symbol", "region"],
            "properties": {"symbol": {"type": "string", "minLength": 1}, "region": {"type": "string", "minLength": 1}},
        },
    },
}
HELLO_INPUT = {"type": "text", "contract": HELLO_CONTRACT, "path": "payload.name"}
EQUITY_INPUT = {
    "type": "text",
    "contract": EQUITY_CONTRACT,
    "path": "payload.symbol",
    "fields": {"payload.region": "US"},
}
GREETING_EXPRESSION = {
    "op": "format",
    "template": "Hello {name}!",
    "values": {"name": {"op": "path", "from": "scenarioInput", "path": "payload.name"}},
}


def _graph_source_with_catalog(contract_id: str, schema: object, declared: object | None) -> dict[str, object]:
    return {
        "interfaceAuthority": {
            "interfaces": (
                [{"kind": "cli", "configuration": {"input": declared}}] if declared is not None else []
            )
        },
        "contractAuthorities": {"contracts": {contract_id: {"schema": schema, "schemaId": schema["$id"]}}},
    }


def _bind_input(declared: object | None, graph_source: object | None, value: object) -> object:
    from scenario_kernel.kernel.bootstrap.invocation_boot import _canonical_input

    return _canonical_input({"inputType": "json", "input": value}, {"input": declared}, graph_source)


def test_json_object_input_binds_through_the_declared_cli_mapping() -> None:
    from scenario_kernel.adapters.semantic_transformation_evaluator import evaluate

    bound = _bind_input(HELLO_INPUT, _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT),
                        {"name": "Sidney"})
    assert bound == {"contractId": HELLO_CONTRACT, "payload": {"name": "Sidney"}}
    assert evaluate(GREETING_EXPRESSION, {"scenarioInput": bound}) == "Hello Sidney!"


def test_json_string_input_binds_the_scalar_at_the_declared_leaf() -> None:
    from scenario_kernel.adapters.semantic_transformation_evaluator import evaluate

    source = _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT)
    parsed = _bind_input(HELLO_INPUT, source, "Sidney")
    assert parsed == {"contractId": HELLO_CONTRACT, "payload": {"name": "Sidney"}}
    assert evaluate(GREETING_EXPRESSION, {"scenarioInput": parsed}) == "Hello Sidney!"
    quoted = _bind_input(HELLO_INPUT, source, '"Sidney"')
    assert quoted == {"contractId": HELLO_CONTRACT, "payload": {"name": "Sidney"}}


def test_json_wrong_shape_is_refused_never_hello_null() -> None:
    from scenario_kernel.kernel.bootstrap.invocation_boot import CapabilityInputError

    with pytest.raises(CapabilityInputError) as error:
        _bind_input(HELLO_INPUT, _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT),
                    {"nome": "Sidney"})
    assert error.value.args[0].startswith("CAPABILITY_INPUT_JSON_REJECTED")


def test_json_empty_object_is_refused_never_hello_null() -> None:
    from scenario_kernel.kernel.bootstrap.invocation_boot import CapabilityInputError

    with pytest.raises(CapabilityInputError) as error:
        _bind_input(HELLO_INPUT, _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT), {})
    assert error.value.args[0].startswith("CAPABILITY_INPUT_JSON_REJECTED")


# U13b: the binding and admission gate execution, never compilation. A
# compile-only invocation (the declared stop) keeps the parsed value verbatim,
# so an empty or wrong-shaped document neither refuses nor binds.


def test_compile_only_keeps_the_parsed_value_without_binding_or_admission() -> None:
    from scenario_kernel.kernel.bootstrap.invocation_boot import _canonical_input

    source = _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT)
    for raw, expected in (
        ({"nome": "Sidney"}, {"nome": "Sidney"}),
        ({}, {}),
        ({"name": "Sidney"}, {"name": "Sidney"}),
    ):
        bound = _canonical_input(
            {"inputType": "json", "input": raw}, {"input": HELLO_INPUT}, source, bind_declared_input=False
        )
        assert bound == expected


def test_compile_only_still_refuses_unparseable_json_text() -> None:
    from scenario_kernel.kernel.bootstrap.invocation_boot import CapabilityInputError, _canonical_input

    with pytest.raises(CapabilityInputError) as error:
        _canonical_input(
            {"inputType": "json", "input": "Sidney"}, {"input": HELLO_INPUT},
            _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT), bind_declared_input=False
        )
    assert error.value.args[0] == "CAPABILITY_INPUT_JSON_REJECTED"


def test_json_already_canonical_document_passes_through_unchanged() -> None:
    canonical = {"contractId": HELLO_CONTRACT, "payload": {"name": "Sidney"}}
    bound = _bind_input(HELLO_INPUT, _graph_source_with_catalog(HELLO_CONTRACT, HELLO_SCHEMA, HELLO_INPUT), canonical)
    assert bound == canonical


def test_json_declared_fields_merge_at_their_declared_paths() -> None:
    bound = _bind_input(EQUITY_INPUT, _graph_source_with_catalog(EQUITY_CONTRACT, EQUITY_SCHEMA, EQUITY_INPUT),
                        {"symbol": "QQQ"})
    assert bound == {"contractId": EQUITY_CONTRACT, "payload": {"symbol": "QQQ", "region": "US"}}


def test_json_without_a_declared_mapping_passes_verbatim() -> None:
    bound = _bind_input(None, {"interfaceAuthority": {"interfaces": []}}, {"name": "Sidney"})
    assert bound == {"name": "Sidney"}


def test_help_writes_the_carrier_surface_on_standard_output() -> None:
    if not _connection_available():
        pytest.skip("the declared credential vault does not release the boot credential")
    stdout = io.StringIO()
    stderr = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(["--help"], stdout=stdout, stderr=stderr)
    assert code == 0
    assert "capability invoke <identity>" in stdout.getvalue()
    assert "provider reveal <identity>" in stdout.getvalue()
    assert stderr.getvalue() == ""


def test_closed_envelope_rejects_an_unknown_delivery_protocol() -> None:
    stdout = io.StringIO()
    stderr = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["--stdin-envelope"],
        stdout=stdout,
        stderr=stderr,
        stdin=io.StringIO('{"deliveryType":"not-the-protocol.v1","operation":"invoke","request":{}}'),
    )
    assert code == 2
    failure = json.loads(stdout.getvalue())
    assert failure["disposition"] == "failed"
    assert failure["errorCode"] == "DELIVERY_PROTOCOL_REJECTED"


def test_config_rejection_reports_on_stderr_with_json(tmp_path: Path) -> None:
    config = tmp_path / "boot.json"
    config.write_text('{"configurationType":"not-the-runtime.v1"}', encoding="utf-8")
    stderr = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["capability", "invoke", "say-hello-world", "--config", str(config), "--json"],
        stderr=stderr,
    )
    assert code == 4
    assert "RUNTIME_CONFIGURATION_REJECTED" in stderr.getvalue()


@requires_connection
def test_host_style_json_input_binds_for_hello_world_sql() -> None:
    for raw in ('{"name":"Sidney"}', '"Sidney"'):
        completed = subprocess.run(
            _entry_command("capability", "invoke", "hello-world-sql",
                           "--input", raw, "--input-type", "json", "--json"),
            cwd=REPOSITORY_ROOT,
            env=_entry_environment(),
            capture_output=True,
            text=True,
            timeout=240,
        )
        assert completed.returncode == 0, completed.stderr
        assert "Hello Sidney!" in completed.stdout
    refused = subprocess.run(
        _entry_command("capability", "invoke", "hello-world-sql",
                       "--input", '{"nome":"Sidney"}', "--input-type", "json", "--json"),
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        capture_output=True,
        text=True,
        timeout=240,
    )
    assert refused.returncode != 0
    assert "CAPABILITY_INPUT_JSON_REJECTED" in (refused.stderr + refused.stdout)


@requires_connection
def test_physical_entry_invokes_say_hello_world_with_node_parity() -> None:
    completed = subprocess.run(
        _entry_command("capability", "invoke", "say-hello-world", "--input", "{}", "--json"),
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        capture_output=True,
        text=True,
        timeout=240,
    )
    assert completed.returncode == 0, completed.stderr
    outcome = json.loads(completed.stdout)
    result = outcome["result"]
    assert result["outcome"] == {"contractId": "hello-world-greeting.v1", "payload": {"message": "Hello, World!"}}
    assert result["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    evidence = outcome["evidence"]
    assert evidence["graph"]["canonicalGraphDigest"] == SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST
    assert evidence["graph"]["realizedGraphDigest"] == SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST
    assert evidence["authoritySource"] == "DATABASE"
    assert evidence["readSession"]["connections"] == 1
    assert evidence["readSession"]["pins"] == 1
    assert evidence["readSession"]["readerSwitches"] == 1
    # The vocabulary and the CLI invocation contract are read in this same
    # pinned session, as the Node kernel reads them.
    assert evidence["readSession"]["queries"] == 9


@requires_connection
def test_physical_entry_observes_say_hello_world_with_node_parity() -> None:
    completed = subprocess.run(
        _entry_command("capability", "observe", "say-hello-world", "--input", "{}", "--trace", "--json"),
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        capture_output=True,
        text=True,
        timeout=240,
    )
    assert completed.returncode == 0, completed.stderr
    outcome = json.loads(completed.stdout)
    result = outcome["result"]
    assert result["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    assert outcome["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    assert outcome["overlay"]["canonicalGraphDigest"] == SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST
    assert outcome["overlay"]["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    assert outcome["overlay"]["counts"] == {"plannedCells": 6, "observedCells": 6, "plannedEdges": 5, "observedEdges": 5}
    assert outcome["story"]["scenario"]["scenarioId"] == "say-hello-world"
    assert outcome["story"]["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    assert outcome["display"]["document"]["documentType"] == "sfx-display-document.v1"


@requires_connection
def test_observation_carrier_streams_declared_altitudes_in_order(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("SIDEFX_OBSERVE", "1")
    stdout = io.StringIO()
    stderr = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["capability", "observe", "say-hello-world", "--input", "{}", "--trace", "--json"],
        stdout=stdout,
        stderr=stderr,
        stdin=io.StringIO(),
    )
    assert code == 0, stderr.getvalue()
    lines = [
        json.loads(line.split("SFX_OBSERVATION ", 1)[1])
        for line in stderr.getvalue().splitlines()
        if line.startswith("SFX_OBSERVATION ")
    ]
    assert [line.get("cellAltitude") for line in lines if line.get("cellId")] == [
        "mechanic", "mechanic", "mechanic", "mechanic", "mechanic", "scenario",
    ]
    assert [line.get("phase") for line in lines if line.get("phase")] == [
        "readExecutionDelivery", "readExecutionDelivery",
        "readAuthority", "readAuthority",
        "executeDeclaredGraph", "executeDeclaredGraph",
    ]
    # Only declared telemetry members leave the channel: the raw digests do not.
    assert all("inputDigest" not in line and "outcomeDigest" not in line for line in lines)


@requires_connection
def test_closed_envelope_delivers_the_same_say_hello_world_digests() -> None:
    envelope = {
        "deliveryType": "sfx-command-delivery.v1",
        "operation": "invoke",
        "request": {"object": "capability", "verb": "invoke", "subject": "say-hello-world", "input": {}},
    }
    completed = subprocess.run(
        _entry_command("--stdin-envelope"),
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        input=json.dumps(envelope),
        capture_output=True,
        text=True,
        timeout=240,
    )
    assert completed.returncode == 0, completed.stderr
    delivery = json.loads(completed.stdout)
    assert delivery["disposition"] == "terminated"
    outcome = delivery["outcome"]
    assert outcome["result"]["observedPathDigest"] == SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST
    assert outcome["evidence"]["graph"]["canonicalGraphDigest"] == SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST
    assert outcome["evidence"]["graph"]["realizedGraphDigest"] == SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST
