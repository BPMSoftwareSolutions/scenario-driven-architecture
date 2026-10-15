"""Drives the declared trusted invocation authority in the Python binding.

``kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json``
is the law: a sealed context and the resolved invocation framing in, one
bounded allow/deny decision out. The seal is the verified-channel proof; the
request, the model and catalog text can never manufacture it. Refusals use the
declared vocabulary exactly, and a nested invocation may only narrow scope and
budgets, never broaden them. The same cases hold in the Node and C# bindings;
the carrier tests mirror ``TrustedInvocationCarrierTests`` on the C# side: the
boot gate is on the carried-context path only, a carried context with no
channel material is refused fail-closed, and a verified carrier narrows into
the child's inheritance wrapper before any child execution.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Mapping
from typing import Any

import pytest

from scenario_kernel.adapters.semantic_execution_graph_compilation_provider import (
    compile_semantic_execution_graph,
)
from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.invocation_boot import invoke_declared_capability_in_session
from scenario_kernel.kernel.bootstrap.trusted_invocation_authority import (
    TRUSTED_AUTHORITY_STALE,
    TRUSTED_BUDGET_EXHAUSTED,
    TRUSTED_CONTEXT_EXPIRED,
    TRUSTED_CONTEXT_INVALID,
    TRUSTED_CONTEXT_MISSING,
    TRUSTED_CONTEXT_REVOKED,
    TRUSTED_CONTEXT_SCOPE_MISMATCH,
    TRUSTED_INVOCATION_ALLOWED,
    TRUSTED_INVOCATION_CONTEXT_VERSION,
    TRUSTED_INVOCATION_REFUSALS,
    narrow_trusted_invocation_context,
    seal_trusted_invocation_context,
    trusted_invocation_refusal,
    trusted_invocation_request_digest,
    verification_from_environment,
    verify_trusted_invocation,
)
from scenario_kernel.platform.request_named_capability_invocation_provider import (
    create_request_named_capability_invocation_provider,
)

from .repository_paths import REPOSITORY_ROOT

AUTHORITY = json.loads(
    (
        REPOSITORY_ROOT
        / "kernel"
        / "semantic-authority"
        / "execution"
        / "trusted-invocation-authority.semantic-authority.json"
    ).read_text(encoding="utf-8")
)

CHANNEL_KEY = "conformance-channel-key-0001"
KEY_ID = "conformance-channel"
NOW = "2026-10-14T00:30:00.000Z"
RFC3339_UTC = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")
DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")

BUSINESS: dict[str, Any] = {
    "object": "capability",
    "verb": "invoke",
    "subject": "read-project-tracker",
    "namespace": "sidefx:capabilities",
    "input": {"view": "active"},
}
REQUEST_DIGEST = trusted_invocation_request_digest(BUSINESS)
FRAMING: dict[str, Any] = {
    "namespace": "sidefx:capabilities",
    "capabilityId": "read-project-tracker",
    "scenarioId": None,
    "operation": "invoke",
}
PRESENTED_AUTHORITY = {"generation": "generation:7", "requestDigest": REQUEST_DIGEST}


def _claim(**overrides: Any) -> dict[str, Any]:
    claim: dict[str, Any] = {
        "contextRef": "context:subject-alpha:session-1",
        "version": TRUSTED_INVOCATION_CONTEXT_VERSION,
        "subject": "subject:alpha",
        "session": "session:alpha:1",
        "issuer": "https://identity.example.test",
        "audience": "sda-public-api",
        "issuedAt": "2026-10-14T00:00:00.000Z",
        "expiresAt": "2026-10-14T01:00:00.000Z",
        "scope": {
            "namespace": "sidefx:capabilities",
            "capabilityId": "read-project-tracker",
            "scenarioId": None,
            "operation": "invoke",
        },
        "authority": {"generation": "generation:7", "requestDigest": REQUEST_DIGEST},
        "budgets": {"effects": 2, "steps": 10, "timeMs": 60000},
        "policy": {"policyId": "policy:mcp-tooling", "revision": "1"},
        "delegation": {
            "scope": {
                "namespace": "sidefx:capabilities",
                "capabilityId": ["read-project-tracker", "apply-declared-change"],
                "scenarioId": None,
                "operation": "invoke",
            },
            "budgets": {"effects": 1, "steps": 5, "timeMs": 30000},
        },
    }
    claim.update(overrides)
    return claim


SEALED = seal_trusted_invocation_context(_claim(), CHANNEL_KEY, key_id=KEY_ID)


def _verify(**overrides: Any) -> dict[str, Any]:
    verification: dict[str, Any] = {"channelKey": CHANNEL_KEY, "keyId": KEY_ID, "now": NOW}
    verification.update(overrides)
    return verify_trusted_invocation(
        trusted_context=SEALED,
        framing=FRAMING,
        authority=PRESENTED_AUTHORITY,
        verification=verification,
    )


def test_the_declared_authority_pins_the_refusal_vocabulary_and_the_trusted_context_member() -> None:
    assert list(TRUSTED_INVOCATION_REFUSALS) == AUTHORITY["rule"]["refusals"]["vocabulary"]
    assert AUTHORITY["rule"]["channel"]["member"] == "trustedContext"
    assert AUTHORITY["rule"]["implementations"]["python"]["entry"] == "verify_trusted_invocation"
    assert set(TRUSTED_INVOCATION_REFUSALS) == {
        TRUSTED_CONTEXT_MISSING,
        TRUSTED_CONTEXT_EXPIRED,
        TRUSTED_CONTEXT_REVOKED,
        TRUSTED_CONTEXT_INVALID,
        TRUSTED_CONTEXT_SCOPE_MISMATCH,
        TRUSTED_AUTHORITY_STALE,
        TRUSTED_BUDGET_EXHAUSTED,
    }


def test_a_sealed_context_is_admitted_with_the_declared_binding_and_no_credential_material() -> None:
    decision = _verify()
    assert decision["disposition"] == "allow"
    assert decision["reason"] == TRUSTED_INVOCATION_ALLOWED
    assert DIGEST.match(decision["decisionRef"])
    assert decision["contextRef"] == "context:subject-alpha:session-1"
    assert decision["subject"] == "subject:alpha"
    assert decision["session"] == "session:alpha:1"
    assert decision["issuer"] == "https://identity.example.test"
    assert decision["audience"] == "sda-public-api"
    assert decision["namespace"] == "sidefx:capabilities"
    assert decision["capabilityId"] == "read-project-tracker"
    assert decision["scenarioId"] is None
    assert decision["operation"] == "invoke"
    assert decision["authorityGeneration"] == "generation:7"
    assert decision["requestDigest"] == REQUEST_DIGEST
    assert decision["budgets"] == {"effects": 2, "steps": 10, "timeMs": 60000}
    assert decision["revocation"] == "active"
    assert decision["policy"]["policyId"] == "policy:mcp-tooling"
    written = json.dumps(decision)
    assert "seal" not in written
    assert "signature" not in written
    assert RFC3339_UTC.match(decision["decidedAt"])


def test_an_absent_context_is_missing_and_a_forged_or_malformed_context_is_invalid() -> None:
    missing = verify_trusted_invocation(
        framing=FRAMING,
        authority=PRESENTED_AUTHORITY,
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert missing["reason"] == TRUSTED_CONTEXT_MISSING

    forged_key = seal_trusted_invocation_context(_claim(), "a-different-channel-key", key_id=KEY_ID)
    forged = verify_trusted_invocation(
        trusted_context=forged_key,
        framing=FRAMING,
        authority=PRESENTED_AUTHORITY,
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert forged["reason"] == TRUSTED_CONTEXT_INVALID

    hand_built = copy.deepcopy(SEALED)
    hand_built["seal"]["signature"] = "b" * 64
    unsealed = verify_trusted_invocation(
        trusted_context=hand_built,
        framing=FRAMING,
        authority=PRESENTED_AUTHORITY,
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert unsealed["reason"] == TRUSTED_CONTEXT_INVALID

    closed_shape_violation = seal_trusted_invocation_context(
        _claim(callerSuppliedLabel="pretend-authoritative"), CHANNEL_KEY, key_id=KEY_ID
    )
    extra = verify_trusted_invocation(
        trusted_context=closed_shape_violation,
        framing=FRAMING,
        authority=PRESENTED_AUTHORITY,
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert extra["reason"] == TRUSTED_CONTEXT_INVALID

    no_channel = verify_trusted_invocation(
        trusted_context=SEALED,
        framing=FRAMING,
        authority=PRESENTED_AUTHORITY,
        verification={"now": NOW},
    )
    assert no_channel["reason"] == TRUSTED_CONTEXT_INVALID


def test_an_expired_context_is_expired_and_a_revoked_context_session_or_subject_is_revoked() -> None:
    assert _verify(now="2026-10-14T01:00:01.000Z")["reason"] == TRUSTED_CONTEXT_EXPIRED
    assert (
        _verify(revokedContextRefs=["context:subject-alpha:session-1"])["reason"]
        == TRUSTED_CONTEXT_REVOKED
    )
    assert _verify(revokedSessions=["session:alpha:1"])["reason"] == TRUSTED_CONTEXT_REVOKED
    assert _verify(revokedSubjects=["subject:alpha"])["reason"] == TRUSTED_CONTEXT_REVOKED


def test_an_untrusted_issuer_or_a_mismatched_audience_is_invalid() -> None:
    assert _verify(trustedIssuers=["https://identity.other.test"])["reason"] == TRUSTED_CONTEXT_INVALID
    assert _verify(audience="some-other-api")["reason"] == TRUSTED_CONTEXT_INVALID
    admitted = _verify(
        trustedIssuers=["https://identity.example.test"], audience="sda-public-api"
    )
    assert admitted["disposition"] == "allow"


def test_a_stale_authority_generation_is_stale() -> None:
    stale = verify_trusted_invocation(
        trusted_context=SEALED,
        framing=FRAMING,
        authority={"generation": "generation:8", "requestDigest": REQUEST_DIGEST},
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert stale["reason"] == TRUSTED_AUTHORITY_STALE


def test_a_target_outside_the_granted_scope_or_a_rebound_request_digest_is_a_scope_mismatch() -> None:
    elsewhere = verify_trusted_invocation(
        trusted_context=SEALED,
        framing={
            "namespace": "sidefx:capabilities",
            "capabilityId": "apply-declared-change",
            "scenarioId": None,
            "operation": "invoke",
        },
        authority=PRESENTED_AUTHORITY,
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert elsewhere["reason"] == TRUSTED_CONTEXT_SCOPE_MISMATCH

    rebound = verify_trusted_invocation(
        trusted_context=SEALED,
        framing=FRAMING,
        authority={"generation": "generation:7", "requestDigest": "sha256:" + "c" * 64},
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert rebound["reason"] == TRUSTED_CONTEXT_SCOPE_MISMATCH


def test_consumed_budgets_exhaust_the_grant_and_remaining_budgets_are_reported() -> None:
    exhausted = _verify(consumed={"effects": 2})
    assert exhausted["reason"] == TRUSTED_BUDGET_EXHAUSTED

    spent = _verify(consumed={"effects": 1, "steps": 3, "timeMs": 1000})
    assert spent["disposition"] == "allow"
    assert spent["budgets"] == {"effects": 1, "steps": 7, "timeMs": 59000}


def test_a_nested_context_may_only_narrow_scope_and_budgets_never_broaden() -> None:
    allow = _verify()
    child_framing = {
        "namespace": "sidefx:capabilities",
        "capabilityId": "apply-declared-change",
        "scenarioId": None,
        "operation": "invoke",
    }
    child_digest = "sha256:" + "d" * 64
    child_scope = {
        "namespace": "sidefx:capabilities",
        "capabilityId": "apply-declared-change",
        "scenarioId": None,
        "operation": "invoke",
    }
    wrapper = narrow_trusted_invocation_context(
        {"decision": allow, "context": SEALED},
        {
            "scope": child_scope,
            "budgets": {"effects": 1, "steps": 4, "timeMs": 20000},
            "requestDigest": child_digest,
        },
    )

    child = verify_trusted_invocation(
        trusted_context=wrapper,
        framing=child_framing,
        authority={"generation": "generation:7", "requestDigest": child_digest},
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert child["disposition"] == "allow"
    assert child["inheritedFrom"] == "context:subject-alpha:session-1"
    assert child["contextRef"] == wrapper["inheritedFrom"]
    assert child["capabilityId"] == "apply-declared-change"
    assert child["budgets"] == {"effects": 1, "steps": 4, "timeMs": 20000}

    with pytest.raises(RuntimeError) as not_granted:
        narrow_trusted_invocation_context(
            {"decision": allow, "context": SEALED},
            {
                "scope": {**child_scope, "capabilityId": "not-granted"},
                "budgets": {"effects": 1, "steps": 1, "timeMs": 1000},
                "requestDigest": child_digest,
            },
        )
    assert str(not_granted.value) == TRUSTED_CONTEXT_SCOPE_MISMATCH

    with pytest.raises(RuntimeError) as broadened_budget:
        narrow_trusted_invocation_context(
            {"decision": allow, "context": SEALED},
            {
                "scope": child_scope,
                "budgets": {"effects": 3, "steps": 1, "timeMs": 1000},
                "requestDigest": child_digest,
            },
        )
    assert str(broadened_budget.value) == TRUSTED_CONTEXT_SCOPE_MISMATCH

    with pytest.raises(RuntimeError) as missing_digest:
        narrow_trusted_invocation_context(
            {"decision": allow, "context": SEALED},
            {"scope": child_scope, "budgets": {"effects": 1, "steps": 1, "timeMs": 1000}},
        )
    assert str(missing_digest.value) == TRUSTED_CONTEXT_INVALID

    broadened_wrapper = copy.deepcopy(wrapper)
    broadened_wrapper["scope"]["capabilityId"] = "not-granted"
    broadened = verify_trusted_invocation(
        trusted_context=broadened_wrapper,
        framing={**child_framing, "capabilityId": "not-granted"},
        authority={"generation": "generation:7", "requestDigest": child_digest},
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert broadened["reason"] == TRUSTED_CONTEXT_SCOPE_MISMATCH


def test_the_request_digest_binds_business_data_only_never_the_trusted_context() -> None:
    assert trusted_invocation_request_digest({**BUSINESS, "trustedContext": SEALED}) == REQUEST_DIGEST
    assert (
        trusted_invocation_request_digest({**BUSINESS, "input": {"view": "other"}}) != REQUEST_DIGEST
    )


def test_every_refusal_is_a_declared_vocabulary_value_and_a_refusal_converts_to_a_non_execution_outcome() -> None:
    denials = [
        verify_trusted_invocation(
            framing=FRAMING,
            authority=PRESENTED_AUTHORITY,
            verification={"channelKey": CHANNEL_KEY, "now": NOW},
        ),
        _verify(now="2026-10-14T02:00:00.000Z"),
        _verify(revokedSessions=["session:alpha:1"]),
        _verify(consumed={"steps": 10}),
        verify_trusted_invocation(
            trusted_context=SEALED,
            framing=FRAMING,
            authority={"generation": "generation:1", "requestDigest": REQUEST_DIGEST},
            verification={"channelKey": CHANNEL_KEY, "now": NOW},
        ),
        verify_trusted_invocation(
            trusted_context=SEALED,
            framing=FRAMING,
            authority=PRESENTED_AUTHORITY,
            verification={"now": NOW},
        ),
        verify_trusted_invocation(
            trusted_context=SEALED,
            framing={**FRAMING, "capabilityId": "elsewhere"},
            authority=PRESENTED_AUTHORITY,
            verification={"channelKey": CHANNEL_KEY, "now": NOW},
        ),
    ]
    for decision in denials:
        assert decision["disposition"] == "deny"
        assert decision["reason"] in TRUSTED_INVOCATION_REFUSALS, decision["reason"]
        assert DIGEST.match(decision["decisionRef"])
    refusal = trusted_invocation_refusal(denials[0])
    assert str(refusal) == denials[0]["reason"]
    assert refusal.details["decision"] == denials[0]


def test_verification_material_comes_from_the_environment_and_fails_closed_when_absent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", raising=False)
    monkeypatch.delenv("SDA_TRUSTED_INVOCATION_KEY_ID", raising=False)
    assert verification_from_environment() is None
    assert verification_from_environment({}) is None
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", CHANNEL_KEY)
    assert verification_from_environment() == {"channelKey": CHANNEL_KEY}
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_KEY_ID", KEY_ID)
    assert verification_from_environment() == {"channelKey": CHANNEL_KEY, "keyId": KEY_ID}


# --- The carrier seams (mirroring TrustedInvocationCarrierTests on the C# side) ---

_COMPILE_FIXTURE = json.loads(
    (
        REPOSITORY_ROOT
        / "conformance"
        / "execution-graph"
        / "fixtures"
        / "graph-compilation-capability-shaped.sources.json"
    ).read_text(encoding="utf-8")
)
_COMPILE_SOURCES: dict[str, Any] = _COMPILE_FIXTURE["sources"]
_COMPILE_CAPABILITY = str(_COMPILE_SOURCES["capability"]["capabilityId"])
_COMPILE_SCENARIO = str(_COMPILE_SOURCES["capability"]["rootScenarioId"])

_SESSION_IDENTITY: dict[str, Any] = {
    "snapshotId": "snapshot:conformance",
    "projectionDigest": "sha256:" + ("0" * 64),
    "viewDefinitionDigest": "sha256:" + ("1" * 64),
}


def _compile_data_access() -> DataAccess:
    def read(
        read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None
    ) -> object:
        if read_id == "execution-delivery":
            return {
                "recordsets": [
                    [{
                        "configuration": json.dumps({
                            "capabilityId": "run-declared-graph",
                            "requestExpression": "request",
                            "resultExpression": "result",
                        }),
                        "provider_id": "test-provider",
                    }],
                    [{"default_target": "test-target"}],
                ],
                **_SESSION_IDENTITY,
            }
        if read_id == "capability-authority":
            return {
                "recordsets": [[{
                    "scenario_id": _COMPILE_SCENARIO,
                    "graph_source": json.dumps(_COMPILE_SOURCES),
                }]],
                **_SESSION_IDENTITY,
            }
        return {"recordsets": [[]], **_SESSION_IDENTITY}

    return DataAccess(authority={}, read=read)


def _run_compile(
    request: Mapping[str, Any],
    monkeypatch: pytest.MonkeyPatch,
    plan_holder: list[Mapping[str, Any]],
) -> dict[str, Any]:
    def resolve_compile_mechanic(
        binding: Mapping[str, Any], sda_root: object, *, invocation: str = "configuration"
    ) -> Any:
        def compile_mechanic(configuration: object, state: object, port_context: object) -> object:
            return compile_semantic_execution_graph(configuration, state)

        return compile_mechanic

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve_compile_mechanic)
    return invoke_declared_capability_in_session(
        request=request,
        read_query=lambda statement, options=None: {},
        data_access=_compile_data_access(),
        sda_root=REPOSITORY_ROOT,
        session_evidence=ReadSessionEvidence(),
        on_plan=plan_holder.append,
        stop_when_state_member="canonicalGraph",
        output_context={"json": True},
    )


def _compile_request(trusted_context: object = None) -> dict[str, Any]:
    request: dict[str, Any] = {
        "object": "capability",
        "verb": "compile",
        "subject": _COMPILE_CAPABILITY,
    }
    if trusted_context is not None:
        request["trustedContext"] = trusted_context
    return request


def test_a_request_without_a_trusted_context_executes_the_unchanged_compile_path(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", raising=False)
    plans: list[Mapping[str, Any]] = []
    result = _run_compile(_compile_request(), monkeypatch, plans)
    assert plans
    assert result["disposition"] == "terminated"
    digest = result["outcome"]["result"]["canonicalGraphDigest"]
    assert isinstance(digest, str) and digest


def test_a_boot_request_with_a_trusted_context_refuses_when_no_channel_material_is_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", raising=False)
    monkeypatch.delenv("SDA_TRUSTED_INVOCATION_KEY_ID", raising=False)
    plans: list[Mapping[str, Any]] = []
    with pytest.raises(RuntimeError) as refusal:
        _run_compile(_compile_request(SEALED), monkeypatch, plans)
    assert str(refusal.value) == TRUSTED_CONTEXT_INVALID
    assert not plans


def test_a_request_carrying_a_verified_context_executes_when_channel_material_is_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", CHANNEL_KEY)
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_KEY_ID", KEY_ID)
    request = _compile_request()
    digest = trusted_invocation_request_digest(request)
    claim = _claim(
        contextRef="context:boot:session-1",
        expiresAt="2099-01-01T00:00:00.000Z",
        scope={
            "namespace": None,
            "capabilityId": _COMPILE_CAPABILITY,
            "scenarioId": _COMPILE_SCENARIO,
            "operation": "compile",
        },
        authority={"generation": _SESSION_IDENTITY["snapshotId"], "requestDigest": digest},
        delegation=None,
    )
    request["trustedContext"] = seal_trusted_invocation_context(claim, CHANNEL_KEY, key_id=KEY_ID)
    plans: list[Mapping[str, Any]] = []
    result = _run_compile(request, monkeypatch, plans)
    assert plans
    assert result["disposition"] == "terminated"
    digest = result["outcome"]["result"]["canonicalGraphDigest"]
    assert isinstance(digest, str) and digest


_PROVIDER_CONFIGURATION: dict[str, Any] = {
    "capabilityIdPath": "capabilityId",
    "requestPath": "input",
    "namespacePath": "namespace",
    "scenarioPath": "scenario",
    "resultPath": "result",
    "authoritySource": "DATABASE",
    "lineageMode": "retain-nested-execution",
}


def _child_data_access() -> DataAccess:
    def read(
        read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None
    ) -> object:
        return {"recordsets": [[]]}

    return DataAccess(authority={}, read=read)


def _provider_host(**overrides: Any) -> dict[str, Any]:
    host: dict[str, Any] = {
        "sdaRoot": REPOSITORY_ROOT,
        "readQuery": lambda statement, options=None: {},
        "dataAccess": _child_data_access(),
        "sessionEvidence": ReadSessionEvidence(),
        "invocationChain": (),
    }
    host.update(overrides)
    return host


def _capture_child(
    monkeypatch: pytest.MonkeyPatch,
) -> dict[str, Any]:
    captured: dict[str, Any] = {}

    def fake_session(request: Mapping[str, Any], **kwargs: Any) -> Mapping[str, Any]:
        captured["request"] = copy.deepcopy(dict(request))
        return {"outcome": {"result": 7}}

    monkeypatch.setattr(
        "scenario_kernel.kernel.bootstrap.invocation_boot.invoke_declared_capability_in_session",
        fake_session,
    )
    return captured


def test_a_carrier_without_a_verified_context_passes_no_trusted_context_to_the_child(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured = _capture_child(monkeypatch)
    provider = create_request_named_capability_invocation_provider(_provider_host())
    outcome = provider(
        {"capabilityId": "child-capability", "namespace": "sidefx:capabilities", "input": {"greeting": "hello"}},
        {"configuration": {"binding": {"configuration": _PROVIDER_CONFIGURATION}}},
    )
    child_request = captured["request"]
    assert "trustedContext" not in child_request
    assert child_request["subject"] == "child-capability"
    assert outcome["outcomeValue"]["disposition"] == "terminated"
    assert outcome["outcomeValue"]["result"] == 7


def test_a_verified_carrier_narrows_the_parent_context_into_a_child_inheritance_wrapper(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allow = _verify()
    assert allow["disposition"] == "allow"
    captured = _capture_child(monkeypatch)
    provider = create_request_named_capability_invocation_provider(
        _provider_host(trustedContext=SEALED, trustedDecision=allow)
    )
    provider(
        {
            "capabilityId": "apply-declared-change",
            "namespace": "sidefx:capabilities",
            "input": {"greeting": "hello"},
        },
        {"configuration": {"binding": {"configuration": _PROVIDER_CONFIGURATION}}},
    )
    child_request = captured["request"]
    wrapper = child_request["trustedContext"]
    assert sorted(wrapper) == ["authority", "budgets", "delegationType", "inheritedFrom", "parent", "scope"]
    assert wrapper["delegationType"] == "trusted-invocation-inheritance.v1"
    assert wrapper["inheritedFrom"] == "context:subject-alpha:session-1"
    assert wrapper["scope"] == {
        "namespace": "sidefx:capabilities",
        "capabilityId": "apply-declared-change",
        "scenarioId": None,
        "operation": "invoke",
    }
    assert wrapper["budgets"] == {"effects": 1, "steps": 5, "timeMs": 30000}
    assert wrapper["authority"]["generation"] == "generation:7"
    assert wrapper["authority"]["requestDigest"] == trusted_invocation_request_digest(child_request)
    # The child carries the inheritance wrapper, never the raw parent context.
    assert "seal" not in wrapper
    assert "contextRef" not in wrapper
    assert wrapper["parent"] == SEALED

    # The child boot re-verifies the inherited wrapper against the child
    # framing and admits it, carrying the parent reference forward.
    child_decision = verify_trusted_invocation(
        trusted_context=wrapper,
        framing={
            "namespace": "sidefx:capabilities",
            "capabilityId": "apply-declared-change",
            "scenarioId": None,
            "operation": "invoke",
        },
        authority={
            "generation": "generation:7",
            "requestDigest": trusted_invocation_request_digest(child_request),
        },
        verification={"channelKey": CHANNEL_KEY, "now": NOW},
    )
    assert child_decision["disposition"] == "allow"
    assert child_decision["inheritedFrom"] == "context:subject-alpha:session-1"
    assert child_decision["capabilityId"] == "apply-declared-change"


def test_a_child_framing_outside_the_parent_grant_refuses_before_any_child_execution(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    allow = _verify()
    captured = _capture_child(monkeypatch)
    provider = create_request_named_capability_invocation_provider(
        _provider_host(trustedContext=SEALED, trustedDecision=allow)
    )

    def invoke_child(input_value: Mapping[str, Any]) -> object:
        return provider(
            dict(input_value),
            {"configuration": {"binding": {"configuration": _PROVIDER_CONFIGURATION}}},
        )

    with pytest.raises(RuntimeError) as not_granted:
        invoke_child(
            {
                "capabilityId": "not-granted-capability",
                "namespace": "sidefx:capabilities",
                "input": {},
            }
        )
    assert str(not_granted.value) == TRUSTED_CONTEXT_SCOPE_MISMATCH

    with pytest.raises(RuntimeError) as namespace_outside:
        invoke_child(
            {
                "capabilityId": "apply-declared-change",
                "namespace": "other:capabilities",
                "input": {},
            }
        )
    assert str(namespace_outside.value) == TRUSTED_CONTEXT_SCOPE_MISMATCH
    assert "request" not in captured
