"""Conformance for the projected capability invocation port's reference form.

Mirrors the node and csharp provider cases: an `applicationRef` resolves
through the host seam, is verified against its declared digest and composed
with the inline semantics; a shared reference is composed once per invocation;
an unresolved reference, a divergent digest, a missing resolver and a reference
chain that revisits a digest all fail closed.
"""

from __future__ import annotations

import asyncio
import base64
import hashlib
import json
from pathlib import Path

import pytest

from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_platform_mechanic
from scenario_kernel.platform.projected_capability_invocation_provider import (
    canonical_application_digest,
    compose_application_with_references,
    compose_declared_application,
    create_declared_application_session,
    create_projected_capability_invocation_provider,
    invoke_projected_capability,
)

_AUTHORITY_DIGEST = "sha256:" + "a" * 64


def _encoded(value: object) -> str:
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def _contract_binding() -> dict[str, object]:
    return {
        "bindingId": "contract-admission",
        "mechanicType": "contract-admission",
        "providerCapabilityId": "sda-schema-contract-admission.v1",
        "configuration": {
            "contractAuthorities": {
                "contracts": {
                    "test.v1": {
                        "schema": {
                            "$schema": "https://json-schema.org/draft/2020-12/schema",
                            "$id": "https://schemas.scenario-driven.dev/test.v1.schema.json",
                        }
                    }
                }
            }
        },
    }


def _plan(capability_id: str, bindings: list[dict[str, object]]) -> dict[str, object]:
    return {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v2",
        "target": "node",
        "capabilityId": capability_id,
        "source": {"capabilityAuthorityDigest": _AUTHORITY_DIGEST},
        "rootNodeId": "root",
        "nodes": [
            {
                "nodeId": "root",
                "scenario": {
                    "scenarioId": "root",
                    "input": {"inputId": "in", "contract": {"contractId": "test.v1"}},
                    "event": {"eventId": "event", "executionAuthorityId": "root.v1"},
                    "outcome": {"outcomeId": "out", "contract": {"contractId": "test.v1"}, "terminal": True},
                },
                "operations": [
                    {
                        "operationId": "root." + str(binding["bindingId"]),
                        "kind": "invoke-port",
                        "mechanicBindingId": binding["bindingId"],
                    }
                    for binding in bindings
                ],
                "transition": None,
            }
        ],
        "mechanicBindings": [_contract_binding(), *bindings],
    }


def _echo_binding() -> dict[str, object]:
    return {
        "bindingId": "port:echo",
        "mechanicType": "event-port",
        "providerCapabilityId": "sda-authority-transformation-port.v1",
        "configuration": {"expression": {"op": "path", "from": "input", "path": ""}},
    }


def _echo_plan(capability_id: str) -> dict[str, object]:
    return _plan(capability_id, [_echo_binding()])


def _declared_application(plan: dict[str, object], nested: dict[str, object] | None = None) -> dict[str, object]:
    plan_text = _encoded(plan)
    binding = {
        "bindingType": "projected-consumer-application-binding.v2",
        "executionPlan": "execution-plans/consumer-execution-plan.node.json",
        "executionPlanDigest": "sha256:" + hashlib.sha256(plan_text.encode("utf-8")).hexdigest(),
        "fixtures": "fixtures/fixtures.json",
        "mechanicalSterility": "projection-conformance.json",
    }
    declared: dict[str, object] = {
        "bindingDocument": _encoded(binding),
        "executionPlanDocument": plan_text,
        "fixturesDocument": "{}",
        "mechanicalSterilityDocument": "{}",
    }
    if nested is not None:
        declared["nestedApplications"] = nested
    return declared


def _reference(fixture_ref: str, declared: dict[str, object]) -> dict[str, object]:
    return {"ref": fixture_ref, "digest": canonical_application_digest(declared)}


def _binding_digest(declared: dict[str, object]) -> str:
    return canonical_application_digest(json.loads(str(declared["bindingDocument"])))


def _configuration(application_ref: dict[str, object]) -> dict[str, object]:
    return {
        "applicationRef": application_ref,
        "bindingDigest": _AUTHORITY_DIGEST,
        "capabilityAuthorityDigest": _AUTHORITY_DIGEST,
        "requestPath": "request",
        "resultPath": "result",
        "lineageMode": "retain-nested-execution",
    }


def _context(configuration: dict[str, object], resolver: object = None) -> dict[str, object]:
    return {
        "configuration": {
            "binding": {
                "portId": "composed-child-port",
                "platformCapabilityId": "sda-projected-capability-invocation-port.v2",
                "configuration": configuration,
            }
        },
        "resolveDeclaredApplication": resolver,
        "rootExecutionId": "provider.test.execution",
    }


def test_declared_application_composes_and_executes_its_declared_plan() -> None:
    child = _declared_application(_echo_plan("child"))
    application = compose_declared_application(child)
    provider = create_projected_capability_invocation_provider({})
    configuration = _configuration({"ref": "fixture:child", "digest": canonical_application_digest(child)})
    configuration["applicationRef"] = None
    configuration["declaredApplication"] = child
    configuration["bindingDigest"] = _binding_digest(child)
    result = asyncio.run(provider({"request": {"value": 5}}, _context(configuration)))
    assert result["outcomeValue"] == {"request": {"value": 5}, "result": {"value": 5}}
    assert application["binding"]["bindingType"] == "projected-consumer-application-binding.v2"


def test_application_ref_resolves_through_the_host_seam_and_matches_the_inline_form() -> None:
    child = _declared_application(_echo_plan("child"))
    reference = _reference("fixture:child", child)
    resolved: list[tuple[str, str]] = []

    async def resolver(ref_value: str, digest: str) -> dict[str, object]:
        resolved.append((ref_value, digest))
        return child

    configuration = _configuration(reference)
    configuration["bindingDigest"] = _binding_digest(child)
    referenced = asyncio.run(create_projected_capability_invocation_provider({})(
        {"request": {"value": 5}}, _context(configuration, resolver)))
    assert referenced["outcomeValue"] == {"request": {"value": 5}, "result": {"value": 5}}
    assert resolved == [("fixture:child", reference["digest"])]

    inline_configuration = _configuration({"ref": "ignored", "digest": "sha256:" + "0" * 64})
    inline_configuration["applicationRef"] = None
    inline_configuration["declaredApplication"] = child
    inline_configuration["bindingDigest"] = _binding_digest(child)
    inline = asyncio.run(create_projected_capability_invocation_provider({})(
        {"request": {"value": 5}}, _context(inline_configuration)))
    assert inline == referenced


def test_reference_shared_across_two_levels_resolves_and_composes_once() -> None:
    grandchild = _declared_application(_echo_plan("grandchild"))
    grandchild_reference = _reference("fixture:grandchild", grandchild)
    child = _declared_application(
        _echo_plan("child"),
        {"grandchild.json": {"applicationRef": grandchild_reference}},
    )
    child_reference = _reference("fixture:child", child)
    port = {
        "bindingId": "port:child-call",
        "mechanicType": "event-port",
        "providerCapabilityId": "sda-projected-capability-invocation-port.v2",
        "configuration": {
            "bindingRef": "first.json",
            "bindingDigest": _binding_digest(child),
            "capabilityAuthorityDigest": _AUTHORITY_DIGEST,
            "requestPath": "value",
            "resultPath": "result",
            "lineageMode": "retain-nested-execution",
        },
    }
    parent = _declared_application(_plan("parent", [port]), {
        "first.json": {"applicationRef": child_reference},
        "second.json": {"applicationRef": grandchild_reference},
    })
    resolved: list[str] = []

    async def resolver(ref_value: str, _digest: str) -> dict[str, object]:
        resolved.append(ref_value)
        return child if ref_value == "fixture:child" else grandchild

    session = create_declared_application_session({"resolveDeclaredApplication": resolver})
    application = asyncio.run(compose_application_with_references(parent, session))
    assert resolved == ["fixture:child", "fixture:grandchild"]
    assert application["referencedApplications"]["first.json"]["referencedApplications"]["grandchild.json"] is \
        application["referencedApplications"]["second.json"]
    resolved.clear()

    configuration = {
        "declaredApplication": parent,
        "bindingDigest": _binding_digest(parent),
        "capabilityAuthorityDigest": _AUTHORITY_DIGEST,
        "requestPath": "request",
        "resultPath": "result",
        "lineageMode": "retain-nested-execution",
    }
    result = asyncio.run(create_projected_capability_invocation_provider({})(
        {"request": {"value": 5}}, _context(configuration, resolver)))
    assert result["outcomeValue"] == {"request": {"value": 5}, "result": {"value": 5, "result": 5}}
    assert resolved == ["fixture:child", "fixture:grandchild"]


def test_reference_chain_that_revisits_a_composed_digest_refuses_with_a_cycle() -> None:
    document = _declared_application(_echo_plan("child"), {
        "b.json": {"applicationRef": {"ref": "fixture:b", "digest": "sha256:" + "1" * 64}},
    })

    async def resolver(_ref: str, _digest: str) -> dict[str, object]:
        return document

    configuration = _configuration(_reference("fixture:a", document))
    with pytest.raises(RuntimeError, match="PROJECTED_CAPABILITY_APPLICATION_CYCLE"):
        asyncio.run(create_projected_capability_invocation_provider({})(
            {"request": {}}, _context(configuration, resolver)))


def test_unresolved_reference_and_divergent_digest_refuse_before_composition() -> None:
    child = _declared_application(_echo_plan("child"))
    digest = "sha256:" + "c" * 64
    configuration = _configuration({"ref": "fixture:missing", "digest": digest})

    async def unresolved(_ref: str, _digest: str) -> None:
        return None

    with pytest.raises(RuntimeError, match="PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED"):
        asyncio.run(create_projected_capability_invocation_provider({})(
            {"request": {}}, _context(configuration, unresolved)))

    async def divergent(_ref: str, _digest: str) -> dict[str, object]:
        return child

    with pytest.raises(RuntimeError, match="PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH"):
        asyncio.run(create_projected_capability_invocation_provider({})(
            {"request": {}}, _context(configuration, divergent)))


def test_reference_form_with_no_resolver_bound_fails_closed() -> None:
    child = _declared_application(_echo_plan("child"))
    configuration = _configuration(_reference("fixture:child", child))
    with pytest.raises(RuntimeError, match="PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING"):
        asyncio.run(create_projected_capability_invocation_provider({})(
            {"request": {}}, _context(configuration)))


def test_port_application_ref_inside_a_declared_plan_resolves_through_the_session() -> None:
    child = _declared_application(_echo_plan("child"))
    port = {
        "bindingId": "port:child-call",
        "mechanicType": "event-port",
        "providerCapabilityId": "sda-projected-capability-invocation-port.v2",
        "configuration": {
            "applicationRef": _reference("fixture:child", child),
            "bindingDigest": _binding_digest(child),
            "capabilityAuthorityDigest": _AUTHORITY_DIGEST,
            "requestPath": "value",
            "resultPath": "result",
            "lineageMode": "retain-nested-execution",
        },
    }
    parent = _declared_application(_plan("parent", [port]))
    resolved: list[str] = []

    async def resolver(ref_value: str, _digest: str) -> dict[str, object]:
        resolved.append(ref_value)
        return child

    configuration = {
        "declaredApplication": parent,
        "bindingDigest": _binding_digest(parent),
        "capabilityAuthorityDigest": _AUTHORITY_DIGEST,
        "requestPath": "request",
        "resultPath": "result",
        "lineageMode": "retain-nested-execution",
    }
    result = asyncio.run(create_projected_capability_invocation_provider({})(
        {"request": {"value": 5}}, _context(configuration, resolver)))
    assert result["outcomeValue"] == {"request": {"value": 5}, "result": {"value": 5, "result": 5}}
    assert resolved == ["fixture:child"]


_SHARED_CORPUS = json.loads(
    (Path(__file__).resolve().parents[4] / "conformance/corpus/projected-capability-invocation/application-reference.v1.json")
    .read_text(encoding="utf-8")
)


def _inline_configuration(declared: dict[str, object]) -> dict[str, object]:
    configuration = _configuration({"ref": "ignored", "digest": "sha256:" + "0" * 64})
    configuration["applicationRef"] = None
    configuration["declaredApplication"] = declared
    configuration["bindingDigest"] = _binding_digest(declared)
    return configuration


@pytest.mark.parametrize("vector", _SHARED_CORPUS["vectors"], ids=lambda vector: vector["vectorId"])
def test_shared_projected_application_reference_corpus(vector: dict[str, object]) -> None:
    child = _declared_application(_echo_plan("child"))
    request = {"request": _SHARED_CORPUS["request"]}
    assertion = vector["assertion"]
    if assertion == "inline-outcome":
        result = asyncio.run(create_projected_capability_invocation_provider({})(
            request, _context(_inline_configuration(child))))
        assert result["outcomeValue"] == _SHARED_CORPUS["inlineOutcome"]
        return
    if assertion == "canonical-digest":
        assert canonical_application_digest(vector["document"]) == vector["digest"]
        return
    reference = _reference("fixture:child", child)
    configuration = _configuration(reference)
    configuration["bindingDigest"] = _binding_digest(child)

    async def resolver(ref_value: str, _digest: str) -> dict[str, object]:
        return child

    if assertion == "reference-equivalence":
        referenced = asyncio.run(create_projected_capability_invocation_provider({})(
            dict(request), _context(configuration, resolver)))
        inline = asyncio.run(create_projected_capability_invocation_provider({})(
            dict(request), _context(_inline_configuration(child))))
        assert referenced == inline
        return
    if assertion == "resolved-once":
        grandchild = child
        grandchild_reference = _reference("fixture:grandchild", grandchild)
        child_declared = _declared_application(
            _echo_plan("child"), {"grandchild.json": {"applicationRef": grandchild_reference}})
        child_reference = _reference("fixture:child", child_declared)
        parent = _declared_application(_echo_plan("child"), {
            "first.json": {"applicationRef": child_reference},
            "second.json": {"applicationRef": grandchild_reference},
        })
        resolved: list[str] = []
        documents = {"fixture:child": child_declared, "fixture:grandchild": grandchild}

        async def counting_resolver(ref_value: str, _digest: str) -> dict[str, object]:
            resolved.append(ref_value)
            return documents[ref_value]

        session = create_declared_application_session({"resolveDeclaredApplication": counting_resolver})
        application = asyncio.run(compose_application_with_references(parent, session))
        assert resolved == vector["resolvedRefs"]
        assert application["referencedApplications"]["first.json"]["referencedApplications"]["grandchild.json"] is \
            application["referencedApplications"]["second.json"]
        return
    code = str(vector["refusalCode"])
    if code.endswith("_DIGEST_MISMATCH"):
        provider = create_projected_capability_invocation_provider({})
        awaitable = provider(dict(request), _context(_configuration({
            "ref": "fixture:child", "digest": "sha256:" + "0" * 64,
        }), resolver))
    elif code.endswith("_UNRESOLVED"):
        provider = create_projected_capability_invocation_provider({})

        async def unresolved(_ref: str, _digest: str) -> None:
            return None

        awaitable = provider(dict(request), _context(configuration, unresolved))
    elif code.endswith("_CYCLE"):
        document = _declared_application(_echo_plan("child"), {
            "b.json": {"applicationRef": {"ref": "fixture:b", "digest": "sha256:" + "1" * 64}},
        })
        provider = create_projected_capability_invocation_provider({})

        async def cyclic(_ref: str, _digest: str) -> dict[str, object]:
            return document

        awaitable = provider(dict(request), _context(_configuration(_reference("fixture:a", document)), cyclic))
    else:
        assert code.endswith("_REFERENCE_MISSING")
        awaitable = create_projected_capability_invocation_provider({})(dict(request), _context(configuration))
    with pytest.raises(RuntimeError, match=code):
        asyncio.run(awaitable)


def test_boot_resolver_reads_the_declared_application_document() -> None:
    from scenario_kernel.kernel.bootstrap.invocation_boot import (
        PROJECTED_APPLICATION_DOCUMENT_READ_ID,
        create_declared_application_resolver,
    )

    child = _declared_application(_echo_plan("child"))
    payload = json.dumps(child, separators=(",", ":"), ensure_ascii=False).encode("utf-8")

    class _FakeDataAccess:
        authority: dict[str, object] = {}

        def read(self, read_id: str, input_value: object = None, options: object = None) -> object:
            assert read_id == PROJECTED_APPLICATION_DOCUMENT_READ_ID
            assert input_value == {"ref": "fixture:child", "digest": canonical_application_digest(child)}
            return {"recordsets": [[{"content_bytes": {"base64": base64.b64encode(payload).decode("ascii")}}]]}

    resolver = create_declared_application_resolver(_FakeDataAccess())  # type: ignore[arg-type]
    assert resolver("fixture:child", canonical_application_digest(child)) == child


def test_registry_declares_the_projected_capability_invocation_port() -> None:
    root = Path(__file__).resolve().parents[4]
    mechanic = resolve_platform_mechanic({"platformCapabilityId": "sda-projected-capability-invocation-port.v2"}, root)
    assert callable(mechanic)


def test_carrier_shaped_registry_export_resolves_and_returns_the_outcome_value() -> None:
    child = _declared_application(_echo_plan("child"))
    configuration = _configuration(_reference("fixture:child", child))
    configuration["bindingDigest"] = _binding_digest(child)
    outcome = invoke_projected_capability(
        configuration,
        {"request": {"value": 7}},
        {"resolveDeclaredApplication": lambda _ref, _digest: child},
    )
    assert outcome == {"request": {"value": 7}, "result": {"value": 7}}
