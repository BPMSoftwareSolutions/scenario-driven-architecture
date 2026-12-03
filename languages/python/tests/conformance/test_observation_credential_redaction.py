"""Issue #2: no released credential on the observation channel.

Redaction (C3, C4) and registration at declared pointers (C1, C5) are the
conformance suites conformance/suites/released-credentials-redaction.v1.json and
released-credentials-classified-provider.v1.json. What stays here is the entry's
channel, which writes no registered credential: a leak is silent and severe.
"""

from __future__ import annotations

import base64
import io
import json
import uuid
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.released_credentials import (
    MARKER,
    PROCESS_CREDENTIALS,
)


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
