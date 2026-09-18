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
from scenario_kernel.kernel.bootstrap.runtime_configuration import DEFAULT_CONNECTION_ENVIRONMENT_VARIABLE

from .repository_paths import REPOSITORY_ROOT

SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST = (
    "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba"
)
SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST = (
    "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931"
)
SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST = (
    "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de"
)

requires_connection = pytest.mark.skipif(
    not os.environ.get(DEFAULT_CONNECTION_ENVIRONMENT_VARIABLE),
    reason="the declared connection environment variable is not set",
)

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


def _entry_environment() -> dict[str, str]:
    environment = dict(os.environ)
    source_root = str(REPOSITORY_ROOT / "languages" / "python" / "src")
    existing = environment.get("PYTHONPATH")
    environment["PYTHONPATH"] = source_root if not existing else source_root + os.pathsep + existing
    return environment


def test_carrier_grammar_matches_the_declared_command_vocabulary() -> None:
    parsed = bootstrap_entry.parse_carrier(
        ["capability", "invoke", "say-hello-world", "--input", "{}", "--json"],
        _DECLARED_OPERATIONS,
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
    )
    assert parsed.request is not None
    assert parsed.request["observationAltitudes"] == list(bootstrap_entry.OBSERVATION_ALTITUDES)
    with pytest.raises(bootstrap_entry.KernelCarrierError) as error:
        bootstrap_entry.parse_carrier(
            ["capability", "invoke", "say-hello-world", "--trace"], _DECLARED_OPERATIONS
        )
    assert error.value.code == "OPTION_NOT_APPLICABLE"
    assert error.value.exit_code == 2


def test_usage_failures_exit_two_without_a_connection() -> None:
    assert bootstrap_entry.run_kernel_entry(["--help"]) == 0
    assert bootstrap_entry.run_kernel_entry(["--not-an-option"]) == 2
    with pytest.raises(bootstrap_entry.KernelCarrierError) as error:
        bootstrap_entry.parse_carrier(["capability", "invoke"], _DECLARED_OPERATIONS)
    assert error.value.exit_code == 2
    with pytest.raises(bootstrap_entry.KernelCarrierError) as rejected:
        bootstrap_entry.parse_carrier(["capability", "fly", "say-hello-world"], _DECLARED_OPERATIONS)
    assert rejected.value.code == "COMMAND_REJECTED"


def test_help_writes_the_carrier_surface_on_standard_output() -> None:
    stdout = io.StringIO()
    stderr = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(["--help"], stdout=stdout, stderr=stderr)
    assert code == 0
    assert "capability invoke <identity>" in stdout.getvalue()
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
    assert evidence["readSession"]["queries"] == 7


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
