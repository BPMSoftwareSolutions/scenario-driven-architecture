"""The kernel's declared reads as one generic operation on a host-selected provider.

ADR-0020; rules D1-D10. A provider bound through a host provider authority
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
from scenario_kernel.kernel.bootstrap.data_access import create_data_access
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.declared_read_port import DECLARED_READ_PORT_ID, resolve_declared_read_port
from scenario_kernel.kernel.bootstrap.runtime_configuration import KernelBootConfiguration, read_kernel_boot_configuration
from scenario_kernel.platform.request_named_capability_invocation_provider import invoke_request_named_capability

from .repository_paths import REPOSITORY_ROOT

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
    statement: str, options: Mapping[str, object] | None = None, operations: Mapping[str, Any] = _OPERATIONS
) -> dict[str, Any]:
    """The estate the built-in reads serve: every declared read the compile delivery makes."""

    input_value = (options or {}).get("input")
    if statement == "SELECT provider-authority":
        encoded = base64.b64encode(json.dumps(operations).encode("utf-8")).decode("ascii")
        return {"recordsets": [[{"content_bytes": {"base64": encoded}}]], **_ESTATE_PIN}
    if statement == "SELECT execution-delivery":
        return {
            "recordsets": [
                [{"configuration": json.dumps({"capabilityId": _DELIVERY_ID, "requestExpression": "request",
                                               "resultExpression": "result"}),
                  "provider_id": "conformance-provider"}],
                [{"default_target": "conformance-target"}],
            ],
            **_ESTATE_PIN,
        }
    if statement == "SELECT capability-authority":
        capability_id = input_value.get("capabilityId") if isinstance(input_value, Mapping) else None
        sources = _GRAPH_SOURCES.get(str(capability_id))
        if sources is None:
            raise RuntimeError("CAPABILITY_NOT_FOUND")
        return {"recordsets": [[{"scenario_id": _ROOT_SCENARIO_ID, "graph_source": json.dumps(sources)}]], **_ESTATE_PIN}
    return {"recordsets": [[]], **_ESTATE_PIN}


class _Estate:
    authority: Mapping[str, Any] = _GROUND
    declarations = None

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        return _estate_read(statement, options)


class _RunEstate(_Estate):
    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        return _estate_read(statement, options, _RUN_OPERATIONS)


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
    def resolve(binding: Mapping[str, Any], sda_root: Path, **_: object) -> Callable[..., object]:
        return lambda configuration, state, port_context: compile_semantic_execution_graph(configuration, state)

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve)


@pytest.fixture()
def bound(tmp_path: Path) -> KernelBootConfiguration:
    """A boot whose host provider authority binds the conformance host's declared-read provider."""

    module = tmp_path / "declared_read_fixture_provider.py"
    module.write_text(
        "import builtins\n\n\ndef read(configuration, request, context):\n"
        "    return builtins.__sda_declared_read_fixture__(request, (context or {}).get('builtInRead'))\n",
        encoding="utf-8",
    )
    authority = tmp_path / "provider-authority.json"
    authority.write_text(json.dumps({"eventPorts": [{
        "platformCapabilityId": DECLARED_READ_PORT_ID, "kind": "direct", "invocation": "configuration",
        "providerModule": str(module), "providerExport": "read",
    }]}), encoding="utf-8")
    yield dataclasses.replace(read_kernel_boot_configuration(), provider_authority_path=authority)
    if hasattr(builtins, "__sda_declared_read_fixture__"):
        delattr(builtins, "__sda_declared_read_fixture__")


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
