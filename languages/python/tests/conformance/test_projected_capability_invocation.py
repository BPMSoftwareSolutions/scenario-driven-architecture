"""The boot resolver's read of a declared application document. The reference form's
semantics are the vectors of conformance/suites/projected-capability-invocation.v1.json."""

from __future__ import annotations

import base64
import hashlib
import json

from scenario_kernel.platform.projected_capability_invocation_provider import canonical_application_digest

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
