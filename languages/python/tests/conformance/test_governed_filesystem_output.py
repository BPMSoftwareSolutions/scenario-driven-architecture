"""Conformance for the governed filesystem-output port.

Mirrors the governed platform-effect port conventions: the port materializes one
bounded artifact under an allowed root, refuses every escape, mismatch and
collision with a named reason code, and returns the readback digest of the bytes
re-read from disk. Every case runs against real temporary directories.
"""

from __future__ import annotations

import base64
import hashlib
import os
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.adapters import SemanticExecutionGraphCompiler
from scenario_kernel.platform.governed_effect_ports import (
    PLATFORM_EFFECT_PORTS,
    observe_governed_filesystem_output,
)

_ROOT_UNAUTHORIZED = "FILESYSTEM_ROOT_UNAUTHORIZED"
_OVERWRITE_REFUSED = "FILESYSTEM_OVERWRITE_REFUSED"
_ARTIFACT_UNRESOLVED = "FILESYSTEM_ARTIFACT_UNRESOLVED"
_ARTIFACT_DIGEST_MISMATCH = "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH"
_ARTIFACT_OVERSIZED = "FILESYSTEM_ARTIFACT_OVERSIZED"
_WRITE_FAILED = "FILESYSTEM_WRITE_FAILED"


def _sha256(content: bytes) -> str:
    return "sha256:" + hashlib.sha256(content).hexdigest()


def _payload(content: bytes, **reference_overrides: object) -> dict[str, Any]:
    reference: dict[str, object] = {"contentDigest": _sha256(content), "byteLength": len(content)}
    reference.update(reference_overrides)
    return {"artifact": reference, "contentBase64": base64.b64encode(content).decode("ascii")}


def _workspace(tmp_path: Path) -> Path:
    root = tmp_path / "workspace"
    root.mkdir()
    return root


def _configuration(root: Path, relative_path: str, **overrides: object) -> dict[str, Any]:
    configuration: dict[str, Any] = {
        "allowedRoots": [str(root)],
        "relativePath": relative_path,
        "mediaType": "text/markdown",
        "overwrite": "refuse",
        "maximumBytes": 8388608,
    }
    configuration.update(overrides)
    return configuration


def _observe(configuration: dict[str, Any], payload: object) -> dict[str, Any]:
    return observe_governed_filesystem_output(configuration, payload, {"rootExecutionId": "execution:conformance"})


def _resolved(*parts: str) -> Path:
    return Path(os.path.realpath(os.path.join(*parts)))


def _assert_refused(evidence: dict[str, Any], reason_code: str) -> None:
    assert evidence["contractId"] == "governed-filesystem-output-evidence.v1"
    assert evidence["disposition"] == "refused"
    assert evidence["reasonCode"] == reason_code
    assert evidence["detail"]


def test_delivers_through_the_declared_input_contract_envelope(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    content = b"enveloped artifact bytes"
    request = {"contractId": "governed-filesystem-output-input.v1", "payload": _payload(content)}

    evidence = _observe(_configuration(root, "envelope/artifact.bin"), request)

    assert evidence["disposition"] == "DELIVERED"
    assert (root / "envelope" / "artifact.bin").read_bytes() == content


def test_the_port_is_registered_in_the_effect_port_map() -> None:
    assert PLATFORM_EFFECT_PORTS["sda-governed-filesystem-output-port.v1"] is observe_governed_filesystem_output


def test_delivers_a_nested_artifact_and_the_readback_matches(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    content = "# Review\n\nthe bounded artifact bytes\n".encode("utf-8")

    evidence = _observe(_configuration(root, "reviews/deep/api-only-cutover.md"), _payload(content))

    destination = _resolved(str(root), "reviews", "deep", "api-only-cutover.md")
    assert evidence["contractId"] == "governed-filesystem-output-evidence.v1"
    assert evidence["disposition"] == "DELIVERED"
    assert evidence["surface"] == "filesystem"
    assert os.path.isabs(str(evidence["path"]))
    assert Path(evidence["path"]) == destination
    assert evidence["mediaType"] == "text/markdown"
    assert evidence["byteLength"] == len(content)
    assert evidence["contentDigest"] == _sha256(content)
    written = destination.read_bytes()
    assert written == content
    assert _sha256(written) == evidence["contentDigest"]


def test_delivers_with_the_declared_media_type_echoed(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    evidence = _observe(
        _configuration(root, "artifact.bin", mediaType="application/octet-stream"), _payload(b"\x00\x01\x02")
    )
    assert evidence["disposition"] == "DELIVERED"
    assert evidence["mediaType"] == "application/octet-stream"
    assert evidence["byteLength"] == 3


def test_refuses_an_absolute_relative_path(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    _assert_refused(_observe(_configuration(root, str(tmp_path / "escape.md")), _payload(b"x")), _ROOT_UNAUTHORIZED)
    _assert_refused(_observe(_configuration(root, "C:\\escape.md"), _payload(b"x")), _ROOT_UNAUTHORIZED)
    assert not (tmp_path / "escape.md").exists()


@pytest.mark.parametrize(
    "relative_path",
    [
        "../escape.md",
        "reviews/../../escape.md",
        "reviews//escape.md",
        "reviews/./escape.md",
        "reviews/",
        "\\escape.md",
        "nested/\x00/artifact.bin",
    ],
)
def test_refuses_traversal_and_malformed_segments(tmp_path: Path, relative_path: str) -> None:
    root = _workspace(tmp_path)
    _assert_refused(_observe(_configuration(root, relative_path), _payload(b"x")), _ROOT_UNAUTHORIZED)
    assert list(root.iterdir()) == []


@pytest.mark.parametrize("maximum_bytes", [0, -1, "8388608", 1.5, True])
def test_refuses_a_non_positive_or_malformed_maximum_bytes(tmp_path: Path, maximum_bytes: object) -> None:
    root = _workspace(tmp_path)
    evidence = _observe(_configuration(root, "artifact.bin", maximumBytes=maximum_bytes), _payload(b"x"))
    _assert_refused(evidence, _ROOT_UNAUTHORIZED)
    assert list(root.iterdir()) == []


@pytest.mark.parametrize("declared", [[], ["relative-root"], ["missing-root"]])
def test_refuses_roots_that_are_not_existing_absolute_directories(tmp_path: Path, declared: list[str]) -> None:
    root = _workspace(tmp_path)
    roots = [str(tmp_path / name) if name == "missing-root" else name for name in declared]
    _assert_refused(_observe(_configuration(root, "file.md", allowedRoots=roots), _payload(b"x")), _ROOT_UNAUTHORIZED)


def test_refuses_an_intermediate_symlink_that_escapes_the_root(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        os.symlink(str(outside), str(root / "link"), target_is_directory=True)
    except (OSError, NotImplementedError):
        # Whether a host grants symlink creation is a host fact, not a port fact.
        pytest.skip("symbolic link creation is not permitted on this host")

    _assert_refused(_observe(_configuration(root, "link/escape.md"), _payload(b"x")), _ROOT_UNAUTHORIZED)
    assert not (outside / "escape.md").exists()


def test_refuses_a_symlinked_destination_even_under_replace(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    target = tmp_path / "outside-target.md"
    target.write_bytes(b"kept")
    try:
        os.symlink(str(target), str(root / "receipt.md"))
    except (OSError, NotImplementedError):
        # Whether a host grants symlink creation is a host fact, not a port fact.
        pytest.skip("symbolic link creation is not permitted on this host")

    evidence = _observe(_configuration(root, "receipt.md", overwrite="replace"), _payload(b"replacement"))
    _assert_refused(evidence, _ROOT_UNAUTHORIZED)
    assert target.read_bytes() == b"kept"


def test_refuses_overwrite_under_the_refuse_policy_and_preserves_the_destination(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    destination = root / "receipt.md"
    destination.write_bytes(b"original")

    evidence = _observe(_configuration(root, "receipt.md"), _payload(b"replacement"))

    _assert_refused(evidence, _OVERWRITE_REFUSED)
    assert destination.read_bytes() == b"original"


def test_overwrite_defaults_to_refuse(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    destination = root / "receipt.md"
    destination.write_bytes(b"original")
    configuration = _configuration(root, "receipt.md")
    del configuration["overwrite"]

    _assert_refused(_observe(configuration, _payload(b"replacement")), _OVERWRITE_REFUSED)
    assert destination.read_bytes() == b"original"


def test_replace_overwrites_atomically_and_the_readback_reflects_the_new_bytes(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    destination = root / "receipt.md"
    destination.write_bytes(b"original")
    replacement = b"replacement bytes"

    evidence = _observe(_configuration(root, "receipt.md", overwrite="replace"), _payload(replacement))

    assert evidence["disposition"] == "DELIVERED"
    assert evidence["byteLength"] == len(replacement)
    assert evidence["contentDigest"] == _sha256(replacement)
    assert destination.read_bytes() == replacement
    assert [entry.name for entry in root.iterdir()] == ["receipt.md"]


@pytest.mark.parametrize(
    "payload",
    [
        {"artifact": {"contentDigest": "sha256:" + "0" * 64, "byteLength": 1}},
        {"artifact": {"contentDigest": "sha256:" + "0" * 64, "byteLength": 1}, "contentBase64": "not-base64!"},
        {"artifact": {"contentDigest": "not-a-digest", "byteLength": 1}, "contentBase64": "eA=="},
        {"artifact": {"byteLength": 1}, "contentBase64": "eA=="},
        {"contentBase64": "eA=="},
        {**_payload(b"x"), "contentBase64": "eA"},
        {**_payload(b"hi"), "contentBase64": "aGk g=="},
        {**_payload(b"\x00"), "contentBase64": "AB=="},
    ],
)
def test_refuses_unresolvable_artifacts(tmp_path: Path, payload: dict[str, Any]) -> None:
    root = _workspace(tmp_path)
    _assert_refused(_observe(_configuration(root, "artifact.bin"), payload), _ARTIFACT_UNRESOLVED)
    assert list(root.iterdir()) == []


def test_refuses_a_reference_digest_mismatch(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    payload = _payload(b"declared bytes", contentDigest=_sha256(b"other bytes"))
    _assert_refused(_observe(_configuration(root, "artifact.bin"), payload), _ARTIFACT_DIGEST_MISMATCH)
    assert list(root.iterdir()) == []


def test_refuses_a_reference_byte_length_mismatch(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    payload = _payload(b"declared bytes", byteLength=3)
    _assert_refused(_observe(_configuration(root, "artifact.bin"), payload), _ARTIFACT_DIGEST_MISMATCH)
    assert list(root.iterdir()) == []


def test_refuses_an_oversized_artifact_before_any_write(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    content = b"0123456789"

    evidence = _observe(_configuration(root, "big.bin", maximumBytes=4), _payload(content))

    _assert_refused(evidence, _ARTIFACT_OVERSIZED)
    assert list(root.iterdir()) == []


def test_refuses_a_write_collision_with_the_os_cause(tmp_path: Path) -> None:
    root = _workspace(tmp_path)
    (root / "blocker").write_bytes(b"occupied")

    evidence = _observe(_configuration(root, "blocker/child.bin"), _payload(b"x"))

    _assert_refused(evidence, _WRITE_FAILED)
    assert evidence["detail"]
    assert "WinError" in evidence["detail"] or "Errno" in evidence["detail"]


def test_multi_root_authority_accepts_a_destination_under_any_allowed_root(tmp_path: Path) -> None:
    first = _workspace(tmp_path)
    second = tmp_path / "second"
    second.mkdir()
    content = b"multi-root artifact bytes"

    evidence = _observe(
        _configuration(first, "multi/plain.bin", allowedRoots=[str(first), str(second)]), _payload(content)
    )

    assert evidence["disposition"] == "DELIVERED"
    destination = _resolved(str(first), "multi", "plain.bin")
    assert Path(evidence["path"]) == destination
    assert destination.read_bytes() == content


def test_multi_root_nested_overlap_is_authorized_under_both_roots(tmp_path: Path) -> None:
    first = _workspace(tmp_path)
    nested = first / "nested"
    nested.mkdir()
    content = b"nested overlap bytes"

    evidence = _observe(
        _configuration(first, "nested/overlap.bin", allowedRoots=[str(first), str(nested)]), _payload(content)
    )

    assert evidence["disposition"] == "DELIVERED"
    destination = _resolved(str(nested), "overlap.bin")
    assert Path(evidence["path"]) == destination
    assert destination.read_bytes() == content


def test_multi_root_symlink_escape_delivers_under_a_later_root_and_refuses_when_every_root_escapes(
    tmp_path: Path,
) -> None:
    first = _workspace(tmp_path)
    second = tmp_path / "second"
    second.mkdir()
    outside = tmp_path / "outside"
    outside.mkdir()
    content = b"multi-root symlink discipline"
    try:
        os.symlink(str(outside), str(first / "link"), target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("symbolic link creation is not permitted on this host")

    evidence = _observe(
        _configuration(first, "link/known.bin", allowedRoots=[str(first), str(second)]), _payload(content)
    )
    destination = _resolved(str(second), "link", "known.bin")
    assert evidence["disposition"] == "DELIVERED"
    assert Path(evidence["path"]) == destination
    assert destination.read_bytes() == content
    assert not (outside / "known.bin").exists()

    try:
        os.symlink(str(outside), str(first / "escape"), target_is_directory=True)
        os.symlink(str(outside), str(second / "escape"), target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("symbolic link creation is not permitted on this host")

    refused = _observe(
        _configuration(first, "escape/denied.bin", allowedRoots=[str(first), str(second)]), _payload(content)
    )
    _assert_refused(refused, _ROOT_UNAUTHORIZED)
    assert not (outside / "denied.bin").exists()


def test_the_compiler_declares_the_filesystem_output_port_as_an_effect_port() -> None:
    sources = {
        "capability": {"capabilityId": "filesystem-output-descent", "rootScenarioId": "root"},
        "authorityDigest": "sha256:" + "a" * 64,
        "scenarios": [{
            "scenarioId": "root",
            "input": {"inputId": "root-input", "contract": {"contractId": "intent.v1"}},
            "event": {"eventId": "root-event", "executionAuthorityId": "root.v1"},
            "outcome": {"outcomeId": "root-outcome", "contract": {"contractId": "result.v1"}, "terminal": True},
        }],
        "transitions": [],
        "executionAuthorities": [{
            "id": "root.v1",
            "owningScenarioId": "root",
            "operations": [{
                "operationId": "root.deliver", "kind": "invoke-port", "portId": "filesystem-port",
                "inputContractId": "intent.v1", "outcomeContractId": "delivery-evidence.v1",
            }],
        }],
        "interfaceAuthority": {
            "interfaceAuthorityType": "consumer-interface-authority.v1",
            "contractValidatorCapabilityId": "sda-fixture-contract-validator.v1",
            "interfaces": [],
            "portBindings": [{
                "portId": "filesystem-port",
                "platformCapabilityId": "sda-governed-filesystem-output-port.v1",
                "configuration": {"allowedRoots": [], "relativePath": "out.md"},
            }],
            "projectionBindings": [],
        },
    }

    compiled = SemanticExecutionGraphCompiler().compile(sources)

    graph = compiled["graph"]
    provider = next(cell for cell in graph["cells"] if cell["cellId"] == "cell:provider:root.deliver")
    physical = next(cell for cell in graph["cells"] if cell["cellId"] == "cell:physical:root.deliver")
    assert provider["execution"]["authorityId"] == "provider:sda-governed-filesystem-output-port.v1"
    assert physical["execution"]["primitiveProfileId"] == "sda-governed-filesystem-output-port.v1"
