"""The kernel's declared reads as one generic operation on a host-selected provider.

ADR-0020; rules D1-D16 of
kernel/semantic-authority/execution/declared-read-port.semantic-authority.json.
The provider the host binds to the declared-read port resolves through the
generic resolver; each read is sent as declared-read-request.v1 and its
declared-read-result.v1 is mapped back. The kernel chooses no source: which
source answers a read is the provider's.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping
from typing import Any

from .mechanic_registry import resolve_platform_binding
from .runtime_configuration import KernelBootConfiguration

# The kernel's boot contract identity for its declared reads.
DECLARED_READ_PORT_ID = "sda-kernel-declared-read-port.v1"

# One resolution per registry, as the registry itself is read once: a resident
# process serves every envelope with the same provider instance.
_RESOLVED: dict[str, Callable[..., object] | None] = {}


def resolve_declared_read_port(boot_configuration: KernelBootConfiguration) -> Callable[..., object] | None:
    """The provider the host's provider authority binds to the port, or None when nothing binds it (D1).

    It receives the configuration its binding declares (D12) and a context on the
    delivery's data access without the port, whose ``builtInRead`` is the
    delivery's own session (D9, D13): a provider that runs a declared capability
    reads through that session and never through the port.
    """

    key = str(boot_configuration.sda_root) + "\0" + str(boot_configuration.provider_authority_path or "")
    if key not in _RESOLVED:
        resolved = resolve_platform_binding(
            {"platformCapabilityId": DECLARED_READ_PORT_ID},
            boot_configuration.sda_root,
            provider_authority_path=boot_configuration.provider_authority_path,
        )
        _RESOLVED[key] = None if resolved is None else _bound_provider(
            resolved[0], resolved[1], boot_configuration.sda_root, boot_configuration.provider_authority_path
        )
    return _RESOLVED[key]


def _bound_provider(
    mechanic: Callable[..., object], entry: Mapping[str, Any], sda_root: object, provider_authority_path: object
) -> Callable[..., object]:
    configuration = entry.get("configuration") if isinstance(entry.get("configuration"), Mapping) else {}

    def provide(request: Mapping[str, Any], context: dict[str, Any]) -> object:
        context.setdefault("sdaRoot", sda_root)
        if provider_authority_path is not None:
            context.setdefault("providerAuthorityPath", provider_authority_path)
        return mechanic(copy.deepcopy(dict(configuration)), request, context)

    return provide


def read_through_declared_read_port(
    provider: Callable[..., object],
    read_id: str,
    input_value: object,
    options: Mapping[str, Any] | None,
    context: dict[str, Any],
) -> dict[str, Any]:
    """One declared read through the bound provider (D2-D4).

    ``context`` carries ``builtInRead`` and ``dataAccess``, the delivery's data
    access without the port (D9, D13), and ``deliveryLifetime``, the delivery's
    lifetime (D18).
    """

    request: dict[str, Any] = {"readId": read_id}
    if input_value is not None:
        request["input"] = copy.deepcopy(input_value)
    bounds = {member: options[member] for member in ("rowLimit", "retainObjects")
              if options is not None and options.get(member) is not None}
    if bounds:
        request["options"] = bounds
    result = provider(request, context)
    if not isinstance(result, dict) or not isinstance(result.get("recordsets"), list):
        raise RuntimeError("DECLARED_READ_RESULT_INVALID:" + read_id)
    return result


def declared_read_carrier(
    read: Callable[[Mapping[str, Any]], object],
    provider_authority_path: object,
    sda_root: object,
) -> dict[str, Any]:
    """A delivery's carrier whose every declared read is served by one
    declared-read provider (D1): ``read`` answers each declared-read-request.v1
    with its declared-read-result.v1, and no built-in source serves anything.
    The carrier merges the host provider authority at ``provider_authority_path``
    into its registry. It is the same carrier in every kernel (the JSON boundary
    of a delivery's reads)."""

    from .data_access import create_data_access

    def unserved(*_: object) -> object:
        raise RuntimeError("DECLARED_READ_BUILT_IN_SOURCE_ABSENT")

    data_access = create_data_access(query=unserved, authority={"reads": []},
                                     declared_read=lambda request, _context: read(request))
    carrier: dict[str, Any] = {"dataAccess": data_access, "sdaRoot": str(sda_root)}
    if provider_authority_path:
        carrier["providerAuthorityPath"] = str(provider_authority_path)
    return carrier
