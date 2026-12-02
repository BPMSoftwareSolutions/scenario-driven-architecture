"""The Python physical entry's carrier contract."""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.observation import create_observation_filter, create_testimony_sink

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract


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


def _unreachable_configuration(tmp_path: Path) -> str:
    """A boot configuration whose vault is empty: the kernel releases no credential
    and reaches no estate, so a test never touches the host's vault or database."""

    configuration = tmp_path / "unreachable-runtime.json"
    configuration.write_text(json.dumps({
        "configurationType": "sfx-database-memory-runtime.v1",
        "connectionCredentialReference": "SDA_TEST_UNRELEASED_CREDENTIAL",
        "credentialVaultStoreLocator": str(tmp_path / "vault"),
    }), encoding="utf-8")
    return str(configuration)


def test_usage_failures_exit_two_without_a_connection(tmp_path: Path) -> None:
    assert bootstrap_entry.run_kernel_entry(["--help", "--config", _unreachable_configuration(tmp_path)]) == 0
    assert bootstrap_entry.run_kernel_entry(["--not-an-option"]) == 2
    with pytest.raises(bootstrap_entry.KernelCarrierError) as error:
        bootstrap_entry.parse_carrier(["capability", "invoke"], _DECLARED_OPERATIONS, declared_cli_invocation_contract())
    assert error.value.exit_code == 2
    with pytest.raises(bootstrap_entry.KernelCarrierError) as rejected:
        bootstrap_entry.parse_carrier(["capability", "fly", "say-hello-world"], _DECLARED_OPERATIONS, declared_cli_invocation_contract())
    assert rejected.value.code == "COMMAND_REJECTED"


def test_help_writes_the_carrier_surface_on_standard_output(tmp_path: Path) -> None:
    # With no estate to read the declared vocabulary from, help renders the
    # carrier's own option surface.
    stdout = io.StringIO()
    stderr = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(["--help", "--config", _unreachable_configuration(tmp_path)],
                                            stdout=stdout, stderr=stderr)
    assert code == 0
    assert "--stdin-envelope" in stdout.getvalue()
    assert "--resident-envelopes" in stdout.getvalue()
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
