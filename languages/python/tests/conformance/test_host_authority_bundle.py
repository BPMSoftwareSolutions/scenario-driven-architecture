"""A host's own authority as a pinned bundle (ADR-0020).

A recorded bundle serves the same delivery with no estate envelope begun, names
itself and every document it used, refuses a read it does not hold, leaves
deliveries it does not serve on the estate, and refuses admission with a named
code. The resident loop runs against a stub session; no database is reached.
"""

from __future__ import annotations

import base64
import copy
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
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.host_authority_bundle import (
    HostAuthorityBundle,
    HostAuthorityError,
    HostAuthorityRecorder,
    host_authority_digest,
)
from scenario_kernel.kernel.bootstrap.runtime_configuration import (
    read_kernel_boot_configuration,
    read_runtime_configuration,
)

from .repository_paths import REPOSITORY_ROOT

_SOURCES: dict[str, Any] = json.loads(
    (REPOSITORY_ROOT / "conformance" / "execution-graph" / "fixtures" / "graph-compilation.sources.json").read_text(
        encoding="utf-8"
    )
)["sources"]
_CAPABILITY_ID = str((_SOURCES.get("capability") or _SOURCES)["capabilityId"])
_ROOT_SCENARIO_ID = str((_SOURCES.get("capability") or _SOURCES)["rootScenarioId"])
_OTHER_ID = "run-declared-graph"
_UNSERVED_ID = "unserved-capability"
_PIN = {
    "snapshotId": "snapshot:host-authority-bundle",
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

# The delivery capability's one declared operation invokes the compilation port
# with the capability's graph source as the running state.
_GRAPH_SOURCES: dict[str, Any] = {
    _CAPABILITY_ID: _SOURCES,
    _UNSERVED_ID: _SOURCES,
    _OTHER_ID: {
        "rootScenarioId": _ROOT_SCENARIO_ID,
        "executionAuthorities": [{"owningScenarioId": _ROOT_SCENARIO_ID,
                                  "operations": [{"kind": "invoke-port", "portId": "compile-port"}]}],
        "interfaceAuthority": {"portBindings": [{"portId": "compile-port",
                                                 "platformCapabilityId": "sda-semantic-execution-graph-compilation-port.v1",
                                                 "configuration": {}}]},
    },
}


def _estate_read(statement: str, input_value: object) -> dict[str, Any]:
    if statement == "SELECT provider-authority":
        encoded = base64.b64encode(json.dumps(_OPERATIONS).encode("utf-8")).decode("ascii")
        return {"recordsets": [[{"content_bytes": {"base64": encoded}}]], **_PIN}
    if statement == "SELECT execution-delivery":
        return {
            "recordsets": [
                [{"configuration": json.dumps({"capabilityId": _OTHER_ID, "requestExpression": "request",
                                               "resultExpression": "result"}),
                  "provider_id": "conformance-provider"}],
                [{"default_target": "conformance-target"}],
            ],
            **_PIN,
        }
    if statement == "SELECT capability-authority":
        capability_id = input_value.get("capabilityId") if isinstance(input_value, Mapping) else None
        sources = _GRAPH_SOURCES.get(str(capability_id))
        if sources is None:
            raise RuntimeError("CAPABILITY_NOT_FOUND")
        return {"recordsets": [[{"scenario_id": _ROOT_SCENARIO_ID, "graph_source": json.dumps(sources)}]], **_PIN}
    return {"recordsets": [[]], **_PIN}


class _EstateState:
    """The estate a recorded delivery reads: the stub query runner behind the pinned session."""

    authority: Mapping[str, Any] = _GROUND
    declarations = None

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        return _estate_read(statement, (options or {}).get("input"))


class _UnreachableEstate:
    authority = None
    declarations = None

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        raise AssertionError("ESTATE_REACHED:" + statement)


class _CountingSession:
    def __init__(self) -> None:
        self.begins = 0

    def run_envelope(self, envelope: Mapping[str, Any], *, execute: Callable[..., dict[str, Any]]) -> dict[str, Any]:
        self.begins += 1
        return execute(_EstateState(), ReadSessionEvidence())

    def run_deferred(self, envelope: Mapping[str, Any], *, execute: Callable[..., dict[str, Any]]) -> dict[str, Any]:
        return execute(_UnreachableEstate(), ReadSessionEvidence())

    def close(self) -> None:
        pass


@pytest.fixture(autouse=True)
def _compile_mechanic(monkeypatch: pytest.MonkeyPatch) -> None:
    def resolve(binding: Mapping[str, Any], sda_root: Path, *, invocation: str = "configuration") -> Callable[..., object]:
        return lambda configuration, state, port_context: compile_semantic_execution_graph(configuration, state)

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve)


def _envelope(subject: str) -> str:
    return json.dumps({
        "deliveryType": "sfx-command-delivery.v1",
        "operation": "capability compile",
        "request": {"object": "capability", "verb": "compile", "subject": subject},
    })


def _deliver(
    session: _CountingSession,
    subjects: list[str],
    *,
    bundle: HostAuthorityBundle | None = None,
    recorder: HostAuthorityRecorder | None = None,
) -> tuple[int, list[dict[str, Any]], str]:
    stdout, stderr = io.StringIO(), io.StringIO()
    exit_code = bootstrap_entry.run_resident_envelopes(
        boot_configuration=read_kernel_boot_configuration(),
        timeout_ms=60000,
        stdin=io.StringIO("".join(_envelope(subject) + "\n" for subject in subjects)),
        stdout=stdout,
        session=session,  # type: ignore[arg-type]
        host_authority=bundle,
        host_recorder=recorder,
        stderr=stderr,
        output_context={"json": False, "envelope": True},
    )
    lines = [json.loads(line) for line in stdout.getvalue().splitlines() if line.strip()]
    return exit_code, lines, stderr.getvalue()


def _record(directory: Path, serves: list[str], subjects: list[str]) -> tuple[str, list[dict[str, Any]]]:
    """The host's side of recording: the last recorded delivery carries the whole bundle in its evidence."""

    recorder = HostAuthorityRecorder("conformance-host-authority", serves)
    exit_code, lines, _ = _deliver(_CountingSession(), subjects, recorder=recorder)
    assert exit_code == 0
    assert all(line["disposition"] == "terminated" for line in lines)
    recording = lines[-1]["outcome"]["evidence"]["hostAuthorityRecording"]
    for file in recording["files"]:
        data = base64.b64decode(file["base64"])
        assert host_authority_digest(data) == file["digest"]
        target = directory / file["path"]
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
    pinned = recording["manifestDigest"]
    assert host_authority_digest((directory / "manifest.json").read_bytes()) == pinned
    return pinned, lines


def _without_evidence(line: Mapping[str, Any]) -> dict[str, Any]:
    outcome = copy.deepcopy(dict(line["outcome"]))
    outcome.pop("evidence", None)
    return outcome


def test_a_recorded_bundle_serves_the_same_delivery_with_no_estate_envelope(tmp_path: Path) -> None:
    pinned, recorded = _record(tmp_path, [_CAPABILITY_ID], [_CAPABILITY_ID])
    bundle = HostAuthorityBundle.admit(tmp_path / "manifest.json", pinned)
    session = _CountingSession()

    exit_code, lines, _ = _deliver(session, [_CAPABILITY_ID], bundle=bundle)

    assert exit_code == 0
    assert session.begins == 0
    assert lines[0]["disposition"] == "terminated"
    assert _without_evidence(lines[0]) == _without_evidence(recorded[0])
    hosted = lines[0]["outcome"]["evidence"]["hostAuthority"]
    assert hosted["bundleId"] == "conformance-host-authority"
    assert hosted["bundleDigest"] == pinned
    held = {item["digest"] for item in json.loads((tmp_path / "manifest.json").read_text(encoding="utf-8"))["documents"]}
    assert hosted["resolutions"]
    assert all(resolution["digest"] in held for resolution in hosted["resolutions"])


def test_a_delivery_the_bundle_does_not_serve_resolves_from_the_estate(tmp_path: Path) -> None:
    pinned, _ = _record(tmp_path, [_CAPABILITY_ID], [_CAPABILITY_ID])
    bundle = HostAuthorityBundle.admit(tmp_path / "manifest.json", pinned)
    session = _CountingSession()

    exit_code, lines, _ = _deliver(session, [_UNSERVED_ID], bundle=bundle)

    assert exit_code == 0
    assert session.begins == 1
    assert lines[0]["disposition"] == "terminated"
    assert "hostAuthority" not in lines[0]["outcome"]["evidence"]


def test_a_served_read_the_bundle_does_not_hold_is_refused_without_the_estate(tmp_path: Path) -> None:
    # Both subjects are served, but only one was delivered while recording.
    pinned, _ = _record(tmp_path, [_CAPABILITY_ID, _OTHER_ID], [_CAPABILITY_ID])
    bundle = HostAuthorityBundle.admit(tmp_path / "manifest.json", pinned)
    session = _CountingSession()

    exit_code, lines, _ = _deliver(session, [_OTHER_ID, _CAPABILITY_ID], bundle=bundle)

    assert exit_code == 0
    assert session.begins == 0
    assert lines[0]["errorCode"] == "HOST_AUTHORITY_READ_NOT_DECLARED"
    assert lines[1]["disposition"] == "terminated"


def test_admission_refuses_with_a_named_code(tmp_path: Path) -> None:
    pinned, _ = _record(tmp_path, [_CAPABILITY_ID], [_CAPABILITY_ID])
    manifest_path = tmp_path / "manifest.json"

    def refusal(path: Path, digest: str) -> str:
        with pytest.raises(HostAuthorityError) as refused:
            HostAuthorityBundle.admit(path, digest)
        assert refused.value.exit_code == 4
        return refused.value.code

    def pinned_copy(manifest: Mapping[str, Any], name: str) -> str:
        data = json.dumps(manifest).encode("utf-8")
        (tmp_path / name).write_bytes(data)
        return refusal(tmp_path / name, host_authority_digest(data))

    assert refusal(tmp_path / "absent.json", pinned) == "HOST_AUTHORITY_NOT_FOUND"
    assert refusal(manifest_path, "sha256:" + "0" * 64) == "HOST_AUTHORITY_DIGEST_MISMATCH"
    original = json.loads(manifest_path.read_text(encoding="utf-8"))
    escaping = copy.deepcopy(original)
    escaping["documents"][0]["path"] = "../outside.json"
    assert pinned_copy(escaping, "escaping.json") == "HOST_AUTHORITY_MALFORMED"
    mistyped = copy.deepcopy(original)
    mistyped["bundleType"] = "host-authority-bundle.v0"
    assert pinned_copy(mistyped, "mistyped.json") == "HOST_AUTHORITY_MALFORMED"
    duplicated = copy.deepcopy(original)
    duplicated["documents"].append(copy.deepcopy(duplicated["documents"][0]))
    assert pinned_copy(duplicated, "duplicated.json") == "HOST_AUTHORITY_MALFORMED"
    with (tmp_path / original["documents"][0]["path"]).open("a", encoding="utf-8") as document:
        document.write(" ")
    assert refusal(manifest_path, pinned) == "HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH"


def test_a_recording_that_is_empty_or_incoherent_produces_no_bundle() -> None:
    empty = HostAuthorityRecorder("conformance-host-authority", ["a"])
    with pytest.raises(HostAuthorityError) as refused:
        empty.snapshot()
    assert refused.value.code == "HOST_AUTHORITY_RECORDING_EMPTY"

    incoherent = HostAuthorityRecorder("conformance-host-authority", ["a"])
    incoherent.record_authority({"reads": []})
    incoherent.record("capability-authority", {"capabilityId": "a"}, {"recordsets": []})
    incoherent.record("capability-authority", {"capabilityId": "a"}, {"recordsets": [[]]})
    with pytest.raises(HostAuthorityError) as refused:
        incoherent.snapshot()
    assert refused.value.code == "HOST_AUTHORITY_RECORDING_INCOHERENT"
    result: dict[str, Any] = {"disposition": "terminated", "outcome": {"evidence": {}}}
    incoherent.attach_to(result)
    recording = result["outcome"]["evidence"]["hostAuthorityRecording"]
    assert recording["refused"] == "HOST_AUTHORITY_RECORDING_INCOHERENT"
    assert "files" not in recording


def test_the_runtime_configuration_declares_a_bundle_to_serve_or_to_record(tmp_path: Path) -> None:
    def read(host: object | None) -> Any:
        file = tmp_path / "runtime.json"
        declared: dict[str, Any] = {"configurationType": "sfx-database-memory-runtime.v1"}
        if host is not None:
            declared["hostAuthority"] = host
        file.write_text(json.dumps(declared), encoding="utf-8")
        return read_runtime_configuration(file).host_authority

    assert read(None) is None
    served = read({"path": "bundle/manifest.json", "digest": "sha256:" + "a" * 64})
    assert served.manifest_path == (tmp_path / "bundle" / "manifest.json").resolve()
    assert served.serves is None
    recording = read({"record": {"bundleId": "host", "serves": ["capability-a"]}})
    assert recording.bundle_id == "host"
    assert recording.serves == ("capability-a",)
    assert recording.manifest_path is None
    for refused in (
        {"path": "bundle/manifest.json"},
        {"path": "bundle/manifest.json", "digest": "sha256:x", "serves": ["a"]},
        {"record": "bundle"},
        {"record": {"bundleId": "host"}},
        {"record": {"bundleId": "host", "serves": []}},
        {"record": {"bundleId": "host", "serves": [1]}},
        {"record": {"bundleId": "host", "serves": ["a"], "directory": "x"}},
        {"record": {"bundleId": "host", "serves": ["a"]}, "path": "x"},
        [],
    ):
        with pytest.raises(ValueError, match="RUNTIME_CONFIGURATION_REJECTED"):
            read(refused)


def test_the_shared_vectors_hold() -> None:
    corpus = REPOSITORY_ROOT / "conformance" / "corpus" / "host-authority-bundle"
    vectors = json.loads((corpus / "vectors.v1.json").read_text(encoding="utf-8"))
    for vector in vectors["admission"]:
        try:
            HostAuthorityBundle.admit(corpus / vector["manifest"], vector["digest"])
            outcome = "ADMITTED"
        except HostAuthorityError as refused:
            outcome = refused.code
        assert outcome == vector["expect"], vector["vectorId"]
    admitted = vectors["admittedBundle"]
    bundle = HostAuthorityBundle.admit(corpus / admitted["manifest"], admitted["digest"])
    assert bundle.bundle_id == admitted["bundleId"]
    for vector in vectors["resolution"]:
        answer = bundle.find(vector["read"], vector["input"])
        assert (answer.digest if answer is not None else "HOST_AUTHORITY_READ_NOT_DECLARED") == vector["expect"], vector["vectorId"]
    for vector in vectors["serves"]:
        assert bundle.serves_envelope(vector["envelope"]) is vector["expect"], vector["vectorId"]
