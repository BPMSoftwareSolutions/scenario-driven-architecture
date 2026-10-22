"""Governed platform-effect ports for the Python consumer host.

Python equivalents of the declared effect ports the node runtime executes:
``sda-external-credential-reference-binding-port.v1`` binds a one-use external
credential reference into a governed effect context,
``sda-governed-http-exchange-port.v1`` performs one bounded governed HTTPS
exchange using that binding, and ``sda-governed-filesystem-output-port.v1``
materializes one bounded artifact under an allowed root, refusing every escape
and returning the write readback. A declared ``vault`` source resolves through
the host's credential-store realization and the declared credential vault; the
``environment`` source is an explicitly injected host seam and never a process
environment fallback. No domain resolver is imported.
"""

from __future__ import annotations

import base64
import binascii
import errno
import hashlib
import http.client
import ipaddress
import os
import re
import selectors
import socket
import ssl
import tempfile
import time
import uuid
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, cast
from urllib.parse import urlsplit

CREDENTIAL_HEADER_NAMES = {"authorization", "proxy-authorization", "x-api-key", "x-goog-api-key"}
DEFAULT_CREDENTIAL_LIFETIME_MILLISECONDS = 120000
FILESYSTEM_OUTPUT_DEFAULT_MAXIMUM_BYTES = 8388608

_FILESYSTEM_OUTPUT_INPUT_CONTRACT_ID = "governed-filesystem-output-input.v1"
_FILESYSTEM_OUTPUT_EVIDENCE_CONTRACT_ID = "governed-filesystem-output-evidence.v1"
_FILESYSTEM_OUTPUT_DIGEST_PATTERN = re.compile(r"sha256:[0-9a-f]{64}")
_FILESYSTEM_OUTPUT_DRIVE_PREFIX = re.compile(r"[A-Za-z]:")


@dataclass
class GovernedEffectContext:
    credential_bindings: dict[str, dict[str, Any]] = field(default_factory=dict)
    # There is no default credential reader: a credential never resolves from
    # the process environment by fallback. A host that admits the declared
    # environment source injects an explicit reader; the vault source resolves
    # through the credential-store realization.
    credential_reader: Callable[[str], str | None] | None = None
    credential_store_realization: object | None = None
    secret_vault_key_handle: object | None = None
    # The host's declared-to-resolved vault locator mapping rides the same
    # effect context as key custody, so store/apply/boot/external binding all
    # resolve one file and one key.
    vault_locator_bindings: Mapping[str, str] = field(default_factory=dict)
    random_id: Callable[[], str] = field(default=lambda: str(uuid.uuid4()))
    now: Callable[[], datetime] = field(default=lambda: datetime.now(timezone.utc))
    allow_loopback_http_for_conformance: bool = False


@dataclass(frozen=True)
class _ExchangeResponse:
    status: int
    headers: dict[str, str]
    body: bytes
    oversized: bool


def create_governed_effect_context(overrides: Mapping[str, Any] | None = None) -> GovernedEffectContext:
    resolved = dict(overrides or {})
    context = GovernedEffectContext(allow_loopback_http_for_conformance=resolved.get("allowLoopbackHttpForConformance") is True)
    if callable(resolved.get("credentialReader")):
        context.credential_reader = cast(Callable[[str], str | None], resolved["credentialReader"])
    if resolved.get("credentialStoreRealization") is not None:
        context.credential_store_realization = resolved["credentialStoreRealization"]
    if resolved.get("secretVaultKeyHandle") is not None:
        context.secret_vault_key_handle = resolved["secretVaultKeyHandle"]
    bindings = resolved.get("vaultLocatorBindings")
    if isinstance(bindings, Mapping):
        context.vault_locator_bindings = {
            str(key): str(value)
            for key, value in bindings.items()
            if isinstance(key, str) and isinstance(value, str) and value
        }
    if callable(resolved.get("randomId")):
        context.random_id = cast(Callable[[], str], resolved["randomId"])
    if callable(resolved.get("now")):
        context.now = cast(Callable[[], datetime], resolved["now"])
    if isinstance(resolved.get("credentialBindings"), dict):
        context.credential_bindings = cast(dict[str, dict[str, Any]], resolved["credentialBindings"])
    return context


def _effect_now(context: GovernedEffectContext) -> datetime:
    value = context.now()
    return value if isinstance(value, datetime) else datetime.fromtimestamp(float(value), tz=timezone.utc)


def _error_code(contract_id: str) -> str:
    return contract_id.upper().replace("-", "_")


def unwrap_effect_payload(input_value: object, contract_id: str) -> Mapping[str, Any]:
    if not isinstance(input_value, Mapping):
        raise RuntimeError(f"{_error_code(contract_id)}_REQUEST_REQUIRED")
    if input_value.get("contractId") == contract_id:
        payload = input_value.get("payload")
        if not isinstance(payload, Mapping):
            raise RuntimeError(f"{_error_code(contract_id)}_PAYLOAD_REQUIRED")
        return cast(Mapping[str, Any], payload)
    return cast(Mapping[str, Any], input_value)


def _root_execution_id(options: object) -> str:
    if isinstance(options, Mapping) and isinstance(options.get("rootExecutionId"), str):
        return str(options["rootExecutionId"])
    return "platform-effect.execution"


def _effect_lineage(payload: Mapping[str, Any], root_execution_id: str) -> list[object]:
    declared = payload.get("effectLineage")
    lineage = list(declared) if isinstance(declared, list) else []
    lineage.append(root_execution_id)
    return lineage


def _credential_binding_evidence(
    payload: Mapping[str, Any], root_execution_id: str, disposition: str, details: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    resolved = details or {}
    return {
        "contractId": "external-credential-binding-evidence.v1",
        "disposition": disposition,
        "opaqueBindingId": resolved.get("opaqueBindingId", "none"),
        "referenceName": payload.get("credentialReference", "unavailable"),
        "invocationIdentity": payload.get("invocationIdentity", "unavailable"),
        "requestingCapabilityId": payload.get("requestingCapabilityId", "unavailable"),
        "endpointAuthorityDigest": payload.get("endpointAuthorityDigest"),
        "credentialInjectionRuleId": resolved.get("credentialInjectionRuleId", "none"),
        "nonDisclosureVerified": True,
        "detail": resolved.get("detail", disposition),
        "effectLineage": _effect_lineage(payload, root_execution_id),
    }


def _vault_authority_configuration(configuration: object, authority: Mapping[str, Any]) -> dict[str, Any] | None:
    """The declared vault configuration one credential authority resolves through.

    The vault port's own configuration may carry the locator; the authority's
    declared locator wins, exactly as the Node port reads it.
    """

    locator = authority.get("storeLocator")
    if not isinstance(locator, str) or locator == "":
        locator = configuration.get("storeLocator") if isinstance(configuration, Mapping) else None
    if not isinstance(locator, str) or locator == "":
        return None
    maximum = configuration.get("maximumSecretBytes") if isinstance(configuration, Mapping) else None
    return {
        "operation": "apply",
        "storeLocator": locator,
        "maximumSecretBytes": maximum if isinstance(maximum, int) and not isinstance(maximum, bool) else None,
        "allowedReferenceNames": [authority.get("referenceName")],
        "referencePolicy": [{
            "referenceName": authority.get("referenceName"),
            "requestingCapabilityIds": authority.get("requestingCapabilityIds") or [],
            "endpointAuthorityDigests": authority.get("endpointAuthorityDigests") or [],
            "effectScopes": authority.get("effectScopes") or [],
            "lifetimeMilliseconds": authority.get("lifetimeMilliseconds"),
            "injectionRule": authority.get("injectionRule"),
        }],
    }


def bind_external_credential_reference(
    configuration: object,
    input_value: object,
    options: object,
    effect_context: GovernedEffectContext | None = None,
) -> dict[str, Any]:
    context = effect_context or create_governed_effect_context()
    root_execution_id = _root_execution_id(options)
    payload = unwrap_effect_payload(input_value, "bind-external-credential-reference-input.v1")
    required = ("credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope")
    if any(not isinstance(payload.get(field), str) or payload.get(field) == "" for field in required):
        return _credential_binding_evidence(
            payload, root_execution_id, "CREDENTIAL_NOT_AVAILABLE", {"detail": "required binding authority is absent"}
        )
    authorities = configuration.get("credentialAuthorities") if isinstance(configuration, Mapping) else None
    authority = next(
        (entry for entry in (authorities or []) if isinstance(entry, Mapping) and entry.get("referenceName") == payload.get("credentialReference")),
        None,
    )
    if authority is None:
        return _credential_binding_evidence(payload, root_execution_id, "UNAUTHORIZED_REFERENCE")
    admitted_capabilities = authority.get("requestingCapabilityIds") or []
    admitted_digests = authority.get("endpointAuthorityDigests") or []
    admitted_scopes = authority.get("effectScopes") or []
    if (
        payload.get("requestingCapabilityId") not in admitted_capabilities
        or payload.get("endpointAuthorityDigest") not in admitted_digests
        or payload.get("effectScope") not in admitted_scopes
    ):
        return _credential_binding_evidence(payload, root_execution_id, "IDENTITY_MISMATCH")
    injection_rule = authority.get("injectionRule")
    if (
        authority.get("source") not in ("environment", "vault")
        or not isinstance(injection_rule, Mapping)
        or not isinstance(injection_rule.get("id"), str)
        or not isinstance(injection_rule.get("headerName"), str)
    ):
        return _credential_binding_evidence(payload, root_execution_id, "UNAUTHORIZED_REFERENCE")
    if authority.get("source") == "vault":
        # The vault port reads only the host realization's released key handle
        # and the declared ciphertext; a sealed or foreign vault fails closed.
        from ..kernel.bootstrap.credential_store import invoke_secret_vault

        vault_configuration = _vault_authority_configuration(configuration, authority)
        applied = None if vault_configuration is None else invoke_secret_vault(vault_configuration, payload, context)
        if not isinstance(applied, Mapping) or applied.get("disposition") != "CREDENTIAL_BOUND":
            disposition = (
                str(applied.get("disposition"))
                if isinstance(applied, Mapping) and applied.get("disposition") in ("IDENTITY_MISMATCH", "UNAUTHORIZED_REFERENCE")
                else "CREDENTIAL_NOT_AVAILABLE"
            )
            detail = (
                "credential vault is sealed"
                if isinstance(applied, Mapping) and applied.get("disposition") == "VAULT_SEALED"
                else "vault credential reference is not available"
            )
            return _credential_binding_evidence(payload, root_execution_id, disposition, {"detail": detail})
        return _credential_binding_evidence(
            payload,
            root_execution_id,
            "BOUND",
            {
                "opaqueBindingId": applied.get("opaqueBindingId", "none"),
                "credentialInjectionRuleId": injection_rule.get("id"),
                "detail": "one-use credential vault reference bound",
            },
        )
    # The environment source is an explicitly injected host seam, never a
    # fallback: with no reader on the effect context the reference is unavailable.
    credential_reader = context.credential_reader
    credential = credential_reader(str(authority.get("referenceName"))) if callable(credential_reader) else None
    if not isinstance(credential, str) or credential == "":
        return _credential_binding_evidence(payload, root_execution_id, "CREDENTIAL_NOT_AVAILABLE")
    opaque_binding_id = f"opaque-credential-binding:{context.random_id()}"
    lifetime = authority.get("lifetimeMilliseconds")
    lifetime_milliseconds = lifetime if isinstance(lifetime, int) and not isinstance(lifetime, bool) and lifetime > 0 else DEFAULT_CREDENTIAL_LIFETIME_MILLISECONDS
    created_at = _effect_now(context).timestamp() * 1000
    context.credential_bindings[opaque_binding_id] = {
        "credential": credential,
        "invocationIdentity": payload.get("invocationIdentity"),
        "requestingCapabilityId": payload.get("requestingCapabilityId"),
        "endpointAuthorityDigest": payload.get("endpointAuthorityDigest"),
        "effectScope": payload.get("effectScope"),
        "credentialInjectionRuleId": injection_rule.get("id"),
        "headerName": str(injection_rule.get("headerName")).lower(),
        "expiresAt": created_at + lifetime_milliseconds,
    }
    return _credential_binding_evidence(
        payload,
        root_execution_id,
        "BOUND",
        {
            "opaqueBindingId": opaque_binding_id,
            "credentialInjectionRuleId": injection_rule.get("id"),
            "detail": "one-use external credential reference bound",
        },
    )


def _sha256_bytes(value: bytes) -> str:
    return f"sha256:{hashlib.sha256(value).hexdigest()}"


def _http_exchange_evidence(
    payload: Mapping[str, Any], root_execution_id: str, context: GovernedEffectContext, values: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    resolved = values or {}
    started_at = resolved.get("startedAt") or _effect_now(context)
    completed_at = resolved.get("completedAt") or _effect_now(context)
    return {
        "contractId": "governed-http-exchange-evidence.v1",
        "disposition": resolved.get("disposition", "transport-failed"),
        "exchangeKind": payload.get("exchangeKind", "transport-failure"),
        "transportDisposition": resolved.get("transportDisposition", "denied"),
        "httpStatus": resolved.get("httpStatus", 0),
        "allowedResponseHeaders": resolved.get("allowedResponseHeaders", {}),
        "boundedBytes": resolved.get("boundedBytes", 0),
        "requestBodyHash": resolved.get("requestBodyHash"),
        "responseBodyHash": resolved.get("responseBodyHash"),
        "responseBodyBytes": resolved.get("responseBodyBytes"),
        "reachedStage": resolved.get("reachedStage", "admission"),
        "exchangeCount": resolved.get("exchangeCount", 0),
        "timing": {
            "startedAt": started_at.isoformat(),
            "completedAt": completed_at.isoformat(),
            "durationMilliseconds": max(0, int((completed_at - started_at).total_seconds() * 1000)),
        },
        "redactionVerified": True,
        "lineageId": payload.get("lineageId", "unavailable"),
        "effectLineage": _effect_lineage(payload, root_execution_id),
    }


def _consume_credential_binding(
    context: GovernedEffectContext, payload: Mapping[str, Any], rule: Mapping[str, Any]
) -> dict[str, Any] | None:
    opaque = payload.get("opaqueCredentialBinding")
    binding_id = opaque.get("bindingId") if isinstance(opaque, Mapping) else None
    if not isinstance(binding_id, str) or binding_id == "":
        return None
    binding = context.credential_bindings.get(binding_id)
    if binding is None:
        return None
    del context.credential_bindings[binding_id]
    now_milliseconds = _effect_now(context).timestamp() * 1000
    if (
        binding.get("expiresAt", 0) < now_milliseconds
        or binding.get("invocationIdentity") != payload.get("invocationIdentity")
        or binding.get("endpointAuthorityDigest") != payload.get("endpointAuthorityDigest")
        or binding.get("credentialInjectionRuleId") != payload.get("credentialInjectionRuleId")
        or (isinstance(opaque, Mapping) and opaque.get("credentialInjectionRuleId") != payload.get("credentialInjectionRuleId"))
        or binding.get("headerName") != str(rule.get("headerName", "")).lower()
    ):
        return None
    return binding


_CONNECT_IN_PROGRESS: frozenset[int] = frozenset({
    errno.EINPROGRESS,
    errno.EALREADY,
    errno.EWOULDBLOCK,
    errno.EAGAIN,
    errno.EINTR,
})


def _resolved_addresses(host: str, port: int) -> list[tuple[int, tuple[Any, ...]]]:
    """The address candidates one governed exchange may connect to.

    A literal IP is used as-is; a name resolves once through the platform
    resolver, preserving its order. Resolution failure propagates unchanged so
    the transport disposition stays ``dns-failed``.
    """

    literal: ipaddress.IPv4Address | ipaddress.IPv6Address | None = None
    if "%" not in host:
        try:
            literal = ipaddress.ip_address(host)
        except ValueError:
            literal = None
    if literal is not None:
        if isinstance(literal, ipaddress.IPv6Address):
            return [(socket.AF_INET6, (str(literal), port, 0, 0))]
        return [(socket.AF_INET, (str(literal), port))]
    candidates: list[tuple[int, tuple[Any, ...]]] = []
    seen: set[tuple[int, tuple[Any, ...]]] = set()
    for family, _socktype, _proto, _canonname, sockaddr in socket.getaddrinfo(host, port, 0, socket.SOCK_STREAM):
        key = (family, tuple(sockaddr))
        if key not in seen:
            seen.add(key)
            candidates.append(key)
    if not candidates:
        raise socket.gaierror(socket.EAI_NONAME, f"no addresses resolved for {host}")
    return candidates


def _connect_candidate(
    family: int,
    sockaddr: tuple[Any, ...],
    timeout: float | None,
    source_address: tuple[Any, ...] | None,
) -> socket.socket:
    candidate = socket.socket(family, socket.SOCK_STREAM)
    try:
        candidate.settimeout(timeout)
        if source_address is not None:
            candidate.bind(source_address)
        candidate.connect(sockaddr)
        return candidate
    except BaseException:
        candidate.close()
        raise


def _connect_fastest(address: tuple[str, int], timeout: float | None, source_address: tuple[Any, ...] | None = None) -> socket.socket:
    """``socket.create_connection`` with every resolved address raced, not serial.

    The declared exchange is one bounded HTTPS exchange: the client must reach
    the endpoint as soon as any address the host resolves to accepts, instead
    of waiting out each earlier address's platform connect timeout (a
    dual-stack name whose first address is unreachable otherwise delays the
    exchange by the full connect timeout). The first accepted connection wins
    and the losing attempts are closed. DNS failure still raises
    ``socket.gaierror``. Address selection is a transport fact of the governed
    client alone, never declared meaning.
    """

    host, port = address
    candidates = _resolved_addresses(host, port)
    if len(candidates) == 1:
        return _connect_candidate(candidates[0][0], candidates[0][1], timeout, source_address)
    selector = selectors.DefaultSelector()
    pending: dict[socket.socket, int] = {}
    failures: dict[int, BaseException] = {}
    winner: socket.socket | None = None
    deadline = None if timeout is None else time.monotonic() + timeout
    try:
        for index, (family, sockaddr) in enumerate(candidates):
            candidate: socket.socket | None = None
            try:
                candidate = socket.socket(family, socket.SOCK_STREAM)
                candidate.setblocking(False)
                if source_address is not None:
                    candidate.bind(source_address)
                code = candidate.connect_ex(sockaddr)
            except OSError as error:
                failures[index] = error
                if candidate is not None:
                    candidate.close()
                continue
            if code == 0:
                winner = candidate
                break
            if code in _CONNECT_IN_PROGRESS:
                selector.register(candidate, selectors.EVENT_WRITE)
                pending[candidate] = index
            else:
                failures[index] = OSError(code, os.strerror(code))
                candidate.close()
        while winner is None and pending:
            remaining = None if deadline is None else deadline - time.monotonic()
            if remaining is not None and remaining <= 0:
                raise TimeoutError("governed exchange connect timed out")
            for key, _events in selector.select(remaining):
                candidate = cast(socket.socket, key.fileobj)
                selector.unregister(candidate)
                index = pending.pop(candidate)
                code = candidate.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
                if code == 0:
                    winner = candidate
                    break
                failures[index] = OSError(code, os.strerror(code))
                candidate.close()
        if winner is None:
            if failures:
                raise failures[max(failures)]
            raise OSError("no address accepted the governed exchange")
        winner.settimeout(timeout)
        return winner
    finally:
        selector.close()
        for loser in pending:
            loser.close()


def _governed_fetch(url: str, method: str, headers: Mapping[str, str], body: bytes, timeout_seconds: float, max_bytes: int) -> _ExchangeResponse:
    parts = urlsplit(url)
    host = parts.hostname
    if host is None:
        raise ValueError("request url has no host")
    if parts.scheme == "https":
        connection: http.client.HTTPConnection = http.client.HTTPSConnection(
            host, parts.port or 443, timeout=timeout_seconds, context=ssl.create_default_context()
        )
    else:
        connection = http.client.HTTPConnection(host, parts.port or 80, timeout=timeout_seconds)
    setattr(connection, "_create_connection", _connect_fastest)
    path = parts.path or "/"
    if parts.query:
        path = f"{path}?{parts.query}"
    try:
        connection.request(method, path, body=body if body else None, headers=dict(headers))
        response = connection.getresponse()
        raw = response.read(max_bytes + 1)
        response_headers = {name.lower(): value for name, value in response.getheaders()}
        return _ExchangeResponse(response.status, response_headers, raw[:max_bytes], len(raw) > max_bytes)
    finally:
        connection.close()


def _transport_disposition_for(error: BaseException, reached_stage: str) -> str:
    if isinstance(error, (TimeoutError, socket.timeout)):
        return "timed-out"
    if isinstance(error, socket.gaierror):
        return "dns-failed"
    if isinstance(error, ssl.SSLError):
        return "tls-failed"
    if isinstance(error, (ConnectionRefusedError, ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
        return "connect-failed"
    return "read-failed" if reached_stage == "reading-response" else "transmission-failed"


def observe_governed_http_exchange(
    configuration: object,
    input_value: object,
    options: object,
    effect_context: GovernedEffectContext | None = None,
) -> dict[str, Any]:
    context = effect_context or create_governed_effect_context()
    root_execution_id = _root_execution_id(options)
    payload = unwrap_effect_payload(input_value, "observe-governed-http-exchange-input.v1")
    started_at = _effect_now(context)
    request_url = payload.get("requestUrl")
    try:
        parsed = urlsplit(str(request_url))
        valid_url = bool(parsed.scheme) and bool(parsed.hostname)
    except (TypeError, ValueError):
        valid_url = False
    if not valid_url:
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "rejected-endpoint", "reachedStage": "endpoint-admission", "startedAt": started_at,
        })
    loopback_conformance = (
        context.allow_loopback_http_for_conformance
        and parsed.scheme == "http"
        and parsed.hostname in {"127.0.0.1", "localhost", "::1"}
    )
    if parsed.scheme != "https" and not loopback_conformance:
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "rejected-endpoint", "reachedStage": "endpoint-admission", "startedAt": started_at,
        })
    declared_endpoints = configuration.get("endpointAuthorities") if isinstance(configuration, Mapping) else None
    endpoint = next(
        (
            entry
            for entry in (declared_endpoints or [])
            if isinstance(entry, Mapping)
            and entry.get("endpointAuthorityDigest") == payload.get("endpointAuthorityDigest")
            and any(str(request_url).startswith(str(prefix)) for prefix in (entry.get("urlPrefixes") or []))
            and payload.get("method") in (entry.get("methods") or [])
        ),
        None,
    )
    if endpoint is None:
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "rejected-endpoint", "reachedStage": "endpoint-admission", "startedAt": started_at,
        })
    request_body_text = payload.get("requestBodyText")
    timeout_milliseconds = payload.get("timeoutMilliseconds")
    max_response_bytes = payload.get("maxResponseBytes")
    if (
        not isinstance(request_body_text, str)
        or not isinstance(timeout_milliseconds, int)
        or isinstance(timeout_milliseconds, bool)
        or timeout_milliseconds < 1
        or not isinstance(max_response_bytes, int)
        or isinstance(max_response_bytes, bool)
        or max_response_bytes < 1
    ):
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "transport-failed", "reachedStage": "request-admission", "startedAt": started_at,
        })
    safe_headers = payload.get("safeHeaders")
    if not isinstance(safe_headers, Mapping):
        safe_headers = {}
    allowed_request_headers = {str(name).lower() for name in (endpoint.get("allowedRequestHeaders") or [])}
    for name, value in safe_headers.items():
        normalized = str(name).lower()
        if (
            normalized not in allowed_request_headers
            or normalized in CREDENTIAL_HEADER_NAMES
            or not isinstance(value, str)
            or "\r" in value
            or "\n" in value
        ):
            return _http_exchange_evidence(payload, root_execution_id, context, {
                "disposition": "rejected-credential", "reachedStage": "request-header-admission", "startedAt": started_at,
            })
    allowed_response_headers = {str(name).lower() for name in (endpoint.get("allowedResponseHeaders") or [])}
    declared_response_headers = payload.get("allowedResponseHeaders")
    if not isinstance(declared_response_headers, list) or any(
        str(name).lower() not in allowed_response_headers for name in declared_response_headers
    ):
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "transport-failed", "reachedStage": "response-header-admission", "startedAt": started_at,
        })
    declared_rules = configuration.get("credentialInjectionRules") if isinstance(configuration, Mapping) else None
    rule = next(
        (entry for entry in (declared_rules or []) if isinstance(entry, Mapping) and entry.get("id") == payload.get("credentialInjectionRuleId")),
        None,
    )
    if rule is not None:
        prefix = rule.get("valuePrefix", "")
        if not isinstance(prefix, str) or "\r" in prefix or "\n" in prefix:
            return _http_exchange_evidence(payload, root_execution_id, context, {
                "disposition": "rejected-credential", "reachedStage": "credential-rule-admission", "startedAt": started_at,
            })
    binding = _consume_credential_binding(context, payload, rule) if rule is not None else None
    if not binding:
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "rejected-credential", "reachedStage": "credential-binding", "startedAt": started_at,
        })
    request_body = request_body_text.encode("utf-8")
    request_body_hash = _sha256_bytes(request_body)
    request_headers = {str(name): str(value) for name, value in safe_headers.items()}
    header_name = str(rule.get("headerName", "")).lower() if rule is not None else ""
    request_headers[header_name] = f"{rule.get('valuePrefix', '') if rule is not None else ''}{binding['credential']}"
    try:
        response = _governed_fetch(
            str(request_url),
            str(payload.get("method")),
            request_headers,
            request_body,
            timeout_milliseconds / 1000,
            max_response_bytes,
        )
    except Exception as error:
        transport_disposition = _transport_disposition_for(error, "request-transmission")
        disposition = (
            "timed-out" if transport_disposition == "timed-out"
            else "cancelled" if transport_disposition == "cancelled"
            else "transport-failed"
        )
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": disposition,
            "transportDisposition": transport_disposition,
            "requestBodyHash": request_body_hash,
            "reachedStage": "request-transmission",
            "exchangeCount": 1,
            "startedAt": started_at,
        })
    if response.oversized:
        return _http_exchange_evidence(payload, root_execution_id, context, {
            "disposition": "oversized-response-rejected",
            "transportDisposition": "oversized",
            "httpStatus": response.status,
            "boundedBytes": max_response_bytes,
            "requestBodyHash": request_body_hash,
            "reachedStage": "response-bound",
            "exchangeCount": 1,
            "startedAt": started_at,
        })
    retained_headers = {}
    for name in declared_response_headers:
        value = response.headers.get(str(name).lower())
        if value is not None:
            retained_headers[str(name).lower()] = value
    redirected = 300 <= response.status < 400
    return _http_exchange_evidence(payload, root_execution_id, context, {
        "disposition": "transport-failed" if redirected else ("completed" if 200 <= response.status < 300 else "retained-non-success"),
        "transportDisposition": "redirection-limited" if redirected else "completed",
        "httpStatus": response.status,
        "allowedResponseHeaders": retained_headers,
        "boundedBytes": len(response.body),
        "requestBodyHash": request_body_hash,
        "responseBodyHash": _sha256_bytes(response.body),
        "responseBodyBytes": base64.b64encode(response.body).decode("ascii"),
        "reachedStage": "redirect-policy" if redirected else "response-complete",
        "exchangeCount": 1,
        "startedAt": started_at,
    })


def _filesystem_output_refusal(reason_code: str, detail: str) -> dict[str, Any]:
    return {
        "contractId": _FILESYSTEM_OUTPUT_EVIDENCE_CONTRACT_ID,
        "disposition": "refused",
        "reasonCode": reason_code,
        "detail": detail,
    }


def _filesystem_output_delivered(destination: str, media_type: str, written: bytes) -> dict[str, Any]:
    return {
        "contractId": _FILESYSTEM_OUTPUT_EVIDENCE_CONTRACT_ID,
        "disposition": "DELIVERED",
        "surface": "filesystem",
        "path": destination,
        "mediaType": media_type,
        "byteLength": len(written),
        "contentDigest": _sha256_bytes(written),
    }


def _os_cause(error: OSError) -> str:
    return str(error) or type(error).__name__


def observe_governed_filesystem_output(
    configuration: object,
    input_value: object,
    options: object,
    effect_context: GovernedEffectContext | None = None,
) -> dict[str, Any]:
    """The declared governed filesystem-output port: one bounded artifact, one authorized location.

    Fail-closed and every refusal named. The destination resolves under exactly
    one allowed root (each an absolute existing directory, not a symlink, taken
    through ``os.path.realpath``); ``relativePath`` is relative, splits on both
    separators and admits no empty, current or parent segment; every existing
    path segment and the destination itself must not be a symlink. Under the
    ``refuse`` policy an existing destination refuses; under ``replace`` the
    bytes land through an atomic temporary file and ``os.replace``. The artifact
    arrives by reference (digest and byte length) beside its base64 bytes and
    must match both before any write. The delivered evidence carries the
    readback digest of the bytes re-read from disk.
    """

    payload = unwrap_effect_payload(input_value, _FILESYSTEM_OUTPUT_INPUT_CONTRACT_ID)
    declared = configuration if isinstance(configuration, Mapping) else {}
    allowed_roots = declared.get("allowedRoots")
    relative_path = declared.get("relativePath")
    media_type = declared.get("mediaType")
    overwrite = declared.get("overwrite", "refuse")
    maximum_bytes = declared.get("maximumBytes", FILESYSTEM_OUTPUT_DEFAULT_MAXIMUM_BYTES)
    if not isinstance(allowed_roots, list) or not allowed_roots:
        return _filesystem_output_refusal(
            "FILESYSTEM_ROOT_UNAUTHORIZED", "allowedRoots must declare at least one absolute existing directory"
        )
    if not isinstance(relative_path, str) or relative_path == "":
        return _filesystem_output_refusal("FILESYSTEM_ROOT_UNAUTHORIZED", "relativePath is required")
    if not isinstance(media_type, str) or media_type == "":
        return _filesystem_output_refusal("FILESYSTEM_ROOT_UNAUTHORIZED", "mediaType is required")
    if overwrite not in ("refuse", "replace"):
        return _filesystem_output_refusal("FILESYSTEM_ROOT_UNAUTHORIZED", "overwrite policy is not declared")
    if not isinstance(maximum_bytes, int) or isinstance(maximum_bytes, bool) or maximum_bytes < 1:
        return _filesystem_output_refusal("FILESYSTEM_ROOT_UNAUTHORIZED", "maximumBytes must be a positive integer")
    if (
        "\0" in relative_path
        or relative_path.startswith(("/", "\\"))
        or _FILESYSTEM_OUTPUT_DRIVE_PREFIX.match(relative_path) is not None
    ):
        return _filesystem_output_refusal("FILESYSTEM_ROOT_UNAUTHORIZED", "relativePath is not a relative path")
    segments = re.split(r"[\\/]", relative_path)
    if any(segment == "" or segment in (".", "..") for segment in segments):
        return _filesystem_output_refusal(
            "FILESYSTEM_ROOT_UNAUTHORIZED", "relativePath contains an empty, current or parent segment"
        )
    resolved_roots: list[str] = []
    for root in allowed_roots:
        if not isinstance(root, str) or root == "" or "\0" in root or not os.path.isabs(root):
            return _filesystem_output_refusal("FILESYSTEM_ROOT_UNAUTHORIZED", "an allowed root is not an absolute directory")
        if not os.path.isdir(root) or os.path.islink(root):
            return _filesystem_output_refusal(
                "FILESYSTEM_ROOT_UNAUTHORIZED", "an allowed root is not an existing directory or is a symbolic link"
            )
        resolved = os.path.realpath(root)
        if not os.path.isdir(resolved) or os.path.islink(resolved):
            return _filesystem_output_refusal(
                "FILESYSTEM_ROOT_UNAUTHORIZED", "an allowed root is not an existing directory or is a symbolic link"
            )
        resolved_roots.append(resolved)
    # The destination is authorized when the resolved path stays under at
    # least one allowed root: each root is resolved in turn, the per-segment
    # symlink rules decide whether that root authorizes the path, and only a
    # path every root refuses is refused. Nested or overlapping roots do not
    # refuse; the first authorizing root materializes the destination.
    destination: str | None = None
    for root in resolved_roots:
        candidate = os.path.realpath(os.path.join(root, *segments))
        if not (candidate + os.sep).startswith(root + os.sep):
            continue
        cursor = root
        linked = False
        for segment in segments:
            cursor = os.path.join(cursor, segment)
            if os.path.islink(cursor):
                linked = True
                break
        if linked:
            continue
        destination = candidate
        break
    if destination is None:
        return _filesystem_output_refusal(
            "FILESYSTEM_ROOT_UNAUTHORIZED", "the resolved destination does not stay under an allowed root"
        )
    if overwrite == "refuse" and os.path.lexists(destination):
        return _filesystem_output_refusal(
            "FILESYSTEM_OVERWRITE_REFUSED", "the destination exists and the overwrite policy is refuse"
        )
    artifact = payload.get("artifact")
    content_base64 = payload.get("contentBase64")
    if not isinstance(content_base64, str):
        return _filesystem_output_refusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "artifact content is absent")
    try:
        content = base64.b64decode(content_base64, validate=True)
    except (binascii.Error, ValueError):
        return _filesystem_output_refusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "artifact content is not decodable base64")
    if base64.b64encode(content).decode("ascii") != content_base64:
        return _filesystem_output_refusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "artifact content is not decodable base64")
    declared_digest = artifact.get("contentDigest") if isinstance(artifact, Mapping) else None
    declared_length = artifact.get("byteLength") if isinstance(artifact, Mapping) else None
    if (
        not isinstance(declared_digest, str)
        or _FILESYSTEM_OUTPUT_DIGEST_PATTERN.fullmatch(declared_digest) is None
        or not isinstance(declared_length, int)
        or isinstance(declared_length, bool)
        or declared_length < 0
    ):
        return _filesystem_output_refusal("FILESYSTEM_ARTIFACT_UNRESOLVED", "artifact reference is absent or malformed")
    if declared_length != len(content) or declared_digest != _sha256_bytes(content):
        return _filesystem_output_refusal(
            "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH", "decoded artifact does not match the declared reference"
        )
    if len(content) > maximum_bytes:
        return _filesystem_output_refusal("FILESYSTEM_ARTIFACT_OVERSIZED", "decoded artifact exceeds maximumBytes")
    directory = os.path.dirname(destination)
    try:
        os.makedirs(directory, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(dir=directory, prefix=os.path.basename(destination) + ".", suffix=".tmp")
        try:
            with os.fdopen(descriptor, "wb") as stream:
                stream.write(content)
            os.replace(temporary, destination)
        except BaseException:
            if os.path.lexists(temporary):
                os.unlink(temporary)
            raise
        with open(destination, "rb") as stream:
            written = stream.read()
    except OSError as error:
        return _filesystem_output_refusal("FILESYSTEM_WRITE_FAILED", _os_cause(error))
    return _filesystem_output_delivered(destination, media_type, written)


def invoke_credential_vault(
    configuration: object,
    input_value: object,
    options: object,
    effect_context: GovernedEffectContext | None = None,
) -> dict[str, Any]:
    """The declared credential vault port: store/apply, never a reveal.

    The vault port reads only the host realization's released key handle; a
    host with no keystore or a foreign vault fails closed.
    """

    from ..kernel.bootstrap.credential_realization import create_platform_credential_store_realization
    from ..kernel.bootstrap.credential_store import invoke_secret_vault

    context = effect_context or create_governed_effect_context()
    if getattr(context, "credential_store_realization", None) is None:
        context.credential_store_realization = create_platform_credential_store_realization()
    return invoke_secret_vault(configuration, input_value, context)


PLATFORM_EFFECT_PORTS: dict[str, Callable[..., dict[str, Any]]] = {
    "sda-external-credential-reference-binding-port.v1": bind_external_credential_reference,
    "sda-governed-http-exchange-port.v1": observe_governed_http_exchange,
    "sda-governed-filesystem-output-port.v1": observe_governed_filesystem_output,
    "sda-credential-vault-port.v1": invoke_credential_vault,
}
