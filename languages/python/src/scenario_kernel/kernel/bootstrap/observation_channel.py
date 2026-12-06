"""The kernel's observation channel.

Rules S11 and S12 of
kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json:
one bounded FIFO queue per process and one independent writer that drains it to
the channel in order. Recording appends and returns; execution, results and
the next envelope never wait for the writer. A record the full queue cannot
take is refused and frames are always admitted. A line counts against the
bounds from the moment it is queued until it has been written. A record
another kernel could not carry is written as its identifying members
(resident delivery R7).
"""

from __future__ import annotations

import os
import threading
from collections import deque
from dataclasses import dataclass
from typing import Any, Callable, NamedTuple

from .carried_line_fit import compact, fit_observation, over

_BOUND_RANGES = {
    "queueEvents": ("queue_events", 1, 100000),
    "queueBytes": ("queue_bytes", 64, 1073741824),
    "drainDeadlineMs": ("drain_deadline_ms", 1, 60000),
}


@dataclass(frozen=True)
class ObservationBounds:
    """The channel's queue bounds (rule S12), with their declared defaults."""

    queue_events: int = 512
    queue_bytes: int = 1048576
    drain_deadline_ms: int = 2000


def observation_bounds(declared: object) -> ObservationBounds:
    """The ``observation`` object of the runtime configuration is host data: an
    absent member keeps its default; an unknown member, or one that is not an
    integer within its range, rejects the configuration."""

    if not isinstance(declared, dict) or not all(key in _BOUND_RANGES for key in declared):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    values: dict[str, int] = {}
    for key, (field, minimum, maximum) in _BOUND_RANGES.items():
        if key not in declared:
            continue
        value = declared[key]
        if not isinstance(value, int) or isinstance(value, bool) or not minimum <= value <= maximum:
            raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
        values[field] = value
    return ObservationBounds(**values)


class ObservationSinks(NamedTuple):
    """Where an explicitly sampled delivery's records and frames go."""

    record: Callable[[Any], bool]
    frame: Callable[[Any], None]


OBSERVATION_PREFIX = "SFX_OBSERVATION "


def machine_line(value: Any) -> str:
    """One machine line of the channel: the prefix, the value's compact JSON and a newline."""

    return OBSERVATION_PREFIX + compact(value) + "\n"


def descriptor_writer(fd: int) -> Callable[[str], None]:
    """A writer on a raw file descriptor: a full pipe holds the channel's thread,
    never a text stream's lock."""

    def write(line: str) -> None:
        data = line.encode("utf-8")
        while data:
            data = data[os.write(fd, data):]

    return write


class ObservationChannel:
    def __init__(self, write: Callable[[str], None], bounds: ObservationBounds | None = None) -> None:
        self._write = write
        self._bounds = bounds if bounds is not None else ObservationBounds()
        self._lines: deque[tuple[str, int]] = deque()
        self._condition = threading.Condition()
        self._queued_bytes = 0
        self._ended = False
        self._drained: bool | None = None
        self._thread = threading.Thread(target=self._run, name="sfx-observation-channel", daemon=True)
        self._thread.start()

    def record(self, line: str) -> bool:
        """Queues a record; False when the full queue refused it."""

        return self._enqueue(line, frame=False)

    def record_machine(self, value: Any) -> bool:
        """Queues a record as its machine line; False when the full queue refused
        it. A record over the carried line is written as its identifying members
        and counts against the bounds as written (R7)."""

        text = compact(value)
        if over(text):
            text = compact(fit_observation(value))
        return self._enqueue(OBSERVATION_PREFIX + text + "\n", frame=False)

    def frame(self, line: str) -> None:
        """Queues a frame; frames are always admitted."""

        self._enqueue(line, frame=True)

    def drain(self) -> bool:
        """Ends the channel at process end: no further line is admitted and the
        writer drains for at most the drain deadline, once however often it is
        asked. False when lines remain."""

        with self._condition:
            if self._drained is not None:
                return self._drained
            self._ended = True
            self._condition.notify_all()
        self._thread.join(self._bounds.drain_deadline_ms / 1000.0)
        with self._condition:
            self._drained = not self._thread.is_alive()
            return self._drained

    def _enqueue(self, line: str, *, frame: bool) -> bool:
        size = len(line.encode("utf-8"))
        with self._condition:
            if self._ended:
                return False
            if not frame and (
                len(self._lines) >= self._bounds.queue_events
                or self._queued_bytes + size > self._bounds.queue_bytes
            ):
                return False
            self._lines.append((line, size))
            self._queued_bytes += size
            self._condition.notify_all()
        return True

    def _run(self) -> None:
        while True:
            with self._condition:
                while not self._lines and not self._ended:
                    self._condition.wait()
                if not self._lines:
                    return
                line, size = self._lines[0]
            try:
                self._write(line)
            except Exception:  # noqa: BLE001 - observation is not execution authority
                pass
            with self._condition:
                self._lines.popleft()
                self._queued_bytes -= size
