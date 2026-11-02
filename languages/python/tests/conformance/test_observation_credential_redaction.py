"""Issue #2: no released credential on the observation channel.

The shared corpus (conformance/corpus/observation-credential-redaction/vectors.v1.json)
pins redaction (C3, C4) and registration at declared pointers (C1) on fresh
registries. A host provider-authority entry with credentialPointers registers
its provider's result through the resolver, and the entry's channel writes no
registered credential.
"""

from __future__ import annotations

import base64
import copy
import io
import json
import uuid
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_platform_mechanic
from scenario_kernel.kernel.bootstrap.released_credentials import (
    MARKER,
    PROCESS_CREDENTIALS,
    ReleasedCredentials,
)

REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
CORPUS = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/observation-credential-redaction/vectors.v1.json").read_text(encoding="utf-8")
)


def test_the_corpus_marker_is_the_kernel_marker() -> None:
    assert CORPUS["marker"] == MARKER


@pytest.mark.parametrize("vector", CORPUS["redaction"], ids=lambda vector: vector["vectorId"])
def test_redaction_vectors_replace_every_string_that_carries_a_registered_credential(vector: dict[str, Any]) -> None:
    credentials = ReleasedCredentials()
    for value in vector["registered"]:
        credentials.register(value)
    record = copy.deepcopy(vector["record"])

    assert credentials.redact(record) == vector["expect"]
    assert record == vector["record"]


@pytest.mark.parametrize("vector", CORPUS["pointers"], ids=lambda vector: vector["vectorId"])
def test_pointer_vectors_register_exactly_the_strings_under_the_declared_pointers(vector: dict[str, Any]) -> None:
    credentials = ReleasedCredentials()
    credentials.register_at(vector["result"], vector["pointers"])

    for value in vector["registered"]:
        assert credentials.redact({"v": value}) == {"v": MARKER}
    for value in vector["notRegistered"]:
        assert credentials.redact({"v": value}) == {"v": value}


def test_a_classified_provider_registers_its_result_before_any_cell_sees_it(tmp_path: Path) -> None:
    probe = f"probe-{uuid.uuid4().hex}"
    module = tmp_path / "release_provider.py"
    module.write_text("def release(configuration, *args, **kwargs):\n    return dict(configuration['result'])\n",
                      encoding="utf-8")
    authority = tmp_path / "provider-authority.json"
    authority.write_text(json.dumps({"eventPorts": [{
        "platformCapabilityId": "conformance-credential-release-port.v1", "kind": "direct",
        "providerModule": str(module), "providerExport": "release", "invocation": "configuration",
        "credentialPointers": ["/value"],
    }]}), encoding="utf-8")

    mechanic = resolve_platform_mechanic(
        {"platformCapabilityId": "conformance-credential-release-port.v1"}, REPOSITORY_ROOT,
        provider_authority_path=authority)
    assert callable(mechanic)
    result = mechanic({"result": {"value": probe, "disposition": "RELEASED"}}, {}, {})

    # The result reaches execution unchanged (C5).
    assert result["value"] == probe
    assert PROCESS_CREDENTIALS.redact({"headerValue": f"Bearer {probe}", "disposition": "RELEASED"}) == {
        "headerValue": MARKER, "disposition": "RELEASED"}


def test_the_entry_channel_writes_no_released_credential(monkeypatch: pytest.MonkeyPatch) -> None:
    probe = f"probe-{uuid.uuid4().hex}"
    PROCESS_CREDENTIALS.register(probe)
    monkeypatch.delenv("SIDEFX_OBSERVE", raising=False)

    def execute(envelope: Any, *, on_observation: Any = None, **_: Any) -> dict[str, Any]:
        on_observation({"testimonyType": "cell-execution-testimony.v1",
                        "outcomeShape": {"payload": {"dataSource": {"connection": f"Server=tcp:db;Password={probe};"}}}})
        return {"disposition": "terminated", "outcome": {}}

    monkeypatch.setattr(bootstrap_entry, "execute_kernel_command", execute)
    stdout, stderr = io.StringIO(), io.StringIO()
    envelope = {"deliveryType": "sfx-command-delivery.v1", "operation": "invoke",
                "request": {"object": "capability", "verb": "invoke", "subject": "probe"},
                "observation": {"sample": True}}

    bootstrap_entry.run_kernel_entry(["--stdin-envelope"], stdout=stdout, stderr=stderr,
                                     stdin=io.StringIO(json.dumps(envelope)))

    written = stderr.getvalue()
    assert probe not in written
    assert base64.b64encode(probe.encode("utf-8")).decode("ascii") not in written
    records = [json.loads(line[len("SFX_OBSERVATION "):]) for line in written.splitlines()
               if line.startswith("SFX_OBSERVATION ")]
    testimony = [record for record in records if record.get("testimonyType") == "cell-execution-testimony.v1"]
    assert testimony[0]["outcomeShape"]["payload"]["dataSource"]["connection"] == MARKER
