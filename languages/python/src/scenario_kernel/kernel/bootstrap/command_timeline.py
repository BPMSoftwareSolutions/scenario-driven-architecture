"""Native monotonic spans; activation and text belong to pinned shared SEJ."""
from __future__ import annotations

import copy
import os
import json
import time
from contextlib import contextmanager
from contextvars import ContextVar
from functools import cache, wraps
from pathlib import Path
from threading import RLock

from scenario_kernel.adapters.semantic_transformation_program import load_transformation_program
from .command_output import output_program

_current = ContextVar("command_timing_span", default=None)
_module_started = time.perf_counter()


@cache
def program():
    root = Path(__file__).resolve().parents[6] / "kernel/semantic-authority/consumer"
    bundle = json.loads((root / "command-timing.sej.bundle.v1.json").read_bytes())
    return load_transformation_program((root / bundle["authorityRef"]).read_bytes(),
                                       (root / bundle["profileRef"]).read_bytes(), bundle)


def enabled(positionals, trace=False, environment=False, help=False):
    return program().execute("enabled", dict(positionals=list(positionals), trace=trace,
                                            environment=environment, help=help))


@contextmanager
def span(phase):
    parent = _current.get()
    if parent is None:
        yield None
        return
    with parent.owner.open(phase) as child:
        yield child


def timed(phase):
    def decorate(work):
        @wraps(work)
        def wrapped(*args, **kwargs):
            with span(phase):
                return work(*args, **kwargs)
        return wrapped
    return decorate


class CommandTimeline:
    def __init__(self, writer, json_output=False, startup_ms=0, clock=time.perf_counter, *,
                 trace=False, environment=False, setting=None, capture=False):
        self.writer, self.capture, self.clock = writer, capture, clock
        self.presentation = output_program().execute("presentation", dict(json=json_output, trace=trace,
                                                                   environment=environment, setting=setting))
        self.origin, self.startup = clock(), startup_ms
        self.sequence, self.records, self.lock, self.closed = 0, [], RLock(), False

    def elapsed(self):
        return self.startup + (self.clock() - self.origin) * 1000

    def open(self, phase):
        return _Span(self, phase, _current.get(), self.elapsed())

    def snapshot(self):
        with self.lock:
            return copy.deepcopy(self.records)

    def record_startup(self, phase="runtime-startup"):
        parent = _current.get()
        item = _Span(self, phase, parent, 0)
        self.emit(item, "completed", self.startup, self.startup)
        if parent:
            with self.lock:
                parent.children.append((0, self.startup))

    def emit(self, item, status, duration, exclusive):
        with self.lock:
            if self.closed:
                return
            record = dict(observationType="command-timing.v1", clockDomain="kernel", processId=os.getpid(), spanId=item.id,
                          parentSpanId=item.parent.id if item.parent else None, phase=item.phase,
                          status=status, presentation=self.presentation, startedMilliseconds=round(item.start, 3),
                          elapsedMilliseconds=round(self.elapsed(), 3),
                          durationMilliseconds=round(duration, 3), selfMilliseconds=round(exclusive, 3))
            if status != "started":
                self.records.append(record)
            try:
                if self.capture or self.presentation == "machine":
                    self.writer.write("SFX_TIMING " + json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
                text = program().execute("render-console", record)
                if text is not None:
                    self.writer.write(text + "\n")
                self.writer.flush()
            except OSError:
                pass  # An observation sink cannot change execution.


class _Span:
    def __init__(self, owner, phase, parent, start):
        self.owner, self.phase, self.parent, self.start = owner, phase, parent, start
        self.children, self.closed, self.status = [], False, "ended"
        with owner.lock:
            owner.sequence += 1
            self.id = owner.sequence

    def __enter__(self):
        self.token = _current.set(self)
        self.owner.emit(self, "started", 0, 0)
        return self

    def __exit__(self, kind, value, traceback):
        if kind is not None:
            self.status = "failed"
        self.close()

    def close(self):
        with self.owner.lock:
            if self.closed:
                return
            self.closed = True
            end, cursor, covered = self.owner.elapsed(), self.start, 0
            for start, stop in sorted(self.children):
                left, right = max(cursor, start), min(end, stop)
                covered += max(0, right - left)
                cursor = max(cursor, right)
            if self.parent:
                self.parent.children.append((self.start, end))
            _current.reset(self.token)
            self.owner.emit(self, self.status, end - self.start, max(0, end - self.start - covered))
            if self.parent is None:
                self.owner.closed = True


def module_startup_ms():
    # This portable host can witness module load onward. The launcher bounds
    # interpreter creation/imports separately; do not label this OS process age.
    return (time.perf_counter() - _module_started) * 1000
