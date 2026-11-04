"""The resident delivery an envelope step belongs to (resident delivery R3, R4).

Where its parts are written and where its detached deliveries are admitted. The
resident loop runs each envelope step inside it; the kernel's part and
detached-delivery providers read it. Outside a resident delivery there is none,
and both providers refuse, as the built-in read step refuses outside the
declared-read port (D14).
"""

from __future__ import annotations

import json
import threading
from collections.abc import Callable, Mapping
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from scenario_kernel.adapters.core import _matches_schema


@dataclass(frozen=True)
class DeliveryScope:
    write_part: Callable[[object], int]
    detach: Callable[[dict[str, Any]], dict[str, Any]]


DELIVERY_SCOPE: ContextVar[DeliveryScope | None] = ContextVar("sda_delivery_scope", default=None)

DETACHED_DELIVERY_REQUEST_SCHEMA = "kernel/schemas/detached-delivery-request.v1.schema.json"

_LOCK = threading.Lock()
_SCHEMAS: dict[str, Mapping[str, Any]] = {}


def admit_detached_request(sda_root: object, declared: object) -> dict[str, Any]:
    """The declared shape of a detached-delivery request, admitted by the schema engine."""

    key = str(sda_root)
    with _LOCK:
        if key not in _SCHEMAS:
            _SCHEMAS[key] = json.loads((Path(key) / DETACHED_DELIVERY_REQUEST_SCHEMA).read_text(encoding="utf-8"))
        schema = _SCHEMAS[key]
    try:
        admitted = isinstance(declared, Mapping) and _matches_schema(schema, declared)
    except NotImplementedError:
        admitted = False
    if not admitted:
        raise RuntimeError("DETACHED_DELIVERY_REQUEST_INVALID")
    return dict(declared)  # type: ignore[arg-type]
