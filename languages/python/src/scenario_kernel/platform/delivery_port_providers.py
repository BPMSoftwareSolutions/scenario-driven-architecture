"""The kernel's built-in delivery ports.

Bound through the built-in registry's overlay rules: sda-kernel-delivery-part.v1
writes its input as one part of the current delivery (resident delivery R3);
sda-kernel-detached-delivery.v1 admits its input, a detached-delivery-request.v1,
as a delivery that runs after the current envelope ends (R4).
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping
from typing import Any

from scenario_kernel.kernel.bootstrap.delivery_scope import DELIVERY_SCOPE


def create_delivery_part_provider(host: Mapping[str, Any]) -> Callable[..., object]:
    def provide(input_value: object, context: object = None) -> dict[str, object]:
        scope = DELIVERY_SCOPE.get()
        if scope is None:
            raise RuntimeError("DELIVERY_PART_NOT_BOUND")
        return {"outcomeValue": {"sequence": scope.write_part(copy.deepcopy(input_value))}}

    return provide


def create_detached_delivery_provider(host: Mapping[str, Any]) -> Callable[..., object]:
    def provide(input_value: object, context: object = None) -> dict[str, object]:
        scope = DELIVERY_SCOPE.get()
        if scope is None:
            raise RuntimeError("DETACHED_DELIVERY_NOT_BOUND")
        if not isinstance(input_value, Mapping):
            raise RuntimeError("DETACHED_DELIVERY_REQUEST_INVALID")
        return {"outcomeValue": scope.detach(copy.deepcopy(dict(input_value)))}

    return provide
