"""Resident delivery R3 and R4, as every kernel replays them.

conformance/corpus/resident-delivery/parts-and-detached.v1.json: a delivery's
parts are written before its final answer, in order; a stream continues as new
envelopes; a detached delivery runs after its starter answered and its answer
reaches its then delivery. The test session acts through the kernel's own part
and detached-delivery providers.
"""

from __future__ import annotations

import copy
import io
import json
import threading
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.delivery_transport import ENVELOPE_ID_MEMBER
from scenario_kernel.kernel.bootstrap.mechanic_registry import read_python_mechanic_registry, resolve_scheduler_providers
from scenario_kernel.kernel.bootstrap.runtime_configuration import resident_bounds

from .repository_paths import REPOSITORY_ROOT

_CORPUS = json.loads((REPOSITORY_ROOT / "conformance" / "corpus" / "resident-delivery"
                      / "parts-and-detached.v1.json").read_text(encoding="utf-8"))


def _named(name: str) -> dict[str, Any]:
    return {"operation": "capability invoke", "request": {"object": "capability", "verb": "invoke", "subject": name}}


def _detach_request(action: dict[str, Any]) -> dict[str, Any]:
    """The detach action's declared request, with each named envelope built."""

    declared: dict[str, Any] = {"envelope": _named(action["envelope"])}
    for member in ("continues", "afterMs"):
        if member in action:
            declared[member] = action[member]
    if "then" in action:
        declared["then"] = _named(action["then"])
    return declared


class _Lines(io.StringIO):
    def __init__(self) -> None:
        super().__init__()
        self.lines: list[dict[str, Any]] = []
        self._pending = ""
        self._lock = threading.Lock()

    def count(self) -> int:
        with self._lock:
            return len(self.lines)

    def write(self, text: str) -> int:
        with self._lock:
            self._pending += text
            while "\n" in self._pending:
                line, self._pending = self._pending.split("\n", 1)
                self.lines.append(json.loads(line))
        return len(text)


def _observed(line: dict[str, Any], member: str) -> Any:
    if member == "envelopeId":
        return line.get(ENVELOPE_ID_MEMBER)
    if member == "envelope":
        return (line.get("outcome") or {}).get("envelope")
    return line.get(member)


def _matches(expected: dict[str, Any], actual: dict[str, Any], label: str) -> None:
    for member, value in expected.items():
        assert _observed(actual, member) == value, f"{label}: {member}"


@pytest.mark.parametrize("vector", _CORPUS["vectors"], ids=lambda vector: vector["vectorId"])
def test_resident_parts_and_detached(vector: dict[str, Any]) -> None:
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    part, detach = providers["sda-kernel-delivery-part.v1"], providers["sda-kernel-detached-delivery.v1"]
    output = _Lines()
    ran: list[str] = []
    started: dict[str, int] = {}
    inputs: dict[str, Any] = {}
    guard = threading.Lock()

    class _ActingSession:
        def run_envelope(self, envelope: dict[str, Any], *, execute: Any) -> dict[str, Any]:
            name = envelope["request"]["subject"]
            with guard:
                ran.append(name)
                started[name] = output.count()
                inputs[name] = envelope["request"].get("input")
            for action in vector["actions"].get(name, []):
                if "part" in action:
                    part(copy.deepcopy(action["part"]), None)
                if "detach" in action:
                    detach(_detach_request(action["detach"]), None)
                if "hold" in action:
                    threading.Event().wait(action["hold"] / 1000.0)
            return {"disposition": "terminated", "outcome": {"envelope": name}}

        def close(self) -> None:
            pass

    lines = "".join(json.dumps(bootstrap_entry.detached_envelope(_named(item["name"]), item.get("id"))) + "\n"
                    for item in vector["input"])
    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=None,  # type: ignore[arg-type]
        timeout_ms=60000,
        stdin=io.StringIO(lines),
        stdout=output,
        session_factory=_ActingSession,
        detached_deliveries=vector["detachedDeliveries"],
        sda_root=REPOSITORY_ROOT,
    )

    expect = vector["expect"]
    assert exit_code == expect["exit"]
    assert len(output.lines) == len(expect["lines"]), output.lines
    for index, expected in enumerate(expect["lines"]):
        _matches(expected, output.lines[index], f"line {index}")
    assert ran == expect["ran"]
    for name, line in expect.get("startedAfterLine", {}).items():
        assert started[name] > line, f"{name} began before line {line} was written"
    for name, expected in expect.get("inputs", {}).items():
        _matches(expected, inputs[name], name)


def test_outside_a_resident_delivery_both_ports_refuse() -> None:
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {})
    with pytest.raises(RuntimeError, match="^DELIVERY_PART_NOT_BOUND$"):
        providers["sda-kernel-delivery-part.v1"]("head", None)
    with pytest.raises(RuntimeError, match="^DETACHED_DELIVERY_NOT_BOUND$"):
        providers["sda-kernel-detached-delivery.v1"]({"envelope": _named("job")}, None)


def test_the_built_in_registry_binds_both_ports_by_their_overlay_rules() -> None:
    rules = read_python_mechanic_registry(REPOSITORY_ROOT).get("overlayBindings", [])
    for mechanic in ("sda-kernel-delivery-part.v1", "sda-kernel-detached-delivery.v1"):
        assert any(rule.get("mechanicId") == mechanic and rule.get("providerProfileId") == mechanic for rule in rules), mechanic


def test_the_detached_bound_is_host_configuration_with_its_declared_range() -> None:
    # R4: resident.detachedDeliveries, an integer from 0 to 256; absent, none offered.
    assert resident_bounds({}).detached_deliveries == 0
    assert resident_bounds({"detachedDeliveries": 16}).detached_deliveries == 16
    for refused in ({"detachedDeliveries": -1}, {"detachedDeliveries": 257}):
        with pytest.raises(ValueError, match="^RUNTIME_CONFIGURATION_REJECTED$"):
            resident_bounds(refused)
