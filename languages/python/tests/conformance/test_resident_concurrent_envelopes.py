"""Resident delivery R2, as every kernel replays it.

conformance/corpus/resident-delivery/concurrent-envelopes.v1.json: tagged
envelopes run at once up to the declared bound, each on its own session, and
each answer carries its id; an untagged envelope is served alone. The carrier is
a test session that holds an envelope as its vector says.
"""

from __future__ import annotations

import io
import json
import threading
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.delivery_transport import DELIVERY_TYPE, ENVELOPE_ID_MEMBER
from scenario_kernel.kernel.bootstrap.runtime_configuration import resident_bounds

from .repository_paths import REPOSITORY_ROOT

_CORPUS = json.loads((REPOSITORY_ROOT / "conformance" / "corpus" / "resident-delivery"
                      / "concurrent-envelopes.v1.json").read_text(encoding="utf-8"))


class _ObservedOutput(io.StringIO):
    """The output the kernel writes, line by line, signalling each tagged answer."""

    def __init__(self) -> None:
        super().__init__()
        self.lines: list[dict[str, Any]] = []
        self._pending = ""
        self._lock = threading.Lock()
        self._written: dict[str, threading.Event] = {}

    def written(self, envelope_id: str) -> threading.Event:
        with self._lock:
            return self._written.setdefault(envelope_id, threading.Event())

    def write(self, text: str) -> int:
        with self._lock:
            self._pending += text
            while "\n" in self._pending:
                line, self._pending = self._pending.split("\n", 1)
                record = json.loads(line)
                self.lines.append(record)
                if isinstance(record.get(ENVELOPE_ID_MEMBER), str):
                    self._written.setdefault(record[ENVELOPE_ID_MEMBER], threading.Event()).set()
        return len(text)


class _HoldingSession:
    """One session in flight: it answers each envelope after the vector's hold."""

    def __init__(self, vector: dict[str, Any], output: _ObservedOutput) -> None:
        self._vector = vector
        self._output = output

    def run_envelope(self, envelope: dict[str, Any], *, execute: Any) -> dict[str, Any]:
        name = envelope["request"]["subject"]
        hold = next(item for item in self._vector["envelopes"] if item["name"] == name).get("hold") or {}
        if "until" in hold:
            self._output.written(hold["until"]).wait(30)
        if "ms" in hold:
            threading.Event().wait(hold["ms"] / 1000.0)
        return {"disposition": "terminated", "outcome": {"envelope": name}}

    def close(self) -> None:
        pass


def _line(declared: dict[str, Any]) -> str:
    envelope: dict[str, Any] = {"deliveryType": DELIVERY_TYPE, "operation": "capability compile",
                                "request": {"object": "capability", "verb": "compile", "subject": declared["name"]}}
    if "id" in declared:
        envelope[ENVELOPE_ID_MEMBER] = declared["id"]
    return json.dumps(envelope) + "\n"


@pytest.mark.parametrize("vector", _CORPUS["vectors"], ids=lambda vector: vector["vectorId"])
def test_resident_concurrent_envelopes(vector: dict[str, Any]) -> None:
    output = _ObservedOutput()
    sessions: list[_HoldingSession] = []

    def open_session() -> _HoldingSession:
        session = _HoldingSession(vector, output)
        sessions.append(session)
        return session

    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=None,  # type: ignore[arg-type]
        timeout_ms=vector["timeoutMs"],
        stdin=io.StringIO("".join(_line(item) for item in vector["envelopes"])),
        stdout=output,
        concurrent_envelopes=vector["bound"],
        session_factory=open_session,
    )

    expect = vector["expect"]
    assert exit_code == expect["exit"]
    assert len(output.lines) == len(expect["lines"])
    for expected, actual in zip(expect["lines"], output.lines):
        assert actual.get(ENVELOPE_ID_MEMBER) == expected["envelopeId"]
        if "disposition" in expected:
            assert actual.get("disposition") == expected["disposition"]
        if "errorCode" in expected:
            assert actual.get("errorCode") == expected["errorCode"]
    if "sessionsInFlight" in expect:
        assert len(sessions) == expect["sessionsInFlight"]


def test_the_bound_is_host_configuration_with_its_declared_range() -> None:
    # R2: resident.concurrentEnvelopes, an integer from 1 to 64; absent, one.
    assert resident_bounds({}).concurrent_envelopes == 1
    assert resident_bounds({"concurrentEnvelopes": 8}).concurrent_envelopes == 8
    for refused in ({"concurrentEnvelopes": 0}, {"concurrentEnvelopes": 65}, {"other": 1}, {"concurrentEnvelopes": "2"}):
        with pytest.raises(ValueError, match="^RUNTIME_CONFIGURATION_REJECTED$"):
            resident_bounds(refused)
