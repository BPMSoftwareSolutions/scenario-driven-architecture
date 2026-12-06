"""Resident delivery R7, as every kernel replays it.

conformance/corpus/resident-delivery/carried-line-fit.v1.json: an answer over
the carried line is written without its execution record, an observation
record over it as its identifying members, and either keeps what it would have
written as byteLength. The resident output and the observation channel write
through the same functions; parts and frames are written as they are.
"""

from __future__ import annotations

import copy
import io
import json
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.carried_line_fit import (
    CARRIED_LINE_BYTES,
    compact,
    fit_answer,
    fit_observation,
    size,
)
from scenario_kernel.kernel.bootstrap.delivery_transport import ENVELOPE_ID_MEMBER
from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_scheduler_providers
from scenario_kernel.kernel.bootstrap.observation_channel import OBSERVATION_PREFIX, ObservationChannel, machine_line

from .repository_paths import REPOSITORY_ROOT

_CORPUS = json.loads((REPOSITORY_ROOT / "conformance" / "corpus" / "resident-delivery"
                      / "carried-line-fit.v1.json").read_text(encoding="utf-8"))


def _filler(length: int) -> str:
    return "x" * length


def test_the_carried_line_is_half_the_resident_line() -> None:
    assert CARRIED_LINE_BYTES == _CORPUS["carriedLineBytes"]
    assert CARRIED_LINE_BYTES == bootstrap_entry._MAXIMUM_STANDARD_INPUT_BYTES // 2


@pytest.mark.parametrize("vector", _CORPUS["answers"], ids=lambda vector: vector["vectorId"])
def test_answer_vectors_are_written_as_r7_shortens_them(vector: dict[str, Any]) -> None:
    value = vector["value"]
    assert size(value) == vector["size"]
    before = copy.deepcopy(value)
    written = fit_answer(value, vector["bound"])
    assert written == vector["expect"]
    assert compact(written) == compact(vector["expect"])
    assert value == before, "the answer itself is never changed"


@pytest.mark.parametrize("vector", _CORPUS["observations"], ids=lambda vector: vector["vectorId"])
def test_observation_vectors_are_written_as_r7_shortens_them(vector: dict[str, Any]) -> None:
    value = vector["value"]
    assert size(value) == vector["size"]
    written = fit_observation(value, vector["bound"])
    assert written == vector["expect"]
    assert compact(written) == compact(vector["expect"])


class _Lines(io.StringIO):
    def __init__(self) -> None:
        super().__init__()
        self.texts: list[str] = []
        self._pending = ""

    def write(self, text: str) -> int:
        self._pending += text
        while "\n" in self._pending:
            line, self._pending = self._pending.split("\n", 1)
            self.texts.append(line)
        return len(text)


def test_the_resident_output_writes_an_oversized_answer_without_its_execution_record() -> None:
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    part = providers["sda-kernel-delivery-part.v1"]
    output = _Lines()

    class _ActingSession:
        def run_envelope(self, envelope: dict[str, Any], *, execute: Any) -> dict[str, Any]:
            part({"rows": [_filler(CARRIED_LINE_BYTES)]}, None)
            return {"disposition": "terminated", "outcome": {"result": {
                "disposition": "completed", "outcome": {"status": "VERIFIED"},
                "cellTestimony": [_filler(CARRIED_LINE_BYTES)]}}}

        def close(self) -> None:
            pass

    envelope = bootstrap_entry.detached_envelope(
        {"operation": "capability invoke",
         "request": {"object": "capability", "verb": "invoke", "subject": "verify-example"}}, "env-1")
    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=None,  # type: ignore[arg-type]
        timeout_ms=60000,
        stdin=io.StringIO(json.dumps(envelope) + "\n"),
        stdout=output,
        session_factory=_ActingSession,
        sda_root=REPOSITORY_ROOT,
    )

    assert exit_code == 0
    assert len(output.texts) == 2
    written_part, answer_text = output.texts
    # A part is written as it is.
    assert len(written_part.encode("utf-8")) > CARRIED_LINE_BYTES
    assert json.loads(written_part)["part"]["rows"][0] == _filler(CARRIED_LINE_BYTES)
    # The answer is written without its execution record.
    assert len(answer_text.encode("utf-8")) < 1024, len(answer_text)
    answer = json.loads(answer_text)
    assert answer[ENVELOPE_ID_MEMBER] == "env-1"
    assert next(iter(answer)) == ENVELOPE_ID_MEMBER
    assert answer["truncated"] is True
    assert answer["byteLength"] > CARRIED_LINE_BYTES
    assert answer["outcome"]["result"]["outcome"] == {"status": "VERIFIED"}
    assert answer["outcome"]["result"]["disposition"] == "completed"
    assert "cellTestimony" not in answer["outcome"]["result"]


def test_the_resident_output_writes_an_answer_within_the_bound_as_it_is() -> None:
    output = io.StringIO()
    line = {"disposition": "terminated", "outcome": {"result": {"cellTestimony": [_filler(64)]}}}
    bootstrap_entry._ResidentOutput(output).answer("env-1", line)
    assert output.getvalue() == compact({ENVELOPE_ID_MEMBER: "env-1", **line}) + "\n"


def test_the_channel_writes_an_oversized_record_as_its_identifying_members() -> None:
    written: list[str] = []
    channel = ObservationChannel(written.append)
    assert channel.record_machine({"observationType": "cell.completed", "cellId": "c1", "status": None,
                                   "payload": _filler(CARRIED_LINE_BYTES)})
    channel.frame(machine_line({"observationType": "delivery.closed", "payload": _filler(CARRIED_LINE_BYTES)}))
    assert channel.drain() is True
    assert len(written) == 2
    record_text, frame_text = written
    assert record_text.startswith(OBSERVATION_PREFIX) and record_text.endswith("\n")
    record = json.loads(record_text[len(OBSERVATION_PREFIX):])
    assert record == {"observationType": "cell.completed", "cellId": "c1", "truncated": True,
                      "byteLength": record["byteLength"]}
    assert record["byteLength"] == size({"observationType": "cell.completed", "cellId": "c1", "status": None,
                                         "payload": _filler(CARRIED_LINE_BYTES)})
    assert record["byteLength"] > CARRIED_LINE_BYTES
    # A frame is written as it is.
    frame = json.loads(frame_text[len(OBSERVATION_PREFIX):])
    assert frame["payload"] == _filler(CARRIED_LINE_BYTES)


def test_the_channel_writes_a_record_within_the_bound_as_it_is() -> None:
    written: list[str] = []
    channel = ObservationChannel(written.append)
    record = {"observationType": "cell.completed", "cellId": "c1", "payload": _filler(64)}
    assert channel.record_machine(record)
    assert channel.drain() is True
    assert written == [machine_line(record)]
