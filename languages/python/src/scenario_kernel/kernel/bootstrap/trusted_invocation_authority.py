"""The Python binding of the declared trusted invocation authority.

``kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json``
is the law: an opaque sealed context and the resolved invocation framing go in,
one bounded allow/deny decision comes out. The law is
``opaque-context-bounded-decision``:

- The context travels in its own request member, strictly separate from
  business input; the carrier never interprets it and never merges it into
  input.
- The decision binds the validated subject/session, issuer/audience, expiry and
  revocation state, the exact namespace/capability/scenario/operation, the
  authority generation and request digest, the delegated authority and
  remaining budgets, and the policy identity.
- Bearer credentials never travel in the context and are never retained: the
  context shape is closed, and the decision copies the declared fields only.
- A nested invocation inherits a delegated context that may only narrow (scope,
  budgets), never broaden; the child admission carries the inherited context
  reference.

The seal is the verified-channel proof: the channel mints the context with
``seal_trusted_invocation_context`` and a key only the verified channel holds.
The request, the model and catalog text can never manufacture the seal.
Refusals use the declared vocabulary exactly and are decisions, never thrown
outcomes; a caller converts a deny decision into its own non-execution outcome
with ``trusted_invocation_refusal``.

The seal and every digest are computed over the canonical semantic record
(``scenario_kernel.adapters.canonical_record``, the RFC 8785/JCS writer the
conformance corpus pins), so one context has one sealed byte sequence and one
digest on every host.

This module mirrors the tested Node binding
(``languages/typescript/src/kernel/bootstrap/trusted-invocation-authority.mjs``)
and C# binding
(``languages/csharp/src/ScenarioKernel/bootstrap/TrustedInvocationAuthority.cs``)
precisely: same sealed context shape, same check order, same decision shapes.
"""

from __future__ import annotations

import copy
import hashlib
import hmac
import math
import os
import re
import time
from collections.abc import Mapping
from datetime import datetime, timedelta, timezone
from typing import Any, Final, TypeGuard

from scenario_kernel.adapters import canonical_record

TRUSTED_INVOCATION_CONTEXT_VERSION: Final = "sda-trusted-invocation-authority.v1"
TRUSTED_INVOCATION_INHERITANCE_VERSION: Final = "trusted-invocation-inheritance.v1"
TRUSTED_INVOCATION_ALLOWED: Final = "TRUSTED_INVOCATION_ALLOWED"
TRUSTED_INVOCATION_REFUSALS: Final = (
    "TRUSTED_CONTEXT_MISSING",
    "TRUSTED_CONTEXT_EXPIRED",
    "TRUSTED_CONTEXT_REVOKED",
    "TRUSTED_CONTEXT_INVALID",
    "TRUSTED_CONTEXT_SCOPE_MISMATCH",
    "TRUSTED_AUTHORITY_STALE",
    "TRUSTED_BUDGET_EXHAUSTED",
)

TRUSTED_CONTEXT_MISSING: Final = "TRUSTED_CONTEXT_MISSING"
TRUSTED_CONTEXT_EXPIRED: Final = "TRUSTED_CONTEXT_EXPIRED"
TRUSTED_CONTEXT_REVOKED: Final = "TRUSTED_CONTEXT_REVOKED"
TRUSTED_CONTEXT_INVALID: Final = "TRUSTED_CONTEXT_INVALID"
TRUSTED_CONTEXT_SCOPE_MISMATCH: Final = "TRUSTED_CONTEXT_SCOPE_MISMATCH"
TRUSTED_AUTHORITY_STALE: Final = "TRUSTED_AUTHORITY_STALE"
TRUSTED_BUDGET_EXHAUSTED: Final = "TRUSTED_BUDGET_EXHAUSTED"

_SEAL_ALGORITHM: Final = "hmac-sha256"
_DIGEST_ALGORITHM: Final = "sha256"
_SCOPE_MEMBERS: Final = ("namespace", "capabilityId", "scenarioId", "operation")
_BUDGET_MEMBERS: Final = ("effects", "steps", "timeMs")
_SEALED_MEMBERS: Final = (
    "contextRef", "version", "subject", "session", "issuer", "audience",
    "issuedAt", "expiresAt", "scope", "authority", "budgets", "policy",
    "delegation", "seal",
)
_INHERITANCE_MEMBERS: Final = (
    "delegationType", "inheritedFrom", "scope", "budgets", "authority", "parent",
)
_MAXIMUM_INHERITANCE_DEPTH: Final = 8
_SIGNATURE_PATTERN: Final = re.compile(r"^[a-f0-9]{64}$")
_EPOCH: Final = datetime(1970, 1, 1, tzinfo=timezone.utc)


def _object(value: object) -> TypeGuard[Mapping[str, Any]]:
    return isinstance(value, Mapping)


def _non_empty_string(value: object) -> bool:
    return isinstance(value, str) and len(value) > 0


def _budget_value(value: object) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return value >= 0
    if isinstance(value, float):
        return math.isfinite(value) and value.is_integer() and value >= 0
    return False


def _scope_value(value: object) -> bool:
    return value is None or _non_empty_string(value)


def _channel_key_usable(key: object) -> bool:
    return _non_empty_string(key) or (
        isinstance(key, (bytes, bytearray)) and len(key) > 0
    )


def _has_exact_members(value: object, members: tuple[str, ...]) -> TypeGuard[Mapping[str, Any]]:
    return (
        _object(value)
        and len(value) == len(members)
        and all(member in value for member in members)
    )


def _instant(value: object) -> int | None:
    """The epoch milliseconds of a parseable instant, else ``None``.

    An instant is the same absolute moment on every host; a timestamp without
    an offset is read as UTC, exactly as the canonical record's timestamps are.
    """

    if not isinstance(value, str):
        return None
    text = value[:-1] + "+00:00" if value.endswith(("Z", "z")) else value
    try:
        moment = datetime.fromisoformat(text)
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=timezone.utc)
    delta = moment.astimezone(timezone.utc) - _EPOCH
    return delta.days * 86400000 + delta.seconds * 1000 + delta.microseconds // 1000


def _iso_from_millis(milliseconds: int) -> str:
    moment = _EPOCH + timedelta(milliseconds=milliseconds)
    return moment.strftime("%Y-%m-%dT%H:%M:%S.") + f"{moment.microsecond // 1000:03d}Z"


def _now_instant(value: object) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, datetime):
        moment = value if value.tzinfo is not None else value.replace(tzinfo=timezone.utc)
        delta = moment.astimezone(timezone.utc) - _EPOCH
        return delta.days * 86400000 + delta.seconds * 1000 + delta.microseconds // 1000
    if isinstance(value, (int, float)):
        return int(value) if math.isfinite(value) else None
    return _instant(value)


# The canonical serialization the seal and every digest are computed over: the
# RFC 8785/JCS writer the conformance corpus pins, so identical bytes on every
# host.
def _canonical(value: object) -> bytes:
    return canonical_record.write(value)  # type: ignore[arg-type]


def _digest_of(value: object) -> str:
    return _DIGEST_ALGORITHM + ":" + hashlib.sha256(_canonical(value)).hexdigest()


# The request digest binds a trusted context to the exact target request. The
# trustedContext member itself is excluded: the channel binds business request
# data, never the context that carries it. Mint and verifier share this one
# function so both sides digest identical bytes.
def trusted_invocation_request_digest(request: object) -> str:
    if not _object(request):
        raise RuntimeError(TRUSTED_CONTEXT_INVALID)
    business = {key: value for key, value in request.items() if key != "trustedContext"}
    return _digest_of(business)


def _signature_over(payload: Mapping[str, Any], channel_key: object) -> str:
    seal = payload["seal"]
    covered = {key: value for key, value in payload.items() if key != "seal"}
    covered["seal"] = {"algorithm": seal["algorithm"], "keyId": seal["keyId"]}
    if isinstance(channel_key, str):
        key = channel_key.encode("utf-8")
    elif isinstance(channel_key, (bytes, bytearray)):
        key = bytes(channel_key)
    else:
        raise RuntimeError(TRUSTED_CONTEXT_INVALID)
    return hmac.new(key, _canonical(covered), hashlib.sha256).hexdigest()


def seal_trusted_invocation_context(
    claim: object, channel_key: object, key_id: object = "trusted-channel"
) -> dict[str, Any]:
    """Mint one sealed trusted context over the declared claim.

    The channel that owns the verified key calls this; the runtime and the
    caller never do. The signature covers every declared member including the
    seal identity and not the signature itself.
    """

    if not _object(claim) or not _channel_key_usable(channel_key):
        raise RuntimeError(TRUSTED_CONTEXT_INVALID)
    payload = copy.deepcopy(dict(claim))
    declared_key_id: object = key_id
    existing = payload.get("seal")
    if _object(existing) and existing.get("keyId") is not None:
        declared_key_id = existing.get("keyId")
    payload["seal"] = {"algorithm": _SEAL_ALGORITHM, "keyId": declared_key_id, "signature": ""}
    payload["seal"]["signature"] = _signature_over(payload, channel_key)
    return payload


def _scope_shape(value: object) -> bool:
    return _has_exact_members(value, _SCOPE_MEMBERS) and all(
        _scope_value(value[member]) for member in _SCOPE_MEMBERS
    )


def _grant_value(value: object) -> bool:
    if _scope_value(value):
        return True
    return (
        isinstance(value, (list, tuple))
        and len(value) > 0
        and all(_non_empty_string(item) for item in value)
    )


def _grant_scope_shape(value: object) -> bool:
    return _has_exact_members(value, _SCOPE_MEMBERS) and all(
        _grant_value(value[member]) for member in _SCOPE_MEMBERS
    )


def _authority_shape(value: object) -> bool:
    return (
        _has_exact_members(value, ("generation", "requestDigest"))
        and _non_empty_string(value.get("generation"))
        and _non_empty_string(value.get("requestDigest"))
    )


def _budgets_shape(value: object) -> bool:
    return _has_exact_members(value, _BUDGET_MEMBERS) and all(
        _budget_value(value[member]) for member in _BUDGET_MEMBERS
    )


def _policy_shape(value: object) -> bool:
    return (
        _has_exact_members(value, ("policyId", "revision"))
        and _non_empty_string(value.get("policyId"))
        and (value.get("revision") is None or _non_empty_string(value.get("revision")))
    )


def _delegation_shape(value: object) -> bool:
    if value is None:
        return True
    return (
        _has_exact_members(value, ("scope", "budgets"))
        and _grant_scope_shape(value["scope"])
        and (value["budgets"] is None or _budgets_shape(value["budgets"]))
    )


def _seal_shape(value: object) -> bool:
    if not _has_exact_members(value, ("algorithm", "keyId", "signature")):
        return False
    signature = value.get("signature")
    return (
        value.get("algorithm") == _SEAL_ALGORITHM
        and _non_empty_string(value.get("keyId"))
        and isinstance(signature, str)
        and _SIGNATURE_PATTERN.fullmatch(signature) is not None
    )


def _sealed_shape(value: object) -> TypeGuard[Mapping[str, Any]]:
    return (
        _has_exact_members(value, _SEALED_MEMBERS)
        and value.get("version") == TRUSTED_INVOCATION_CONTEXT_VERSION
        and _non_empty_string(value.get("contextRef"))
        and _non_empty_string(value.get("subject"))
        and _non_empty_string(value.get("session"))
        and _non_empty_string(value.get("issuer"))
        and _non_empty_string(value.get("audience"))
        and _instant(value.get("issuedAt")) is not None
        and _instant(value.get("expiresAt")) is not None
        and _scope_shape(value.get("scope"))
        and _authority_shape(value.get("authority"))
        and _budgets_shape(value.get("budgets"))
        and _policy_shape(value.get("policy"))
        and _delegation_shape(value.get("delegation"))
        and _seal_shape(value.get("seal"))
    )


def _inheritance_shape(value: object) -> TypeGuard[Mapping[str, Any]]:
    return (
        _has_exact_members(value, _INHERITANCE_MEMBERS)
        and value.get("delegationType") == TRUSTED_INVOCATION_INHERITANCE_VERSION
        and _non_empty_string(value.get("inheritedFrom"))
        and _scope_shape(value.get("scope"))
        and _budgets_shape(value.get("budgets"))
        and _authority_shape(value.get("authority"))
    )


def _seal_matches(payload: Mapping[str, Any], material: Mapping[str, Any]) -> bool:
    seal = payload["seal"]
    if material["keyId"] is not None and seal.get("keyId") != material["keyId"]:
        return False
    expected = _signature_over(payload, material["channelKey"])
    actual = seal.get("signature")
    if not isinstance(actual, str) or _SIGNATURE_PATTERN.fullmatch(actual) is None:
        return False
    return hmac.compare_digest(expected, actual)


def _validated_sealed_context(value: object, material: Mapping[str, Any]) -> dict[str, Any]:
    if not _sealed_shape(value):
        return {"ok": False, "reason": TRUSTED_CONTEXT_INVALID}
    if not _seal_matches(value, material):
        return {"ok": False, "reason": TRUSTED_CONTEXT_INVALID}
    delegation = value["delegation"]
    return {"ok": True, "reason": None, "effective": {
        "contextRef": value["contextRef"],
        "subject": value["subject"],
        "session": value["session"],
        "issuer": value["issuer"],
        "audience": value["audience"],
        "issuedAt": value["issuedAt"],
        "expiresAt": value["expiresAt"],
        "scope": dict(value["scope"]),
        "authority": dict(value["authority"]),
        "budgets": dict(value["budgets"]),
        "policy": dict(value["policy"]),
        "delegation": None if delegation is None else {
            "scope": dict(delegation["scope"]),
            "budgets": None if delegation["budgets"] is None else dict(delegation["budgets"]),
        },
    }}


# A delegation may only narrow: every requested scope member must fall inside
# the parent's granted scope, every requested budget must stay within the
# parent's remaining budgets and the granted ceilings, and the estate authority
# generation may not be rebound. Scope values are exact or a granted set; a
# null grant means any target, and a null request is only narrower than a null
# grant (it binds nothing, so against a named grant it would broaden).
def _grant_admits(grant: object, value: object) -> bool:
    if value is None:
        return grant is None
    if grant is None:
        return True
    if isinstance(grant, str):
        return value == grant
    return isinstance(grant, (list, tuple)) and value in grant


def _narrowing_contained(parent: Mapping[str, Any], wrapper: Mapping[str, Any]) -> str | None:
    if wrapper.get("inheritedFrom") != parent.get("contextRef"):
        return TRUSTED_CONTEXT_INVALID
    grant = parent.get("delegation")
    if not _object(grant) or not _object(grant.get("scope")):
        return TRUSTED_CONTEXT_SCOPE_MISMATCH
    grant_scope = grant["scope"]
    wrapper_scope = wrapper["scope"]
    for member in _SCOPE_MEMBERS:
        if not _grant_admits(grant_scope.get(member), wrapper_scope[member]):
            return TRUSTED_CONTEXT_SCOPE_MISMATCH
    grant_budgets = grant.get("budgets")
    wrapper_budgets = wrapper["budgets"]
    for member in _BUDGET_MEMBERS:
        if wrapper_budgets[member] > parent["budgets"][member]:
            return TRUSTED_CONTEXT_SCOPE_MISMATCH
        ceiling = grant_budgets.get(member) if _object(grant_budgets) else None
        if ceiling is not None and wrapper_budgets[member] > ceiling:
            return TRUSTED_CONTEXT_SCOPE_MISMATCH
    if wrapper["authority"].get("generation") != parent["authority"].get("generation"):
        return TRUSTED_CONTEXT_SCOPE_MISMATCH
    return None


def _apply_narrowing(parent: Mapping[str, Any], wrapper: Mapping[str, Any]) -> dict[str, Any]:
    effective = dict(parent)
    effective["scope"] = dict(wrapper["scope"])
    effective["budgets"] = dict(wrapper["budgets"])
    effective["authority"] = {
        "generation": parent["authority"]["generation"],
        "requestDigest": wrapper["authority"]["requestDigest"],
    }
    effective["inheritedFrom"] = wrapper["inheritedFrom"]
    return effective


def _resolve_context_chain(trusted_context: object, material: Mapping[str, Any]) -> dict[str, Any]:
    levels: list[Mapping[str, Any]] = []
    current = trusted_context
    depth = 0
    while True:
        if not _object(current):
            return {"ok": False, "reason": TRUSTED_CONTEXT_INVALID}
        if "delegationType" in current:
            if depth >= _MAXIMUM_INHERITANCE_DEPTH or not _inheritance_shape(current):
                return {"ok": False, "reason": TRUSTED_CONTEXT_INVALID}
            levels.append(current)
            current = current.get("parent")
            depth += 1
            continue
        root = _validated_sealed_context(current, material)
        if not root["ok"]:
            return root
        effective = root["effective"]
        for index in range(len(levels) - 1, -1, -1):
            contained = _narrowing_contained(effective, levels[index])
            if contained is not None:
                return {"ok": False, "reason": contained}
            effective = _apply_narrowing(effective, levels[index])
        return {"ok": True, "reason": None, "effective": effective}


def _string_set(value: object) -> set[str] | None:
    if value is None:
        return set()
    if isinstance(value, list) and all(_non_empty_string(item) for item in value):
        return set(value)
    return None


# The verification material the trusted channel provisions for the runtime:
# the seal key (and optional key id), the current revocation sets, the accepted
# issuers and audience, and the budgets already consumed. Absent material means
# a carried context cannot verify and is refused - never trusted by possession.
def _verification_material(verification: object, now_instant: int | None) -> dict[str, Any] | None:
    if (
        not _object(verification)
        or now_instant is None
        or not _channel_key_usable(verification.get("channelKey"))
    ):
        return None
    revoked_context_refs = _string_set(verification.get("revokedContextRefs"))
    revoked_sessions = _string_set(verification.get("revokedSessions"))
    revoked_subjects = _string_set(verification.get("revokedSubjects"))
    if revoked_context_refs is None or revoked_sessions is None or revoked_subjects is None:
        return None
    trusted_issuers: set[str] | None = None
    issuers_value = verification.get("trustedIssuers")
    if issuers_value is not None:
        trusted_issuers = _string_set(issuers_value)
        if trusted_issuers is None:
            return None
    audience: str | None = None
    audience_value = verification.get("audience")
    if audience_value is not None:
        if not _non_empty_string(audience_value):
            return None
        audience = audience_value
    consumed: dict[str, object] = {member: 0 for member in _BUDGET_MEMBERS}
    consumed_value = verification.get("consumed")
    if consumed_value is not None:
        if not _object(consumed_value):
            return None
        for member in _BUDGET_MEMBERS:
            value = consumed_value.get(member)
            if value is None:
                continue
            if not _budget_value(value):
                return None
            consumed[member] = value
    return {
        "channelKey": verification["channelKey"],
        "keyId": verification["keyId"] if _non_empty_string(verification.get("keyId")) else None,
        "revokedContextRefs": revoked_context_refs,
        "revokedSessions": revoked_sessions,
        "revokedSubjects": revoked_subjects,
        "trustedIssuers": trusted_issuers,
        "audience": audience,
        "consumed": consumed,
    }


def verification_from_environment(
    environment: Mapping[str, str] | None = None,
) -> dict[str, Any] | None:
    """The seal key the trusted channel provisions for this process.

    Absent material returns ``None``: a carried context is then refused with
    the declared invalid refusal, never trusted by possession.
    """

    source = os.environ if environment is None else environment
    key = source.get("SDA_TRUSTED_INVOCATION_CHANNEL_KEY")
    if not isinstance(key, str) or not key:
        return None
    material: dict[str, Any] = {"channelKey": key}
    key_id = source.get("SDA_TRUSTED_INVOCATION_KEY_ID")
    if isinstance(key_id, str) and key_id:
        material["keyId"] = key_id
    return material


def _framing_shape(framing: object) -> dict[str, Any] | None:
    if not _object(framing):
        return None
    normalized: dict[str, Any] = {}
    for member in _SCOPE_MEMBERS:
        value = framing.get(member)
        if value is None:
            normalized[member] = None
        elif _non_empty_string(value):
            normalized[member] = value
        else:
            return None
    return normalized


def _presented_authority_shape(authority: object) -> dict[str, Any] | None:
    if (
        not _object(authority)
        or not _non_empty_string(authority.get("generation"))
        or not _non_empty_string(authority.get("requestDigest"))
    ):
        return None
    return {
        "generation": authority["generation"],
        "requestDigest": authority["requestDigest"],
    }


def _scope_admits(scope: Mapping[str, Any], framing: Mapping[str, Any]) -> bool:
    for member in _SCOPE_MEMBERS:
        bound = scope.get(member)
        if bound is None:
            continue
        if framing.get(member) is None or framing.get(member) != bound:
            return False
    return True


def _deny_decision(reason: str, decided_at: str) -> dict[str, Any]:
    record: dict[str, Any] = {"disposition": "deny", "reason": reason, "decidedAt": decided_at}
    record["decisionRef"] = _digest_of(record)
    return record


def _allow_decision(
    effective: Mapping[str, Any],
    framing: Mapping[str, Any],
    presented: Mapping[str, Any],
    remaining: Mapping[str, Any],
    decided_at: str,
) -> dict[str, Any]:
    record: dict[str, Any] = {
        "disposition": "allow",
        "reason": TRUSTED_INVOCATION_ALLOWED,
        "contextRef": effective["contextRef"],
        "subject": effective["subject"],
        "session": effective["session"],
        "issuer": effective["issuer"],
        "audience": effective["audience"],
        "issuedAt": effective["issuedAt"],
        "expiresAt": effective["expiresAt"],
        "revocation": "active",
        "namespace": framing["namespace"],
        "capabilityId": framing["capabilityId"],
        "scenarioId": framing["scenarioId"],
        "operation": framing["operation"],
        "authorityGeneration": presented["generation"],
        "requestDigest": presented["requestDigest"],
        "budgets": dict(remaining),
        "delegated": copy.deepcopy(effective["delegation"]),
        "policy": copy.deepcopy(effective["policy"]),
        "decidedAt": decided_at,
    }
    if "inheritedFrom" in effective:
        record["inheritedFrom"] = effective["inheritedFrom"]
    record["decisionRef"] = _digest_of(record)
    return record


# Verify one trusted context against the resolved invocation framing and the
# freshly read execution/contract authority generation and request digest. The
# check order is fixed: missing, validity, expiry, revocation, issuer and
# audience, authority freshness, framing scope and request digest, remaining
# budgets. The result is always a bounded decision: an allow bound to the
# declared fields, or a deny whose reason is exactly one declared refusal.
def verify_trusted_invocation(
    trusted_context: object = None,
    framing: object = None,
    authority: object = None,
    verification: object = None,
) -> dict[str, Any]:
    now_instant: int | None = None
    now_value = verification.get("now") if _object(verification) else None
    if now_value is None:
        now_instant = int(time.time() * 1000)
    else:
        now_instant = _now_instant(now_value)
    decided_at = _iso_from_millis(
        now_instant if now_instant is not None else int(time.time() * 1000)
    )
    if trusted_context is None:
        return _deny_decision(TRUSTED_CONTEXT_MISSING, decided_at)
    material = _verification_material(verification, now_instant)
    if material is None:
        return _deny_decision(TRUSTED_CONTEXT_INVALID, decided_at)
    chain = _resolve_context_chain(trusted_context, material)
    if not chain["ok"]:
        return _deny_decision(chain["reason"], decided_at)
    effective = chain["effective"]
    expires_at = _instant(effective["expiresAt"])
    if expires_at is not None and now_instant is not None and expires_at <= now_instant:
        return _deny_decision(TRUSTED_CONTEXT_EXPIRED, decided_at)
    if (
        effective["contextRef"] in material["revokedContextRefs"]
        or effective["session"] in material["revokedSessions"]
        or effective["subject"] in material["revokedSubjects"]
    ):
        return _deny_decision(TRUSTED_CONTEXT_REVOKED, decided_at)
    if material["trustedIssuers"] is not None and effective["issuer"] not in material["trustedIssuers"]:
        return _deny_decision(TRUSTED_CONTEXT_INVALID, decided_at)
    if material["audience"] is not None and material["audience"] != effective["audience"]:
        return _deny_decision(TRUSTED_CONTEXT_INVALID, decided_at)
    presented = _presented_authority_shape(authority)
    if presented is None:
        return _deny_decision(TRUSTED_CONTEXT_INVALID, decided_at)
    if presented["generation"] != effective["authority"]["generation"]:
        return _deny_decision(TRUSTED_AUTHORITY_STALE, decided_at)
    resolved_framing = _framing_shape(framing)
    if resolved_framing is None:
        return _deny_decision(TRUSTED_CONTEXT_INVALID, decided_at)
    if not _scope_admits(effective["scope"], resolved_framing):
        return _deny_decision(TRUSTED_CONTEXT_SCOPE_MISMATCH, decided_at)
    if presented["requestDigest"] != effective["authority"]["requestDigest"]:
        return _deny_decision(TRUSTED_CONTEXT_SCOPE_MISMATCH, decided_at)
    remaining = {
        member: effective["budgets"][member] - material["consumed"][member]
        for member in _BUDGET_MEMBERS
    }
    if any(remaining[member] <= 0 for member in _BUDGET_MEMBERS):
        return _deny_decision(TRUSTED_BUDGET_EXHAUSTED, decided_at)
    return _allow_decision(effective, resolved_framing, presented, remaining, decided_at)


# Build the inherited wrapper for one nested invocation out of a parent's
# verified record. The requested scope and budgets are checked against the
# parent's granted delegation and remaining budgets; a target or budget outside
# the grant is refused with the declared scope refusal before any child read.
# The child admission carries the result's ``inheritedFrom`` reference.
def narrow_trusted_invocation_context(
    verified: object, narrowing: object = None
) -> dict[str, Any]:
    if narrowing is None:
        narrowing = {}
    decision = verified.get("decision") if _object(verified) else None
    context = verified.get("context") if _object(verified) else None
    if (
        not _object(decision)
        or decision.get("disposition") != "allow"
        or not _object(context)
        or not _non_empty_string(decision.get("contextRef"))
        or not _object(decision.get("budgets"))
        or not _non_empty_string(decision.get("authorityGeneration"))
    ):
        raise trusted_invocation_refusal({"disposition": "deny", "reason": TRUSTED_CONTEXT_INVALID})
    grant = decision.get("delegated")
    if not _object(grant) or not _object(grant.get("scope")):
        raise trusted_invocation_refusal(
            {"disposition": "deny", "reason": TRUSTED_CONTEXT_SCOPE_MISMATCH}
        )
    requested_scope: dict[str, Any] = {member: None for member in _SCOPE_MEMBERS}
    if _object(narrowing) and "scope" in narrowing:
        scope = narrowing["scope"]
        if not _object(scope):
            raise trusted_invocation_refusal(
                {"disposition": "deny", "reason": TRUSTED_CONTEXT_INVALID}
            )
        for member in _SCOPE_MEMBERS:
            value = scope.get(member)
            if not _scope_value(value):
                raise trusted_invocation_refusal(
                    {"disposition": "deny", "reason": TRUSTED_CONTEXT_INVALID}
                )
            requested_scope[member] = value
    grant_scope = grant["scope"]
    for member in _SCOPE_MEMBERS:
        if not _grant_admits(grant_scope.get(member), requested_scope[member]):
            raise trusted_invocation_refusal(
                {"disposition": "deny", "reason": TRUSTED_CONTEXT_SCOPE_MISMATCH}
            )
    granted_budgets = grant.get("budgets") if _object(grant.get("budgets")) else None
    requested_budgets = dict(decision["budgets"])
    if _object(narrowing) and "budgets" in narrowing:
        if not _budgets_shape(narrowing["budgets"]):
            raise trusted_invocation_refusal(
                {"disposition": "deny", "reason": TRUSTED_CONTEXT_INVALID}
            )
        for member in _BUDGET_MEMBERS:
            requested_budgets[member] = narrowing["budgets"][member]
    else:
        for member in _BUDGET_MEMBERS:
            ceiling = granted_budgets.get(member) if granted_budgets is not None else None
            if ceiling is not None and ceiling < requested_budgets[member]:
                requested_budgets[member] = ceiling
    for member in _BUDGET_MEMBERS:
        if requested_budgets[member] > decision["budgets"][member]:
            raise trusted_invocation_refusal(
                {"disposition": "deny", "reason": TRUSTED_CONTEXT_SCOPE_MISMATCH}
            )
        ceiling = granted_budgets.get(member) if granted_budgets is not None else None
        if ceiling is not None and requested_budgets[member] > ceiling:
            raise trusted_invocation_refusal(
                {"disposition": "deny", "reason": TRUSTED_CONTEXT_SCOPE_MISMATCH}
            )
    request_digest = narrowing.get("requestDigest") if _object(narrowing) else None
    if not _non_empty_string(request_digest):
        raise trusted_invocation_refusal({"disposition": "deny", "reason": TRUSTED_CONTEXT_INVALID})
    return {
        "delegationType": TRUSTED_INVOCATION_INHERITANCE_VERSION,
        "inheritedFrom": decision["contextRef"],
        "scope": requested_scope,
        "budgets": requested_budgets,
        "authority": {
            "generation": decision["authorityGeneration"],
            "requestDigest": request_digest,
        },
        "parent": copy.deepcopy(dict(context)),
    }


class TrustedInvocationRefusal(RuntimeError):
    """A deny decision as a non-execution outcome: the message is the exact
    declared refusal and the bounded decision is retained on its details."""

    def __init__(self, decision: object = None) -> None:
        if decision is None:
            bounded: object = {"disposition": "deny", "reason": TRUSTED_CONTEXT_INVALID}
        elif _object(decision):
            bounded = copy.deepcopy(dict(decision))
        else:
            bounded = decision
        reason = bounded.get("reason") if _object(bounded) else None
        if not _non_empty_string(reason):
            reason = TRUSTED_CONTEXT_INVALID
        super().__init__(reason)
        self.reason = reason
        self.decision = bounded
        self.details = {"decision": bounded}


def trusted_invocation_refusal(decision: object = None) -> TrustedInvocationRefusal:
    return TrustedInvocationRefusal(decision)
