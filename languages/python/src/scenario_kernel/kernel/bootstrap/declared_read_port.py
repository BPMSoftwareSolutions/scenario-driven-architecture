"""The kernel's declared reads as one generic operation on a host-selected provider.

ADR-0020; rules D1-D16 of
kernel/semantic-authority/execution/declared-read-port.semantic-authority.json.
The provider the host binds to the declared-read port resolves through the
generic resolver; each read is sent as declared-read-request.v1 and its
declared-read-result.v1 is mapped back. The kernel chooses no source: which
source answers a read is the provider's.
"""

from __future__ import annotations

import base64
import copy
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .command_timeline import span
from .declaration_cache import DeclarationEnvelope, uncached_declarations
from .delivery_lifetime import DELIVERY_LIFETIME_MEMBER, DeliveryLifetime
from .mechanic_registry import resolve_platform_binding
from .runtime_configuration import KernelBootConfiguration

# The kernel's boot contract identity for its declared reads.
DECLARED_READ_PORT_ID = "sda-kernel-declared-read-port.v1"

# One resolution per registry, as the registry itself is read once: a resident
# process serves every envelope with the same provider instance.
_RESOLVED: dict[str, Callable[..., object] | None] = {}


def resolve_declared_read_port(boot_configuration: KernelBootConfiguration) -> Callable[..., object] | None:
    """The provider the host's provider authority binds to the port, or None when nothing binds it (D1).

    It receives the configuration its binding declares (D12) and a context whose
    ``builtInRead`` is the delivery's own host session when one is bound (D9,
    D13): a provider that runs a declared capability reads through that session
    and never through the port.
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

    ``context`` carries ``builtInRead`` and ``declaredReads``, the delivery's
    reads without the port (D9, D13), and ``deliveryLifetime``, the delivery's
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


def ensure_object(value: object, code: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise RuntimeError(code)
    return value


def content_bytes(value: object) -> bytes:
    """The bytes of a retained content member a declared read answers (bytes or its base64 form)."""

    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if isinstance(value, Mapping) and isinstance(value.get("base64"), str):
        return base64.b64decode(value["base64"])
    if isinstance(value, str):
        return base64.b64decode(value)
    raise RuntimeError("DECLARED_READ_CONTENT_UNREADABLE")


@dataclass(frozen=True)
class DeclaredReads:
    """A delivery's declared reads: every read goes through the provider the host
    binds (D1) and the delivery's declaration envelope (D11)."""

    read: Callable[[str, object, Mapping[str, Any] | None], object]
    declarations: DeclarationEnvelope = field(default_factory=uncached_declarations)
    # The identity of every capability authority assembled through these reads,
    # in read order (D10); a delivery reports the ones it read.
    assembled_authorities: list[Mapping[str, Any]] = field(default_factory=list)
    # The delivery's lifetime (D18): one per delivery, carried in the provider's
    # context, and ended with the delivery.
    lifetime: DeliveryLifetime = field(default_factory=DeliveryLifetime)

    def end(self) -> None:
        """Ends the delivery these reads serve: its lifetime's releases run (D18)."""

        self.lifetime.end()


def create_declared_reads(
    *,
    provider: Callable[..., object] | None,
    declarations: DeclarationEnvelope | None = None,
    lifetime: DeliveryLifetime | None = None,
    session_provider: Callable[..., object] | None = None,
) -> DeclaredReads:
    """The reads one delivery makes through ``provider``, the declared-read port's
    (D1). With nothing bound a read is refused DECLARED_READ_PORT_NOT_BOUND:<readId>
    (D17); the kernel has no source of its own. ``session_provider`` answers a
    declared-read-request on the delivery's host session: the port provider's own
    reads (``builtInRead``) and its context's ``declaredReads`` run on it and
    never reach the port (D9, D13)."""

    envelope = declarations if declarations is not None else uncached_declarations()
    delivery_lifetime = lifetime if lifetime is not None else DeliveryLifetime()
    context: dict[str, Any] = {DELIVERY_LIFETIME_MEMBER: delivery_lifetime}
    if session_provider is not None:
        def built_in_read(request: Mapping[str, Any]) -> object:
            read_id = request.get("readId") if isinstance(request, Mapping) else None
            if not isinstance(read_id, str) or not read_id:
                raise RuntimeError("DECLARED_READ_REQUEST_INVALID")
            return session_provider(request, {})

        context["builtInRead"] = built_in_read
        context["declaredReads"] = create_declared_reads(
            provider=session_provider, declarations=envelope.scoped("built-in"), lifetime=delivery_lifetime)
    answering = provider if provider is not None else session_provider

    def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        with span("declared-read:" + read_id):
            if answering is None:
                raise RuntimeError("DECLARED_READ_PORT_NOT_BOUND:" + read_id)
            return read_through_declared_read_port(answering, read_id, input_value, options, context)

    return DeclaredReads(read=read, declarations=envelope, lifetime=delivery_lifetime)


def declared_read_carrier(
    read: Callable[[Mapping[str, Any]], object],
    provider_authority_path: object,
    sda_root: object,
) -> dict[str, Any]:
    """A delivery's carrier whose every declared read is served by one
    declared-read provider (D1): ``read`` answers each declared-read-request.v1
    with its declared-read-result.v1, and no other source serves anything.
    The carrier merges the host provider authority at ``provider_authority_path``
    into its registry. It is the same carrier in every kernel (the JSON boundary
    of a delivery's reads)."""

    reads = create_declared_reads(provider=lambda request, _context: read(request))
    carrier: dict[str, Any] = {"declaredReads": reads, "sdaRoot": str(sda_root)}
    if provider_authority_path:
        carrier["providerAuthorityPath"] = str(provider_authority_path)
    return carrier
