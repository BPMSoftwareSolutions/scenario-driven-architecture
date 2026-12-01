"""The shared delivery observation sampling corpus.

conformance/corpus/delivery-observation-sampling/vectors.v1.json: the admission
decision and the envelope member check (S1, S10); the frames, counts, result
lines and exits of resident deliveries through the real observation channel
(S2-S8); and the channel's asynchronous emission with a stalled writer:
execution and results never wait, a full queue drops and counts, the drain
deadline holds (S11, S12). The unsampled telemetry resolution (S3) and the
one-shot envelope path run through the real entry with their seams replaced.
"""

from __future__ import annotations

import io
import json
import threading
from collections import deque
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.command_carrier import DatabaseCommandRejected, validate_database_command
from scenario_kernel.kernel.bootstrap.delivery_observation import (
    CLOSED_FRAME,
    OPENED_FRAME,
    DeliveryObservation,
    well_formed_delivery_observation,
)
from scenario_kernel.kernel.bootstrap.observation_channel import (
    ObservationBounds,
    ObservationChannel,
    ObservationSinks,
    observation_bounds,
)
from scenario_kernel.kernel.bootstrap.resident_session import ResidentSessionFatal

REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
CORPUS = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/delivery-observation-sampling/vectors.v1.json").read_text(encoding="utf-8")
)
CLI_INVOCATION_CONTRACT = json.loads(
    (REPOSITORY_ROOT / "kernel/contracts/cli/cli-invocation-contract.v1.json").read_text(encoding="utf-8")
)
OPERATIONS = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/kernel/cli-invocation-contract.v1.json").read_text(encoding="utf-8")
)["authorities"]["operations"]


TAKE_EVERYTHING = ObservationSinks(record=lambda value: True, frame=lambda value: None)


def _envelope(subject: str, vector: dict[str, Any]) -> dict[str, Any]:
    envelope: dict[str, Any] = {
        "deliveryType": "sfx-command-delivery.v1",
        "operation": "observe",
        "request": {"object": "capability", "verb": "observe", "subject": subject, "input": {},
                    "observationAltitudes": ["scenario"]},
    }
    if "observation" in vector and vector.get("observationAbsent") is not True:
        envelope["observation"] = json.loads(json.dumps(vector["observation"]))
    return envelope


@pytest.mark.parametrize("vector", CORPUS["admission"], ids=lambda vector: vector["vectorId"])
def test_admission_vectors_decide_the_delivery_its_sink_and_its_frames(vector: dict[str, Any]) -> None:
    envelope = _envelope("admission", vector)
    decision = DeliveryObservation.admit(
        envelope,
        process_observation=vector["processObservation"],
        process_sink=lambda value: True,
        channel=TAKE_EVERYTHING,
    )
    expect = vector["expect"]
    assert decision.sampled is expect["sampled"]
    assert decision.framed is expect["framed"]
    assert decision.ref == expect["ref"]
    assert (decision.observe is not None) is decision.sampled
    if expect["wellFormed"] is not None:
        assert well_formed_delivery_observation(envelope["observation"]) is expect["wellFormed"]


@pytest.mark.parametrize("vector", CORPUS["admission"], ids=lambda vector: vector["vectorId"])
def test_envelope_validation_refuses_exactly_the_malformed_members(vector: dict[str, Any]) -> None:
    envelope = _envelope("say-hello-world", vector)
    if vector["expect"]["wellFormed"] is False:
        with pytest.raises(DatabaseCommandRejected, match="^DELIVERY_PROTOCOL_REJECTED$"):
            validate_database_command(envelope, OPERATIONS, CLI_INVOCATION_CONTRACT)
    else:
        validate_database_command(envelope, OPERATIONS, CLI_INVOCATION_CONTRACT)


def _token(line: dict[str, Any]) -> str:
    reference = f"@{line['ref']}" if isinstance(line.get("ref"), str) else ""
    if line.get("observationType") == OPENED_FRAME:
        return "opened" + reference
    if line.get("observationType") == CLOSED_FRAME:
        dropped = f";dropped:{line['dropped']}" if line["dropped"] > 0 else ""
        return f"closed:{line['records']}{dropped}{reference}"
    return "record"


def _assert_frame(frame: dict[str, Any]) -> None:
    """observation-stream-frame.v1: a closed object with its required members."""

    kind = frame.get("observationType")
    if kind not in (OPENED_FRAME, CLOSED_FRAME):
        return
    allowed = {"observationType", "ref", "observedAt"} | ({"records", "dropped"} if kind == CLOSED_FRAME else set())
    assert set(frame) <= allowed
    datetime.fromisoformat(frame["observedAt"].replace("Z", "+00:00"))
    if kind == CLOSED_FRAME:
        assert isinstance(frame["records"], int) and frame["records"] >= 0
        assert isinstance(frame["dropped"], int) and frame["dropped"] >= 0
    if "ref" in frame:
        assert isinstance(frame["ref"], str)


class _PlannedSession:
    """Begins each envelope as the vector plans: fail, fail fatally, or execute."""

    def __init__(self, steps: list[dict[str, Any]]) -> None:
        self._steps = deque(steps)
        self.closed = False

    def run_envelope(self, envelope: dict[str, Any], *, execute: Any) -> dict[str, Any]:
        step = self._steps.popleft()
        if step["behavior"] == "begin-failure":
            error = RuntimeError("LOCK_TIMEOUT: the model-write applock was not granted.")
            error.code = "LOCK_TIMEOUT"  # type: ignore[attr-defined]
            raise error
        if step["behavior"] == "fatal":
            raise ResidentSessionFatal(
                "SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
                "The resident session could not revert the declared impersonation.",
            )
        return execute(None, SimpleNamespace(setup_ms=0.0))

    def close(self) -> None:
        self.closed = True


def _planned_executor(steps: list[dict[str, Any]]) -> Any:
    plan = deque(step for step in steps if step["behavior"] in ("complete", "execution-failure"))

    def execute(envelope: dict[str, Any], *, on_observation: Any = None, **_: Any) -> dict[str, Any]:
        step = plan.popleft()
        roots = step.get("roots")
        for index in range(step.get("records", 0)):
            record: dict[str, Any] = {"observationType": "fixture-record.v1", "index": index}
            if roots:
                record["rootExecutionId"] = roots[index % len(roots)]
            if on_observation is not None:
                on_observation(record)
        if step["behavior"] == "execution-failure":
            error = RuntimeError("DELIVERY_FIXTURE_FAILED: the fixture execution failed.")
            error.code = "DELIVERY_FIXTURE_FAILED"  # type: ignore[attr-defined]
            raise error
        return {"disposition": "terminated", "outcome": {"subject": envelope["request"]["subject"]}}

    return execute


class _GatedWriter:
    """A channel writer that blocks every write until it is released."""

    def __init__(self, *, open_: bool = False) -> None:
        self._open = threading.Event()
        if open_:
            self._open.set()
        self._written: list[str] = []

    def write(self, line: str) -> None:
        self._open.wait()
        self._written.append(line)

    def release(self) -> None:
        self._open.set()

    def channel(self) -> list[dict[str, Any]]:
        return [json.loads(line[len("SFX_OBSERVATION "):]) for line in "".join(self._written).splitlines() if line]


def _run_deliveries(
    vector: dict[str, Any], channel: ObservationChannel, process_observation: bool, monkeypatch: pytest.MonkeyPatch
) -> tuple[int, list[str]]:
    steps = vector["envelopes"]
    monkeypatch.setattr(bootstrap_entry, "_execute_kernel_command_in_session", _planned_executor(steps))

    def machine_line(value: Any) -> str:
        return "SFX_OBSERVATION " + json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"

    sinks = ObservationSinks(
        record=lambda value: channel.record(machine_line(value)),
        frame=lambda value: channel.frame(machine_line(value)),
    )
    stdout = io.StringIO()
    lines = "".join(
        json.dumps(_envelope(step.get("subject", f"delivery-{index}"), step)) + "\n"
        for index, step in enumerate(steps)
    )
    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=None,  # type: ignore[arg-type]
        timeout_ms=5000,
        stdin=io.StringIO(lines),
        stdout=stdout,
        on_observation=sinks.record,
        process_observation=process_observation,
        observation_channel=sinks,
        session=_PlannedSession(steps),  # type: ignore[arg-type]
    )
    return exit_code, stdout.getvalue().splitlines()


def _line_kinds(lines: list[str]) -> list[str]:
    return ["failed" if json.loads(line).get("disposition") == "failed" else "result" for line in lines]


@pytest.mark.parametrize("vector", CORPUS["deliveries"], ids=lambda vector: vector["vectorId"])
def test_delivery_vectors_frame_count_and_close_each_sampled_delivery(
    vector: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    writer = _GatedWriter(open_=True)
    channel = ObservationChannel(writer.write)

    exit_code, written = _run_deliveries(vector, channel, vector["processObservation"], monkeypatch)

    assert channel.drain() is True
    stream = writer.channel()
    for line in stream:
        _assert_frame(line)
    expect = vector["expect"]
    assert [_token(line) for line in stream] == expect["channel"]
    assert _line_kinds(written) == expect["lines"]
    if "equalLines" in expect:
        assert written[expect["equalLines"][0]] == written[expect["equalLines"][1]]
    assert exit_code == expect["exit"]


@pytest.mark.parametrize("vector", CORPUS["channel"], ids=lambda vector: vector["vectorId"])
def test_channel_vectors_never_wait_on_a_stalled_writer(
    vector: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    writer = _GatedWriter()
    declared = vector["bounds"]
    channel = ObservationChannel(writer.write, ObservationBounds(
        queue_events=declared["queueEvents"],
        queue_bytes=declared["queueBytes"],
        drain_deadline_ms=declared["drainDeadlineMs"],
    ))
    expect = vector["expect"]
    try:
        # Every delivery finishes and writes its result while the writer cannot
        # write a single line.
        exit_code, written = _run_deliveries(vector, channel, False, monkeypatch)
        assert _line_kinds(written) == expect["linesWhileStalled"]
        assert exit_code == expect["exit"]
        if vector.get("neverReleased") is not True:
            writer.release()
        assert channel.drain() is expect["drained"]
        if "channel" in expect:
            stream = writer.channel()
            for line in stream:
                _assert_frame(line)
            assert [_token(line) for line in stream] == expect["channel"]
    finally:
        writer.release()


def test_only_a_sampled_delivery_resolves_the_telemetry_authority(monkeypatch: pytest.MonkeyPatch) -> None:
    resolutions: list[str] = []
    monkeypatch.setattr(bootstrap_entry, "counting_query", lambda session, evidence: None)
    monkeypatch.setattr(
        bootstrap_entry,
        "create_data_access",
        lambda **_: SimpleNamespace(declarations=SimpleNamespace(as_dict=lambda: {}), end=lambda: None),
    )
    monkeypatch.setattr(
        bootstrap_entry,
        "_read_observation_telemetry",
        lambda **_: resolutions.append("telemetry") or (lambda value: value),
    )
    monkeypatch.setattr(
        bootstrap_entry, "execute_database_command", lambda envelope, **_: {"disposition": "terminated", "outcome": {}}
    )
    envelope = _envelope("resident-conformance", {})

    def deliver(observation: dict[str, Any], process_observation: bool) -> None:
        decision = DeliveryObservation.admit(
            {**envelope, "observation": observation},
            process_observation=process_observation,
            process_sink=lambda value: True,
            channel=TAKE_EVERYTHING,
        )
        bootstrap_entry._execute_kernel_command_in_session(
            envelope,
            boot_configuration=SimpleNamespace(sda_root=REPOSITORY_ROOT, provider_authority_path=None),  # type: ignore[arg-type]
            session=SimpleNamespace(authority={}, declarations=None),  # type: ignore[arg-type]
            session_evidence=bootstrap_entry.ReadSessionEvidence(),
            on_observation=decision.observe,
            declared_telemetry=decision.sampled,
        )

    deliver({"sample": False}, process_observation=True)
    assert resolutions == []
    deliver({"sample": True}, process_observation=False)
    assert resolutions == ["telemetry"]


@pytest.mark.parametrize("fails", [False, True], ids=["result", "failure"])
def test_a_one_shot_delivery_closes_its_stream_before_its_result_or_failure_line(
    fails: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("SIDEFX_OBSERVE", raising=False)
    monkeypatch.setattr(
        bootstrap_entry,
        "execute_kernel_command",
        _planned_executor([{"behavior": "execution-failure" if fails else "complete", "records": 1}]),
    )
    stdout, stderr = io.StringIO(), io.StringIO()
    envelope = _envelope("one-shot", {"observation": {"sample": True, "ref": "run:9"}})

    exit_code = bootstrap_entry.run_kernel_entry(
        ["--stdin-envelope"], stdout=stdout, stderr=stderr, stdin=io.StringIO(json.dumps(envelope))
    )

    channel = [
        json.loads(line[len("SFX_OBSERVATION "):])
        for line in stderr.getvalue().splitlines()
        if line.startswith("SFX_OBSERVATION ")
    ]
    for frame in channel:
        _assert_frame(frame)
    assert [_token(line) for line in channel] == ["opened@run:9", "record", "closed:1@run:9"]
    delivered = json.loads(stdout.getvalue())
    assert (delivered.get("disposition") == "failed") is fails
    assert (exit_code != 0) is fails


def test_the_channel_bounds_are_host_configuration_with_declared_ranges() -> None:
    assert observation_bounds({"queueEvents": 64, "queueBytes": 2048, "drainDeadlineMs": 100}) == ObservationBounds(
        queue_events=64, queue_bytes=2048, drain_deadline_ms=100
    )
    assert observation_bounds({"queueEvents": 7}) == ObservationBounds(queue_events=7)
    for refused in ({"queueEvents": 0}, {"queueBytes": 63}, {"drainDeadlineMs": 60001}, {"queueEvents": "64"},
                    {"queueEvents": 1.5}, {"queueEvents": True}, {"queue": 64}, [], None):
        with pytest.raises(ValueError, match="^RUNTIME_CONFIGURATION_REJECTED$"):
            observation_bounds(refused)
