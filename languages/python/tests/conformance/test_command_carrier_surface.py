"""The declared command surface on the Python carrier.

Every operation the kernel's declared vocabulary offers admits its declared
command form, and every refusal is the operation's specific declared code. A
declared command never collapses to DATABASE_COMMAND_REJECTED because a carrier
did not honor a declared option form (the observation's `formats: true`) or did
not serve the declared reader's request contract (the live circuit's testimony
and plan).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
from typing import Any, Mapping

import pytest

from scenario_kernel.kernel.bootstrap.boot_credential import release_boot_credential
from scenario_kernel.kernel.bootstrap.command_carrier import (
    DatabaseCommandRejected,
    validate_database_command,
)
from scenario_kernel.kernel.bootstrap.runtime_configuration import read_kernel_boot_configuration

from .repository_paths import REPOSITORY_ROOT

_DECLARED_OPERATIONS: dict[str, Any] = {
    "operations": {
        "observe": {
            "object": "capability", "subject": True, "input": "required",
            "inputType": True, "display": True, "observationAltitudes": True, "formats": True,
        },
        "circuit": {
            "object": "capability", "subject": True, "input": "optional",
            "reader": "read-capability-circuit",
        },
        "reveal": {
            "object": "capability", "subject": True, "input": "optional",
            "scenario": True, "views": ["circuit", "meaning"], "formats": ["text", "markdown"],
            "readers": {"meaning": "read-capability-meaning", "circuit": "read-retained-publication"},
        },
        "list": {
            "object": "capability", "subject": False, "input": "rejected", "reader": "list-capabilities",
        },
    },
    "defaultView": "meaning",
    "defaultFormat": "text",
}


def _envelope(operation: str, request: Mapping[str, Any]) -> dict[str, Any]:
    return {"deliveryType": "sfx-command-delivery.v1", "operation": operation, "request": dict(request)}


def _refusal_code(operation: str, request: Mapping[str, Any]) -> str:
    with pytest.raises(DatabaseCommandRejected) as error:
        validate_database_command(_envelope(operation, request), _DECLARED_OPERATIONS)
    return str(error.value)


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


def test_declared_boolean_formats_admits_the_named_observation_format() -> None:
    # `formats: True` declares any named format the carrier offers (the
    # observation's circuit view); it must validate exactly as a format list.
    request = validate_database_command(
        _envelope(
            "observe",
            {
                "object": "capability", "verb": "observe", "subject": "say-hello-world",
                "input": {}, "format": "circuit", "observationAltitudes": ["scenario"],
            },
        ),
        _DECLARED_OPERATIONS,
    )
    assert request["format"] == "circuit"


def test_undeclared_observation_format_is_refused_specifically() -> None:
    assert _refusal_code(
        "observe",
        {"object": "capability", "verb": "observe", "subject": "say-hello-world",
         "input": {}, "format": "nonsense", "observationAltitudes": ["scenario"]},
    ) == "CAPABILITY_FORMAT_NOT_OFFERED"
    declared_style = validate_database_command(
        _envelope("observe", {"object": "capability", "verb": "observe", "subject": "say-hello-world",
                              "input": {}, "format": "markdown", "observationAltitudes": ["scenario"]}),
        _DECLARED_OPERATIONS,
    )
    assert declared_style["format"] == "markdown"


def test_declared_view_and_format_refusals_carry_their_codes() -> None:
    assert _refusal_code(
        "reveal",
        {"object": "capability", "verb": "reveal", "subject": "say-hello-world", "as": "meaning", "format": "pdf"},
    ) == "CAPABILITY_FORMAT_NOT_OFFERED"
    assert _refusal_code(
        "reveal",
        {"object": "capability", "verb": "reveal", "subject": "say-hello-world", "as": "nonsense"},
    ) == "CAPABILITY_VIEW_NOT_OFFERED"


def test_declared_option_not_offered_is_not_applicable() -> None:
    assert _refusal_code(
        "list", {"object": "capability", "verb": "list", "format": "markdown"}
    ) == "OPTION_NOT_APPLICABLE"
    assert _refusal_code(
        "list", {"object": "capability", "verb": "list", "display": True}
    ) == "OPTION_NOT_APPLICABLE"


def _entry_environment() -> dict[str, str]:
    environment = dict(os.environ)
    source_root = str(REPOSITORY_ROOT / "languages" / "python" / "src")
    existing = environment.get("PYTHONPATH")
    environment["PYTHONPATH"] = source_root if not existing else source_root + os.pathsep + existing
    # The declared documents carry non-ASCII glyphs; a captured Windows pipe
    # defaults to the legacy code page, so the child writes UTF-8 explicitly.
    environment["PYTHONIOENCODING"] = "utf-8"
    environment.pop("SIDEFX_OBSERVE", None)
    return environment


@requires_connection
def test_python_circuit_operation_serves_the_declared_ancestor_walk() -> None:
    completed = subprocess.run(
        [sys.executable, "-m", "scenario_kernel.kernel.bootstrap.entry",
         "capability", "circuit", "say-hello-world", "--input", "{}", "--json"],
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert completed.returncode == 0, completed.stderr
    outcome = json.loads(completed.stdout)
    view = outcome["result"]["outcome"]
    assert view["contractId"] == "circuit-view.v1"
    assert view["capabilityId"] == "say-hello-world"
    assert len(view["nodes"]) > 0
    assert len(view["edges"]) > 0
    assert view["attestation"]["plannedCells"] > 0
    assert view["attestation"]["observedCells"] > 0


@requires_connection
def test_python_observe_circuit_format_serves_the_declared_frames() -> None:
    completed = subprocess.run(
        [sys.executable, "-m", "scenario_kernel.kernel.bootstrap.entry",
         "capability", "observe", "say-hello-world", "--input", "{}", "--format", "circuit"],
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert completed.returncode == 0, completed.stderr
    assert completed.stdout.startswith("Circuit say-hello-world")
    assert "ATTESTATION" in completed.stdout
    assert '"contractId"' not in completed.stdout


@requires_connection
def test_python_observe_circuit_format_json_carries_the_declared_reading() -> None:
    completed = subprocess.run(
        [sys.executable, "-m", "scenario_kernel.kernel.bootstrap.entry",
         "capability", "observe", "say-hello-world", "--input", "{}", "--format", "circuit", "--json"],
        cwd=REPOSITORY_ROOT,
        env=_entry_environment(),
        capture_output=True,
        text=True,
        timeout=300,
    )
    assert completed.returncode == 0, completed.stderr
    outcome = json.loads(completed.stdout)
    assert outcome["display"]["document"]["documentType"] == "sfx-display-document.v1"
    assert outcome["circuitView"]["contractId"] == "circuit-view.v1"
    assert outcome["result"]["outcome"]["payload"]["message"] == "Hello, World!"
