"""The kernel's declared reads as one generic operation on a host-selected provider.

ADR-0020; rules D1-D8 of
kernel/semantic-authority/execution/declared-read-port.semantic-authority.json (D1-D9).
The provider the host binds to the declared-read port resolves through the
generic resolver; each read is sent as declared-read-request.v1 and its
declared-read-result.v1 is mapped back. The kernel chooses no source: which
source answers a read is the provider's.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping
from typing import Any

from .mechanic_registry import resolve_platform_mechanic
from .runtime_configuration import KernelBootConfiguration

# The kernel's boot contract identity for its declared reads.
DECLARED_READ_PORT_ID = "sda-kernel-declared-read-port.v1"

# One resolution per registry, as the registry itself is read once: a resident
# process serves every envelope with the same provider instance.
_RESOLVED: dict[str, Callable[..., object] | None] = {}


def resolve_declared_read_port(boot_configuration: KernelBootConfiguration) -> Callable[..., object] | None:
    """The provider the host's provider authority binds to the port, or None when nothing binds it (D1)."""

    key = str(boot_configuration.sda_root) + "\0" + str(boot_configuration.provider_authority_path or "")
    if key not in _RESOLVED:
        _RESOLVED[key] = resolve_platform_mechanic(
            {"platformCapabilityId": DECLARED_READ_PORT_ID},
            boot_configuration.sda_root,
            provider_authority_path=boot_configuration.provider_authority_path,
        )
    return _RESOLVED[key]


def read_through_declared_read_port(
    provider: Callable[..., object],
    read_id: str,
    input_value: object,
    options: Mapping[str, Any] | None,
    built_in_read: Callable[[Mapping[str, Any]], object],
) -> dict[str, Any]:
    """One declared read through the bound provider (D2-D4).

    The provider's context carries ``builtInRead``, the delivery's own session (D9).
    """

    request: dict[str, Any] = {"readId": read_id}
    if input_value is not None:
        request["input"] = copy.deepcopy(input_value)
    bounds = {member: options[member] for member in ("rowLimit", "retainObjects")
              if options is not None and options.get(member) is not None}
    if bounds:
        request["options"] = bounds
    result = provider({}, request, {"builtInRead": built_in_read})
    if not isinstance(result, dict) or not isinstance(result.get("recordsets"), list):
        raise RuntimeError("DECLARED_READ_RESULT_INVALID:" + read_id)
    return result
