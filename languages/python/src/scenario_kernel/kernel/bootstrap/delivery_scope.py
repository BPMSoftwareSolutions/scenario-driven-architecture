"""The resident delivery an envelope step belongs to (resident delivery R3 to R6).

Where its parts are written, where its detached deliveries are admitted, where
its host invocations are written and answered, and which crossings its request
declares. The resident loop runs each envelope step inside it; the kernel's
part, detached-delivery and host-invocation providers, and the request-named
capability invocation, read it. Outside a resident delivery there is none, and
the providers refuse, as the built-in read step refuses outside the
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


# The language of this kernel, as a host invocation and a declared crossing name it (R5, R6).
KERNEL_LANGUAGE = "python"


def _refuse_invocation(declared: dict[str, Any]) -> object:
    raise RuntimeError("HOST_INVOCATION_NOT_BOUND")


@dataclass(frozen=True)
class DeliveryScope:
    write_part: Callable[[object], int]
    detach: Callable[[dict[str, Any]], dict[str, Any]]
    # Has the host execute a host-invocation-request.v1 and answers the step's
    # value (R5).
    invoke: Callable[[dict[str, Any]], object] = _refuse_invocation
    # The crossings the current envelope's request declares (R6), admitted.
    crossings: tuple[Mapping[str, Any], ...] = ()


DELIVERY_SCOPE: ContextVar[DeliveryScope | None] = ContextVar("sda_delivery_scope", default=None)

DETACHED_DELIVERY_REQUEST_SCHEMA = "kernel/schemas/detached-delivery-request.v1.schema.json"
HOST_INVOCATION_REQUEST_SCHEMA = "kernel/schemas/host-invocation-request.v1.schema.json"
DELIVERY_CROSSINGS_SCHEMA = "kernel/schemas/delivery-crossings.v1.schema.json"

_LOCK = threading.Lock()
_SCHEMAS: dict[tuple[str, str], Mapping[str, Any]] = {}


def _admitted(sda_root: object, schema_path: str, declared: object) -> bool:
    key = (str(sda_root), schema_path)
    with _LOCK:
        if key not in _SCHEMAS:
            _SCHEMAS[key] = json.loads((Path(key[0]) / schema_path).read_text(encoding="utf-8"))
        schema = _SCHEMAS[key]
    try:
        return _matches_schema(schema, declared)
    except NotImplementedError:
        return False


def admit_by_schema(sda_root: object, schema_path: str, declared: object, code: str) -> object:
    """A declared document admitted by its schema, or the declared code."""

    if not _admitted(sda_root, schema_path, declared):
        raise ValueError(code)
    return declared


def admit_detached_request(sda_root: object, declared: object) -> dict[str, Any]:
    """The declared shape of a detached-delivery request, admitted by the schema engine."""

    if not isinstance(declared, Mapping) or not _admitted(sda_root, DETACHED_DELIVERY_REQUEST_SCHEMA, declared):
        raise RuntimeError("DETACHED_DELIVERY_REQUEST_INVALID")
    return dict(declared)


def admit_host_invocation_request(sda_root: object, declared: object) -> dict[str, Any]:
    """The declared shape of a host-invocation request (R5), admitted by the schema engine."""

    if not isinstance(declared, Mapping) or not _admitted(sda_root, HOST_INVOCATION_REQUEST_SCHEMA, declared):
        raise RuntimeError("HOST_INVOCATION_REQUEST_INVALID")
    return dict(declared)


def admit_crossings(sda_root: object, request: object) -> tuple[Mapping[str, Any], ...]:
    """The crossings a delivery's request declares (R6): none when it declares
    none; crossings outside delivery-crossings.v1, or naming one capability more
    than once, fail the delivery."""

    if not isinstance(request, Mapping) or "crossings" not in request:
        return ()
    declared = request["crossings"]
    if not isinstance(declared, list) or not _admitted(sda_root, DELIVERY_CROSSINGS_SCHEMA, declared):
        raise RuntimeError("HOST_CROSSINGS_INVALID")
    named = [crossing["capabilityId"] for crossing in declared]
    if len(named) != len(set(named)):
        raise RuntimeError("HOST_CROSSINGS_INVALID")
    return tuple(declared)


def declared_crossing(capability_id: str) -> str | None:
    """The language the current delivery declares a crossing to for the capability, if any (R6)."""

    scope = DELIVERY_SCOPE.get()
    if scope is None:
        return None
    for crossing in scope.crossings:
        if crossing.get("capabilityId") == capability_id:
            language = crossing.get("language")
            return language if isinstance(language, str) else None
    return None


class HostInvocationFailure(RuntimeError):
    """A failed delivery's failure, crossed unchanged: its errorCode and its
    error's message (R5)."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code


def answered_value(delivery: object) -> object:
    """The step value a host's answered delivery makes (R5): a delivery that
    carries an outcome answers the outcome's declared scenario output, as an
    in-process nested delivery does; a failed delivery fails with its errorCode
    and its error's message; any other answer is HOST_INVOCATION_ANSWER_INVALID."""

    if isinstance(delivery, Mapping):
        if delivery.get("disposition") == "failed":
            code = delivery.get("errorCode")
            error = delivery.get("error")
            message = error.get("message") if isinstance(error, Mapping) else None
            if isinstance(code, str) and code:
                raise HostInvocationFailure(code, message if isinstance(message, str) else code)
        elif isinstance(delivery.get("outcome"), Mapping):
            from scenario_kernel.platform.request_named_capability_invocation_provider import scenario_output

            return scenario_output(delivery["outcome"])
    raise RuntimeError("HOST_INVOCATION_ANSWER_INVALID")
