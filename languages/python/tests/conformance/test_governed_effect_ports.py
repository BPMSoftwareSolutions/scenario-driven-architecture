"""Conformance for the governed platform-effect ports.

Mirrors the node and csharp effect-port conformance cases: the credential
binding port mints a one-use opaque binding from the governed effect context and
refuses unauthorized references; the exchange port refuses an unadmitted
endpoint before any transport.
"""

from __future__ import annotations

from datetime import datetime, timezone

from scenario_kernel.platform.governed_effect_ports import (
    bind_external_credential_reference,
    create_governed_effect_context,
    observe_governed_http_exchange,
)


def _context(credential: str = "secret"):
    return create_governed_effect_context({
        "credentialReader": lambda _reference: credential,
        "randomId": lambda: "fixed",
        "now": lambda: datetime(1970, 1, 1, tzinfo=timezone.utc),
    })


def _binding_request() -> dict[str, object]:
    return {
        "credentialReference": "RAPID_API_KEY",
        "invocationIdentity": "equity-market-price-evidence.v1",
        "requestingCapabilityId": "resolve-equity-market-price-evidence",
        "endpointAuthorityDigest": "sha256:endpoint",
        "effectScope": "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
        "effectLineage": [],
    }


def _credential_configuration() -> dict[str, object]:
    return {
        "credentialAuthorities": [{
            "referenceName": "RAPID_API_KEY",
            "source": "environment",
            "requestingCapabilityIds": ["resolve-equity-market-price-evidence"],
            "endpointAuthorityDigests": ["sha256:endpoint"],
            "effectScopes": ["ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY"],
            "injectionRule": {"id": "rapidapi-x-rapidapi-key.v1", "headerName": "X-RapidAPI-Key"},
        }]
    }


def test_credential_binding_mints_a_one_use_binding_from_the_effect_context() -> None:
    effect_context = _context()
    evidence = bind_external_credential_reference(
        _credential_configuration(), _binding_request(), {}, effect_context
    )
    assert evidence["disposition"] == "BOUND"
    assert evidence["credentialInjectionRuleId"] == "rapidapi-x-rapidapi-key.v1"
    binding_id = evidence["opaqueBindingId"]
    assert binding_id.startswith("opaque-credential-binding:")
    assert effect_context.credential_bindings[binding_id]["credential"] == "secret"


def test_credential_binding_rejects_an_unauthorized_reference() -> None:
    payload = _binding_request()
    payload["requestingCapabilityId"] = "some-other-capability"
    evidence = bind_external_credential_reference(
        _credential_configuration(), payload, {}, _context()
    )
    assert evidence["disposition"] == "IDENTITY_MISMATCH"


def test_governed_exchange_rejects_an_unadmitted_endpoint_without_network() -> None:
    payload = {
        "requestUrl": "not-a-url",
        "method": "GET",
        "endpointAuthorityDigest": "sha256:endpoint",
        "requestBodyText": "",
        "timeoutMilliseconds": 1000,
        "maxResponseBytes": 1024,
        "safeHeaders": {},
        "allowedResponseHeaders": [],
    }
    evidence = observe_governed_http_exchange({"endpointAuthorities": []}, payload, {}, _context())
    assert evidence["disposition"] == "rejected-endpoint"
    assert evidence["reachedStage"] == "endpoint-admission"
