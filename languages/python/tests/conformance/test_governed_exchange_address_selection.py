"""Address-selection conformance for the governed HTTP exchange transport.

The C# governed client races every resolved address (first accepted wins,
losers cancelled) so a dual-address name whose first address is unreachable
does not delay the one bounded exchange by a full connect timeout. The Python
client mirrors that transport fact: a resolution whose first address stalls
must still complete the exchange through the second address, the
single-address and literal-IP paths stay direct, resolution failure stays
``dns-failed``, and the raced socket is still handed to TLS setup.
"""

from __future__ import annotations

import socket
import threading
import time
from typing import Any

import pytest

from scenario_kernel.platform.governed_effect_ports import (
    GovernedEffectContext,
    create_governed_effect_context,
    observe_governed_http_exchange,
)

ENDPOINT_DIGEST = "sha256:" + "a" * 64
RULE_ID = "address-selection-rule.v1"
INVOCATION_IDENTITY = "address-selection.v1"
BINDING_ID = "opaque-credential-binding:address-selection"
STALLED_FIRST_ADDRESS_SECONDS = 2.0
REACHING_BOUND_SECONDS = 1.0


class _LoopbackEndpoint:
    """A minimal loopback responder: HTTP 200 for a request, or an immediate close."""

    def __init__(self, *, respond: bool = True) -> None:
        self.respond = respond
        self.hits = 0
        self._listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        self._listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self._listener.bind(("127.0.0.1", 0))
        self._listener.listen(8)
        self.port = int(self._listener.getsockname()[1])
        self._thread = threading.Thread(target=self._serve, daemon=True)
        self._thread.start()

    def _serve(self) -> None:
        while True:
            try:
                connection, _address = self._listener.accept()
            except OSError:
                return
            with connection:
                if not self.respond:
                    continue
                try:
                    connection.settimeout(5)
                    request = b""
                    while b"\r\n\r\n" not in request:
                        chunk = connection.recv(4096)
                        if not chunk:
                            break
                        request += chunk
                    self.hits += 1
                    connection.sendall(
                        b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"
                    )
                except OSError:
                    pass

    def close(self) -> None:
        self._listener.close()
        self._thread.join(timeout=5)


def _endpoint_configuration(port: int, *, scheme: str = "http", host: str = "localhost") -> dict[str, Any]:
    return {
        "endpointAuthorities": [{
            "endpointAuthorityDigest": ENDPOINT_DIGEST,
            "urlPrefixes": [f"{scheme}://{host}:{port}/"],
            "methods": ["GET"],
            "allowedRequestHeaders": [],
            "allowedResponseHeaders": [],
        }],
        "credentialInjectionRules": [{"id": RULE_ID, "headerName": "x-address-selection-key"}],
    }


def _exchange_payload(
    port: int, *, scheme: str = "http", host: str = "localhost", timeout_milliseconds: int = 5000
) -> dict[str, Any]:
    return {
        "requestUrl": f"{scheme}://{host}:{port}/exchange",
        "method": "GET",
        "requestBodyText": "",
        "timeoutMilliseconds": timeout_milliseconds,
        "maxResponseBytes": 4096,
        "safeHeaders": {},
        "allowedResponseHeaders": [],
        "endpointAuthorityDigest": ENDPOINT_DIGEST,
        "invocationIdentity": INVOCATION_IDENTITY,
        "credentialInjectionRuleId": RULE_ID,
        "opaqueCredentialBinding": {"bindingId": BINDING_ID, "credentialInjectionRuleId": RULE_ID},
    }


def _context() -> GovernedEffectContext:
    context = create_governed_effect_context({"allowLoopbackHttpForConformance": True})
    context.credential_bindings[BINDING_ID] = {
        "credential": "address-selection-credential",
        "invocationIdentity": INVOCATION_IDENTITY,
        "requestingCapabilityId": "address-selection",
        "endpointAuthorityDigest": ENDPOINT_DIGEST,
        "effectScope": "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
        "credentialInjectionRuleId": RULE_ID,
        "headerName": "x-address-selection-key",
        "expiresAt": time.time() * 1000 + 300000,
    }
    return context


def _holding_dead_address() -> tuple[socket.socket, int]:
    held = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    held.bind(("127.0.0.1", 0))
    return held, int(held.getsockname()[1])


def _patch_dual_address_resolution(monkeypatch: pytest.MonkeyPatch, dead_port: int, live_port: int) -> None:
    dead = ("127.0.0.1", dead_port)
    real_getaddrinfo = socket.getaddrinfo
    real_connect = socket.socket.connect

    def dual(host: str, port: int, *args: Any, **kwargs: Any) -> Any:
        if host == "localhost":
            return [
                (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", dead),
                (socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("127.0.0.1", live_port)),
            ]
        return real_getaddrinfo(host, port, *args, **kwargs)

    def stalling_connect(connection: socket.socket, address: Any) -> None:
        if tuple(address[:2]) == dead:
            time.sleep(STALLED_FIRST_ADDRESS_SECONDS)
            raise TimeoutError("simulated connect stall on the first resolved address")
        real_connect(connection, address)

    monkeypatch.setattr(socket, "getaddrinfo", dual)
    monkeypatch.setattr(socket.socket, "connect", stalling_connect)


def test_exchange_races_resolved_addresses_without_waiting_out_the_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    endpoint = _LoopbackEndpoint()
    held, dead_port = _holding_dead_address()
    try:
        _patch_dual_address_resolution(monkeypatch, dead_port, endpoint.port)
        started = time.monotonic()
        evidence = observe_governed_http_exchange(
            _endpoint_configuration(endpoint.port), _exchange_payload(endpoint.port), {}, _context()
        )
        elapsed = time.monotonic() - started
        assert evidence["disposition"] == "completed"
        assert evidence["transportDisposition"] == "completed"
        assert evidence["httpStatus"] == 200
        assert evidence["boundedBytes"] == 2
        assert endpoint.hits == 1
        assert elapsed < REACHING_BOUND_SECONDS, (
            f"the exchange took {elapsed:.3f}s to reach the accepting address"
        )
    finally:
        held.close()
        endpoint.close()


def test_single_resolved_address_keeps_the_direct_connect_path(monkeypatch: pytest.MonkeyPatch) -> None:
    endpoint = _LoopbackEndpoint()
    real_getaddrinfo = socket.getaddrinfo

    def single(host: str, port: int, *args: Any, **kwargs: Any) -> Any:
        if host == "localhost":
            return [(socket.AF_INET, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", ("127.0.0.1", endpoint.port))]
        return real_getaddrinfo(host, port, *args, **kwargs)

    monkeypatch.setattr(socket, "getaddrinfo", single)
    try:
        evidence = observe_governed_http_exchange(
            _endpoint_configuration(endpoint.port), _exchange_payload(endpoint.port), {}, _context()
        )
        assert evidence["disposition"] == "completed"
        assert evidence["httpStatus"] == 200
        assert endpoint.hits == 1
    finally:
        endpoint.close()


def test_literal_ip_is_connected_without_resolution(monkeypatch: pytest.MonkeyPatch) -> None:
    endpoint = _LoopbackEndpoint()

    def refusing_getaddrinfo(host: str, port: int, *args: Any, **kwargs: Any) -> Any:
        raise AssertionError(f"a literal address must not resolve: {host}")

    monkeypatch.setattr(socket, "getaddrinfo", refusing_getaddrinfo)
    try:
        evidence = observe_governed_http_exchange(
            _endpoint_configuration(endpoint.port, host="127.0.0.1"),
            _exchange_payload(endpoint.port, host="127.0.0.1"),
            {},
            _context(),
        )
        assert evidence["disposition"] == "completed"
        assert evidence["httpStatus"] == 200
        assert endpoint.hits == 1
    finally:
        endpoint.close()


def test_resolution_failure_stays_dns_failed(monkeypatch: pytest.MonkeyPatch) -> None:
    def failing_getaddrinfo(host: str, port: int, *args: Any, **kwargs: Any) -> Any:
        raise socket.gaierror(socket.EAI_NONAME, "simulated resolution failure")

    monkeypatch.setattr(socket, "getaddrinfo", failing_getaddrinfo)
    evidence = observe_governed_http_exchange(
        _endpoint_configuration(443), _exchange_payload(443), {}, _context()
    )
    assert evidence["disposition"] == "transport-failed"
    assert evidence["transportDisposition"] == "dns-failed"
    assert evidence["reachedStage"] == "request-transmission"


def test_raced_address_is_still_handed_to_tls(monkeypatch: pytest.MonkeyPatch) -> None:
    endpoint = _LoopbackEndpoint(respond=False)
    held, dead_port = _holding_dead_address()
    try:
        _patch_dual_address_resolution(monkeypatch, dead_port, endpoint.port)
        started = time.monotonic()
        evidence = observe_governed_http_exchange(
            _endpoint_configuration(endpoint.port, scheme="https"),
            _exchange_payload(endpoint.port, scheme="https"),
            {},
            _context(),
        )
        elapsed = time.monotonic() - started
        assert evidence["disposition"] == "transport-failed"
        assert evidence["exchangeCount"] == 1
        assert elapsed < REACHING_BOUND_SECONDS, (
            f"the exchange took {elapsed:.3f}s to reach the TLS attempt"
        )
    finally:
        held.close()
        endpoint.close()
