"""Resident delivery R5 and R6, as every kernel replays them.

conformance/corpus/resident-delivery/host-invocations.v1.json: a delivery has its
host execute an invocation on a kernel of another language and waits for the
answer, which the kernel reads while the delivery waits, tagged or untagged; a
delivery's declared crossings route its request-named invocations there. The
test session acts through the kernel's own host-invocation, request-named
invocation, part and detached-delivery providers, and a stand-in host answers
each invocation line as the kernel writes it.
"""

from __future__ import annotations

import copy
import io
import json
import queue
import threading
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.delivery_transport import ENVELOPE_ID_MEMBER
from scenario_kernel.kernel.bootstrap.mechanic_registry import read_python_mechanic_registry, resolve_scheduler_providers
from scenario_kernel.platform.request_named_capability_invocation_provider import invoke_request_named_capability

from .repository_paths import REPOSITORY_ROOT

_CORPUS = json.loads((REPOSITORY_ROOT / "conformance" / "corpus" / "resident-delivery"
                      / "host-invocations.v1.json").read_text(encoding="utf-8"))
# $other is a language other than the producer's own: node for python.
_OTHER = "node"
_CROSSING_CONFIGURATION = {"capabilityIdPath": "capabilityId", "requestPath": "request", "resultPath": "result",
                           "authoritySource": "DATABASE", "lineageMode": "retain-nested-execution"}


def _resolved(value: Any) -> Any:
    if value == "$other":
        return _OTHER
    if isinstance(value, dict):
        return {key: _resolved(item) for key, item in value.items()}
    if isinstance(value, list):
        return [_resolved(item) for item in value]
    return value


def _named(name: str) -> dict[str, Any]:
    return {"operation": "capability invoke", "request": {"object": "capability", "verb": "invoke", "subject": name}}


def _detach_request(action: dict[str, Any]) -> dict[str, Any]:
    declared: dict[str, Any] = {"envelope": _named(action["envelope"])}
    for member in ("continues", "afterMs"):
        if member in action:
            declared[member] = action[member]
    if "then" in action:
        declared["then"] = _named(action["then"])
    return declared


class _Input(io.TextIOBase):
    """The kernel's input: lines the test writes as the kernel's lines appear,
    until the test closes it."""

    def __init__(self) -> None:
        super().__init__()
        self._lines: "queue.Queue[str | None]" = queue.Queue()
        self._closed = False

    def feed(self, text: str) -> None:
        self._lines.put(text)

    def end(self) -> None:
        self._lines.put(None)

    def readline(self, size: int | None = -1) -> str:  # type: ignore[override]
        if self._closed:
            return ""
        text = self._lines.get()
        if text is None:
            self._closed = True
            return ""
        return text


class _Host(io.StringIO):
    """The kernel's output and the stand-in host that answers its invocation lines."""

    def __init__(self, vector: dict[str, Any], kernel_input: _Input) -> None:
        super().__init__()
        self.lines: list[dict[str, Any]] = []
        self._vector = vector
        self._input = kernel_input
        self._pending = ""
        self._lock = threading.Lock()
        self._answers = 0
        self._closed = False
        self._close_after = vector.get("closeInputAfterLines", len(vector["expect"]["lines"]))

    def count(self) -> int:
        with self._lock:
            return len(self.lines)

    def write(self, text: str) -> int:
        written: list[dict[str, Any]] = []
        with self._lock:
            self._pending += text
            while "\n" in self._pending:
                line, self._pending = self._pending.split("\n", 1)
                parsed = json.loads(line)
                self.lines.append(parsed)
                written.append(parsed)
        for line in written:
            if "invocation" in line:
                self._answer(line)
        self._maybe_close()
        return len(text)

    def _answer(self, line: dict[str, Any]) -> None:
        invocation = line["invocation"]
        declared = self._vector["host"].get(invocation["envelope"]["request"]["subject"], {"silent": True})
        if declared.get("silent"):
            return
        if "result" in declared:
            delivery: Any = {"disposition": "terminated", "outcome": {"result": copy.deepcopy(declared["result"])}}
        elif "failure" in declared:
            failure = declared["failure"]
            delivery = {"disposition": "failed", "errorCode": failure["code"],
                        "error": {"code": failure["code"], "message": failure["message"]}}
        else:
            delivery = copy.deepcopy(declared["delivery"])
        answer: dict[str, Any] = {}
        if ENVELOPE_ID_MEMBER in line:
            answer[ENVELOPE_ID_MEMBER] = line[ENVELOPE_ID_MEMBER]
        answer["invocationAnswer"] = {"sequence": declared.get("sequence", invocation["sequence"]), "delivery": delivery}
        with self._lock:
            self._answers += 1

        def send() -> None:
            self._input.feed(json.dumps(answer) + "\n")
            with self._lock:
                self._answers -= 1
            self._maybe_close()

        after = declared.get("afterMs", 0)
        if after > 0:
            threading.Timer(after / 1000.0, send).start()
        else:
            send()

    def _maybe_close(self) -> None:
        with self._lock:
            if self._closed or len(self.lines) < self._close_after or self._answers > 0:
                return
            self._closed = True
        self._input.end()


def _observed(line: dict[str, Any], member: str) -> Any:
    if member == "envelopeId":
        return line.get(ENVELOPE_ID_MEMBER)
    if member == "envelope":
        return (line.get("outcome") or {}).get("envelope")
    return line.get(member)


def _matches(expected: dict[str, Any], actual: dict[str, Any]) -> bool:
    for member, value in expected.items():
        if member == "invocation":
            invocation = actual.get("invocation")
            if not isinstance(invocation, dict):
                return False
            envelope = invocation.get("envelope") or {}
            request = envelope.get("request") or {}
            if envelope.get("deliveryType") != "sfx-command-delivery.v1":
                return False
            for key, item in value.items():
                observed = {"sequence": invocation.get("sequence"), "language": invocation.get("language"),
                            "observation": envelope.get("observation")}.get(key, request.get(key))
                if observed != item:
                    return False
        elif _observed(actual, member) != value:
            return False
    return True


@pytest.mark.parametrize("vector", _CORPUS["vectors"], ids=lambda vector: vector["vectorId"])
def test_resident_host_invocations(vector: dict[str, Any]) -> None:
    vector = _resolved(vector)
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    invoke = providers["sda-kernel-host-invocation.v1"]
    part, detach = providers["sda-kernel-delivery-part.v1"], providers["sda-kernel-detached-delivery.v1"]
    kernel_input = _Input()
    output = _Host(vector, kernel_input)
    ran: list[str] = []
    received: dict[str, list[Any]] = {}
    inputs: dict[str, Any] = {}
    guard = threading.Lock()

    class _ActingSession:
        def run_envelope(self, envelope: dict[str, Any], *, execute: Any) -> dict[str, Any]:
            name = envelope["request"]["subject"]
            with guard:
                ran.append(name)
                received[name] = []
                inputs[name] = envelope["request"].get("input")
            for action in vector["actions"].get(name, []):
                value: Any = None
                acted = False
                if "invoke" in action:
                    value = invoke({"language": action["invoke"]["language"],
                                    "envelope": _named(action["invoke"]["envelope"])}, None)["outcomeValue"]
                    acted = True
                if "invokeRaw" in action:
                    value = invoke(copy.deepcopy(action["invokeRaw"]), None)["outcomeValue"]
                    acted = True
                if "cross" in action:
                    value = invoke_request_named_capability(
                        _CROSSING_CONFIGURATION,
                        {"capabilityId": action["cross"]["capability"], "request": copy.deepcopy(action["cross"]["input"])},
                        {})
                    acted = True
                if "detach" in action:
                    value = detach(_detach_request(action["detach"]), None)["outcomeValue"]
                if "part" in action:
                    value = part(copy.deepcopy(action["part"]), None)["outcomeValue"]
                if acted:
                    with guard:
                        received[name].append(value)
            return {"disposition": "terminated", "outcome": {"envelope": name}}

        def close(self) -> None:
            pass

    for item in vector["input"]:
        envelope = bootstrap_entry.detached_envelope(_named(item["name"]), item.get("id"))
        if "observation" in item:
            envelope["observation"] = copy.deepcopy(item["observation"])
        if "crossings" in item:
            envelope["request"]["crossings"] = copy.deepcopy(item["crossings"])
        kernel_input.feed(json.dumps(envelope) + "\n")

    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=None,  # type: ignore[arg-type]
        timeout_ms=vector.get("timeoutMs", 60000),
        stdin=kernel_input,  # type: ignore[arg-type]
        stdout=output,
        session_factory=_ActingSession,
        detached_deliveries=vector.get("detachedDeliveries", 0),
        concurrent_envelopes=vector.get("concurrentEnvelopes", 1),
        sda_root=REPOSITORY_ROOT,
    )

    expect = vector["expect"]
    assert exit_code == expect["exit"], output.lines
    assert len(output.lines) == len(expect["lines"]), output.lines
    if vector.get("unordered"):
        remaining = list(output.lines)
        for expected in expect["lines"]:
            match = next((actual for actual in remaining if _matches(expected, actual)), None)
            assert match is not None, (expected, output.lines)
            remaining.remove(match)
    else:
        for index, expected in enumerate(expect["lines"]):
            assert _matches(expected, output.lines[index]), (index, expected, output.lines[index])
    if "ran" in expect:
        assert ran == expect["ran"]
    for name, values in expect.get("received", {}).items():
        assert received.get(name) == values, (name, received)
    for name, expected in expect.get("inputs", {}).items():
        assert all(_observed(inputs[name], member) == value for member, value in expected.items()), (name, inputs[name])


def test_outside_a_resident_delivery_the_host_invocation_port_refuses() -> None:
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    with pytest.raises(RuntimeError, match="^HOST_INVOCATION_NOT_BOUND$"):
        providers["sda-kernel-host-invocation.v1"]({"language": "node", "envelope": _named("x")}, None)


def test_the_built_in_registry_binds_the_host_invocation_port_by_its_overlay_rule() -> None:
    rules = read_python_mechanic_registry(REPOSITORY_ROOT).get("overlayBindings", [])
    mechanic = "sda-kernel-host-invocation.v1"
    assert any(rule.get("mechanicId") == mechanic and rule.get("providerProfileId") == mechanic for rule in rules)


def test_a_one_shot_delivery_that_declares_crossings_is_refused_before_it_runs() -> None:
    # R6: a declared crossing never falls back to executing in-process; with no
    # resident host there is none to execute it.
    envelope = {"deliveryType": "sfx-command-delivery.v1", "operation": "capability invoke",
                "request": {"object": "capability", "verb": "invoke", "subject": "x",
                            "crossings": [{"capabilityId": "x", "language": _OTHER}]}}
    with pytest.raises(RuntimeError, match="^HOST_INVOCATION_NOT_BOUND$"):
        bootstrap_entry._execute_kernel_command_in_session(
            envelope,
            boot_configuration=None,  # type: ignore[arg-type]
            session=None,  # type: ignore[arg-type]
            session_evidence=None,  # type: ignore[arg-type]
        )


def _crossing_scope(sent: list[dict[str, Any]]) -> Any:
    from scenario_kernel.kernel.bootstrap.delivery_scope import DeliveryScope

    def refuse(_: object) -> int:
        raise AssertionError("no part or detached delivery")

    def invoke(declared: dict[str, Any]) -> object:
        sent.append(copy.deepcopy(declared))
        return "crossed"

    return DeliveryScope(write_part=refuse, detach=refuse, invoke=invoke,  # type: ignore[arg-type]
                         crossings=({"capabilityId": "x", "language": _OTHER},))


def test_a_crossing_under_a_trusted_context_carries_it_narrowed_to_the_crossed_framing() -> None:
    # R6: the crossed request carries the context narrowed exactly as an
    # in-process nested request inherits it, over every other member of the
    # crossed request, crossings included.
    from scenario_kernel.kernel.bootstrap.delivery_scope import DELIVERY_SCOPE
    from scenario_kernel.kernel.bootstrap.trusted_invocation_authority import (
        narrow_trusted_invocation_context,
        trusted_invocation_request_digest,
    )

    context = {"contextRef": "context:parent", "scope": {"capabilityId": "parent"}}
    decision = {"disposition": "allow", "contextRef": "context:parent", "authorityGeneration": "generation:1",
                "budgets": {"effects": 4, "steps": 40, "timeMs": 60000},
                "delegated": {"scope": {}, "budgets": {"effects": 2, "steps": 20, "timeMs": 30000}}}
    sent: list[dict[str, Any]] = []
    token = DELIVERY_SCOPE.set(_crossing_scope(sent))
    try:
        value = invoke_request_named_capability(
            _CROSSING_CONFIGURATION, {"capabilityId": "x", "request": {"q": 1}},
            {"trustedContext": context, "trustedDecision": decision})
    finally:
        DELIVERY_SCOPE.reset(token)
    assert value == {"capabilityId": "x", "disposition": "terminated", "result": "crossed"}
    assert len(sent) == 1 and sent[0]["language"] == _OTHER
    request = sent[0]["envelope"]["request"]
    business = {key: item for key, item in request.items() if key != "trustedContext"}
    assert business == {"object": "capability", "verb": "invoke", "subject": "x", "input": {"q": 1},
                        "crossings": [{"capabilityId": "x", "language": _OTHER}]}
    assert request["trustedContext"] == narrow_trusted_invocation_context(
        {"decision": decision, "context": context},
        {"scope": {"namespace": None, "capabilityId": "x", "scenarioId": None, "operation": "invoke"},
         "requestDigest": trusted_invocation_request_digest(business)})
    assert request["trustedContext"]["budgets"] == {"effects": 2, "steps": 20, "timeMs": 30000}


def test_a_crossing_emits_no_admission_fact_of_its_own() -> None:
    # R6: the executing kernel's delivery is its own execution, and the
    # invocation line is the crossing's record.
    from scenario_kernel.kernel.bootstrap.delivery_scope import DELIVERY_SCOPE
    from scenario_kernel.platform.request_named_capability_invocation_provider import (
        create_request_named_capability_invocation_provider,
    )

    observed: list[Any] = []
    sent: list[dict[str, Any]] = []
    provider = create_request_named_capability_invocation_provider({"onObservation": observed.append})
    token = DELIVERY_SCOPE.set(_crossing_scope(sent))
    try:
        value = provider({"capabilityId": "x", "request": {"q": 1}},
                         {"configuration": _CROSSING_CONFIGURATION, "cellId": "cell:a",
                          "cellExecutionId": "cell:a#1", "rootExecutionId": "execution:graph"})
    finally:
        DELIVERY_SCOPE.reset(token)
    assert value["outcomeValue"]["result"] == "crossed"
    assert len(sent) == 1
    assert observed == []


def test_an_invocation_after_the_input_ended_fails_at_once_and_writes_no_line() -> None:
    # R5: after the input ends, an invocation asked for fails HOST_INVOCATION_ABANDONED
    # at once and writes no line.
    output = io.StringIO()
    invocations = bootstrap_entry._HostInvocations(bootstrap_entry._ResidentOutput(output))
    invocations.close()
    with pytest.raises(RuntimeError, match="^HOST_INVOCATION_ABANDONED$"):
        invocations.begin("s", {"sequence": 1, "language": _OTHER, "envelope": {}})
    assert output.getvalue() == ""


def test_the_port_refuses_in_its_declared_order() -> None:
    # R5: HOST_INVOCATION_NOT_BOUND, then HOST_INVOCATION_REQUEST_INVALID, then
    # HOST_INVOCATION_NOT_STREAMED. A malformed request outside a delivery is not bound.
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    with pytest.raises(RuntimeError, match="^HOST_INVOCATION_NOT_BOUND$"):
        providers["sda-kernel-host-invocation.v1"]({"language": "ruby"}, None)
