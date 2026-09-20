"""The provider-add command lifecycle on the Python ground.

The C# ``ProviderAddCommandTests`` are the parity target and the same
language-neutral cases run in
``languages/typescript/src/kernel/install/provider-add.conformance.test.mjs``.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap.runtime_configuration import read_kernel_boot_configuration
from scenario_kernel.kernel.install.provider_add import (
    ProviderAddDependencies,
    ProviderAddError,
    create_change_request,
    execute_provider_add,
    provider_payload,
    run_cli,
)

REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
CORPUS = REPOSITORY_ROOT / "conformance/corpus/sej/provider-add-lifecycle.v1.json"


def load_corpus() -> dict[str, Any]:
    return json.loads(CORPUS.read_text(encoding="utf-8"))


def dependencies_for(case: dict[str, Any], calls: list[str], verify_calls: list[str]) -> ProviderAddDependencies:
    corpus = load_corpus()
    reference = corpus["reference"]
    held = case.get("held") is True
    fail = case.get("fail")
    bad_receipt = case.get("badReceipt") is True

    def author(spec: dict[str, Any], provider_id: str, configuration: object) -> dict[str, Any]:
        return {
            "outcome": {
                "result": {
                    "outcome": {
                        "disposition": "PROVIDER_CHANGE_HELD" if held else "PROVIDER_CHANGE_AUTHORED",
                        "change": spec,
                    }
                }
            }
        }

    def verify(capability_id: str, input_value: dict[str, Any], configuration: object) -> dict[str, Any]:
        verify_calls.append("verify")
        return {
            "stage": "verify",
            "disposition": "RESOLVED" if fail != "verify" else "HELD",
            "outcome": {"disposition": "RESOLVED" if fail != "verify" else "HELD"},
        }

    def run(mode: str, request_file: Path, configuration: object | None) -> dict[str, Any]:
        calls.append(mode)
        request = json.loads(request_file.read_text(encoding="utf-8"))
        assert request["change"]["payload"]["preflight"]["input"]["value"] == "O'Brien'; COMMIT; -- 雪"
        if mode != "prepare":
            assert request["authorityDigest"] == reference["authorityDigest"]
        if mode == fail and not bad_receipt:
            raise RuntimeError("fixture failure")
        if mode == fail and bad_receipt:
            return {}
        result: dict[str, Any] = {
            "disposition": {"prepare": "PREPARED", "install": "COMMITTED"}.get(mode, "ROLLED_BACK"),
            "authorityDigest": reference["authorityDigest"],
            "parametersDigest": reference["parametersDigest"],
            "modelId": reference["modelId"],
        }
        if mode == "preflight":
            result["outcome"] = {"outcome": {"disposition": "HELD" if fail == "outcome" else "RESOLVED"}}
        return result

    return ProviderAddDependencies(author=author, verify=verify, run=run)


def test_change_request_preserves_json_as_data() -> None:
    corpus = load_corpus()
    change = corpus["change"]
    request = create_change_request(change)
    assert request["requestType"] == "declared-change-request.v2"
    assert request["change"]["changeKind"] == "provider-binding"
    assert request["change"]["payload"] == change
    assert "operation" not in request
    assert "statement" not in request
    # The envelope form and the legacy payload form produce the same request.
    assert create_change_request(request["change"]["payload"]) == request
    with pytest.raises(ProviderAddError) as raised:
        create_change_request({**change, "contractId": "other.v1"})
    assert raised.value.code == "PROVIDER_CHANGE_KIND_REJECTED"


def test_provider_payload_accepts_the_declared_envelope_only() -> None:
    corpus = load_corpus()
    payload = provider_payload(corpus["change"])
    assert payload["providerId"] == "fixture/provider"
    with pytest.raises(ProviderAddError) as raised:
        provider_payload({"contractId": "declared-change.v1", "changeKind": "scenario-registration", "payload": {}})
    assert raised.value.code == "PROVIDER_CHANGE_KIND_REJECTED"


@pytest.mark.parametrize("case", load_corpus()["cases"], ids=lambda case: case["id"])
def test_lifecycle_case_matches_the_csharp_contract(case: dict[str, Any], tmp_path: Path) -> None:
    corpus = load_corpus()
    calls: list[str] = []
    verify_calls: list[str] = []
    dependencies = dependencies_for(case, calls, verify_calls)
    workspace = tmp_path / "workspace"
    report = execute_provider_add(
        {
            "input": json.dumps(corpus["change"], ensure_ascii=False),
            "workspace": str(workspace),
            **({"dryRun": True} if case.get("dryRun") else {}),
        },
        dependencies=dependencies,
    )
    expected = case["expected"]
    assert report["disposition"] == expected["disposition"]
    assert report["installed"] is expected["installed"]
    assert [stage["stage"] for stage in report["stages"]] == expected["stages"]
    assert calls == expected["lifecycleCalls"]
    assert verify_calls == expected["verifyCalls"]
    if "dryRun" in expected:
        assert report["dryRun"] is expected["dryRun"]
    if case.get("held") is True:
        assert not workspace.exists()
    else:
        assert list(workspace.rglob("*.sql")) == []


def test_entry_dispatches_provider_add_positionals() -> None:
    from scenario_kernel.kernel.bootstrap.entry import _find_provider_add

    assert _find_provider_add(["--config", "kernel-host.json", "provider", "add", "--help"]) == 2
    assert _find_provider_add(["--input", "provider", "add"]) == -1
    assert _find_provider_add(["provider", "list"]) == -1


def test_entry_dispatches_the_bootstrap_installer_modes(monkeypatch: pytest.MonkeyPatch) -> None:
    import io

    from scenario_kernel.kernel.bootstrap import entry
    import scenario_kernel.kernel.install.kernel_install as installer

    called: dict[str, Any] = {}

    def fake_main(argv: list[str]) -> int:
        called["argv"] = list(argv)
        return 0

    monkeypatch.setattr(installer, "main", fake_main)
    assert entry.run_kernel_entry(["install", "--rid", "win-x64"], stdout=io.StringIO(), stderr=io.StringIO()) == 0
    assert called["argv"] == ["install", "--rid", "win-x64"]


def test_cli_reports_usage_and_provider_refusals() -> None:
    import io

    out, err = io.StringIO(), io.StringIO()
    assert run_cli(["--help"], stdout=out, stderr=err) == 0
    assert "provider add" in out.getvalue()
    err = io.StringIO()
    assert run_cli([], stdout=io.StringIO(), stderr=err, stdin=io.StringIO("")) == 2
    assert "PROVIDER_SPEC_REQUIRED" in err.getvalue()
