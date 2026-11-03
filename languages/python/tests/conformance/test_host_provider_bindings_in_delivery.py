"""The host's provider bindings in a delivery (declared-read port rules D13-D15).

Run the way the estate runs one: the execution delivery names the delivery
wrapper, and the graph runner compiles the delivered capability's SEJ sources
and executes the plan from its own overlay rules, which bind no mechanic of the
host's (conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json).
The host's provider authority declares its overlay rules and its providers,
every one a declared program as a host declares it. Each delivery is a full
invocation, executed, never a compile stop.
"""

from __future__ import annotations

import base64
import copy
import json
import uuid
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from scenario_kernel.kernel.bootstrap.data_access import create_data_access
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.declared_read_port import DECLARED_READ_PORT_ID, resolve_declared_read_port
from scenario_kernel.kernel.bootstrap.invocation_boot import invoke_declared_capability_in_session
from scenario_kernel.kernel.bootstrap.runtime_configuration import read_kernel_boot_configuration

from .repository_paths import REPOSITORY_ROOT

import dataclasses

_SESSION = {
    "snapshotId": "snapshot:host-provider-bindings",
    "projectionDigest": "sha256:" + "0" * 64,
    "viewDefinitionDigest": "sha256:" + "1" * 64,
}
_GROUND = {
    "reads": [
        {"readId": read_id, "sourceKind": "tsql", "statement": "SELECT " + read_id}
        for read_id in ("execution-delivery", "capability-authority", "capability-closure", "mechanic-definitions")
    ]
}


def _fixture() -> dict[str, Any]:
    return json.loads((REPOSITORY_ROOT / "conformance" / "declared-read-port"
                       / "host-provider-bindings-in-delivery.v1.json").read_text(encoding="utf-8"))


def _capability_id(sources: Mapping[str, Any]) -> str:
    return str((sources.get("capability") or sources)["capabilityId"])


def _root_scenario(sources: Mapping[str, Any]) -> str:
    return str((sources.get("capability") or sources)["rootScenarioId"])


def _program_module(directory: Path) -> str:
    """The declared programs' module: the host's provider entries name its export."""

    module = directory / "host_program.py"
    if not module.exists():
        module.write_text("def answer(value):\n    return {'from': value}\n", encoding="utf-8")
    return str(module)


def _answering_provider(directory: Path, profile_id: str, answer: str) -> dict[str, Any]:
    """A provider declared as a host declares one: a program answering {"from": <answer>}."""

    return {
        "providerProfileId": profile_id, "language": "python", "module": _program_module(directory), "export": "answer",
        "effectClassification": "observation",
        "operations": [{"operationId": "answer", "parameters": [], "result": {"from": "value"},
                        "program": [{"bind": "value", "invocation": "answer",
                                     "arguments": [{"op": "literal", "value": answer}]}]}],
    }


def _passing_provider(directory: Path, profile_id: str) -> dict[str, Any]:
    """A declared program that answers its input unchanged."""

    return {
        "providerProfileId": profile_id, "language": "python", "module": _program_module(directory), "export": "answer",
        "effectClassification": "observation",
        "operations": [{"operationId": "pass", "parameters": [{"name": "request", "source": "input", "path": ""}],
                        "result": {"from": "request"}, "program": []}],
    }


def _host_providers(directory: Path) -> list[dict[str, Any]]:
    return [_answering_provider(directory, "conformance-host-echo", "host"),
            _answering_provider(directory, "conformance-shared.v2", "host"),
            _passing_provider(directory, "conformance-host-pass")]


def _execute_configuration(runner: Mapping[str, Any]) -> dict[str, Any]:
    return next(binding for binding in runner["interfaceAuthority"]["portBindings"]
                if binding["portId"] == "execute")["configuration"]


def _runner(directory: Path, fixture: Mapping[str, Any]) -> dict[str, Any]:
    """The estate's runner, with its own copy of the shared provider among its providers."""

    runner = copy.deepcopy(dict(fixture["runDeclaredGraph"]))
    _execute_configuration(runner)["providers"].append(_answering_provider(directory, "conformance-shared", "estate"))
    return runner


def _provider_authority(directory: Path, overlay_bindings: list[Any], declared_providers: list[Any],
                        capability_at_the_port: Mapping[str, Any] | None = None) -> Path:
    """The host's provider authority: its overlay rules and declared providers (D15),
    and, when a capability is bound at the port, the port's entry (D12, D13)."""

    authority: dict[str, Any] = {"overlayBindings": overlay_bindings, "declaredProviders": declared_providers}
    if capability_at_the_port is not None:
        authority["eventPorts"] = [{
            "platformCapabilityId": DECLARED_READ_PORT_ID, "kind": "direct", "invocation": "configuration",
            "providerModule": "platform/request_named_capability_invocation_provider.py",
            "providerExport": "invoke_configured_capability",
            "configuration": {"graphSource": capability_at_the_port},
        }]
    path = directory / f"provider-authority-{uuid.uuid4().hex}.json"
    path.write_text(json.dumps(authority), encoding="utf-8")
    return path


class _Session:
    """The delivery's session: the execution delivery, the runner and the delivered
    capability; any other capability is not the estate's."""

    authority: Mapping[str, Any] = _GROUND
    declarations = None

    def __init__(self, fixture: Mapping[str, Any], delivered: Mapping[str, Any], runner: Mapping[str, Any],
                 authority_reads: list[str] | None = None) -> None:
        self.fixture = fixture
        self.by_capability = {_capability_id(delivered): delivered, "run-declared-graph": runner}
        self.authority_reads = authority_reads

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        input_value = (options or {}).get("input")
        if statement == "SELECT execution-delivery":
            return {"recordsets": [[{"configuration": json.dumps(self.fixture["executionDelivery"]),
                                     "provider_id": "conformance-provider"}],
                                   [{"default_target": "conformance-target"}]], **_SESSION}
        capability_id = input_value.get("capabilityId") if isinstance(input_value, Mapping) else None
        sources = self.by_capability.get(str(capability_id))
        if sources is None:
            raise RuntimeError("CAPABILITY_NOT_FOUND:" + str(capability_id))
        if statement == "SELECT capability-authority":
            if self.authority_reads is not None:
                self.authority_reads.append(str(capability_id))
            return {"recordsets": [[{"scenario_id": _root_scenario(sources),
                                     "graph_source": json.dumps(sources)}]], **_SESSION}
        return {"recordsets": [[]], **_SESSION}


def _data_access(session: _Session, at_the_port: Callable[..., object] | None = None):
    return create_data_access(query=session, authority=_GROUND, declared_read=at_the_port)


def _at_the_port(authority: Path) -> Callable[..., object] | None:
    return resolve_declared_read_port(dataclasses.replace(read_kernel_boot_configuration(),
                                                          sda_root=REPOSITORY_ROOT, provider_authority_path=authority))


def _invoke(session: _Session, capability_id: str, authority: Path,
            at_the_port: Callable[..., object] | None = None) -> dict[str, Any]:
    """A full invocation of the delivered capability, executed to its end."""

    return invoke_declared_capability_in_session(
        request={"object": "capability", "verb": "invoke", "subject": capability_id, "input": {}},
        read_query=session,
        data_access=_data_access(session, at_the_port),
        sda_root=REPOSITORY_ROOT,
        session_evidence=ReadSessionEvidence(),
        provider_authority_path=authority,
    )


def _failure(run: Callable[[], object]) -> str:
    try:
        return json.dumps(run())
    except Exception as error:  # noqa: BLE001 - the refusal is the outcome under test
        return str(error)


def _assert_terminated_with(delivery: Mapping[str, Any], expected: object) -> None:
    """The delivered capability terminated with the expected output, and the graph
    identity the delivery reports is the graph the run realized: one overlay, from
    the runner's rules and the host's alike."""

    text = json.dumps(delivery, default=str)
    assert delivery.get("disposition") == "terminated", text
    result = (delivery.get("outcome") or {}).get("result") or {}
    assert result.get("outcome") == expected, text
    realized = {entry.get("realizedGraphDigest") for entry in result.get("cellTestimony") or []}
    graph = ((delivery.get("outcome") or {}).get("evidence") or {}).get("graph") or {}
    assert len(realized) == 1 and isinstance(next(iter(realized)), str), text
    assert next(iter(realized)) == graph.get("realizedGraphDigest"), text


def _assert_authorities(delivery: Mapping[str, Any], pin: str) -> None:
    """The delivery reports the pin for the owned capability's authority and the
    session's identity for the runner's."""

    text = json.dumps(delivery, default=str)
    authorities = ((delivery.get("outcome") or {}).get("evidence") or {}).get("authorities") or []
    owned = [identity for identity in authorities if identity.get("capabilityId") == "conformance-owned"]
    assert owned and all(identity.get(field) == pin for identity in owned
                         for field in ("snapshotId", "projectionDigest", "viewDefinitionDigest")), text
    graph_runner = [identity for identity in authorities if identity.get("capabilityId") == "run-declared-graph"]
    assert graph_runner and all(identity.get("snapshotId") == _SESSION["snapshotId"] for identity in graph_runner), text


def test_a_delivered_capability_that_binds_a_host_declared_mechanic_runs(tmp_path: Path) -> None:
    # D15 in the delivery, not only at the port: the delivered capability's own
    # port binds the host's mechanic. The runner binds none of the host's
    # mechanics, so the plan is realized from the host's overlay rule and the
    # host's declared program, wherever the delivery realizes an overlay.
    fixture = _fixture()
    authority = _provider_authority(tmp_path, fixture["hostOverlayBindings"], _host_providers(tmp_path))
    session = _Session(fixture, fixture["deliveredHostMechanic"], _runner(tmp_path, fixture))

    outcome = _invoke(session, "conformance-host-echo", authority)

    _assert_terminated_with(outcome, fixture["hostOutput"])


def test_a_host_declared_provider_that_is_a_declared_program_runs_at_the_port(tmp_path: Path) -> None:
    # D13-D15: the capability bound at the port binds a host mechanic whose
    # provider is a declared program, the form every host provider takes. The
    # program passes the read request on, and the built-in read step answers it
    # in the delivery's session: the port answers as the built-in reads do.
    fixture = _fixture()
    runner = _runner(tmp_path, fixture)
    authority = _provider_authority(tmp_path, fixture["hostOverlayBindings"], _host_providers(tmp_path),
                                    fixture["atThePortDeclaredProgram"])
    reads: list[str] = []
    served = _data_access(_Session(fixture, fixture["deliveredHostMechanic"], runner, reads), _at_the_port(authority))
    built_in = _data_access(_Session(fixture, fixture["deliveredHostMechanic"], runner))

    assert served.read("execution-delivery", None, None) == built_in.read("execution-delivery", None, None)
    selection = {"capabilityId": "conformance-host-echo"}
    assert served.read("capability-authority", selection, None) == built_in.read("capability-authority", selection, None)
    # The port ran the capability through the runner, and the read it passed on
    # reached the delivery's session.
    assert "run-declared-graph" in reads
    assert "conformance-host-echo" in reads


def test_a_host_identity_runs_beside_the_estate_runners_copy_of_its_provider(tmp_path: Path) -> None:
    # The host's own version of a provider whose copy the estate's runner
    # already binds: under a new identity it is no duplicate, the capability
    # bound to it runs the host's program, and the capability bound to the
    # estate's copy still runs the estate's.
    fixture = _fixture()
    runner = _runner(tmp_path, fixture)
    authority = _provider_authority(tmp_path, fixture["hostOverlayBindings"], _host_providers(tmp_path))

    estates = _invoke(_Session(fixture, fixture["deliveredSharedV1"], runner), "conformance-shared-v1", authority)
    _assert_terminated_with(estates, fixture["estateOutput"])

    hosts = _invoke(_Session(fixture, fixture["deliveredSharedV2"], runner), "conformance-shared-v2", authority)
    _assert_terminated_with(hosts, fixture["hostOutput"])


def test_a_host_rule_for_a_mechanic_the_estate_runner_binds_is_refused(tmp_path: Path) -> None:
    # D15: the host never overrides the estate's runner. A host rule for the
    # mechanic the runner binds, or a host provider under the runner's profile,
    # is refused by name when a delivery runs.
    fixture = _fixture()
    runner = _runner(tmp_path, fixture)
    delivered = fixture["deliveredSharedV1"]

    rules = [*copy.deepcopy(fixture["hostOverlayBindings"]), copy.deepcopy(fixture["hostRuleForTheEstateCopy"])]
    rule_refused = _failure(lambda: _invoke(_Session(fixture, delivered, runner), "conformance-shared-v1",
                                            _provider_authority(tmp_path, rules, _host_providers(tmp_path))))

    providers = [*_host_providers(tmp_path), _answering_provider(tmp_path, "conformance-shared", "host")]
    provider_refused = _failure(lambda: _invoke(_Session(fixture, delivered, runner), "conformance-shared-v1",
                                                _provider_authority(tmp_path, fixture["hostOverlayBindings"], providers)))

    assert rule_refused == "SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-shared-port.v1"
    assert provider_refused == "PROVIDER_AUTHORITY_DUPLICATE:conformance-shared"


def test_a_capability_answered_from_the_hosts_own_source_runs_its_host_mechanic_and_reports_the_pin(tmp_path: Path) -> None:
    # The host's whole shape: the capability bound at the port answers the owned
    # capability's reads from its own source under the pin, and passes every
    # other read to the built-in read step through a selection. The delivered
    # capability is the owned one, and it binds a host mechanic. Its own reads
    # never reach the estate; the runner's do, in the session.
    fixture = _fixture()
    runner = _runner(tmp_path, fixture)
    authority = _provider_authority(tmp_path, fixture["hostOverlayBindings"], _host_providers(tmp_path),
                                    fixture["hostDeclaredRead"])
    authority_reads: list[str] = []
    session = _Session(fixture, fixture["deliveredHostMechanic"], runner, authority_reads)

    outcome = _invoke(session, "conformance-owned", authority, _at_the_port(authority))

    _assert_terminated_with(outcome, fixture["hostOutput"])
    _assert_authorities(outcome, fixture["pin"])
    assert "conformance-owned" not in authority_reads
    assert "run-declared-graph" in authority_reads
