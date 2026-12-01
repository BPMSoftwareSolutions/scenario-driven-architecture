"""The kernel's declared reads as one generic operation on a host-selected provider.

ADR-0020; rules D1-D16. A provider bound through a host provider authority
resolves through the generic resolver, serves every declared read of a delivery
as declared-read-request.v1, and its result's identity is the capability
authority's identity. The kernel adds no statement and chooses no source. The
resident loop runs against a stub session; no database is reached.
"""

from __future__ import annotations

import base64
import builtins
import copy
import dataclasses
import io
import json
import uuid
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.adapters.semantic_execution_graph_compilation_provider import (
    compile_semantic_execution_graph,
)
from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.authority_read import authorities_since, read_authority
from scenario_kernel.kernel.bootstrap.command_carrier import read_command_operations
from scenario_kernel.kernel.bootstrap.data_access import create_data_access
from scenario_kernel.kernel.bootstrap.declaration_cache import DeclarationCache, DeclarationEnvelope
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap import resident_session
from scenario_kernel.kernel.bootstrap.declared_read_port import DECLARED_READ_PORT_ID, resolve_declared_read_port
from scenario_kernel.kernel.bootstrap.delivery_lifetime import DELIVERY_LIFETIME_MEMBER, DeliveryLifetime
from scenario_kernel.kernel.bootstrap.delivery_read import read_execution_delivery
from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_platform_binding, resolve_scheduler_providers
from scenario_kernel.kernel.bootstrap.runtime_configuration import KernelBootConfiguration, read_kernel_boot_configuration
from scenario_kernel.platform.request_named_capability_invocation_provider import invoke_request_named_capability

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract
from .test_kernel_resident_delivery import ENVELOPE, _authority, _FakeDatabase

_SOURCES: dict[str, Any] = json.loads(
    (REPOSITORY_ROOT / "conformance" / "execution-graph" / "fixtures" / "graph-compilation.sources.json").read_text(
        encoding="utf-8"
    )
)["sources"]
_CAPABILITY_ID = str((_SOURCES.get("capability") or _SOURCES)["capabilityId"])
_ROOT_SCENARIO_ID = str((_SOURCES.get("capability") or _SOURCES)["rootScenarioId"])
_DELIVERY_ID = "run-declared-graph"
_PIN = "sha256:" + "2" * 64
_ESTATE_PIN = {
    "snapshotId": "snapshot:declared-read-port",
    "projectionDigest": "sha256:" + "0" * 64,
    "viewDefinitionDigest": "sha256:" + "1" * 64,
}
_GROUND = {
    "reads": [
        {"readId": read_id, "sourceKind": "tsql", "statement": "SELECT " + read_id}
        for read_id in ("provider-authority", "execution-delivery", "capability-authority",
                        "capability-closure", "mechanic-definitions")
    ]
}
_OPERATIONS = {
    "operations": {
        "compile": {
            "object": "capability", "verb": "compile", "subject": True, "execution": "invocation",
            "subjectField": "capabilityId", "input": "optional", "inputType": True,
            "stopWhen": {"stateMember": "canonicalGraph"},
        }
    },
    "defaultView": "meaning",
    "defaultFormat": "text",
}
_GRAPH_SOURCES: dict[str, Any] = {
    _CAPABILITY_ID: _SOURCES,
    _DELIVERY_ID: {
        "rootScenarioId": _ROOT_SCENARIO_ID,
        "executionAuthorities": [{"owningScenarioId": _ROOT_SCENARIO_ID,
                                  "operations": [{"kind": "invoke-port", "portId": "compile-port"}]}],
        "interfaceAuthority": {"portBindings": [{"portId": "compile-port",
                                                 "platformCapabilityId": "sda-semantic-execution-graph-compilation-port.v1",
                                                 "configuration": {}}]},
    },
}


# The request-named provider's declared configuration.
_REQUEST_NAMED_CONFIGURATION = {
    "capabilityIdPath": "capabilityId", "requestPath": "input", "namespacePath": "namespace",
    "scenarioPath": "scenario", "resultPath": "result", "authoritySource": "DATABASE",
    "lineageMode": "retain-nested-execution",
}

# The compile operation without its declared stop: the delivery runs
# run-declared-graph to the end and reports its evidence.
_RUN_OPERATIONS = {**_OPERATIONS, "operations": {"compile": {
    key: value for key, value in _OPERATIONS["operations"]["compile"].items() if key != "stopWhen"}}}


def _estate_read(
    statement: str,
    options: Mapping[str, object] | None = None,
    operations: Mapping[str, Any] = _OPERATIONS,
    run_declared_graph: Mapping[str, Any] | None = None,
    authority_reads: list[str] | None = None,
    execution_delivery: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """The estate the built-in reads serve: every declared read the compile delivery makes.

    A test may serve another run capability and record which capability
    authorities the estate served.
    """

    input_value = (options or {}).get("input")
    if statement == "SELECT provider-authority":
        # The command vocabulary and the CLI invocation contract, as the estate retains them.
        authority_id = input_value.get("authorityId") if isinstance(input_value, Mapping) else None
        retained = (declared_cli_invocation_contract() if authority_id == "sda-kernel-cli-invocation-contract.v1"
                    else operations)
        encoded = base64.b64encode(json.dumps(retained).encode("utf-8")).decode("ascii")
        return {"recordsets": [[{"content_bytes": {"base64": encoded}}]], **_ESTATE_PIN}
    if statement == "SELECT execution-delivery":
        return {
            "recordsets": [
                [{"configuration": json.dumps(execution_delivery or {"capabilityId": _DELIVERY_ID, "requestExpression": "request",
                                                                     "resultExpression": "result"}),
                  "provider_id": "conformance-provider"}],
                [{"default_target": "conformance-target"}],
            ],
            **_ESTATE_PIN,
        }
    if statement == "SELECT capability-authority":
        capability_id = input_value.get("capabilityId") if isinstance(input_value, Mapping) else None
        sources = (run_declared_graph if capability_id == _DELIVERY_ID and run_declared_graph is not None
                   else _GRAPH_SOURCES.get(str(capability_id)))
        if sources is None:
            raise RuntimeError("CAPABILITY_NOT_FOUND")
        if authority_reads is not None:
            authority_reads.append(str(capability_id))
        scenario_id = sources.get("rootScenarioId") or (sources.get("capability") or {}).get("rootScenarioId")
        return {"recordsets": [[{"scenario_id": scenario_id, "graph_source": json.dumps(sources)}]], **_ESTATE_PIN}
    return {"recordsets": [[]], **_ESTATE_PIN}


class _Estate:
    authority: Mapping[str, Any] = _GROUND
    declarations = None

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        return _estate_read(statement, options)


class _RunEstate(_Estate):
    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        return _estate_read(statement, options, _RUN_OPERATIONS)


class _RecordingEstate(_Estate):
    """The delivery's own session, serving a given run capability and recording
    the capability authorities it serves."""

    def __init__(self, run_declared_graph: Mapping[str, Any], authority_reads: list[str] | None = None,
                 execution_delivery: Mapping[str, Any] | None = None) -> None:
        self.run_declared_graph = run_declared_graph
        self.authority_reads = authority_reads
        self.execution_delivery = execution_delivery

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        return _estate_read(statement, options, run_declared_graph=self.run_declared_graph,
                            authority_reads=self.authority_reads, execution_delivery=self.execution_delivery)


class _BuiltInUnreachable:
    authority: Mapping[str, Any] = _GROUND
    declarations = None

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        raise AssertionError("BUILT_IN_SOURCE_REACHED:" + statement)


class _Session:
    def __init__(self, state: object) -> None:
        self.state = state

    def run_envelope(self, envelope: Mapping[str, Any], *, execute: Callable[..., dict[str, Any]]) -> dict[str, Any]:
        return execute(self.state, ReadSessionEvidence())

    def close(self) -> None:
        pass


@pytest.fixture(autouse=True)
def _compile_mechanic(monkeypatch: pytest.MonkeyPatch) -> None:
    resolve_declared = declared_operation_carrier.resolve_platform_mechanic

    def resolve(binding: Mapping[str, Any], sda_root: Path, **options: object) -> Callable[..., object] | None:
        if binding.get("platformCapabilityId") != "sda-semantic-execution-graph-compilation-port.v1":
            return resolve_declared(binding, sda_root, **options)  # type: ignore[arg-type]
        return lambda configuration, state, port_context: compile_semantic_execution_graph(configuration, state)

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve)


@pytest.fixture()
def bound(tmp_path: Path) -> KernelBootConfiguration:
    """A boot whose host provider authority binds the conformance host's declared-read provider."""

    yield _bind(tmp_path)
    for name in ("__sda_declared_read_fixture__", "__sda_declared_read_configuration__"):
        if hasattr(builtins, name):
            delattr(builtins, name)


def _bind(
    tmp_path: Path,
    configuration: Mapping[str, Any] | None = None,
    provider_module: str | None = None,
    provider_export: str = "read",
    sections: Mapping[str, Any] | None = None,
) -> KernelBootConfiguration:
    """A boot whose host provider authority binds the port, by default to the conformance host's provider."""

    module = tmp_path / "declared_read_fixture_provider.py"
    module.write_text(
        "import builtins\n\n\ndef read(configuration, request, context):\n"
        "    builtins.__sda_declared_read_configuration__ = configuration\n"
        "    return builtins.__sda_declared_read_fixture__(request, (context or {}).get('builtInRead'))\n",
        encoding="utf-8",
    )
    entry: dict[str, Any] = {
        "platformCapabilityId": DECLARED_READ_PORT_ID, "kind": "direct", "invocation": "configuration",
        "providerModule": provider_module or str(module), "providerExport": provider_export,
    }
    if configuration is not None:
        entry["configuration"] = configuration
    authority = tmp_path / f"provider-authority-{uuid.uuid4().hex}.json"
    authority.write_text(json.dumps({**(sections or {}), "eventPorts": [entry]}), encoding="utf-8")
    return dataclasses.replace(read_kernel_boot_configuration(), provider_authority_path=authority)


def _pinned_source(requests: list[dict[str, Any]] | None = None) -> None:
    """The host's provider answers from its own source: the built-in declarations, under the host's pin."""

    source = create_data_access(query=_Estate(), authority=_GROUND)

    def answer(request: dict[str, Any], built_in_read: object = None) -> dict[str, Any]:
        if requests is not None:
            requests.append(copy.deepcopy(request))
        answered = dict(source.read(request["readId"], request.get("input"), request.get("options")))  # type: ignore[arg-type]
        return {**answered, "snapshotId": _PIN, "projectionDigest": _PIN}

    builtins.__sda_declared_read_fixture__ = answer  # type: ignore[attr-defined]


def _deliver(boot: KernelBootConfiguration, state: object) -> dict[str, Any]:
    stdout = io.StringIO()
    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=boot,
        timeout_ms=60000,
        stdin=io.StringIO(json.dumps({
            "deliveryType": "sfx-command-delivery.v1",
            "operation": "capability compile",
            "request": {"object": "capability", "verb": "compile", "subject": _CAPABILITY_ID},
        }) + "\n"),
        stdout=stdout,
        session=_Session(state),  # type: ignore[arg-type]
        output_context={"json": False, "envelope": True},
    )
    assert exit_code == 0
    return json.loads(stdout.getvalue().strip())


def _without_evidence(line: Mapping[str, Any]) -> dict[str, Any]:
    outcome = copy.deepcopy(dict(line["outcome"]))
    outcome.pop("evidence", None)
    return outcome


def test_every_declared_read_of_a_delivery_reaches_the_bound_provider(bound: KernelBootConfiguration) -> None:
    requests: list[dict[str, Any]] = []
    _pinned_source(requests)

    served = _deliver(bound, _BuiltInUnreachable())
    built_in = _deliver(read_kernel_boot_configuration(), _Estate())

    assert served["disposition"] == "terminated"
    assert _without_evidence(served) == _without_evidence(built_in)
    assert requests
    for request in requests:
        assert set(request) <= {"readId", "input", "options"}
        assert set(request.get("options", {})) <= {"rowLimit", "retainObjects"}
    assert any(request["readId"] == "capability-authority" for request in requests)
    assert any(request["readId"] == "execution-delivery" and "input" not in request for request in requests)


def test_the_provider_identity_is_the_capability_authority_identity(bound: KernelBootConfiguration) -> None:
    _pinned_source()
    served = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND,
                                declared_read=resolve_declared_read_port(bound))

    bundle = read_authority(served, {"capabilityId": _CAPABILITY_ID})

    assert bundle.authority["snapshotId"] == _PIN
    assert bundle.authority["projectionDigest"] == _PIN


class _CountedEstate(_Estate):
    """A built-in source that counts what reaches it: the delivery's own session."""

    def __init__(self) -> None:
        self.reads = 0

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        self.reads += 1
        return _estate_read(statement, options)


def test_a_provider_that_passes_every_read_through_serves_the_delivery_from_its_own_session(
    bound: KernelBootConfiguration,
) -> None:
    passed: list[str] = []

    def pass_through(request: dict[str, Any], built_in_read: Callable[[Mapping[str, Any]], object]) -> object:
        passed.append(request["readId"])
        return built_in_read(request)

    builtins.__sda_declared_read_fixture__ = pass_through  # type: ignore[attr-defined]
    session = _CountedEstate()

    served = _deliver(bound, session)
    built_in = _deliver(read_kernel_boot_configuration(), _Estate())

    assert served["disposition"] == "terminated"
    assert _without_evidence(served) == _without_evidence(built_in)
    assert passed
    assert session.reads == len(passed)


def test_a_provider_routes_each_read_to_its_bundle_or_through_the_delivery_session(
    bound: KernelBootConfiguration,
) -> None:
    source = create_data_access(query=_Estate(), authority=_GROUND)

    def route(request: dict[str, Any], built_in_read: Callable[[Mapping[str, Any]], object]) -> object:
        if request["readId"] == "execution-delivery":
            return built_in_read(request)
        answered = dict(source.read(request["readId"], request.get("input"), request.get("options")))  # type: ignore[arg-type]
        return {**answered, "snapshotId": _PIN, "projectionDigest": _PIN}

    builtins.__sda_declared_read_fixture__ = route  # type: ignore[attr-defined]
    session = _CountedEstate()
    served = create_data_access(query=session, authority=_GROUND, declared_read=resolve_declared_read_port(bound))

    delivery = served.read("execution-delivery", None, None)
    bundle = read_authority(served, {"capabilityId": _CAPABILITY_ID})

    assert delivery["snapshotId"] == _ESTATE_PIN["snapshotId"]  # type: ignore[index]
    assert session.reads == 1
    assert bundle.authority["snapshotId"] == _PIN


def test_the_pass_through_serves_only_reads_the_delivery_declares(bound: KernelBootConfiguration) -> None:
    builtins.__sda_declared_read_fixture__ = (  # type: ignore[attr-defined]
        lambda request, built_in_read: built_in_read({"readId": "undeclared-read"})
    )
    served = create_data_access(query=_CountedEstate(), authority=_GROUND, declared_read=resolve_declared_read_port(bound))

    with pytest.raises(RuntimeError, match="^DATA_ACCESS_READ_NOT_DECLARED:undeclared-read$"):
        served.read("execution-delivery", None, None)


def test_nothing_bound_resolves_no_provider() -> None:
    assert resolve_declared_read_port(read_kernel_boot_configuration()) is None


def test_a_result_without_recordsets_is_refused(bound: KernelBootConfiguration) -> None:
    builtins.__sda_declared_read_fixture__ = lambda request, built_in_read: {"snapshotId": _PIN}  # type: ignore[attr-defined]
    served = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND,
                                declared_read=resolve_declared_read_port(bound))

    with pytest.raises(RuntimeError, match="^DECLARED_READ_RESULT_INVALID:execution-delivery$"):
        served.read("execution-delivery", None, None)


def test_a_provider_failure_fails_the_read(bound: KernelBootConfiguration) -> None:
    def fail(request: dict[str, Any], built_in_read: object = None) -> dict[str, Any]:
        raise RuntimeError("HOST_READ_FAILED")

    builtins.__sda_declared_read_fixture__ = fail  # type: ignore[attr-defined]
    served = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND,
                                declared_read=resolve_declared_read_port(bound))

    with pytest.raises(RuntimeError, match="^HOST_READ_FAILED$"):
        served.read("capability-authority", {"capabilityId": _CAPABILITY_ID}, None)


def _pin_owned(owned: str, reads: list[str] | None = None) -> None:
    """The host's routing (request section 6): one capability answered from its
    pinned source, every other read through the delivery's own session."""

    source = create_data_access(query=_Estate(), authority=_GROUND)

    def answer(request: dict[str, Any], built_in_read: Callable[[Mapping[str, Any]], object]) -> object:
        input_value = request.get("input")
        capability_id = input_value.get("capabilityId") if isinstance(input_value, Mapping) else None
        if reads is not None:
            reads.append(f"{request['readId']}:{capability_id}")
        if capability_id != owned:
            return built_in_read(request)
        answered = dict(source.read(request["readId"], input_value, request.get("options")))  # type: ignore[arg-type]
        return {**answered, "snapshotId": _PIN, "projectionDigest": _PIN}

    builtins.__sda_declared_read_fixture__ = answer  # type: ignore[attr-defined]


def test_one_delivery_runs_capabilities_from_two_sources(bound: KernelBootConfiguration) -> None:
    # D10: the delivered capability comes from the pinned source and
    # run-declared-graph through the delivery's own session. Each is coherent
    # with its own reads, and the evidence names each one's source.
    _pin_owned(_CAPABILITY_ID)

    served = _deliver(bound, _RunEstate())
    built_in = _deliver(read_kernel_boot_configuration(), _RunEstate())

    assert served["disposition"] == "terminated"
    assert _without_evidence(served) == _without_evidence(built_in)
    evidence = served["outcome"]["evidence"]
    assert evidence["snapshotId"] == _PIN
    authorities = evidence["authorities"]
    assert [identity["capabilityId"] for identity in authorities] == [_CAPABILITY_ID, _DELIVERY_ID]
    assert authorities[0]["snapshotId"] == _PIN
    assert authorities[1]["snapshotId"] == _ESTATE_PIN["snapshotId"]


def test_mechanics_stand_in_only_for_a_capability_of_the_same_source(bound: KernelBootConfiguration) -> None:
    # D10: a capability reads its own mechanics unless the carried ones share
    # its authority identity; same-source mechanics still save the read.
    reads: list[str] = []
    _pin_owned(_CAPABILITY_ID, reads)
    served = create_data_access(query=_CountedEstate(), authority=_GROUND, declared_read=resolve_declared_read_port(bound))
    pinned = read_authority(served, {"capabilityId": _CAPABILITY_ID})

    reads.clear()
    runner = read_authority(served, {"capabilityId": _DELIVERY_ID}, mechanics=pinned.mechanics)
    assert f"mechanic-definitions:{_DELIVERY_ID}" in reads
    assert runner.mechanics["snapshotId"] == _ESTATE_PIN["snapshotId"]

    reads.clear()
    again = read_authority(served, {"capabilityId": _CAPABILITY_ID}, mechanics=pinned.mechanics)
    assert f"mechanic-definitions:{_CAPABILITY_ID}" not in reads
    assert again.mechanics is pinned.mechanics


def test_a_request_named_dispatch_assembles_its_capability_from_its_own_source(bound: KernelBootConfiguration) -> None:
    # D10: a carrier whose capability came from the pinned source dispatches a
    # capability the delivery's session serves. The dispatched capability is
    # assembled from its own reads and runs.
    _pin_owned(_CAPABILITY_ID)
    served = create_data_access(query=_CountedEstate(), authority=_GROUND, declared_read=resolve_declared_read_port(bound))
    pinned = read_authority(served, {"capabilityId": _CAPABILITY_ID}, retain_objects=False, documents=False)
    carrier = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": served, "invocationChain": [_CAPABILITY_ID]}

    envelope = invoke_request_named_capability(
        _REQUEST_NAMED_CONFIGURATION,
        {"capabilityId": _DELIVERY_ID, "input": copy.deepcopy(dict(pinned.graph_source))},
        carrier,
    )

    assert envelope["disposition"] == "terminated"
    assert envelope["result"].get("canonicalGraph") is not None
    dispatched = [identity for identity in authorities_since(served, 0) if identity["capabilityId"] == _DELIVERY_ID]
    assert len(dispatched) == 1
    assert dispatched[0]["snapshotId"] == _ESTATE_PIN["snapshotId"]


def test_the_binding_configuration_reaches_the_provider(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # D12: the port's binding declares its configuration, and the kernel passes
    # it to the provider unchanged.
    builtins.__sda_declared_read_fixture__ = lambda request, built_in_read: built_in_read(request)  # type: ignore[attr-defined]
    configuration = {"declared": {"by": "the host binding"}}
    served = create_data_access(query=_CountedEstate(), authority=_GROUND,
                                declared_read=resolve_declared_read_port(_bind(tmp_path, configuration)))

    served.read("execution-delivery", None, None)

    assert builtins.__sda_declared_read_configuration__ == configuration  # type: ignore[attr-defined]


def test_a_provider_module_s_state_lives_as_long_as_the_process(tmp_path: Path) -> None:
    # Resident delivery R1: the resolver loads a provider module once per
    # process, so a later resolution sees the state an earlier one left.
    module = tmp_path / "process_state_fixture_provider.py"
    module.write_text(
        "import builtins\n\ncalls = 0\n\n\ndef read(configuration, request, context):\n"
        "    global calls\n    calls += 1\n    builtins.__sda_process_state_calls__ = calls\n"
        "    return context['builtInRead'](request)\n",
        encoding="utf-8",
    )
    boot = _bind(tmp_path, provider_module=str(module))
    try:
        for expected in (1, 2):
            resolved = resolve_platform_binding({"platformCapabilityId": DECLARED_READ_PORT_ID}, REPOSITORY_ROOT,
                                                provider_authority_path=boot.provider_authority_path)
            assert resolved is not None
            resolved[0]({}, {"readId": "execution-delivery"}, {"builtInRead": lambda request: {"recordsets": []}})
            assert builtins.__sda_process_state_calls__ == expected  # type: ignore[attr-defined]
    finally:
        if hasattr(builtins, "__sda_process_state_calls__"):
            delattr(builtins, "__sda_process_state_calls__")


_GENERIC_INVOCATION = {"provider_module": "platform/request_named_capability_invocation_provider.py",
                       "provider_export": "invoke_configured_capability"}


def _at_the_port() -> dict[str, Any]:
    """The estate's shape (conformance/declared-read-port/declared-capability-at-the-port.v1.json):
    the execution delivery names the delivery wrapper, and the graph runner
    compiles the capability's sources and executes them from its own overlay
    rules, which bind neither the host's mechanic nor the built-in read step."""

    return json.loads((REPOSITORY_ROOT / "conformance" / "declared-read-port"
                       / "declared-capability-at-the-port.v1.json").read_text(encoding="utf-8"))


def _host_provider(tmp_path: Path, fixture: Mapping[str, Any]) -> dict[str, Any]:
    """The host-declared provider: it returns its input and counts its calls."""

    module = tmp_path / "host_request_fixture_provider.py"
    module.write_text(
        "import builtins\nimport copy\n\n\ndef invoke(input_value, context=None):\n"
        "    builtins.__sda_host_request_calls__ = getattr(builtins, '__sda_host_request_calls__', 0) + 1\n"
        "    return {'outcomeValue': copy.deepcopy(input_value)}\n",
        encoding="utf-8",
    )
    return {"providerProfileId": fixture["hostProviderProfileId"], "module": str(module), "export": "invoke"}


def _host_boot(tmp_path: Path, fixture: Mapping[str, Any], graph_source: Mapping[str, Any] | None) -> KernelBootConfiguration:
    """The host's provider authority: the port bound to the generic
    capability-invocation provider with the host capability's sources, and the
    host's own overlay rule and provider (D15)."""

    return _bind(tmp_path, {} if graph_source is None else {"graphSource": graph_source}, **_GENERIC_INVOCATION,
                 sections={"overlayBindings": fixture["hostOverlayBindings"],
                           "declaredProviders": [_host_provider(tmp_path, fixture)]})


def _execute_configuration(runner: Mapping[str, Any]) -> dict[str, Any]:
    return next(binding for binding in runner["interfaceAuthority"]["portBindings"]
                if binding["portId"] == "execute")["configuration"]


def test_a_declared_capability_bound_at_the_port_answers_every_read(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # D13-D15, as the estate runs it: the bound capability's sources run through
    # the declared graph runner, never the delivery wrapper the execution
    # delivery names; its host mechanic is realized from the host's overlay rule
    # and provider, and its built-in read step from the kernel's own rule. Its
    # answers equal the built-in reads, and its own reads are served by the
    # delivery's session, never the port.
    fixture = _at_the_port()
    builtins.__sda_host_request_calls__ = 0  # type: ignore[attr-defined]
    provider = resolve_declared_read_port(_host_boot(tmp_path, fixture, fixture["hostCapability"]))
    authority_reads: list[str] = []
    served = create_data_access(
        query=_RecordingEstate(fixture["runDeclaredGraph"], authority_reads, fixture["executionDelivery"]),
        authority=_GROUND, declared_read=provider)
    built_in = create_data_access(query=_RecordingEstate(fixture["runDeclaredGraph"], None, fixture["executionDelivery"]),
                                  authority=_GROUND)

    assert served.read("execution-delivery", None, None) == built_in.read("execution-delivery", None, None)
    selection = {"capabilityId": _CAPABILITY_ID}
    assert served.read("capability-authority", selection, None) == built_in.read("capability-authority", selection, None)
    assert builtins.__sda_host_request_calls__ == 2  # type: ignore[attr-defined]
    assert _DELIVERY_ID in authority_reads
    assert _CAPABILITY_ID in authority_reads
    delattr(builtins, "__sda_host_request_calls__")


def test_a_mechanic_the_runner_and_the_registry_both_bind_is_refused(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # D15: a host rule never overrides the runner's; both binding one mechanic is
    # a conflict.
    fixture = _at_the_port()
    _execute_configuration(fixture["runDeclaredGraph"])["overlayBindings"].append(copy.deepcopy(fixture["hostOverlayBindings"][0]))
    provider = resolve_declared_read_port(_host_boot(tmp_path, fixture, fixture["hostCapability"]))
    served = create_data_access(query=_RecordingEstate(fixture["runDeclaredGraph"], None, fixture["executionDelivery"]),
                                authority=_GROUND, declared_read=provider)

    with pytest.raises(RuntimeError,
                       match="^SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-host-request-port.v1$"):
        served.read("execution-delivery", None, None)


def test_a_provider_the_runner_and_the_registry_both_declare_is_refused(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # D15: a host provider never replaces the runner's; both declaring one
    # profile is a conflict.
    fixture = _at_the_port()
    _execute_configuration(fixture["runDeclaredGraph"])["providers"].append(_host_provider(tmp_path, fixture))
    provider = resolve_declared_read_port(_host_boot(tmp_path, fixture, fixture["hostCapability"]))
    served = create_data_access(query=_RecordingEstate(fixture["runDeclaredGraph"], None, fixture["executionDelivery"]),
                                authority=_GROUND, declared_read=provider)

    with pytest.raises(RuntimeError, match="^PROVIDER_AUTHORITY_DUPLICATE:conformance-host-request$"):
        served.read("execution-delivery", None, None)


def test_the_built_in_read_step_refuses_outside_the_port_provider() -> None:
    # D14: a graph that is not the declared-read port's provider has no
    # builtInRead, so the step refuses.
    step = resolve_scheduler_providers(REPOSITORY_ROOT, {})["sda-kernel-built-in-read.v1"]

    with pytest.raises(RuntimeError, match="^BUILT_IN_READ_NOT_BOUND$"):
        step({"readId": "execution-delivery"}, {})


def test_a_configured_capability_without_a_graph_source_is_refused(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    fixture = _at_the_port()
    provider = resolve_declared_read_port(_host_boot(tmp_path, fixture, None))
    served = create_data_access(query=_RecordingEstate(fixture["runDeclaredGraph"], None, fixture["executionDelivery"]),
                                authority=_GROUND, declared_read=provider)

    with pytest.raises(RuntimeError, match="^CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED$"):
        served.read("execution-delivery", None, None)


# ---- The runner carried beside the graph source (pinned-document-at-the-port.v1.json). ----


def _pinned_at_the_port() -> dict[str, Any]:
    return json.loads((REPOSITORY_ROOT / "conformance" / "declared-read-port"
                       / "pinned-document-at-the-port.v1.json").read_text(encoding="utf-8"))


def _document_binding(graph_source: Mapping[str, Any]) -> dict[str, Any]:
    return graph_source["interfaceAuthority"]["portBindings"][0]


def _carried_boot(tmp_path: Path, fixture: Mapping[str, Any], *, capability: Mapping[str, Any] | None = None,
                  runner: object = None) -> KernelBootConfiguration:
    """The host's provider authority: the port bound to the configured capability
    with the host capability's sources (its document port bound to a file the
    case writes) and the runner carried beside them, and the host's overlay rule
    and python provider program (D15)."""

    document = tmp_path / "pinned-document.json"
    document.write_bytes(fixture["document"]["text"].encode("utf-8"))
    graph_source = copy.deepcopy(dict(capability or fixture["hostCapability"]))
    _document_binding(graph_source)["configuration"]["path"] = str(document)
    program = fixture["programs"]["python"]
    provider = {**program["entry"], "providerProfileId": fixture["hostProviderProfileId"],
                "operations": [{"operationId": "read-document", **copy.deepcopy(fixture["atThePort"]),
                                "program": copy.deepcopy(program["program"])}]}
    return _bind(tmp_path,
                 {"graphSource": graph_source,
                  "runnerGraphSource": copy.deepcopy(fixture["runnerGraphSource"]) if runner is None else runner},
                 **_GENERIC_INVOCATION,
                 sections={"overlayBindings": fixture["hostOverlayBindings"], "declaredProviders": [provider]})


def _no_session(boot: KernelBootConfiguration) -> Any:
    return create_data_access(query=_BuiltInUnreachable(), authority=_GROUND,
                              declared_read=resolve_declared_read_port(boot))


def test_a_configured_capability_that_carries_its_runner_answers_from_a_pinned_document(tmp_path: Path) -> None:
    # D13: the runner the binding carries is never read, and the configured form
    # reads no execution delivery; the delivery's session is never reached.
    fixture = _pinned_at_the_port()
    served = _no_session(_carried_boot(tmp_path, fixture))

    assert served.read("execution-delivery", None, None) == json.loads(fixture["document"]["text"])


def test_a_document_under_another_pin_answers_no_result(tmp_path: Path) -> None:
    # D13, D3: the graph's failed document cell leaves no declared-read result.
    fixture = _pinned_at_the_port()
    capability = copy.deepcopy(fixture["hostCapability"])
    _document_binding(capability)["configuration"]["sha256Base64"] = fixture["document"]["notUtf8"]["sha256Base64"]
    served = _no_session(_carried_boot(tmp_path, fixture, capability=capability))

    with pytest.raises(RuntimeError, match="^DECLARED_READ_RESULT_INVALID:execution-delivery$"):
        served.read("execution-delivery", None, None)


def test_a_carried_runner_composes_no_other_scenario(tmp_path: Path) -> None:
    fixture = _pinned_at_the_port()
    runner = copy.deepcopy(fixture["runnerGraphSource"])
    runner["executionAuthorities"][0]["operations"].insert(0, {"kind": "invoke-scenario", "scenarioId": "conformance-composed"})
    served = _no_session(_carried_boot(tmp_path, fixture, runner=runner))

    with pytest.raises(RuntimeError, match="^ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:conformance-composed$"):
        served.read("execution-delivery", None, None)


def test_a_runner_graph_source_that_is_not_an_object_is_refused(tmp_path: Path) -> None:
    fixture = _pinned_at_the_port()
    served = _no_session(_carried_boot(tmp_path, fixture, runner="run-declared-graph"))

    with pytest.raises(RuntimeError, match="^CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID$"):
        served.read("execution-delivery", None, None)


# ---- The delivery lifetime (delivery-lifetime.v1.json, D18). ----

_LIFETIME: dict[str, Any] = json.loads((REPOSITORY_ROOT / "conformance" / "declared-read-port"
                                        / "delivery-lifetime.v1.json").read_text(encoding="utf-8"))


def _probed_boot(tmp_path: Path, fixture: Mapping[str, Any]) -> KernelBootConfiguration:
    """The pinned-document configured capability with its runner carried, its
    document provider replaced by the probe: a host factory that numbers each
    lifetime it meets, registers one release per lifetime, records each read it
    answers and answers the pinned document."""

    module = tmp_path / "delivery_lifetime_probe.py"
    module.write_text(
        "import builtins\nimport copy\n\n\ndef create(context):\n"
        "    probe = builtins.__sda_lifetime_probe__\n"
        "    lifetime = context['deliveryLifetime']\n"
        "    known = [index for index, seen in enumerate(probe['lifetimes']) if seen is lifetime]\n"
        "    if known:\n"
        "        number = known[0] + 1\n"
        "    else:\n"
        "        probe['lifetimes'].append(lifetime)\n"
        "        number = len(probe['lifetimes'])\n"
        "        lifetime(lambda: probe['events'].append(f'release:{number}'))\n\n"
        "    def read(input_value, graph=None):\n"
        "        probe['events'].append(f'read:{number}')\n"
        "        return {'outcomeValue': copy.deepcopy(probe['answer'])}\n\n"
        "    return read\n",
        encoding="utf-8",
    )
    probe = {"providerProfileId": fixture["hostProviderProfileId"], "language": "python",
             "module": str(module), "export": "create", "factory": True}
    return _bind(tmp_path,
                 {"graphSource": copy.deepcopy(fixture["hostCapability"]),
                  "runnerGraphSource": copy.deepcopy(fixture["runnerGraphSource"])},
                 **_GENERIC_INVOCATION,
                 sections={"overlayBindings": fixture["hostOverlayBindings"], "declaredProviders": [probe]})


@pytest.mark.parametrize("case", _LIFETIME["deliveries"], ids=lambda case: case["caseId"])
def test_each_delivery_s_lifetime_reaches_the_configured_capability_s_providers(
    tmp_path: Path, case: Mapping[str, Any]
) -> None:
    # D18: the configured form hands the delivery's lifetime to every provider
    # its graphs realize, and the delivery's end runs the release its probe
    # registered, once.
    fixture = json.loads((REPOSITORY_ROOT / _LIFETIME["atThePort"]).read_text(encoding="utf-8"))
    document = json.loads(fixture["document"]["text"])
    builtins.__sda_lifetime_probe__ = {"lifetimes": [], "events": [], "answer": document}  # type: ignore[attr-defined]
    try:
        provider = resolve_declared_read_port(_probed_boot(tmp_path, fixture))
        for reads in case["reads"]:
            delivery = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND, declared_read=provider)
            for _ in range(reads):
                assert delivery.read("execution-delivery", None, None) == document
            delivery.end()

        assert builtins.__sda_lifetime_probe__["events"] == case["events"]  # type: ignore[attr-defined]
    finally:
        delattr(builtins, "__sda_lifetime_probe__")


def _release(name: str, released: list[str]) -> Callable[[], None]:
    """A release that records its name, or fails when the name starts with '!'."""

    def release() -> None:
        if name.startswith("!"):
            raise RuntimeError("RELEASE_FAILED:" + name)
        released.append(name)

    return release


@pytest.mark.parametrize("case", _LIFETIME["lifetime"], ids=lambda case: case["caseId"])
def test_a_delivery_s_end_runs_its_releases_once_last_first(case: Mapping[str, Any]) -> None:
    released: list[str] = []
    lifetime = DeliveryLifetime()
    for name in case["register"]:
        lifetime(_release(name, released))
    lifetime.end()
    if case.get("endTwice"):
        lifetime.end()
    for name in case.get("registerAfterEnd") or []:
        lifetime(_release(name, released))

    assert released == case["released"]


def test_the_port_provider_s_context_carries_one_lifetime_per_delivery() -> None:
    # D18: every read of one delivery carries its lifetime, and so does the data
    # access the provider runs on; the next delivery carries another.
    seen: list[tuple[object, object]] = []

    def provider(request: Mapping[str, Any], context: Mapping[str, Any]) -> dict[str, Any]:
        seen.append((context[DELIVERY_LIFETIME_MEMBER], context["dataAccess"].lifetime))
        return {"recordsets": []}

    first = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND, declared_read=provider)
    first.read("execution-delivery", None, None)
    first.read("capability-authority", {"capabilityId": _CAPABILITY_ID}, None)
    second = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND, declared_read=provider)
    second.read("execution-delivery", None, None)

    assert all(lifetime is first.lifetime and session is first.lifetime for lifetime, session in seen[:2])
    assert seen[2][0] is second.lifetime and seen[2][1] is second.lifetime
    assert second.lifetime is not first.lifetime


def test_a_request_named_child_on_the_parent_s_reads_shares_the_parent_s_lifetime(tmp_path: Path) -> None:
    # D18: a request-named child on the declared-operations route runs on the
    # parent's reads, and the port its operation invokes, bound through the
    # host's provider authority, carries the parent's lifetime.
    module = tmp_path / "child_port_lifetime_probe.py"
    module.write_text(
        "import builtins\n\n\ndef invoke(configuration, state, context):\n"
        "    builtins.__sda_child_port_lifetimes__.append(context.get('deliveryLifetime'))\n"
        "    return state\n",
        encoding="utf-8",
    )
    authority = tmp_path / "child-port-provider-authority.json"
    authority.write_text(json.dumps({"eventPorts": [{
        "platformCapabilityId": "conformance-child-lifetime-port.v1", "kind": "direct", "invocation": "configuration",
        "providerModule": str(module), "providerExport": "invoke",
    }]}), encoding="utf-8")
    # The child the parent's session serves: one operation invoking the probe's port.
    child = {
        "rootScenarioId": _ROOT_SCENARIO_ID,
        "executionAuthorities": [{"owningScenarioId": _ROOT_SCENARIO_ID,
                                  "operations": [{"kind": "invoke-port", "portId": "probe"}]}],
        "interfaceAuthority": {"portBindings": [{"portId": "probe",
                                                 "platformCapabilityId": "conformance-child-lifetime-port.v1",
                                                 "configuration": {}}]},
    }
    parent = DeliveryLifetime()
    reads = create_data_access(query=_RecordingEstate(child), authority=_GROUND, lifetime=parent)
    host = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": reads, "providerAuthorityPath": authority,
            "invocationChain": [_CAPABILITY_ID], DELIVERY_LIFETIME_MEMBER: parent}
    builtins.__sda_child_port_lifetimes__ = []  # type: ignore[attr-defined]
    try:
        envelope = invoke_request_named_capability(
            _REQUEST_NAMED_CONFIGURATION, {"capabilityId": _DELIVERY_ID, "input": {}}, host)

        assert envelope["disposition"] == "terminated"
        seen = builtins.__sda_child_port_lifetimes__  # type: ignore[attr-defined]
        assert len(seen) == 1 and seen[0] is parent
    finally:
        delattr(builtins, "__sda_child_port_lifetimes__")


def test_a_delivery_ends_its_lifetime_after_its_last_read_also_when_it_fails(tmp_path: Path) -> None:
    # D18 on the path the one-shot and resident carriers share: each envelope's
    # reads share one lifetime, and the envelope's end runs its release whatever
    # its disposition.
    module = tmp_path / "lifetime_pass_through_provider.py"
    module.write_text(
        "import builtins\n\n\ndef read(configuration, request, context):\n"
        "    probe = builtins.__sda_lifetime_deliveries__\n"
        "    lifetime = context['deliveryLifetime']\n"
        "    if not any(seen is lifetime for seen in probe['lifetimes']):\n"
        "        probe['lifetimes'].append(lifetime)\n"
        "        number = len(probe['lifetimes'])\n"
        "        lifetime(lambda: probe['events'].append(f'release:{number}'))\n"
        "    probe['events'].append(f'read:{len(probe[\"lifetimes\"])}')\n"
        "    return context['builtInRead'](request)\n",
        encoding="utf-8",
    )
    builtins.__sda_lifetime_deliveries__ = {"lifetimes": [], "events": []}  # type: ignore[attr-defined]
    lines = "".join(json.dumps({
        "deliveryType": "sfx-command-delivery.v1",
        "operation": "capability compile",
        "request": {"object": "capability", "verb": "compile", "subject": subject},
    }) + "\n" for subject in (_CAPABILITY_ID, "conformance-capability-not-declared"))
    stdout = io.StringIO()
    try:
        bootstrap_entry.run_resident_envelopes(
            boot_configuration=_bind(tmp_path, provider_module=str(module)),
            timeout_ms=60000,
            stdin=io.StringIO(lines),
            stdout=stdout,
            session=_Session(_Estate()),  # type: ignore[arg-type]
            output_context={"json": False, "envelope": True},
        )
        answers = [json.loads(text) for text in stdout.getvalue().splitlines() if text]
        events = builtins.__sda_lifetime_deliveries__["events"]  # type: ignore[attr-defined]

        assert [answer["disposition"] for answer in answers] == ["terminated", "failed"]
        assert events.count("release:1") == 1 and events.count("release:2") == 1
        assert events.index("release:1") > max(index for index, event in enumerate(events) if event == "read:1")
        assert events.index("release:1") < events.index("read:2")
        assert events[-1] == "release:2"
    finally:
        delattr(builtins, "__sda_lifetime_deliveries__")


def test_a_resident_generation_read_is_made_within_the_lifetime_of_the_envelope_it_keys(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # D18/D11: the envelope's lifetime begins before its generation read, the
    # delivery on the envelope carries the same lifetime, and its releases run
    # before the envelope's transaction reverts and rolls back, also when the
    # envelope's work fails.
    database = _FakeDatabase(_authority())
    session = resident_session.ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    generation_reads: list[DeliveryLifetime] = []
    reuse_generation_row = resident_session.reuse_generation_row

    def generation_read(data_access: Any) -> Any:
        generation_reads.append(data_access.lifetime)
        return reuse_generation_row(data_access)

    monkeypatch.setattr(resident_session, "reuse_generation_row", generation_read)
    envelopes: list[DeliveryLifetime] = []

    def work(failing: bool) -> Callable[..., dict[str, Any]]:
        def execute(state: Any, evidence: Any) -> dict[str, Any]:
            delivery = create_data_access(query=_BuiltInUnreachable(), authority=_GROUND,
                                          lifetime=state.lifetime)
            envelopes.append(delivery.lifetime)
            delivery.lifetime(lambda: database.events.append("release"))
            if failing:
                raise RuntimeError("WORK_FAILED")
            return {"disposition": "terminated"}

        return execute

    session.run_envelope(ENVELOPE, execute=work(False))
    with pytest.raises(RuntimeError, match="^WORK_FAILED$"):
        session.run_envelope(ENVELOPE, execute=work(True))
    session.close()

    assert len(envelopes) == 2 and envelopes[0] is not envelopes[1]
    assert generation_reads == envelopes
    assert all(generation is envelope for generation, envelope in zip(generation_reads, envelopes))
    assert database.events == ["release", "revert", "rollback", "release", "revert", "rollback", "close"]


# ---- A warm envelope pays no extra round trips for a provider at the port. ----

_WARM = {"declarationGeneration": "g1", "snapshotId": _PIN}


class _CountingEnvelope(_Estate):
    """One envelope of a resident session on the stub estate: the declaration
    generation and pin the test holds, counting the queries it serves."""

    def __init__(self, fixture: Mapping[str, Any], declarations: DeclarationEnvelope) -> None:
        self.fixture = fixture
        self.declarations = declarations
        self.reads = 0

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        self.reads += 1
        return _estate_read(statement, options, run_declared_graph=self.fixture["runDeclaredGraph"],
                            execution_delivery=self.fixture["executionDelivery"])


class _CountingSession:
    """A resident session's envelopes: each one a fresh envelope on the same stub estate."""

    def __init__(self, fixture: Mapping[str, Any], cache: DeclarationCache) -> None:
        self.fixture = fixture
        self.cache = cache
        self.envelopes: list[_CountingEnvelope] = []

    def run_envelope(self, envelope: Mapping[str, Any], *, execute: Callable[..., dict[str, Any]]) -> dict[str, Any]:
        state = _CountingEnvelope(self.fixture, self.cache.begin(copy.deepcopy(_WARM)))
        self.envelopes.append(state)
        return execute(state, ReadSessionEvidence())

    def close(self) -> None:
        pass


def _warm_delivery(tmp_path: Path, bound: bool, envelopes: int = 3) -> tuple[list[int], list[dict[str, Any]]]:
    fixture = _at_the_port()
    boot = _host_boot(tmp_path, fixture, fixture["hostCapability"]) if bound else read_kernel_boot_configuration()
    session = _CountingSession(fixture, DeclarationCache())
    line = json.dumps({
        "deliveryType": "sfx-command-delivery.v1",
        "operation": "capability compile",
        "request": {"object": "capability", "verb": "compile", "subject": _CAPABILITY_ID},
    }) + "\n"
    stdout = io.StringIO()
    # No vocabulary is supplied: the resident loop reads it, as the host's does.
    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=boot,
        timeout_ms=60000,
        stdin=io.StringIO(line * envelopes),
        stdout=stdout,
        session=session,  # type: ignore[arg-type]
        output_context={"json": False, "envelope": True, "developerEvidence": True},
    )
    assert exit_code == 0
    return [state.reads for state in session.envelopes], [json.loads(text) for text in stdout.getvalue().splitlines() if text]


def test_a_warm_envelope_makes_the_same_queries_bound_or_unbound(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # A warm envelope makes no read the declaration cache could serve, with or
    # without a provider at the port: the command vocabulary, and the configured
    # capability's execution delivery and runner, resolve once per generation and
    # pin. Its answer is the cold envelope's.
    unbound_queries, unbound_lines = _warm_delivery(tmp_path, False)
    builtins.__sda_host_request_calls__ = 0  # type: ignore[attr-defined]
    bound_queries, bound_lines = _warm_delivery(tmp_path, True)

    assert unbound_queries[0] > 0
    assert unbound_queries[1:] == [0, 0]
    assert bound_queries[1:] == unbound_queries[1:]
    for line in unbound_lines + bound_lines:
        assert _without_evidence(line) == _without_evidence(unbound_lines[0])
    for line in bound_lines[1:]:
        assert line["outcome"]["evidence"]["declarations"]["read"] == 0
    assert builtins.__sda_host_request_calls__ > 0  # type: ignore[attr-defined]
    delattr(builtins, "__sda_host_request_calls__")


def test_a_changed_generation_reads_the_vocabulary_again() -> None:
    # Once per generation, not once per process: a new pin reads again.
    cache = DeclarationCache()
    reads: list[int] = []

    def envelope_read(snapshot_id: str) -> int:
        data_access = create_data_access(query=_Estate(), authority=_GROUND,
                                         declarations=cache.begin({"declarationGeneration": "g1", "snapshotId": snapshot_id}))
        read_command_operations(data_access)
        reads.append(data_access.declarations.as_dict()["read"])
        return reads[-1]

    assert envelope_read(_PIN) == 1
    assert envelope_read(_PIN) == 0
    assert envelope_read("sha256:" + "3" * 64) == 1
    assert sum(reads) == 2


def test_a_port_read_on_a_warm_envelope_queries_only_what_it_answers(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # The configured capability's own declarations resolve once per generation
    # in the built-in scope: a warm read through the port makes the one query its
    # built-in read step answers, as the built-in read does.
    fixture = _at_the_port()
    provider = resolve_declared_read_port(_host_boot(tmp_path, fixture, fixture["hostCapability"]))
    cache = DeclarationCache()

    def raw_read(declared_read: Callable[..., object] | None) -> int:
        state = _CountingEnvelope(fixture, cache.begin(copy.deepcopy(_WARM)))
        data_access = create_data_access(query=state, authority=_GROUND, declarations=state.declarations,
                                         declared_read=declared_read)
        data_access.read("capability-authority", {"capabilityId": _CAPABILITY_ID}, None)
        return state.reads

    assert raw_read(provider) > 1
    assert raw_read(provider) == raw_read(None)
    assert raw_read(provider) == 1
    if hasattr(builtins, "__sda_host_request_calls__"):
        delattr(builtins, "__sda_host_request_calls__")


def test_a_built_in_answer_is_never_served_for_the_port(tmp_path: Path, bound: KernelBootConfiguration) -> None:
    # The configured capability's resolutions are keyed in their own scope: the
    # execution delivery it resolved on the session is never the delivery's
    # answer, which only the port gives.
    fixture = _at_the_port()
    provider = resolve_declared_read_port(_host_boot(tmp_path, fixture, fixture["hostCapability"]))
    state = _CountingEnvelope(fixture, DeclarationCache().begin(copy.deepcopy(_WARM)))
    data_access = create_data_access(query=state, authority=_GROUND, declarations=state.declarations,
                                     declared_read=provider)
    builtins.__sda_host_request_calls__ = 0  # type: ignore[attr-defined]

    data_access.read("capability-authority", {"capabilityId": _CAPABILITY_ID}, None)
    after_raw = builtins.__sda_host_request_calls__  # type: ignore[attr-defined]
    read_execution_delivery(data_access)
    assert builtins.__sda_host_request_calls__ == after_raw + 1  # type: ignore[attr-defined]
    read_execution_delivery(data_access)
    assert builtins.__sda_host_request_calls__ == after_raw + 1  # type: ignore[attr-defined]
    delattr(builtins, "__sda_host_request_calls__")


def test_concurrent_tagged_envelopes_through_the_carrier_answer_as_served_alone() -> None:
    # Resident delivery R2 through the real carrier: four tagged envelopes in
    # flight at once, each on its own session, answer exactly as each does
    # served alone.
    def run(tagged: bool) -> list[dict[str, Any]]:
        lines = "".join(json.dumps({
            "deliveryType": "sfx-command-delivery.v1", "operation": "capability compile",
            "request": {"object": "capability", "verb": "compile", "subject": _CAPABILITY_ID},
            **({"envelopeId": f"envelope-{index}"} if tagged else {}),
        }) + "\n" for index in range(4))
        stdout = io.StringIO()
        exit_code = bootstrap_entry.run_resident_envelopes(
            boot_configuration=read_kernel_boot_configuration(),
            timeout_ms=60000,
            stdin=io.StringIO(lines),
            stdout=stdout,
            output_context={"json": False, "envelope": True},
            concurrent_envelopes=4,
            session_factory=lambda: _Session(_Estate()),
        )
        assert exit_code == 0
        answers = [json.loads(text) for text in stdout.getvalue().splitlines() if text]
        assert all(answer["disposition"] == "terminated" for answer in answers)
        if tagged:
            assert sorted(answer["envelopeId"] for answer in answers) == [f"envelope-{index}" for index in range(4)]
        return [_without_evidence(answer) for answer in answers]

    alone = run(False)
    concurrent = run(True)

    assert len(concurrent) == 4
    assert all(answer == alone[0] for answer in alone + concurrent)
