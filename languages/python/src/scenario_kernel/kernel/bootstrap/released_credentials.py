"""The credentials this kernel process has released.

Rules C1-C7 of
kernel/semantic-authority/execution/observation-credential-redaction.semantic-authority.json.
A value is registered when a provider whose registry entry declares
``credentialPointers`` returns it at a declared pointer, or when the kernel's
own credential boundary releases it; it stays registered for the life of the
process. Before a record reaches the observation channel, every string that
contains a registered credential, its JSON-escaped form or its base64 form is
replaced by the fixed marker. Redaction returns a redacted copy and never
touches execution state.
"""

from __future__ import annotations

import base64
import json
import re
import threading
from collections.abc import Callable, Iterable, Iterator, Mapping
from typing import Any

MARKER: dict[str, str] = {"redacted": "vault-credential"}

_INDEX = re.compile(r"0|[1-9][0-9]*")
_ABSENT = object()


def marker() -> dict[str, str]:
    return dict(MARKER)


def _resolve(document: object, pointer: str) -> object:
    if pointer == "":
        return document
    if not isinstance(pointer, str) or not pointer.startswith("/"):
        return _ABSENT
    node = document
    for raw in pointer[1:].split("/"):
        token = raw.replace("~1", "/").replace("~0", "~")
        if isinstance(node, list):
            node = node[int(token)] if _INDEX.fullmatch(token) and int(token) < len(node) else _ABSENT
        elif isinstance(node, Mapping):
            node = node[token] if token in node else _ABSENT
        else:
            return _ABSENT
        if node is _ABSENT:
            return _ABSENT
    return node


def _strings(node: object) -> Iterator[str]:
    if isinstance(node, str):
        yield node
    elif isinstance(node, list):
        for item in node:
            yield from _strings(item)
    elif isinstance(node, Mapping):
        for value in node.values():
            yield from _strings(value)


class ReleasedCredentials:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._registered: set[str] = set()
        self._needles: tuple[str, ...] = ()

    def register(self, value: object) -> None:
        if not isinstance(value, str) or not value:
            return
        with self._lock:
            if value in self._registered:
                return
            self._registered.add(value)
            forms = set(self._needles) | {
                value,
                json.dumps(value, ensure_ascii=False)[1:-1],
                json.dumps(value, ensure_ascii=True)[1:-1],
                base64.b64encode(value.encode("utf-8")).decode("ascii"),
            }
            self._needles = tuple(form for form in forms if form)

    def register_at(self, result: object, pointers: Iterable[str]) -> None:
        """Registers every non-empty string at, or nested under, each declared
        JSON Pointer (RFC 6901) of a provider's result. A pointer the result
        does not hold registers nothing."""

        for pointer in pointers:
            for text in _strings(_resolve(result, pointer)):
                self.register(text)

    def sink(self, on_observation: Callable[[Any], Any]) -> Callable[[Any], Any]:
        """An observer that only ever sees redacted records: no record reaches it
        while it carries a registered credential (C3)."""

        return lambda value: on_observation(self.redact(value))

    def redact(self, record: Mapping[str, Any]) -> Mapping[str, Any]:
        """The record as it may be observed: the same object when it carries no
        registered credential, otherwise a copy in which every string that
        carries one is the marker."""

        needles = self._needles
        if not needles or not self._carries(record, needles):
            return record
        return self._replace(record, needles)  # type: ignore[return-value]

    @staticmethod
    def _matches(text: str, needles: tuple[str, ...]) -> bool:
        return any(needle in text for needle in needles)

    def _carries(self, node: object, needles: tuple[str, ...]) -> bool:
        if isinstance(node, str):
            return self._matches(node, needles)
        if isinstance(node, list):
            return any(self._carries(item, needles) for item in node)
        if isinstance(node, Mapping):
            return any(self._carries(value, needles) for value in node.values())
        return False

    def _replace(self, node: object, needles: tuple[str, ...]) -> object:
        if isinstance(node, str):
            return marker() if self._matches(node, needles) else node
        if isinstance(node, list):
            return [self._replace(item, needles) for item in node]
        if isinstance(node, Mapping):
            return {key: self._replace(value, needles) for key, value in node.items()}
        return node


# The kernel process's registry; every release and every observation uses it.
PROCESS_CREDENTIALS = ReleasedCredentials()
