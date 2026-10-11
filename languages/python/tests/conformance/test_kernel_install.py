"""The Python bootstrap installer contract (resolver 0).

The same contract is exercised natively by the Node and C# resolver homes:
publish -> deterministic artifact -> versioned install root + manifest/receipt
-> switch/verify estate config; fail closed on digest mismatch, idempotent by
digest.
"""

from __future__ import annotations

import json
import platform
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))

from scenario_kernel.kernel.install import kernel_install as contract  # noqa: E402

DECLARED_CREDENTIAL_REFERENCES = [
    "DB_CONNECTION_STRING", "RAPID_API_KEY", "LOC_OPENAI_API_KEY", "LOC_GEMINI_API_KEY", "sidefx-connection-string",
]
DECLARED_BOOT_REFERENCE = "DB_CONNECTION_STRING"


def _declared_estate(root: Path) -> Path:
    estate = root / "estate"
    (estate / "config").mkdir(parents=True, exist_ok=True)
    (estate / "config" / "kernel-vault-references.json").write_text(json.dumps({
        "declarationType": "sfx-kernel-vault-references.v1",
        "bootCredentialReference": DECLARED_BOOT_REFERENCE,
        "credentialReferences": DECLARED_CREDENTIAL_REFERENCES,
    }), encoding="utf-8")
    return estate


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
        "KernelEntry.py", "python", ["{installRoot}/KernelEntry.py"],
        DECLARED_CREDENTIAL_REFERENCES, DECLARED_BOOT_REFERENCE)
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


def test_installed_links_have_shared_digest_and_refuse_uncontained_targets(tmp_path: Path) -> None:
    import hashlib
    tree = tmp_path / "links"
    (tree / "data").mkdir(parents=True)
    (tree / "packages").mkdir()
    (tree / "data/value.txt").write_bytes(b"value")
    link = tree / "packages/value"
    link.symlink_to(Path("../data"), target_is_directory=True)
    h = lambda data: hashlib.sha256(data).hexdigest()
    lines = f"data/value.txt\t{h(b'value')}\npackages/value\t{h(b'symlink' + bytes([0]) + b'../data')}\n"
    assert contract.artifact_digest_of(tree) == "sha256:" + h(lines.encode())
    link.unlink()
    for target in ["../missing", "../../", "..", "value", str(tree / "data")]:
        link.symlink_to(Path(target), target_is_directory=True)
        with pytest.raises(contract.KernelInstallError) as refusal:
            contract.artifact_digest_of(tree)
        assert refusal.value.code == "KERNEL_INSTALL_LINK_REJECTED"
        link.unlink()


def test_install_verify_switch_and_fail_closed(tmp_path: Path) -> None:
    import tempfile

    output = Path(tempfile.mkdtemp()) / "kernel"
    estate = _declared_estate(tmp_path)
    result = contract.install_kernel({
        "rid": "win-x64",
        "outputDir": str(output),
        "estate": str(estate),
        "allowDirty": True,
        "kernelLanguage": "python",
    })
    assert result.status == "INSTALLED"
    assert result.install_dir.name == result.manifest["artifactDigest"].split(":", 1)[1]
    assert result.manifest["vaultRealization"]["credentialReferences"] == DECLARED_CREDENTIAL_REFERENCES
    assert result.manifest["vaultRealization"]["bootCredentialReference"] == DECLARED_BOOT_REFERENCE

    verified = contract.verify_install(result.install_dir)
    assert verified["status"] == "VERIFIED"
    assert verified["artifactDigest"] == result.manifest["artifactDigest"]

    again = contract.install_kernel({
        "rid": "win-x64",
        "outputDir": str(output),
        "estate": str(estate),
        "allowDirty": True,
        "kernelLanguage": "python",
    })
    assert again.status == "ALREADY_INSTALLED"
    assert again.install_dir == result.install_dir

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

    # The freshly installed digest root itself is an admitted install: switch
    # admits it directly instead of searching for a child manifest.
    switched_direct = contract.switch_estate({"estate": str(estate), "installRoot": str(result.install_dir)})
    assert switched_direct["installRoot"] == str(result.install_dir)

    staged = {entry["name"].lower() for entry in result.manifest["stagedDependencies"]}
    assert {"pyodbc", "cryptography"} <= staged
    site_packages = result.install_dir / "languages/python/site-packages"
    assert list(site_packages.glob("pyodbc*")), "the staged set carries the pyodbc driver"
    assert (site_packages / "cryptography").is_dir(), "the staged set carries cryptography"
    launcher = (result.install_dir / "KernelEntry.py").read_text(encoding="utf-8")
    assert "languages\", \"python\", \"site-packages" in launcher or "languages/python/site-packages" in launcher

    (result.install_dir / "languages/python/src/scenario_kernel/kernel/install").mkdir(parents=True, exist_ok=True)
    (result.install_dir / "tampered.txt").write_text("tampered", encoding="utf-8")
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.verify_install(result.install_dir)
    assert refusal.value.code == "KERNEL_INSTALL_DIGEST_MISMATCH"


class _ConformanceRealization:
    realization_id = "conformance-keystore"

    def release_key_handle(self, store_locator: object = None) -> dict[str, object]:
        return {"vaultId": "vault-conformance", "keyVersion": 1, "keyBytes": bytes(range(32))}


class _SealedRealization:
    realization_id = "conformance-sealed"

    def release_key_handle(self, store_locator: object = None) -> dict[str, object]:
        return {"sealed": True, "rejectionCode": "VAULT_SEALED"}


def test_staged_python_dependencies_are_the_installed_runtime_closure(tmp_path: Path) -> None:
    staging = tmp_path / "staging"
    staging.mkdir()
    records = contract._stage_python_dependencies(staging)
    names = {record["name"].lower() for record in records}
    assert {"pyodbc", "cryptography"} <= names
    site_packages = staging / "languages/python/site-packages"
    assert list(site_packages.glob("pyodbc*"))
    assert (site_packages / "cryptography").is_dir()
    assert all(record["kind"] == "python-distribution" for record in records)


def test_install_fails_closed_without_a_declared_vault_roster(tmp_path: Path) -> None:
    output = tmp_path / "kernel"
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.install_kernel({"rid": "win-x64", "outputDir": str(output), "allowDirty": True})
    assert refusal.value.code == "KERNEL_VAULT_REFERENCES_NOT_DECLARED"
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.install_kernel({
            "rid": "win-x64", "outputDir": str(output), "estate": str(tmp_path / "no-estate"), "allowDirty": True})
    assert refusal.value.code == "KERNEL_VAULT_REFERENCES_NOT_DECLARED"
    empty = tmp_path / "empty-estate"
    (empty / "config").mkdir(parents=True)
    (empty / "config" / "kernel-vault-references.json").write_text(json.dumps({
        "declarationType": "sfx-kernel-vault-references.v1",
        "credentialReferences": [],
    }), encoding="utf-8")
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.install_kernel({
            "rid": "win-x64", "outputDir": str(output), "estate": str(empty), "allowDirty": True})
    assert refusal.value.code == "KERNEL_VAULT_REFERENCES_NOT_DECLARED"


def test_a_missing_declared_python_dependency_fails_staging_closed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(contract, "PYTHON_RUNTIME_DEPENDENCIES", ("sda-conformance-missing-distribution",))
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract._stage_python_dependencies(tmp_path)
    assert refusal.value.code == "KERNEL_RUNTIME_DEPENDENCY_MISSING"


def test_provision_stores_through_the_realization_refuses_overwrite_and_seals(tmp_path: Path) -> None:
    from scenario_kernel.kernel.bootstrap.credential_store import apply_credential
    from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context

    locator = str(tmp_path / "vault")
    options = {"storeLocator": locator, "estate": str(_declared_estate(tmp_path))}
    first = contract.provision_kernel(options, "provision-sentinel", realization=_ConformanceRealization())
    assert first["status"] == "PROVISIONED"
    assert first["referenceName"] == "DB_CONNECTION_STRING"
    assert first["realization"] == "conformance-keystore"

    effect_context = create_governed_effect_context()
    effect_context.credential_store_realization = _ConformanceRealization()
    applied = apply_credential(
        {
            "operation": "apply",
            "storeLocator": locator,
            "allowedReferenceNames": ["DB_CONNECTION_STRING"],
            "maximumSecretBytes": 8192,
            "referencePolicy": [{
                "referenceName": "DB_CONNECTION_STRING",
                "requestingCapabilityIds": ["provision-conformance"],
                "endpointAuthorityDigests": ["provision-conformance"],
                "effectScopes": ["provision-conformance"],
                "lifetimeMilliseconds": 60000,
                "injectionRule": {"id": "provision-conformance.v1", "headerName": "x-provision"},
            }],
        },
        {
            "credentialReference": "DB_CONNECTION_STRING",
            "invocationIdentity": "provision-conformance",
            "requestingCapabilityId": "provision-conformance",
            "endpointAuthorityDigest": "provision-conformance",
            "effectScope": "provision-conformance",
        },
        effect_context,
    )
    assert applied["disposition"] == "CREDENTIAL_BOUND"
    assert effect_context.credential_bindings[applied["opaqueBindingId"]]["credential"] == "provision-sentinel"
    assert "provision-sentinel" not in (tmp_path / "vault" / "vault.json").read_text(encoding="utf-8")

    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.provision_kernel(options, "provision-sentinel", realization=_ConformanceRealization())
    assert refusal.value.code == "CREDENTIAL_ALREADY_PROVISIONED"
    replaced = contract.provision_kernel(
        {**options, "replace": True}, "provision-sentinel-two", realization=_ConformanceRealization())
    assert replaced["replacement"] is True
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.provision_kernel(
            {"storeLocator": str(tmp_path / "sealed-vault"), "estate": str(_declared_estate(tmp_path))},
            "provision-sentinel", realization=_SealedRealization())
    assert refusal.value.code == "VAULT_SEALED"
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.provision_kernel(
            {"storeLocator": str(tmp_path / "undeclared-vault")}, "provision-sentinel",
            realization=_ConformanceRealization())
    assert refusal.value.code == "CREDENTIAL_REFERENCE_NOT_DECLARED"


def test_provision_against_an_install_root_reads_the_manifest_not_the_injected_realization(tmp_path: Path) -> None:
    staging = tmp_path / "staging"
    staging.mkdir()
    (staging / "KernelEntry.py").write_text("launcher", encoding="utf-8")
    artifact_digest = contract.artifact_digest_of(staging)
    install_root = tmp_path / artifact_digest.split(":", 1)[1]
    staging.rename(install_root)
    manifest = contract.build_manifest(
        contract.host_rid(platform.system(), platform.machine()),
        "a" * 40, "clean", "publish", artifact_digest,
        "KernelEntry.py", "python", ["{installRoot}/KernelEntry.py"],
        DECLARED_CREDENTIAL_REFERENCES, DECLARED_BOOT_REFERENCE,
        [{"name": "pyodbc", "version": "0.0.0", "kind": "python-distribution"}])
    (install_root / "kernel-install-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    locator = str(tmp_path / "root-vault")
    result = contract.provision_kernel(
        {"installRoot": str(install_root), "storeLocator": locator},
        "provision-sentinel", realization=_ConformanceRealization())
    assert result["status"] == "PROVISIONED"
    assert result["referenceName"] == DECLARED_BOOT_REFERENCE
    assert result["realization"] == "conformance-keystore"


_FAKE_ENTRY = '''import json
import os
import pathlib
import sys

if os.environ.get("DB_CONNECTION_STRING") is not None or os.environ.get("RAPID_API_KEY") is not None:
    sys.exit(9)
envelope = json.loads(sys.stdin.buffer.read().decode("utf-8-sig"))
responses = json.loads((pathlib.Path(__file__).parent / "responses.json").read_text(encoding="utf-8"))
response = responses.get(envelope["request"].get("subject"))
if response is None:
    sys.exit(3)
sys.stdout.write(response)
'''

HELLO_OBSERVED = "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba"
HELLO_CANONICAL = "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931"
HELLO_REALIZED = "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de"
EQUITY_OBSERVED = "sha256:c507678e9cd9600d502a2f86f3fbc9d0c102270be93a571926efc605c19879eb"
OBJECTIVE_OBSERVED = "sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73"


def _delivery(outcome: dict) -> str:
    return json.dumps({"deliveryType": "sfx-command-delivery.v1", "disposition": "terminated", "outcome": outcome})


def _declared_suite(hello_digest: str) -> dict:
    return {
        "suiteType": "sfx-kernel-acceptance-suite.v1",
        "suiteId": "python-conformance-suite",
        "invocations": [
            {
                "id": "declared-hello", "command": "capability invoke declared-hello", "operation": "invoke",
                "request": {"object": "capability", "verb": "invoke", "subject": "conformance-hello", "input": {}},
                "observed": [
                    {"name": "observedPathDigest", "path": "result.observedPathDigest"},
                    {"name": "canonicalGraphDigest", "path": "evidence.graph.canonicalGraphDigest"},
                    {"name": "realizedGraphDigest", "path": "evidence.graph.realizedGraphDigest"},
                ],
                "expect": [{"label": "recorded-parity", "conditions": [
                    {"condition": "equals", "path": "observedPathDigest", "value": hello_digest},
                    {"condition": "equals", "path": "canonicalGraphDigest", "value": HELLO_CANONICAL},
                    {"condition": "equals", "path": "realizedGraphDigest", "value": HELLO_REALIZED},
                ]}],
            },
            {
                "id": "declared-equity", "command": "capability invoke declared-equity", "operation": "invoke",
                "request": {"object": "capability", "verb": "invoke", "subject": "conformance-equity", "input": {}},
                "observed": [
                    {"name": "observedPathDigest", "path": "result.observedPathDigest"},
                    {"name": "outcomeVariant", "path": "result.outcomeVariant"},
                    {"name": "payload", "path": "result.outcome.payload"},
                    {"name": "symbol", "path": "result.outcome.payload.symbol"},
                    {"name": "observedPrice", "path": "result.outcome.payload.observedPrice"},
                    {"name": "marketState", "path": "result.outcome.payload.marketState"},
                    {"name": "reasonCode", "path": "result.outcome.reasonCode"},
                ],
                "expect": [
                    {"label": "resolved-live", "conditions": [
                        {"condition": "equals", "path": "observedPathDigest", "value": EQUITY_OBSERVED},
                        {"condition": "equals", "path": "outcomeVariant", "value": "EQUITY_RESOLVED_VARIANT"},
                        {"condition": "equals", "path": "symbol", "value": "DECLARED_SYMBOL"},
                        {"condition": "number-greater-than", "path": "observedPrice", "value": 0},
                        {"condition": "present", "path": "marketState"},
                    ]},
                    {"label": "declared-unavailable", "conditions": [
                        {"condition": "equals", "path": "observedPathDigest", "value": EQUITY_OBSERVED},
                        {"condition": "equals", "path": "outcomeVariant", "value": "EQUITY_UNAVAILABLE_VARIANT"},
                        {"condition": "empty", "path": "payload"},
                        {"condition": "present", "path": "reasonCode"},
                    ]},
                ],
            },
            {
                "id": "declared-objective", "command": "capability observe declared-objective", "operation": "observe",
                "request": {"object": "capability", "verb": "observe", "subject": "conformance-objective",
                            "observationAltitudes": ["scenario"]},
                "observed": [
                    {"name": "observedPathDigest", "path": "observedPathDigest"},
                    {"name": "overlay", "path": "overlay"},
                    {"name": "story", "path": "story"},
                ],
                "expect": [{"label": "recorded-observation", "conditions": [
                    {"condition": "equals", "path": "observedPathDigest", "value": OBJECTIVE_OBSERVED},
                    {"condition": "present", "path": "overlay"},
                    {"condition": "present", "path": "story"},
                ]}],
            },
        ],
    }


def _fake_install(
    tmp_path: Path,
    hello_observed_digest: str,
    response_hello_digest: str | None = None,
    entry_args: list[str] | None = None,
) -> tuple[Path, dict]:
    response_digest = response_hello_digest or hello_observed_digest
    staging = tmp_path / "staging"
    staging.mkdir()
    (staging / "fake_entry.py").write_text(_FAKE_ENTRY, encoding="utf-8")
    (staging / "kernel-acceptance-suite.json").write_text(
        json.dumps(_declared_suite(hello_observed_digest)), encoding="utf-8")
    (staging / "responses.json").write_text(json.dumps({
        "conformance-hello": _delivery({
            "result": {
                "observedPathDigest": response_digest,
                "outcome": {"contractId": "declared-hello-contract.v1", "payload": {"message": "Hello, World!"}},
            },
            "evidence": {"graph": {"canonicalGraphDigest": HELLO_CANONICAL, "realizedGraphDigest": HELLO_REALIZED}},
        }),
        "conformance-equity": _delivery({
            "result": {
                "observedPathDigest": EQUITY_OBSERVED,
                "outcomeVariant": "EQUITY_RESOLVED_VARIANT",
                "outcome": {
                    "contractId": "declared-equity-contract.v1",
                    "payload": {"symbol": "DECLARED_SYMBOL", "observedPrice": 354.065, "marketState": "REGULAR"},
                },
            },
        }),
        "conformance-objective": _delivery({
            "observedPathDigest": OBJECTIVE_OBSERVED,
            "overlay": {"counts": {"plannedCells": 716, "observedCells": 716}},
            "story": {"scenario": {"scenarioId": "declared-objective"}},
            "result": {}, "evidence": {},
        }),
    }), encoding="utf-8")
    artifact_digest = contract.artifact_digest_of(staging)
    install_dir = tmp_path / artifact_digest.split(":", 1)[1]
    staging.rename(install_dir)
    manifest = contract.build_manifest(
        "win-x64", "a" * 40, "clean", "publish", artifact_digest,
        "fake_entry.py", sys.executable,
        entry_args if entry_args is not None else ["{installRoot}/fake_entry.py"],
        DECLARED_CREDENTIAL_REFERENCES, DECLARED_BOOT_REFERENCE)
    (install_dir / "kernel-install-manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
    return install_dir, manifest


def test_switch_selects_process_or_resident_delivery_type(tmp_path: Path) -> None:
    install_dir, _ = _fake_install(
        tmp_path, HELLO_OBSERVED,
        entry_args=["{installRoot}/fake_entry.py", "--stdin-envelope", "--config", "kernel-host.json"])
    estate = tmp_path / "switch-estate"
    estate.mkdir()
    config_path = estate / "sfx.config.json"
    config_path.write_text(json.dumps({
        "configurationType": "sfx-project.v1",
        "deliveries": {"database-memory": {"type": "process", "command": "old", "cwd": ".", "args": []}},
    }), encoding="utf-8")
    manifest_path = str(install_dir / "kernel-install-manifest.json")

    switched = contract.switch_estate({"estate": str(estate), "manifest": manifest_path})
    assert switched["deliveryType"] == "process"
    delivery = json.loads(config_path.read_text(encoding="utf-8"))["deliveries"]["database-memory"]
    assert delivery["type"] == "process"
    assert delivery["args"][1:] == ["--stdin-envelope", "--config", "kernel-host.json"]

    resident = contract.switch_estate(
        {"estate": str(estate), "manifest": manifest_path, "deliveryType": "resident"})
    assert resident["deliveryType"] == "resident"
    delivery = json.loads(config_path.read_text(encoding="utf-8"))["deliveries"]["database-memory"]
    assert delivery["type"] == "resident"
    assert "--resident-envelopes" in delivery["args"]
    assert "--stdin-envelope" not in delivery["args"]

    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.switch_estate(
            {"estate": str(estate), "manifest": manifest_path, "deliveryType": "loopback"})
    assert refusal.value.code == "ESTATE_DELIVERY_TYPE_UNSUPPORTED"
    assert refusal.value.exit_code == 2

    parsed = contract.build_parser().parse_args(["switch", "--estate", str(estate)])
    assert parsed.deliveryType == "process"
    parsed = contract.build_parser().parse_args(
        ["switch", "--estate", str(estate), "--delivery-type", "resident"])
    assert parsed.deliveryType == "resident"


def test_accept_runs_the_installed_entry_and_writes_a_manifest_stamped_receipt(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("RAPID_API_KEY", "acceptance-decoy-never-observed")
    install_dir, manifest = _fake_install(tmp_path, HELLO_OBSERVED)
    accepted = contract.accept_kernel({"installRoot": str(install_dir)})
    assert accepted["status"] == "ACCEPTED"
    receipt_path = install_dir / contract.ACCEPTANCE_RECEIPT_NAME
    assert str(receipt_path) == accepted["receiptPath"]
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    assert receipt["receiptType"] == contract.ACCEPTANCE_RECEIPT_TYPE
    assert receipt["status"] == "ACCEPTED"
    assert receipt["manifestDigest"] == manifest["manifestDigest"]
    assert receipt["artifactDigest"] == manifest["artifactDigest"]
    assert receipt["suite"]["suiteId"] == "python-conformance-suite"
    assert len(receipt["invocations"]) == 3
    assert all(invocation["matched"] for invocation in receipt["invocations"])
    assert receipt["credentialEnvironment"]["scrubbed"] == manifest["vaultRealization"]["credentialReferences"]
    assert "RAPID_API_KEY" in receipt["credentialEnvironment"]["presentBeforeScrub"]
    assert receipt["credentialEnvironment"]["vaultOnly"] is True

    # The acceptance receipt is install metadata: the admitted tree still verifies.
    assert contract.verify_install(install_dir)["status"] == "VERIFIED"


def test_accept_evaluates_a_declared_document_passed_in_options(tmp_path: Path) -> None:
    install_dir, _ = _fake_install(tmp_path, HELLO_OBSERVED)
    document = _declared_suite(HELLO_OBSERVED)
    document["invocations"].append({
        "id": "declared-hello-again", "command": "capability invoke declared-hello-again", "operation": "invoke",
        "request": {"object": "capability", "verb": "invoke", "subject": "conformance-hello", "input": {}},
        "observed": [{"name": "observedPathDigest", "path": "result.observedPathDigest"}],
        "expect": [{"label": "recorded-parity", "conditions": [
            {"condition": "equals", "path": "observedPathDigest", "value": HELLO_OBSERVED},
        ]}],
    })
    accepted = contract.accept_kernel({"installRoot": str(install_dir), "suiteDocument": document})
    assert len(accepted["receipt"]["invocations"]) == 4
    assert all(invocation["matched"] for invocation in accepted["receipt"]["invocations"])


def test_accept_fails_closed_on_a_mismatch_and_records_the_rejection(tmp_path: Path) -> None:
    install_dir, _ = _fake_install(tmp_path, HELLO_OBSERVED, "sha256:" + "0" * 64)
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.accept_kernel({"installRoot": str(install_dir)})
    assert refusal.value.code == "ACCEPTANCE_REJECTED"
    assert refusal.value.exit_code == 4
    receipt = json.loads((install_dir / contract.ACCEPTANCE_RECEIPT_NAME).read_text(encoding="utf-8"))
    assert receipt["status"] == "REJECTED"
    assert receipt["invocations"][0]["matched"] is False


def test_declared_conditions_evaluate_projected_paths(tmp_path: Path) -> None:
    from scenario_kernel.kernel.install import kernel_acceptance

    invocation = _declared_suite(HELLO_OBSERVED)["invocations"][1]
    resolved = kernel_acceptance.evaluate_delivery(invocation, 0, _delivery({
        "result": {
            "observedPathDigest": EQUITY_OBSERVED,
            "outcomeVariant": "EQUITY_RESOLVED_VARIANT",
            "outcome": {"payload": {"symbol": "DECLARED_SYMBOL", "observedPrice": 1.5, "marketState": "REGULAR"}},
        },
    }))
    assert resolved["matched"] is True
    assert resolved["matchedExpectation"] == "resolved-live"

    unavailable = kernel_acceptance.evaluate_delivery(invocation, 0, _delivery({
        "result": {
            "observedPathDigest": EQUITY_OBSERVED,
            "outcomeVariant": "EQUITY_UNAVAILABLE_VARIANT",
            "outcome": {"reasonCode": "DECLARED_REASON"},
        },
    }))
    assert unavailable["matched"] is True
    assert unavailable["matchedExpectation"] == "declared-unavailable"

    dead = kernel_acceptance.evaluate_delivery(invocation, 0, _delivery({
        "result": {
            "observedPathDigest": EQUITY_OBSERVED,
            "outcomeVariant": "EQUITY_RESOLVED_VARIANT",
            "outcome": {"payload": {"symbol": "DECLARED_SYMBOL", "observedPrice": 0, "marketState": "REGULAR"}},
        },
    }))
    assert dead["matched"] is False
    assert "number-greater-than" in dead["failure"]


def test_acceptance_environment_scrubs_every_declared_credential_name(tmp_path: Path) -> None:
    environment, present = contract.acceptance_environment(
        {"PATH": "/bin", "RAPID_API_KEY": "decoy", "db_connection_string": "decoy"},
        ["RAPID_API_KEY", "DB_CONNECTION_STRING"])
    assert environment == {"PATH": "/bin"}
    assert present == ["RAPID_API_KEY", "db_connection_string"]
    direct = tmp_path / "kernel-install-manifest.json"
    direct.write_text("{}", encoding="utf-8")
    resolved_root, resolved_manifest = contract.resolve_install_root({"installRoot": str(tmp_path)})
    assert resolved_manifest.name == "kernel-install-manifest.json"
    assert resolved_root == resolved_manifest.parent
    assert resolved_root.name == tmp_path.name
    with pytest.raises(contract.KernelInstallError) as refusal:
        contract.delivery_command({"entryPoint": "KernelEntry.py", "entryArgs": []}, tmp_path)
    assert refusal.value.code == "KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED"
