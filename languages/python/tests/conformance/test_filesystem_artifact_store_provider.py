from __future__ import annotations

import hashlib
import os
import tempfile
from pathlib import Path

import pytest

from scenario_kernel.adapters import store_artifact


def _configuration() -> dict[str, object]:
    return {
        "contentPath": "/content",
        "targetPath": "/reference",
        "directory": "artifacts",
        "logicalName": "output.txt",
    }


def test_store_artifact_materializes_and_binds_a_reference() -> None:
    with tempfile.TemporaryDirectory() as root:
        result = store_artifact(
            _configuration(),
            {"content": "hello", "reference": {}},
            {"rootExecutionId": "execution:1"},
            os.path.join(root, "host.mjs"),
        )
        assert isinstance(result, dict)
        reference = result["reference"]
        assert isinstance(reference, dict)
        expected_digest = hashlib.sha256(b"hello").hexdigest()
        assert reference["sha256"] == expected_digest
        assert reference["byteSha256"] == "sha256:" + expected_digest
        assert reference["byteLength"] == 5
        assert reference["rootExecutionId"] == "execution:1"
        assert Path(reference["path"]).read_bytes() == b"hello"
        assert Path(reference["path"]).resolve() == (Path(root) / "artifacts" / "output.txt").resolve()


def test_store_artifact_rejects_a_directory_escape() -> None:
    with tempfile.TemporaryDirectory() as root:
        configuration = {**_configuration(), "directory": "../escape"}
        with pytest.raises(RuntimeError, match="ARTIFACT_DIRECTORY_INVALID"):
            store_artifact(configuration, {"content": "x", "reference": {}}, {}, os.path.join(root, "host.mjs"))


def test_store_artifact_rejects_an_existing_destination() -> None:
    with tempfile.TemporaryDirectory() as root:
        configuration = {**_configuration(), "existingDestinationPolicy": "reject"}
        input_value = {"content": "x", "reference": {}}
        store_artifact(configuration, input_value, {}, os.path.join(root, "host.mjs"))
        with pytest.raises(RuntimeError, match="ARTIFACT_DESTINATION_EXISTS"):
            store_artifact(configuration, input_value, {}, os.path.join(root, "host.mjs"))
