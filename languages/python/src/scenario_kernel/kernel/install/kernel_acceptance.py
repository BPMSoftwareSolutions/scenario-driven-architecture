"""The declared kernel acceptance evaluator for the Python resolver home.

The suite is declared data (``sfx-kernel-acceptance-suite.v1``): each
invocation declares its request envelope, the observed paths projected from the
delivery outcome, and the conditions evaluated with the declared vocabulary
(equals, present, number-greater-than, empty, one-of). The evaluator interprets
no invocation identity and holds no path, digest, capability id or objective
string: adding an invocation is a document change in the estate.

The suite is read from an explicit document (tests and re-recording), the
install root's suite file, or the installed kernel's declared acceptance-suite
read. The child processes run with every credential name the admitted install
manifest's ``vaultRealization`` declares absent, the manifest-stamped
``sfx-kernel-acceptance.v1`` receipt is written next to the manifest, and any
mismatch fails closed with exit 4. The identical contract is carried natively
by the Node and C# resolver homes.
"""

from __future__ import annotations

from typing import NamedTuple

import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from functools import cache
from scenario_kernel.adapters.semantic_transformation_program import load_transformation_program

_SEJ_ROOT = Path(__file__).resolve().parents[6] / "kernel/semantic-authority/consumer"
_SEJ_BUNDLE = json.loads((_SEJ_ROOT / "kernel-acceptance.sej.bundle.v1.json").read_bytes())
ACCEPTANCE_SEJ_AUTHORITY_DIGEST = _SEJ_BUNDLE["authorityDigest"]


@cache
def _program(name):
    bundle = json.loads((_SEJ_ROOT / (name + ".sej.bundle.v1.json")).read_bytes())
    return load_transformation_program(
        (_SEJ_ROOT / bundle["authorityRef"]).read_bytes(),
        (_SEJ_ROOT / bundle["profileRef"]).read_bytes(), bundle)


def _decision(program, entry, value):
    from scenario_kernel.kernel.install.kernel_install import KernelInstallError
    try:
        return program.execute(entry, value)
    except Exception as error:
        raise KernelInstallError(getattr(error, "code", "SEJ_EXECUTION_REJECTED"), str(error), 4) from error


def _acceptance_decision(entry, value):
    return _decision(_program("kernel-acceptance"), entry, value)


def construct_invocation_envelope(invocation):
    return _decision(_program("command-envelope"), "construct-invocation-envelope", invocation)


def construct_suite_read_envelope():
    return _decision(_program("command-envelope"), "construct-suite-read-envelope", {})


ACCEPTANCE_RECEIPT_TYPE = "sfx-kernel-acceptance.v1"
ACCEPTANCE_RECEIPT_NAME = "kernel-acceptance-receipt.json"
SUITE_TYPE = "sfx-kernel-acceptance-suite.v1"
SUITE_FILE_NAME = "kernel-acceptance-suite.json"
DEFAULT_ACCEPTANCE_TIMEOUT_MS = 600_000

CONDITION_VOCABULARY = tuple(_program("kernel-acceptance").execute("condition-vocabulary", None))


class ScrubbedEnvironment(NamedTuple):
    """The scrubbed child environment and the declared names it held, sorted:
    the members every kernel's scrub answers (the receipt's presentBeforeScrub)."""

    environment: dict[str, str]
    presentBeforeScrub: list[str]  # noqa: N815 - the receipt's member name


def acceptance_environment(environment: dict[str, str] | None, credential_names: list[str]) -> ScrubbedEnvironment:
    """The child environment with every declared credential name removed. The
    scrub is case-insensitive so the same names are absent on every host."""

    source = dict(environment if environment is not None else os.environ)
    forbidden = {name.upper() for name in credential_names}
    scrubbed = {key: value for key, value in source.items() if key.upper() not in forbidden}
    present = sorted(key for key in source if key.upper() in forbidden)
    return ScrubbedEnvironment(scrubbed, present)


# These are value/ABI adapters; the decisions live in shared SEJ.
def validate_suite(suite: Any) -> dict[str, Any]:
    return _acceptance_decision("validate-suite", suite)


def walk(root: Any, projection_path: Any) -> Any:
    return _acceptance_decision("walk", {"root": root, "path": projection_path})


def project_observed(outcome: Any, observed: Any) -> dict[str, Any]:
    return _acceptance_decision("project-observed", {"outcome": outcome, "observed": observed})


def evaluate_condition(observed: dict[str, Any], condition: Any) -> str | None:
    return _acceptance_decision("evaluate-condition", {"observed": observed, "condition": condition})


def evaluate_expectations(observed: dict[str, Any], expect: Any) -> tuple[str | None, str | None]:
    result = _acceptance_decision("evaluate-expectations", {"observed": observed, "expect": expect})
    return result["matchedExpectation"], result["failure"]


def evaluate_delivery(invocation: dict[str, Any], exit_code: int, standard_output: str) -> dict[str, Any]:
    return _acceptance_decision("evaluate-delivery", {
        "invocation": invocation, "exitCode": exit_code, "standardOutput": standard_output})


def _run_delivery(command: str, arguments: list[str], working_directory: Path, envelope: dict[str, Any],
                  environment: dict[str, str], timeout_ms: int) -> tuple[int, str]:
    from scenario_kernel.kernel.install.kernel_install import KernelInstallError

    try:
        completed = subprocess.run(
            [command, *arguments],
            cwd=str(working_directory),
            env=environment,
            input=json.dumps(envelope, separators=(",", ":")),
            capture_output=True,
            text=True,
            encoding="utf-8",
            timeout=timeout_ms / 1000.0,
            check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise KernelInstallError(
            "ACCEPTANCE_TIMEOUT", f"The acceptance delivery exceeded {timeout_ms}ms.", 4,
            {"command": command, "timeoutMs": timeout_ms}) from error
    return completed.returncode, completed.stdout


def resolve_suite(options: dict[str, Any], install_root: Path, command: str, arguments: list[str],
                  environment: dict[str, str], timeout_ms: int) -> dict[str, Any]:
    from scenario_kernel.kernel.install.kernel_install import KernelInstallError

    document = options.get("suiteDocument")
    if document is not None:
        return validate_suite(document)
    requested = options.get("suite")
    if requested:
        return validate_suite(json.loads(Path(requested).resolve().read_text(encoding="utf-8-sig")))
    local = install_root / SUITE_FILE_NAME
    if local.exists():
        return validate_suite(json.loads(local.read_text(encoding="utf-8-sig")))
    envelope = construct_suite_read_envelope()
    exit_code, stdout = _run_delivery(command, arguments, install_root, envelope, environment, timeout_ms)
    try:
        delivery = json.loads(stdout.lstrip("\ufeff"))
    except ValueError:
        delivery = None
    outcome = delivery.get("outcome") if isinstance(delivery, dict) else None
    result = outcome.get("result") if isinstance(outcome, dict) else None
    suite = None
    if isinstance(result, dict):
        suite = result.get("outcome") if isinstance(result.get("outcome"), dict) else result
    if not isinstance(suite, dict) or exit_code != 0 or not isinstance(delivery, dict) \
            or delivery.get("disposition") != "terminated":
        raise KernelInstallError(
            "KERNEL_ACCEPTANCE_SUITE_NOT_RESOLVED",
            "The installed kernel did not serve the declared acceptance suite; install the estate suite and retry.",
            4,
            {"exitCode": exit_code, "errorCode": delivery.get("errorCode") if isinstance(delivery, dict) else None},
        )
    return validate_suite(suite)


def accept_kernel(options: dict[str, Any]) -> dict[str, Any]:
    """Run the declared acceptance suite against the admitted entry's delivery
    command with every manifest-declared credential name absent, write the
    manifest-stamped receipt, and fail closed on any mismatch."""

    from scenario_kernel.kernel.install import kernel_install as contract

    timeout_ms = options.get("timeout") or DEFAULT_ACCEPTANCE_TIMEOUT_MS
    if not isinstance(timeout_ms, int) or timeout_ms < 1:
        raise contract.KernelInstallError("USAGE_ERROR", "--timeout needs a positive integer.", 2)
    install_root, requested_manifest = contract.resolve_install_root(options)
    verified = contract.verify_install(install_root, requested_manifest)
    manifest = verified["manifest"]
    command, arguments, entry_path = contract.delivery_command(manifest, install_root)
    if not entry_path.exists():
        raise contract.KernelInstallError("KERNEL_ENTRY_NOT_FOUND", f"No {entry_path}.")

    # The credential names the child processes must not see are declared by the
    # install manifest's vault realization; the boot credential and every
    # provider credential resolve through the declared vault.
    vault_realization = manifest.get("vaultRealization") or {}
    credential_names = [name for name in (vault_realization.get("credentialReferences") or [])
                        if isinstance(name, str) and name]
    if not credential_names:
        raise contract.KernelInstallError(
            "KERNEL_ACCEPTANCE_CREDENTIALS_NOT_DECLARED",
            "The install manifest's vaultRealization declares no credentialReferences; "
            "acceptance cannot prove credential non-disclosure.",
            4,
        )
    child_environment, present_before_scrub = acceptance_environment(None, credential_names)

    suite = resolve_suite(options, install_root, command, arguments, child_environment, timeout_ms)
    suite_digest = "sha256:" + contract.sha256_hex(contract.stable_json(suite).encode("utf-8"))

    invocations: list[dict[str, Any]] = []
    failures: list[str] = []
    for invocation in suite["invocations"]:
        envelope = construct_invocation_envelope(invocation)
        started = datetime.now(timezone.utc)
        exit_code, stdout = _run_delivery(command, arguments, install_root, envelope, child_environment, timeout_ms)
        evaluation = evaluate_delivery(invocation, exit_code, stdout)
        record: dict[str, Any] = {
            "id": invocation["id"],
            "command": invocation.get("command", invocation["id"]),
            "exitCode": exit_code,
            "durationMilliseconds": (datetime.now(timezone.utc) - started).total_seconds() * 1000.0,
            "disposition": evaluation["disposition"],
            "errorCode": evaluation["errorCode"],
            "observed": evaluation["observed"],
            "expected": evaluation["expected"],
            "matched": evaluation["matched"],
        }
        if evaluation["matchedExpectation"] is not None:
            record["matchedExpectation"] = evaluation["matchedExpectation"]
        if evaluation["failure"] is not None:
            record["failure"] = evaluation["failure"]
            failures.append(f"{invocation['id']}: {evaluation['failure']}")
        invocations.append(record)

    receipt = {
        "receiptType": ACCEPTANCE_RECEIPT_TYPE,
        "status": "ACCEPTED" if not failures else "REJECTED",
        "kernelLanguage": manifest.get("kernelLanguage"),
        "rid": manifest.get("rid"),
        "installRoot": str(install_root),
        "manifestPath": verified["manifestPath"],
        "manifestDigest": verified["manifestDigest"],
        "artifactDigest": verified["artifactDigest"],
        "sdaRevision": manifest.get("sdaRevision"),
        "sourceState": manifest.get("sourceState", "clean"),
        "vaultRealization": manifest.get("vaultRealization"),
        "parity": manifest.get("parity"),
        "suite": {"suiteId": suite["suiteId"], "suiteDigest": suite_digest},
        "credentialEnvironment": {
            "scrubbed": credential_names,
            "presentBeforeScrub": present_before_scrub,
            "vaultOnly": True,
            "meaning": (
                "the acceptance child processes ran with every credential environment name declared by the install "
                "manifest's vaultRealization absent; the boot credential and provider credentials resolve only "
                "through the declared vault"
            ),
        },
        "invocations": invocations,
        "acceptedAt": datetime.now(timezone.utc).isoformat(),
    }
    receipt_path = install_root / ACCEPTANCE_RECEIPT_NAME
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    if failures:
        raise contract.KernelInstallError(
            "ACCEPTANCE_REJECTED",
            f"The installed {manifest.get('kernelLanguage')} kernel failed acceptance: {'; '.join(failures)}",
            4,
            {"receipt": str(receipt_path), "failures": failures},
        )
    return {
        "status": "ACCEPTED",
        "installRoot": str(install_root),
        "manifestPath": verified["manifestPath"],
        "receiptPath": str(receipt_path),
        "manifest": manifest,
        "receipt": receipt,
    }
