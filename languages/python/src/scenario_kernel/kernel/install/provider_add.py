"""``provider add`` for the Python resolver home.

The Python twin of ``languages/csharp/src/ScenarioKernel/Install/ProviderAddCommand.cs``
and ``languages/typescript/src/kernel/install/provider-add.mjs``. One command
adds a provider end to end: author the declared change through the installed
declared read (``provider set``), prepare a declared change request, run the
lifecycle (prepare, dry run, from-transaction preflight, install) and verify
the installed route with a live invocation. Every stage is reported; a HELD
authoring result stops before anything is written or installed.

The command is resolver (0) like the other install commands: it drives declared
authority and the declared lifecycle and holds no provider meaning of its own.
The change itself is data - a ``provider-binding-change.v1`` document - and no
provider-specific code path exists here.
"""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import uuid
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TextIO

CHANGE_CONTRACT = "provider-binding-change.v1"

HELP = """SideFX provider add (resolver 0)
Add a provider binding end to end through the declared lifecycle.

  <entry> provider add --input <spec.json|@file|-> [options]

Stages (each reported):
  author      the declared provider set read validates the change document
              against the outcome contract and the observed sample and mints
              the endpoint authority content address; a HELD result installs
              nothing.
  prepare     resolve the declared installer and contracts, pin its authority
              digest, and bind the change document as a JSON parameter.
  dry-run     the declared change runs uncommitted (ROLLBACK); the result sets
              prove the appended route, the contract and the slots.
  preflight   the target capability is invoked from the uncommitted change.
  install     the same declared change commits after restoring its guards.
  verify      the installed capability is invoked live and its provider
              testimony reported.

Options:
  --input FILE        the change document; @file, - for stdin, or inline JSON
  --estate DIR        estate root (default: current directory)
  --sda-root DIR      SDA checkout holding the lifecycle runners (default: SDA_ROOT)
  --workspace DIR     change/request output (default: %TEMP%/sfx/provider-add)
  --config FILE       runtime configuration shared by every lifecycle stage
  --dry-run           stop after the lifecycle preflight; install nothing
  --timeout MS        per lifecycle command bound (default 600000)
  --json              machine-readable stage report
  --help, -h          Show this help
"""


def _optional_text(options: Mapping[str, Any], key: str) -> str | None:
    value = options.get(key)
    return value if isinstance(value, str) and value else None


def read_input(options: Mapping[str, Any], stdin: TextIO | None = None) -> str:
    value = _optional_text(options, "input")
    if value is None:
        raise ProviderAddError("PROVIDER_SPEC_REQUIRED", "--input is required (a provider-binding-change.v1 document).", 2)
    try:
        if value.startswith("@"):
            return Path(value[1:]).read_text(encoding="utf-8").lstrip("\ufeff")
        if value == "-":
            source = stdin if stdin is not None else sys.stdin
            return source.read().lstrip("\ufeff")
        return value.lstrip("\ufeff")
    except OSError as error:
        raise ProviderAddError("PROVIDER_SPEC_UNREADABLE", str(error), 2) from error


class ProviderAddError(RuntimeError):
    def __init__(self, code: str, message: str, exit_code: int = 4, details: object = None) -> None:
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code
        self.details = details


def provider_payload(change: Mapping[str, Any]) -> dict[str, Any]:
    if change.get("contractId") == "declared-change.v1":
        if (
            any(key not in ("contractId", "changeKind", "payload") for key in change)
            or change.get("changeKind") != "provider-binding"
            or not isinstance(change.get("payload"), Mapping)
        ):
            raise ProviderAddError("PROVIDER_CHANGE_KIND_REJECTED", "provider add requires the provider-binding change kind.", 2)
        change = change["payload"]  # type: ignore[assignment]
    if change.get("contractId") != CHANGE_CONTRACT:
        raise ProviderAddError("PROVIDER_CHANGE_KIND_REJECTED", "The provider payload contract is invalid.", 2)
    return json.loads(json.dumps(change))


def create_change_request(change: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "requestType": "declared-change-request.v2",
        "change": {
            "contractId": "declared-change.v1",
            "changeKind": "provider-binding",
            "payload": provider_payload(change),
        },
    }


def _at(value: object, path: str) -> object:
    node = value
    for key in path.split("."):
        if not isinstance(node, Mapping) or key not in node:
            return None
        node = node[key]
    return node


def outcome_matches(outcome: object, expected: object) -> bool:
    if not isinstance(outcome, Mapping) or not isinstance(expected, Mapping) or not expected:
        return False
    return all(_at(outcome, key) == value for key, value in expected.items())


def _slug(value: str) -> str:
    return "".join(character.lower() if character.isalnum() else "-" for character in value).strip("-")


@dataclass
class NodeRun:
    exit_code: int
    standard_output: str
    standard_error: str


@dataclass
class ProviderAddDependencies:
    author: Callable[[Mapping[str, Any], str, object], dict[str, Any]]
    verify: Callable[[str, Mapping[str, Any], object], dict[str, Any]]
    run: Callable[[str, Path, object | None], dict[str, Any]]


def _default_dependencies(stdout: TextIO, stderr: TextIO) -> ProviderAddDependencies:
    from ..bootstrap.entry import execute_kernel_command, read_kernel_boot_configuration
    from ..bootstrap.run_declared_change import run_declared_change

    def author(spec: Mapping[str, Any], provider_id: str, configuration: object) -> dict[str, Any]:
        envelope = {
            "deliveryType": "sfx-command-delivery.v1",
            "operation": "providerSet",
            "request": {"object": "provider", "verb": "set", "subject": provider_id, "input": spec},
        }
        return execute_kernel_command(envelope, boot_configuration=configuration)  # type: ignore[arg-type]

    def verify(capability_id: str, input_value: Mapping[str, Any], configuration: object) -> dict[str, Any]:
        envelope = {
            "deliveryType": "sfx-command-delivery.v1",
            "operation": "invoke",
            "request": {"object": "capability", "verb": "invoke", "subject": capability_id, "input": input_value},
        }
        result = execute_kernel_command(envelope, boot_configuration=configuration)  # type: ignore[arg-type]
        container = ((result.get("outcome") or {}).get("result") or {})
        canonical = container.get("outcome", container)
        return {
            "stage": "verify",
            "disposition": canonical.get("disposition", container.get("disposition", "UNRESOLVED")),
            "outcomeVariant": container.get("outcomeVariant"),
            "outcome": canonical,
        }

    def run(mode: str, request_file: Path, configuration: object | None) -> dict[str, Any]:
        return run_declared_change(request_file=request_file, mode=mode, boot_configuration=configuration)  # type: ignore[arg-type]

    return ProviderAddDependencies(author=author, verify=verify, run=run)


def execute_provider_add(
    options: Mapping[str, Any],
    *,
    stderr: TextIO | None = None,
    stdout: TextIO | None = None,
    stdin: TextIO | None = None,
    dependencies: ProviderAddDependencies | None = None,
) -> dict[str, Any]:
    error_stream = stderr if stderr is not None else sys.stderr
    del error_stream  # reserved for streaming variants of the command
    spec_text = read_input(options, stdin)
    try:
        document = json.loads(spec_text)
    except ValueError as error:
        raise ProviderAddError("PROVIDER_SPEC_INVALID", "The change document must be a JSON object.", 2) from error
    if not isinstance(document, Mapping):
        raise ProviderAddError("PROVIDER_SPEC_INVALID", "The change document must be a JSON object.", 2)
    spec = provider_payload(document)
    provider_id = spec.get("providerId")
    capability_id = spec.get("capabilityId")
    if not isinstance(provider_id, str) or not provider_id:
        raise ProviderAddError("PROVIDER_SPEC_INVALID", "The change document declares no providerId.", 2)
    if not isinstance(capability_id, str) or not capability_id:
        raise ProviderAddError("PROVIDER_SPEC_INVALID", "The change document declares no capabilityId.", 2)

    from ..bootstrap.runtime_configuration import read_kernel_boot_configuration, read_runtime_configuration

    boot_configuration = read_kernel_boot_configuration()
    if _optional_text(options, "config") is not None:
        boot_configuration = read_runtime_configuration(Path(str(options["config"])))
    deps = dependencies if dependencies is not None else _default_dependencies(sys.stdout, sys.stderr)

    stages: list[dict[str, Any]] = []
    report: dict[str, Any] = {
        "command": "provider add",
        "providerId": provider_id,
        "capabilityId": capability_id,
        "disposition": "PROVIDER_ADD_STARTED",
        "installed": False,
        "stages": stages,
    }

    # ------------------------------------------------------ stage 1: author
    authoring = deps.author(spec, provider_id, boot_configuration)
    author_result = ((authoring.get("outcome") or {}).get("result") or {}) if isinstance(authoring, Mapping) else {}
    author_outcome = author_result.get("outcome", author_result) if isinstance(author_result, Mapping) else {}
    disposition = author_outcome.get("disposition") if isinstance(author_outcome, Mapping) else None
    stages.append({
        "stage": "author",
        "disposition": disposition if isinstance(disposition, str) else "PROVIDER_CHANGE_HELD",
        "endpointAuthorityDigest": author_outcome.get("endpointAuthorityDigest") if isinstance(author_outcome, Mapping) else None,
        "findings": author_outcome.get("findings", []) if isinstance(author_outcome, Mapping) else [],
    })
    if disposition != "PROVIDER_CHANGE_AUTHORED":
        report["disposition"] = "PROVIDER_CHANGE_HELD"
        report["installed"] = False
        return report
    change = author_outcome.get("change", spec) if isinstance(author_outcome, Mapping) else spec
    if not isinstance(change, Mapping):
        change = spec
    preflight = spec.get("preflight") if isinstance(spec.get("preflight"), Mapping) else None
    if preflight is None or not isinstance(preflight.get("input"), Mapping):
        raise ProviderAddError("PROVIDER_PREFLIGHT_INPUT_REQUIRED", "preflight.input is required before installation.", 2)
    expected = preflight.get("expected")
    if not isinstance(expected, Mapping):
        route = change.get("route")
        resolved = route.get("resolvedDisposition") if isinstance(route, Mapping) else None
        if not isinstance(resolved, str) or not resolved:
            raise ProviderAddError("PROVIDER_EXPECTED_OUTCOME_REQUIRED", "Declare preflight.expected or route.resolvedDisposition.", 2)
        expected = {"disposition": resolved}
    change = json.loads(json.dumps(change))
    change["preflight"] = json.loads(json.dumps(preflight))
    preflight_input = preflight["input"]

    # ------------------------------------ stage 2: prepare the declared change
    workspace = Path(
        _optional_text(options, "workspace") or str(Path(tempfile.gettempdir()) / "sfx" / "provider-add")
    ).resolve()
    # Each invocation owns its request; concurrent adds cannot overwrite it.
    workspace = workspace / uuid.uuid4().hex
    workspace.mkdir(parents=True, exist_ok=True)
    change_file = workspace / f"provider-add-{_slug(provider_id)}.change.json"
    change_request = create_change_request(change)
    change_file.write_text(json.dumps(change_request, ensure_ascii=False) + "\n", encoding="utf-8")

    def run_stage(mode: str) -> dict[str, Any]:
        try:
            return deps.run(mode, change_file, boot_configuration if _optional_text(options, "config") else None)
        except Exception as error:  # noqa: BLE001 - the stage reports its failure
            return {"disposition": "FAILED", "error": str(error)}

    prepared = run_stage("prepare")
    prepare_stage: dict[str, Any] = {"stage": "prepare", "disposition": "FAILED", "changeFile": str(change_file)}
    stages.append(prepare_stage)
    if (
        prepared.get("disposition") != "PREPARED"
        or not prepared.get("authorityDigest")
        or not prepared.get("parametersDigest")
        or not prepared.get("modelId")
    ):
        prepare_stage["error"] = str(prepared.get("error", ""))
        report["disposition"] = "PROVIDER_ADD_FAILED"
        return report
    change_request["authorityDigest"] = prepared["authorityDigest"]
    change_request["parametersDigest"] = prepared["parametersDigest"]
    change_request["modelId"] = prepared["modelId"]
    change_file.write_text(json.dumps(change_request, ensure_ascii=False) + "\n", encoding="utf-8")
    prepare_stage["disposition"] = "PREPARED"
    prepare_stage["authorityDigest"] = prepared["authorityDigest"]
    prepare_stage["requestDigest"] = "sha256:" + hashlib.sha256(change_file.read_bytes()).hexdigest()

    # ------------------------------------------------------- stage 3: dry run
    dry_run = run_stage("dry-run")
    stages.append(_lifecycle_stage("dry-run", dry_run, expect_commit=False))
    if dry_run.get("disposition") != "ROLLED_BACK":
        report["disposition"] = "PROVIDER_ADD_FAILED"
        return report

    # ------------------------------- stage 4: from-transaction preflight
    preflight_run = run_stage("preflight")
    preflight_stage = _lifecycle_stage("preflight", preflight_run, expect_commit=False)
    preflight_result = preflight_run.get("outcome") if isinstance(preflight_run.get("outcome"), Mapping) else None
    preflight_outcome = None
    if isinstance(preflight_result, Mapping):
        nested = preflight_result.get("outcome")
        preflight_outcome = nested if isinstance(nested, Mapping) else preflight_result
    preflight_stage["outcome"] = preflight_outcome
    stages.append(preflight_stage)
    if preflight_run.get("disposition") != "ROLLED_BACK" or not outcome_matches(preflight_outcome, expected):
        preflight_stage["disposition"] = "FAILED"
        report["disposition"] = "PROVIDER_ADD_FAILED"
        return report

    if options.get("dryRun") is True:
        report["disposition"] = "PROVIDER_CHANGE_AUTHORED"
        report["installed"] = False
        report["dryRun"] = True
        return report

    # --------------------------------------------------------- stage 5: install
    install_run = run_stage("install")
    stages.append(_lifecycle_stage("install", install_run, expect_commit=True))
    if install_run.get("disposition") != "COMMITTED":
        report["disposition"] = "PROVIDER_ADD_FAILED"
        return report
    report["installed"] = True

    # --------------------------------------------------- stage 6: verify live
    verify_spec = spec.get("verify") if isinstance(spec.get("verify"), Mapping) else {}
    verify_capability = verify_spec.get("capabilityId", capability_id)
    verify_input = verify_spec.get("input", preflight_input)
    if not isinstance(verify_capability, str) or not verify_capability:
        verify_capability = capability_id
    if not isinstance(verify_input, Mapping):
        verify_input = preflight_input
    verified = deps.verify(verify_capability, verify_input, boot_configuration)
    stages.append(verified)
    expected_verify = verify_spec.get("expected") if isinstance(verify_spec.get("expected"), Mapping) else expected
    if not outcome_matches(verified.get("outcome"), expected_verify):
        verified["disposition"] = "FAILED"
        report["disposition"] = "PROVIDER_ADD_FAILED"
        return report
    report["disposition"] = "PROVIDER_ADD_INSTALLED"
    return report


def _lifecycle_stage(stage: str, run: Mapping[str, Any], *, expect_commit: bool) -> dict[str, Any]:
    expected = "COMMITTED" if expect_commit else "ROLLED_BACK"
    value: dict[str, Any] = {
        "stage": stage,
        "disposition": expected if run.get("disposition") == expected else "FAILED",
        "exitCode": 0 if run.get("disposition") is not None else 1,
    }
    if value["disposition"] == "FAILED":
        value["error"] = str(run.get("error", ""))[:400]
    return value


def parse_arguments(argv: Sequence[str]) -> dict[str, Any]:
    values: dict[str, Any] = {}
    index = 0
    while index < len(argv):
        token = argv[index]
        if token in ("--help", "-h"):
            values["help"] = True
            index += 1
            continue
        if token == "--dry-run":
            values["dryRun"] = True
            index += 1
            continue
        if token == "--json":
            values["json"] = True
            index += 1
            continue
        if not token.startswith("--"):
            raise ProviderAddError("USAGE_ERROR", f"Unknown operand {token}. Run --help.", 2)
        option, separator, inline = token.partition("=")
        if separator:
            value = inline
        else:
            if index + 1 >= len(argv):
                raise ProviderAddError("USAGE_ERROR", f"Option {option} requires a value.", 2)
            value = argv[index + 1]
            index += 1
        if option == "--input":
            values["input"] = value
        elif option == "--estate":
            values["estate"] = value
        elif option == "--sda-root":
            values["sdaRoot"] = value
        elif option == "--workspace":
            values["workspace"] = value
        elif option == "--config":
            values["config"] = value
        elif option == "--timeout":
            if not value.isdigit() or int(value) < 1:
                raise ProviderAddError("USAGE_ERROR", "--timeout needs a positive integer.", 2)
            values["timeout"] = int(value)
        else:
            raise ProviderAddError("USAGE_ERROR", f"Unknown option {option}. Run --help.", 2)
        index += 1
    return values


def run_cli(
    argv: Sequence[str],
    *,
    stdout: TextIO | None = None,
    stderr: TextIO | None = None,
    stdin: TextIO | None = None,
) -> int:
    out = stdout if stdout is not None else sys.stdout
    err = stderr if stderr is not None else sys.stderr
    try:
        options = parse_arguments(argv)
        if options.get("help"):
            out.write(HELP)
            return 0
        report = execute_provider_add(options, stdout=out, stderr=err, stdin=stdin)
        out.write(json.dumps(report, indent=2, ensure_ascii=False) + "\n")
        return 4 if report.get("disposition") == "PROVIDER_ADD_FAILED" else 0
    except ProviderAddError as error:
        record: dict[str, Any] = {"code": error.code, "message": str(error)}
        if error.details is not None:
            record["details"] = error.details
        err.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
        return error.exit_code
    except BaseException as error:  # noqa: BLE001 - the command owns its disposition
        err.write(json.dumps({"code": "SIDEFX_FAILURE", "message": str(error)}, ensure_ascii=False, separators=(",", ":")) + "\n")
        return 4


__all__ = [
    "CHANGE_CONTRACT",
    "HELP",
    "ProviderAddDependencies",
    "ProviderAddError",
    "create_change_request",
    "execute_provider_add",
    "outcome_matches",
    "parse_arguments",
    "provider_payload",
    "read_input",
    "run_cli",
]
