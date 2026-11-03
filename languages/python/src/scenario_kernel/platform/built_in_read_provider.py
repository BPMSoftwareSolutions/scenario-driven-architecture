"""The built-in read step (declared-read port rule D14).

A scheduler provider that sends its input, a declared-read-request.v1, to
``builtInRead``. It is bound only while a graph runs as the declared-read port's
provider; anywhere else it refuses.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping
from typing import Any


def create_built_in_read_provider(host: Mapping[str, Any]) -> Callable[..., object]:
    def provide(input_value: object, context: object = None) -> dict[str, object]:
        built_in_read = host.get("builtInRead") if isinstance(host, Mapping) else None
        if not callable(built_in_read):
            raise RuntimeError("BUILT_IN_READ_NOT_BOUND")
        if not isinstance(input_value, Mapping):
            raise RuntimeError("DECLARED_READ_REQUEST_INVALID")
        return {"outcomeValue": built_in_read(copy.deepcopy(dict(input_value)))}

    return provide
