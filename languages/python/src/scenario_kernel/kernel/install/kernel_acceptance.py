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

import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ACCEPTANCE_RECEIPT_TYPE = "sfx-kernel-acceptance.v1"
ACCEPTANCE_RECEIPT_NAME = "kernel-acceptance-receipt.json"
SUITE_TYPE = "sfx-kernel-acceptance-suite.v1"
SUITE_FILE_NAME = "kernel-acceptance-suite.json"
DEFAULT_ACCEPTANCE_TIMEOUT_MS = 600_000

# The declared command operation the estate installs to serve the suite. The
# names are the protocol seam, not a capability identity: the operation row
# resolves the declared read.
SUITE_READ_OPERATION = "kernelAcceptanceSuite"
SUITE_READ_OBJECT = "kernel"
SUITE_READ_VERB = "acceptance-suite"

CONDITION_VOCABULARY = ("equals", "present", "number-greater-than", "empty", "one-of")


def acceptance_environment(environment: dict[str, str] | None, credential_names: list[str]) -> tuple[dict[str, str], list[str]]:
    """The child environment with every declared credential name removed. The
    scrub is case-insensitive so the same names are absent on every host."""

    source = dict(environment if environment is not None else os.environ)
    forbidden = {name.upper() for name in credential_names}
    scrubbed = {key: value for key, value in source.items() if key.upper() not in forbidden}
    present = sorted(key for key in source if key.upper() in forbidden)
    return scrubbed, present


def validate_suite(suite: Any) -> dict[str, Any]:
    from scenario_kernel.kernel.install.kernel_install import KernelInstallError

    if not isinstance(suite, dict) or suite.get("suiteType") != SUITE_TYPE:
        raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                                 f"The acceptance suite must be a declared {SUITE_TYPE}.", 4)
    if not isinstance(suite.get("suiteId"), str) or not suite["suiteId"]:
        raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED", "The acceptance suite declares no suiteId.", 4)
    invocations = suite.get("invocations")
    if not isinstance(invocations, list) or not invocations:
        raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                                 "The acceptance suite declares no invocations.", 4)
    for invocation in invocations:
        if not isinstance(invocation, dict):
            raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED", "Every invocation must be an object.", 4)
        missing = [field for field in ("id", "command", "operation", "request", "observed", "expect")
                   if invocation.get(field) is None]
        if missing:
            raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                                     f"Invocation {invocation.get('id', '(unnamed)')} declares no {missing[0]}.", 4)
        if not isinstance(invocation["observed"], list) or not invocation["observed"]:
            raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                                     f"Invocation {invocation['id']} must declare observed paths.", 4)
        if not isinstance(invocation["expect"], list) or not invocation["expect"]:
            raise KernelInstallError("KERNEL_ACCEPTANCE_SUITE_REJECTED",
                                     f"Invocation {invocation['id']} must declare expectations.", 4)
    return suite


def walk(root: Any, path: str | None) -> Any:
    if root is None or not path:
        return root
    current = root
    for segment in path.split("."):
        if not isinstance(current, dict) or segment not in current:
            return None
        current = current[segment]
    return current


def project_observed(outcome: Any, observed: Any) -> dict[str, Any]:
    from scenario_kernel.kernel.install.kernel_install import stable_json

    projected: dict[str, Any] = {}
    for projection in observed if isinstance(observed, list) else []:
        if not isinstance(projection, dict):
            continue
        name = projection.get("name")
        if not isinstance(name, str) or not name:
            continue
        value = walk(outcome, projection.get("path"))
        # Round-trip through the stable serialization so a projected value is
        # JSON data (tuples, sets and other interpreter types are not admitted).
        projected[name] = json.loads(stable_json(value))
    return projected


def _json_equal(left: Any, right: Any) -> bool:
    from scenario_kernel.kernel.install.kernel_install import stable_json

    return stable_json(left) == stable_json(right)


def _present(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, str):
        return len(value) > 0
    return True


def _empty(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, (str, list, dict)):
        return len(value) == 0
    return False


def evaluate_condition(observed: dict[str, Any], condition: Any) -> str | None:
    if not isinstance(condition, dict):
        return "malformed declared condition"
    kind = condition.get("condition")
    path = condition.get("path")
    if not isinstance(kind, str) or not isinstance(path, str) or not path:
        return "malformed declared condition"
    value = observed.get(path)
    if kind == "equals":
        return None if _json_equal(value, condition.get("value")) else f"equals {path} observed {json.dumps(value)}"
    if kind == "present":
        return None if _present(value) else f"present {path} absent"
    if kind == "number-greater-than":
        threshold = condition.get("value")
        numeric = isinstance(value, (int, float)) and not isinstance(value, bool)
        bound = isinstance(threshold, (int, float)) and not isinstance(threshold, bool)
        return None if numeric and bound and value > threshold else \
            f"number-greater-than {path} observed {json.dumps(value)} is not greater than {json.dumps(threshold)}"
    if kind == "empty":
        return None if _empty(value) else f"empty {path} is not empty"
    if kind == "one-of":
        values = condition.get("values")
        if not isinstance(values, list) or not values:
            return f"one-of {path} declares no values"
        return None if any(_json_equal(value, candidate) for candidate in values) else \
            f"one-of {path} observed {json.dumps(value)} is not one of the declared values"
    return f"unknown declared condition {kind}"


def evaluate_expectations(observed: dict[str, Any], expect: Any) -> tuple[str | None, str | None]:
    rejections: list[str] = []
    for alternative in expect if isinstance(expect, list) else []:
        if not isinstance(alternative, dict):
            continue
        label = alternative.get("label") if isinstance(alternative.get("label"), str) else "declared"
        unmet = [reason for reason in (
            evaluate_condition(observed, condition)
            for condition in (alternative.get("conditions") if isinstance(alternative.get("conditions"), list) else []))
            if reason is not None]
        if not unmet:
            return label, None
        rejections.append(f"{label}: {'; '.join(unmet)}")
    return None, "no declared expectation matched (" + " | ".join(rejections) + ")"


def evaluate_delivery(invocation: dict[str, Any], exit_code: int, standard_output: str) -> dict[str, Any]:
    delivery: Any = None
    try:
        delivery = json.loads(standard_output.lstrip("\ufeff"))
    except ValueError:
        delivery = None
    if not isinstance(delivery, dict):
        delivery = None
    disposition = delivery.get("disposition") if delivery else None
    error_code = (delivery.get("errorCode") if delivery else None) or (None if exit_code == 0 else f"EXIT_{exit_code}")
    outcome = delivery.get("outcome") if delivery else None
    observed = project_observed(outcome, invocation.get("observed"))
    expected = invocation.get("expect") if isinstance(invocation.get("expect"), list) else []
    if exit_code != 0 or disposition != "terminated" or not isinstance(outcome, dict):
        return {
            "disposition": disposition, "errorCode": error_code, "observed": observed, "expected": expected,
            "matched": False, "matchedExpectation": None,
            "failure": (
                f"delivery did not terminate (exit {exit_code}, disposition {disposition or 'none'}, "
                f"{error_code or 'no error code'})"
            ),
        }
    matched_label, failure = evaluate_expectations(observed, expected)
    return {
        "disposition": disposition, "errorCode": error_code, "observed": observed, "expected": expected,
        "matched": failure is None, "matchedExpectation": matched_label, "failure": failure,
    }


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
    from scenario_kernel.kernel.install.kernel_install import CARRIER_CONTRACT, KernelInstallError

    document = options.get("suiteDocument")
    if document is not None:
        return validate_suite(document)
    requested = options.get("suite")
    if requested:
        return validate_suite(json.loads(Path(requested).resolve().read_text(encoding="utf-8-sig")))
    local = install_root / SUITE_FILE_NAME
    if local.exists():
        return validate_suite(json.loads(local.read_text(encoding="utf-8-sig")))
    envelope = {
        "deliveryType": CARRIER_CONTRACT,
        "operation": SUITE_READ_OPERATION,
        "request": {"object": SUITE_READ_OBJECT, "verb": SUITE_READ_VERB},
    }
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
        envelope = {
            "deliveryType": contract.CARRIER_CONTRACT,
            "operation": invocation["operation"],
            "request": invocation["request"],
        }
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
