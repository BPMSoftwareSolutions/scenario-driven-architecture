"""The Python bootstrap installer contract (resolver 0).

The same contract is exercised natively by the Node and C# resolver homes:
publish -> deterministic artifact -> versioned install root + manifest/receipt
-> switch/verify estate config; fail closed on digest mismatch, idempotent by
digest.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))

from scenario_kernel.kernel.install import kernel_install as contract  # noqa: E402


def test_host_rid_and_default_roots_follow_the_matrix() -> None:
    assert contract.host_rid("Windows", "AMD64") == "win-x64"
    assert contract.host_rid("Darwin", "arm64") == "osx-arm64"
    assert contract.host_rid("Linux", "x86_64") == "linux-x64"
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.host_rid("Plan9", "x64")
    assert refusal.value.code == "KERNEL_RID_UNSUPPORTED"
    assert str(contract.default_install_root({"LOCALAPPDATA": r"C:\Users\dev\AppData\Local"}, "Windows")).replace("\\", "/").endswith(
        "C:/Users/dev/AppData/Local/sfx/kernel")
    assert str(contract.default_install_root({"XDG_DATA_HOME": "/data"}, "Linux")).replace("\\", "/").endswith("/data/sfx/kernel")


def test_manifest_digest_is_stable_and_excludes_audit_fields() -> None:
    manifest = contract.build_manifest(
        "win-x64", "a" * 40, "clean", "publish", "sha256:" + "b" * 64,
        "KernelEntry.py", "python", ["{installRoot}/KernelEntry.py"])
    assert manifest["manifestType"] == contract.MANIFEST_TYPE
    assert manifest["manifestDigest"] == contract.manifest_digest_of(manifest)
    without_audit = {key: value for key, value in manifest.items() if key != "publishedAt"}
    assert contract.manifest_digest_of(without_audit) == manifest["manifestDigest"]


def test_artifact_digest_is_path_and_content_bound(tmp_path: Path) -> None:
    tree = tmp_path / "tree"
    tree.mkdir()
    (tree / "b.txt").write_text("second", encoding="utf-8")
    (tree / "a.txt").write_text("first", encoding="utf-8")
    baseline = contract.artifact_digest_of(tree)
    (tree / "a.txt").write_text("changed", encoding="utf-8")
    changed = contract.artifact_digest_of(tree)
    assert baseline != changed
    (tree / "a.txt").write_text("first", encoding="utf-8")
    assert contract.artifact_digest_of(tree) == baseline


def test_install_verify_switch_and_fail_closed(tmp_path: Path) -> None:
    import tempfile

    output = Path(tempfile.mkdtemp()) / "kernel"
    result = contract.install_kernel({
        "rid": "win-x64",
        "outputDir": str(output),
        "allowDirty": True,
        "kernelLanguage": "python",
    })
    assert result.status == "INSTALLED"
    assert result.install_dir.name == result.manifest["artifactDigest"].split(":", 1)[1]

    verified = contract.verify_install(result.install_dir)
    assert verified["status"] == "VERIFIED"
    assert verified["artifactDigest"] == result.manifest["artifactDigest"]

    again = contract.install_kernel({
        "rid": "win-x64",
        "outputDir": str(output),
        "allowDirty": True,
        "kernelLanguage": "python",
    })
    assert again.status == "ALREADY_INSTALLED"
    assert again.install_dir == result.install_dir

    estate = tmp_path / "estate"
    estate.mkdir()
    (estate / "sfx.config.json").write_text(json.dumps({
        "configurationType": "sfx-project.v1",
        "deliveries": {"database-memory": {"type": "process", "command": "old", "cwd": ".", "args": []}},
    }), encoding="utf-8")
    switched = contract.switch_estate({"estate": str(estate), "manifest": str(result.manifest_path)})
    assert switched["kernelLanguage"] == "python"
    config = json.loads((estate / "sfx.config.json").read_text(encoding="utf-8"))
    delivery = config["deliveries"]["database-memory"]
    assert delivery["command"] == sys.executable
    assert "{installRoot}" not in " ".join(delivery["args"])
    assert str(result.install_dir) in delivery["cwd"]

    (result.install_dir / "languages/python/src/scenario_kernel/kernel/install").mkdir(parents=True, exist_ok=True)
    (result.install_dir / "tampered.txt").write_text("tampered", encoding="utf-8")
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.verify_install(result.install_dir)
    assert refusal.value.code == "KERNEL_INSTALL_DIGEST_MISMATCH"
