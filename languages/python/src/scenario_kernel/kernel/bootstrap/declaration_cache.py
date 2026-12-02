"""The resolver's declaration cache (docs/request-declaration-generation-cache.md).

A resident kernel resolves each declared selection once per declared generation
instead of once per envelope. The generation is what the authority source
reports for the envelope: the estate's declared declaration generation joined
with the envelope's snapshot pin. The cache holds one generation at a time; a
changed generation or pin drops every entry before the envelope resolves
anything. A source that reports no generation (one-shot delivery, a fixture
source, a reuse row without the declared column) never caches. Memory only: no
SQL, session, provider or filesystem concept is known here.
"""

from __future__ import annotations

import copy as copying
import hashlib
import json
import threading
import time
from collections.abc import Callable, Mapping
from typing import Any, TypeVar

T = TypeVar("T")


class _Counts:
    """One envelope's evidence counts, shared by its scoped views."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.resolved = 0
        self.reused = 0
        self.read = 0
        self.resolve_milliseconds = 0.0


def stable_declaration_key(value: object) -> str:
    """The cache key's canonical form: members sorted, so member order never splits an entry."""

    if isinstance(value, Mapping):
        return "{" + ",".join(
            json.dumps(str(key)) + ":" + stable_declaration_key(value[key]) for key in sorted(value, key=str)
        ) + "}"
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(stable_declaration_key(item) for item in value) + "]"
    return json.dumps(value)


class DeclarationEnvelope:
    """One envelope's view of the cache and the evidence it reports.

    ``resolved`` counts resolutions through the authority and delivery readers;
    ``reused`` those served from the cache; ``read`` those read from the
    authority source, which on a held generation are the selections resolved
    for the first time under it. A hit serves a copy, so a caller's change
    cannot reach the cache.
    """

    def __init__(
        self,
        cache: DeclarationCache | None,
        generation: str | None,
        generation_reused: bool | None,
        scope: str | None = None,
        counts: _Counts | None = None,
    ) -> None:
        self._cache = cache
        self._generation = generation
        self._generation_reused = generation_reused
        self._scope = scope
        self._counts = counts if counts is not None else _Counts()
        self._views: dict[str, DeclarationEnvelope] = {}

    def scoped(self, scope: str) -> DeclarationEnvelope:
        """This envelope's view for another source of the same declarations, such
        as the delivery's data access without the declared-read port: the same
        generation and pin, its own keys, so an answer from one source is never
        served for the other, and the same evidence counts."""

        path = scope if self._scope is None else self._scope + "/" + scope
        with self._counts.lock:
            view = self._views.get(path)
            if view is None:
                view = DeclarationEnvelope(self._cache, self._generation, self._generation_reused, path, self._counts)
                self._views[path] = view
            return view

    def resolve(self, entry: object, read: Callable[[], T], copy: Callable[[T], T] = copying.deepcopy) -> T:
        key = stable_declaration_key(entry)
        if self._scope is not None:
            key = self._scope + ":" + key
        counts = self._counts
        started = time.perf_counter()
        try:
            if self._cache is not None:
                found, cached = self._cache._get(self._generation, key)
                if found:
                    with counts.lock:
                        counts.reused += 1
                    return copy(cached)
            with counts.lock:
                counts.read += 1
            value = read()
            if self._cache is not None:
                self._cache._store(self._generation, key, copy(value))
            return value
        finally:
            with counts.lock:
                counts.resolved += 1
                counts.resolve_milliseconds += (time.perf_counter() - started) * 1000.0

    def as_dict(self) -> dict[str, Any]:
        counts = self._counts
        with counts.lock:
            return {
                "generationDigest": None
                if self._generation is None
                else "sha256:" + hashlib.sha256(self._generation.encode("utf-8")).hexdigest(),
                "generationReused": self._generation_reused,
                "resolved": counts.resolved,
                "reused": counts.reused,
                "read": counts.read,
                "resolveMilliseconds": counts.resolve_milliseconds,
            }


def uncached_declarations() -> DeclarationEnvelope:
    return DeclarationEnvelope(None, None, None)


class DeclarationCache:
    """One generation's resolved declarations, shared by a process's envelopes."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[str, object] = {}
        self._generation: str | None = None

    def begin(self, generation: Mapping[str, Any] | None) -> DeclarationEnvelope:
        """Begin one envelope under the generation its authority source reports."""

        if generation is None:
            return uncached_declarations()
        key = stable_declaration_key(generation)
        with self._lock:
            reused = key == self._generation
            if not reused:
                self._entries.clear()
                self._generation = key
        return DeclarationEnvelope(self, key, reused)

    def envelope_receipt(
        self,
        generation: Mapping[str, Any] | None,
        resolutions: list[Any] | None,
        read: Callable[[object], object],
    ) -> dict[str, Any]:
        """One envelope at the JSON boundary: begins it under the generation,
        resolves each declared ``{entry, scope?}`` in order (in the scoped view a
        scope names) through the host's reader, and answers the envelope's
        evidence and the values it served."""

        declarations = self.begin(generation)
        values: list[object] = []
        for resolution in resolutions or []:
            declared = resolution if isinstance(resolution, Mapping) else {}
            scope = declared.get("scope")
            view = declarations.scoped(scope) if isinstance(scope, str) else declarations
            entry = declared.get("entry")
            values.append(view.resolve(entry, lambda entry=entry: read(copying.deepcopy(entry))))
        return {"evidence": declarations.as_dict(), "values": values}

    # An entry is served and stored only while its envelope's generation is
    # still the cache's generation, so a value read under one generation is
    # never served under another.
    def _get(self, generation: str | None, key: str) -> tuple[bool, Any]:
        with self._lock:
            if generation != self._generation or key not in self._entries:
                return False, None
            return True, self._entries[key]

    def _store(self, generation: str | None, key: str, value: object) -> None:
        with self._lock:
            if generation == self._generation:
                self._entries[key] = value


# The process's cache, shared by the resident delivery's envelopes.
PROCESS_DECLARATION_CACHE = DeclarationCache()
