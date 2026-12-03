"""The delivery's session as one generic operation on the provider the host binds to the host-session port.

ADR-0020; rules S1-S7 of
kernel/semantic-authority/execution/host-session-port.semantic-authority.json.
The binding resolves through the generic resolver; each operation is sent as
host-session-request.v1 and its host-session-result.v1 is mapped back. The kernel
opens no connection, pins no source and holds no credential: how a host opens,
pins, reads, changes, reverts and closes its session is the provider's.
"""

from __future__ import annotations

import copy
import io
import json
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from .mechanic_registry import resolve_platform_binding

HOST_SESSION_PORT_ID = "sda-kernel-host-session-port.v1"


class ResidentSessionFatal(RuntimeError):
    """A refusal that carries an exit code ends the resident loop with it, after its failed line."""

    def __init__(self, code: str, message: str, exit_code: int = 4) -> None:
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code


class HostSessionRefusal(RuntimeError):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _is_object(value: object) -> bool:
    return isinstance(value, dict)


class HostSession:
    """The kernel's view of a session provider, over one send function (the generic
    provider call with the operation named): S2-S6."""

    def __init__(self, send: Callable[[str, str | None, object], object], bound: bool = True) -> None:
        self._send = send
        self._bound = bound

    @property
    def bound(self) -> bool:
        """Whether the host binds a provider to the port (S1); unbound, every operation refuses."""
        return self._bound

    def open(self) -> str:
        """One session for one envelope's work; the answer names it."""
        result = self._send("open", None, None)
        if not _is_object(result) or not isinstance(result.get("session"), str) or not result["session"]:
            raise HostSessionRefusal("HOST_SESSION_RESULT_INVALID:open")
        return result["session"]

    def read(self, session: str, request: Mapping[str, Any]) -> dict[str, Any]:
        """A declared read on the session: declared-read-request.v1 in, declared-read-result.v1 out."""
        result = self._send("read", session, request)
        if not _is_object(result) or not isinstance(result.get("recordsets"), list):
            raise HostSessionRefusal("DECLARED_READ_RESULT_INVALID:" + str(request.get("readId")))
        return result

    def change(self, session: str, envelope: Mapping[str, Any]) -> dict[str, Any]:
        """A declared change on the session: the generic operation envelope in, the provider's result envelope out, unchanged (S4)."""
        result = self._send("change", session, envelope)
        if not _is_object(result):
            raise HostSessionRefusal("HOST_SESSION_RESULT_INVALID:change")
        return result

    def settle(self, session: str) -> None:
        """The envelope's work on the session is over: the host reverts whatever it holds for it (S5)."""
        self._send("settle", session, None)

    def close(self) -> None:
        """The provider's own resources are released; the loop ends (S5)."""
        self._send("close", None, None)


def resolve_host_session(sda_root: object, provider_authority_path: object = None) -> HostSession:
    """The session the host's provider authority binds to the port. With nothing
    bound, every operation refuses HOST_SESSION_PORT_NOT_BOUND:<operation>: the
    kernel has no built-in session and no fallback (S1)."""

    resolved = resolve_platform_binding(
        {"platformCapabilityId": HOST_SESSION_PORT_ID}, sda_root, provider_authority_path=provider_authority_path)
    context: dict[str, Any] = {"sdaRoot": sda_root}
    if provider_authority_path is not None:
        context["providerAuthorityPath"] = provider_authority_path

    def send(operation: str, session: str | None, input_value: object) -> object:
        if resolved is None:
            raise HostSessionRefusal("HOST_SESSION_PORT_NOT_BOUND:" + operation)
        mechanic, entry = resolved
        configuration = entry.get("configuration") if isinstance(entry.get("configuration"), Mapping) else {}
        request: dict[str, Any] = {"operation": operation}
        if session is not None:
            request["session"] = session
        if input_value is not None:
            request["input"] = copy.deepcopy(input_value)
        return mechanic(copy.deepcopy(dict(configuration)), request, dict(context))

    return HostSession(send, resolved is not None)


def session_read_provider(host: HostSession, session: str | None) -> Callable[..., object] | None:
    """The delivery's reads on its host session, as a declared-read provider; None
    when the host binds no session, so a read refuses at the declared-read port."""

    if session is None:
        return None
    return lambda request, _context=None: host.read(session, request)


def session_change_provider(host: HostSession, session: str | None) -> Callable[..., object] | None:
    """The delivery's declared changes on its host session (S4): the request
    {operation, input} is the session's change envelope."""

    if session is None:
        return None
    return lambda _configuration, request: host.change(session, request)


@contextmanager
def host_delivery(sda_root: object, provider_authority_path: object = None) -> Iterator[tuple[HostSession, str | None]]:
    """One delivery's host session (S2, S5): opened when the host binds the port,
    settled when the delivery ends and the provider closed. With nothing bound the
    session is None and the delivery's reads refuse at the declared-read port."""

    host = resolve_host_session(sda_root, provider_authority_path)
    session = host.open() if host.bound else None
    try:
        yield host, session
    finally:
        if session is not None:
            try:
                host.settle(session)
            finally:
                host.close()


def dispatch_declared_change(
    provider: Callable[[Mapping[str, Any], Mapping[str, Any]], object],
    configuration: Mapping[str, Any] | None,
    operation: str,
    input_value: object,
) -> dict[str, Any]:
    """A declared change is one generic provider operation (S4): the provider the
    cell's binding names receives exactly {operation, input} under the binding's own
    configuration, and its result envelope is the call's result unchanged. The
    kernel interprets no change kind, receipt, transaction or grant; a provider's
    failure is the call's refusal."""

    result = provider(copy.deepcopy(dict(configuration or {})),
                      {"operation": operation, "input": copy.deepcopy(input_value)})
    if not _is_object(result):
        raise HostSessionRefusal("DECLARED_CHANGE_RESULT_INVALID")
    return copy.deepcopy(result)


class HostSessionOf(HostSession):
    """A session over the three calls the resident loop uses (S2, S5): the caller's own, not a bound provider."""

    def __init__(self, open_session: Callable[[], str], settle: Callable[[str], object], close: Callable[[], object]) -> None:
        super().__init__(lambda *_: None)
        self._open, self._settle, self._close = open_session, settle, close

    def open(self) -> str:
        return self._open()

    def settle(self, session: str) -> None:
        self._settle(session)

    def close(self) -> None:
        self._close()


class HostEnvelopeSession:
    """A pool session of the resident loop over a host session: one envelope's work is
    opened and settled around the executor (S5)."""

    def __init__(self, host: HostSession) -> None:
        self._host = host

    @property
    def host(self) -> HostSession:
        return self._host

    def run_envelope(self, envelope: Mapping[str, Any], execute: Callable[[Any, Any], Any]) -> Any:
        handle = self._host.open()
        try:
            return execute(handle, None)
        except ResidentSessionFatal:
            raise
        except BaseException as error:
            exit_code = getattr(error, "exit_code", None)
            if isinstance(exit_code, int) and not isinstance(exit_code, bool):
                raise ResidentSessionFatal(getattr(error, "code", "SIDEFX_FAILURE"), str(error), exit_code) from error
            raise
        finally:
            self._host.settle(handle)

    def close(self) -> None:
        return None


def serve_resident_session(
    *,
    stdin: Any,
    stdout: Any,
    timeout_ms: int,
    executor: Callable[[Mapping[str, Any], Any], Any],
    host: HostSession,
) -> int:
    """The resident loop over a host session (S5, S6): framing, admission and refusal
    envelopes are the loop's; each envelope's work runs on its own session. The
    provider is closed once, when the loop ends, whatever its exit."""

    from .entry import KernelCarrierError, _write_delivery_failure, run_resident_envelopes
    from .runtime_configuration import read_kernel_boot_configuration

    session = HostEnvelopeSession(host)
    try:
        return run_resident_envelopes(
            boot_configuration=read_kernel_boot_configuration(), timeout_ms=timeout_ms, stdin=stdin, stdout=stdout,
            session=session, session_factory=lambda: session, executor=executor)
    except KernelCarrierError as error:
        # The input's own failure (a line over the bound) is the loop's one failed line.
        _write_delivery_failure(stdout, error)
        return error.exit_code
    finally:
        host.close()


def resident_session_receipt(
    stdin_text: str | None,
    timeout_ms: int | None,
    executor: Callable[[Mapping[str, Any], Any], Any],
    open_session: Callable[[], str],
    settle: Callable[[str], object],
    close: Callable[[], object],
) -> dict[str, Any]:
    """The loop's receipt at the JSON boundary: its exit, everything it wrote, and each written line parsed."""

    out = io.StringIO()
    exit_code = serve_resident_session(
        stdin=io.StringIO(stdin_text or ""), stdout=out, timeout_ms=timeout_ms if timeout_ms is not None else 600000,
        executor=executor, host=HostSessionOf(open_session, settle, close))
    text = out.getvalue()
    return {"exit": exit_code, "stdout": text, "lines": [json.loads(line) for line in text.split("\n") if line]}
