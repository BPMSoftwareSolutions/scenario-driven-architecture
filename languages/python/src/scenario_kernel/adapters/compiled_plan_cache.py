"""The process's compiled plans.

Rules P1-P5 of kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json.
A compiled plan is a function of the declared sources alone (U12), so a resident
kernel compiles each distinct declared source once and serves every later
compile of it from here. The key is the SHA-256 of the declared sources; the
plans held are bounded by a byte budget, least recently used first out. Memory
only: no declaration, session or provider is known here.
"""

from __future__ import annotations

import hashlib
import json
import threading
from collections import OrderedDict
from collections.abc import Callable, Mapping
from typing import Any


class CompiledPlanCache:
    def __init__(self, budget_bytes: int) -> None:
        self._budget_bytes = budget_bytes
        self._entries: OrderedDict[str, tuple[str, str, int]] = OrderedDict()
        self._held_bytes = 0
        self._gate = threading.Lock()
        self.hits = 0
        self.misses = 0

    @property
    def count(self) -> int:
        return len(self._entries)

    @property
    def held_bytes(self) -> int:
        return self._held_bytes

    def statistics(self) -> dict[str, int]:
        """The cache's account as a JSON value: plans held, hits, misses, bytes held."""

        with self._gate:
            return {"count": len(self._entries), "hits": self.hits, "misses": self.misses, "heldBytes": self._held_bytes}

    def compile_receipt(self, input_value: object) -> dict[str, Any]:
        """The receipt of one compile of the input's declared sources through this
        cache: the served plan's canonical graph digest, the invocation input it
        carries, and the cache's account after the compile."""

        from .semantic_execution_graph_compilation_provider import compile_through

        plan = compile_through(self, input_value)
        receipt: dict[str, Any] = {"canonicalGraphDigest": plan["canonicalGraphDigest"]}
        if "input" in plan:
            receipt["input"] = plan["input"]
        receipt["statistics"] = self.statistics()
        return receipt

    def clear(self) -> None:
        with self._gate:
            self._entries.clear()
            self._held_bytes = 0
            self.hits = 0
            self.misses = 0

    def resolve(
        self, sources: Mapping[str, Any], compile: Callable[[], tuple[dict[str, Any], str]]
    ) -> tuple[dict[str, Any], str]:
        """The compiler's output and canonical graph digest for these declared
        sources: the held plan when there is one, else ``compile()``'s, which is
        held when it fits the budget. The caller owns what it receives."""

        key = hashlib.sha256(json.dumps(sources, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()
        with self._gate:
            held = self._entries.get(key)
            if held is not None:
                self._entries.move_to_end(key)
                self.hits += 1
                return json.loads(held[0]), held[1]
            self.misses += 1
        compiled, digest = compile()
        text = json.dumps(compiled, ensure_ascii=False, separators=(",", ":"))
        size = len(text.encode("utf-8"))
        if size > self._budget_bytes:
            return compiled, digest
        with self._gate:
            if key not in self._entries:
                self._entries[key] = (text, digest, size)
                self._held_bytes += size
                while self._held_bytes > self._budget_bytes and self._entries:
                    _, (_, _, evicted) = self._entries.popitem(last=False)
                    self._held_bytes -= evicted
        return compiled, digest


# The resident process's cache: 32 MiB of serialized plans.
COMPILED_PLAN_CACHE = CompiledPlanCache(32 * 1024 * 1024)
