"""SideFX kernel bootstrap installer -- resolver (0) for the Python kernel.

The bootstrap installer is one of the irreducible three (frontdoor/loader,
database runner, bootstrap installer): it cannot be declared, so it lives in
the kernel and every minimum language carries its own native body of the same
contract. This Python body publishes the Python kernel tree, admits it by
digest into a versioned install root, writes the install manifest and receipt,
and switches or verifies an estate's process deliveries against it.

Contract (identical in languages/typescript/src/kernel/install and
languages/csharp/src/ScenarioKernel/Install):

    kernel_install.py install   [--rid <rid>] [--output-dir <dir>] [--allow-dirty]
    kernel_install.py verify    --install-root <dir>
    kernel_install.py switch    --estate <dir> (--manifest FILE | --install-root DIR)
    kernel_install.py provision [--install-root DIR] [--reference-name NAME] [--replace]
                                [--store-locator LOCATOR] [--maximum-secret-bytes N]
                                (the secret is read from stdin; never from the environment)
    kernel_install.py accept    [--install-root DIR] [--manifest FILE] [--timeout MS]

schema: sfx-kernel-install-manifest.v1, sfx-kernel-acceptance.v1
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.metadata
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

INSTALL_HOME = Path(__file__).resolve().parent
DEFAULT_SOURCE_ROOT = INSTALL_HOME.parents[5]

MANIFEST_TYPE = "sfx-kernel-install-manifest.v1"
CARRIER_CONTRACT = "sfx-command-delivery.v1"
KERNEL_SPECIFICATION = "scenario-kernel.v1"
OBSERVATION_PREFIX = "SFX_OBSERVATION"
RECEIPT_TYPE = "sfx-kernel-install-receipt.v1"
INSTALL_ROOT_TOKEN = "{installRoot}"

RIDS: dict[str, dict[str, str]] = {
    "win-x64": {"hostOs": "windows", "hostArch": "x64", "entryPoint": "KernelEntry.exe"},
    "osx-x64": {"hostOs": "macos", "hostArch": "x64", "entryPoint": "KernelEntry"},
    "osx-arm64": {"hostOs": "macos", "hostArch": "arm64", "entryPoint": "KernelEntry"},
    "linux-x64": {"hostOs": "linux", "hostArch": "x64", "entryPoint": "KernelEntry"},
    "linux-arm64": {"hostOs": "linux", "hostArch": "arm64", "entryPoint": "KernelEntry"},
}

VAULT_REALIZATIONS: dict[str, dict[str, str]] = {
    "windows": {
        "providerProfileId": "windows-credential-store-provider",
        "keystore": "DPAPI/CNG",
        "storeLocator": "%LOCALAPPDATA%\\sfx\\vault",
        "module": "languages/typescript/runtimes/node/windows-credential-store-provider.mjs",
    },
    "macos": {
        "providerProfileId": "macos-keychain-credential-store-provider",
        "keystore": "Keychain",
        "storeLocator": "~/Library/Application Support/sfx/vault",
        "module": "languages/typescript/runtimes/node/macos-keychain-credential-store-provider.mjs",
    },
    "linux": {
        "providerProfileId": "linux-secret-service-credential-store-provider",
        "keystore": "Secret Service/TPM",
        "storeLocator": "${XDG_DATA_HOME:-~/.local/share}/sfx/vault",
        "module": "languages/typescript/runtimes/node/linux-secret-service-credential-store-provider.mjs",
    },
}

RECORDED_PARITY = {
    "fixture": "say-hello-world",
    "observedPathDigest": "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba",
    "canonicalGraphDigest": "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931",
    "realizedGraphDigest": "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de",
}

BOOT_CONFIGURATION_NAME = "kernel-host.json"
METADATA_FILES = {
    "kernel-install-manifest.json", "kernel-manifest.json", "kernel-install-receipt.json",
    "kernel-acceptance-receipt.json",
}
PYTHON_KERNEL_INPUTS = (
    ("languages/python/src/scenario_kernel", "languages/python/src/scenario_kernel"),
    ("kernel/semantic-authority", "kernel/semantic-authority"),
)

# The declared runtime dependencies per languages/python/pyproject.toml. The
# installed entry cannot connect (pyodbc) or decrypt the vault (cryptography)
# without them, so the installer stages the installed distributions and their
# transitive closure into the install root.
PYTHON_RUNTIME_DEPENDENCIES = ("pyodbc", "cryptography")
PYTHON_SITE_PACKAGES = "languages/python/site-packages"
DEFAULT_CREDENTIAL_REFERENCE = "DB_CONNECTION_STRING"
DEFAULT_MAXIMUM_SECRET_BYTES = 8192

ACCEPTANCE_RECEIPT_TYPE = "sfx-kernel-acceptance.v1"
ACCEPTANCE_RECEIPT_NAME = "kernel-acceptance-receipt.json"
DEFAULT_ACCEPTANCE_TIMEOUT_MS = 600_000
OBJECTIVE_TEXT = "What is Broadcom's current market price?"
SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST = "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba"
SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST = "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931"
SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST = "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de"
EQUITY_OBSERVED_PATH_DIGEST = "sha256:c507678e9cd9600d502a2f86f3fbc9d0c102270be93a571926efc605c19879eb"
OBJECTIVE_OBSERVED_PATH_DIGEST = "sha256:26c85c04c7ed278950d5d108b8568232cb00a742ebb7f3db3c76a8fc0accfb73"

# The credential names the acceptance child processes must not see. The boot
# credential and every downstream provider credential resolve through the
# declared vault realization, never through the process environment.
CREDENTIAL_ENVIRONMENT_NAMES = (
    "DB_CONNECTION_STRING",
    "RAPID_API_KEY",
    "LOC_OPENAI_API_KEY",
    "LOC_GEMINI_API_KEY",
    "sidefx-connection-string",
)

ACCEPTANCE_INVOCATIONS: tuple[dict[str, Any], ...] = (
    {
        "id": "invoke-say-hello-world",
        "command": "capability invoke say-hello-world --input {}",
        "operation": "invoke",
        "request": {"object": "capability", "verb": "invoke", "subject": "say-hello-world", "input": {}},
    },
    {
        "id": "invoke-resolve-equity-market-price-evidence",
        "command": "capability invoke resolve-equity-market-price-evidence --display --input AVGO",
        "operation": "invoke",
        "request": {
            "object": "capability", "verb": "invoke",
            "subject": "resolve-equity-market-price-evidence", "display": True, "input": "AVGO",
        },
    },
    {
        "id": "observe-request-capability-from-objective",
        "command": (
            "capability observe request-capability-from-objective --input "
            f'"{OBJECTIVE_TEXT}" --json'
        ),
        "operation": "observe",
        "request": {
            "object": "capability", "verb": "observe", "subject": "request-capability-from-objective",
            "display": True, "input": OBJECTIVE_TEXT, "observationAltitudes": ["scenario"],
        },
    },
)

LAUNCHER = """import os
import runpy
import sys

# The installed tree is immutable: the kernel's process profile refuses writes
# after the credential boundary, and bytecode caches must not be written. The
# staged tree carries its own __pycache__ when present.
sys.dont_write_bytecode = True
root = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(root, "languages", "python", "src"))
sys.path.insert(0, os.path.join(root, "languages", "python", "site-packages"))
runpy.run_module("scenario_kernel.kernel.bootstrap.entry", run_name="__main__")
"""

HELP = """SideFX Python kernel install (resolver 0)
Publish the Python ScenarioKernel into a digest-named, immutable install root
with an admission manifest and a receipt, then switch or verify an estate's
process deliveries against it.

  kernel_install.py install [--rid <rid>] [--output-dir <dir>] [--allow-dirty]
  kernel_install.py verify  --install-root <dir>
  kernel_install.py switch  --estate <dir> (--manifest FILE | --install-root DIR)
  kernel_install.py provision [--install-root DIR] [options]   (secret on stdin)
  kernel_install.py accept  [--install-root DIR] [--manifest FILE] [--timeout MS]

Options:
  --reference-name NAME      provision: credential reference (default: DB_CONNECTION_STRING)
  --replace                  provision: explicitly overwrite an existing vault entry
  --store-locator LOCATOR    provision: declared vault locator (default: the host profile location)
  --maximum-secret-bytes N   provision: bound on the secret size (default: 8192)
  --timeout MS               accept: per-invocation bound (default: 600000)

provision stores the ground credential directly in the declared vault through
the host's credential-store realization (resolver 0). The secret is read from
standard input; the command never reads it from the environment and refuses to
overwrite an existing entry without --replace. A host whose realization is
unavailable fails closed with VAULT_SEALED.

accept runs the three recorded acceptance invocations against the admitted
entry's declared delivery command with every credential environment name
absent, compares the outcome digests, writes a manifest-stamped
sfx-kernel-acceptance.v1 receipt next to the install manifest, and exits
nonzero on any mismatch.
"""


class KernelInstallError(Exception):
    def __init__(self, code: str, message: str, exit_code: int = 4, details: object = None):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code
        self.details = details


def sha256_hex(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def stable_json(value: Any) -> str:
    if isinstance(value, list):
        return "[" + ",".join(stable_json(item) for item in value) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(
            f"{json.dumps(key)}:{stable_json(value[key])}" for key in sorted(value)
        ) + "}"
    return json.dumps(value)


def manifest_digest_of(manifest: dict[str, Any]) -> str:
    digestible = {key: value for key, value in manifest.items() if key not in ("manifestDigest", "publishedAt")}
    return "sha256:" + sha256_hex(stable_json(digestible).encode("utf-8"))


def list_files(root: Path) -> list[str]:
    return sorted(
        path.relative_to(root).as_posix()
        for path in root.rglob("*")
        if path.is_file()
    )


def artifact_digest_of(root: Path, excluded: set[str] | None = None) -> str:
    excluded_files = METADATA_FILES if excluded is None else excluded
    lines = []
    for relative in list_files(root):
        if relative in excluded_files:
            continue
        lines.append(f"{relative}\t{sha256_hex((root / relative).read_bytes())}")
    return "sha256:" + sha256_hex(("\n".join(lines) + "\n").encode("utf-8"))


def host_rid(system: str | None = None, machine: str | None = None) -> str:
    name = (system or platform.system()).lower()
    architecture = (machine or platform.machine()).lower()
    os_name = {"windows": "win", "darwin": "osx", "linux": "linux"}.get(name)
    arch = {"x86_64": "x64", "amd64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(architecture)
    rid = f"{os_name}-{arch}" if os_name and arch else None
    if rid not in RIDS:
        raise KernelInstallError("KERNEL_RID_UNSUPPORTED", f"Unsupported host {system}/{machine}.", 2)
    return rid


def default_install_root(environment: dict[str, str] | None = None, system: str | None = None) -> Path:
    environ = environment if environment is not None else os.environ
    name = (system or platform.system()).lower()
    if name == "windows":
        base = Path(environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        return base / "sfx" / "kernel"
    if name == "darwin":
        return Path.home() / "Library" / "Application Support" / "sfx" / "kernel"
    base = Path(environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / "sfx" / "kernel"


def _git(source_root: Path, args: list[str]) -> str | None:
    result = subprocess.run(
        ["git", "-C", str(source_root), *args],
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode != 0:
        return None
    return result.stdout.strip()


def _dirty(source_root: Path) -> str | None:
    scope = [
        "languages/python/src/scenario_kernel",
        "kernel/semantic-authority",
    ]
    return _git(source_root, ["status", "--porcelain", "--", *scope, ":(exclude)languages/python/src/scenario_kernel/kernel/install"])


def build_manifest(
    rid: str,
    revision: str,
    source_state: str,
    publish_command: str,
    artifact_digest: str,
    entry_point: str,
    entry_interpreter: str | None,
    entry_args: list[str],
    staged_dependencies: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    profile = RIDS[rid]
    manifest: dict[str, Any] = {
        "manifestType": MANIFEST_TYPE,
        "kernelLanguage": "python",
        "kernelSpecification": KERNEL_SPECIFICATION,
        "hostOs": profile["hostOs"],
        "hostArch": profile["hostArch"],
        "rid": rid,
        "entryPoint": entry_point,
        "entryInterpreter": entry_interpreter,
        "entryArgs": entry_args,
        "carrierContract": CARRIER_CONTRACT,
        "observationChannel": {"stream": "stderr", "prefix": OBSERVATION_PREFIX, "status": "OFFERED"},
        "sdaRevision": revision,
        "sourceState": source_state,
        "publishCommand": publish_command,
        "artifactDigest": artifact_digest,
        "manifestDigest": None,
        "vaultRealization": {
            **VAULT_REALIZATIONS[profile["hostOs"]],
            "status": "OBSERVED" if profile["hostOs"] == "windows" else "OWED",
        },
        "parity": dict(RECORDED_PARITY),
        "conformanceReceipt": "evidence/vault-20260916/kernel-install/live-invoke.python.receipt.json",
        "stagedDependencies": list(staged_dependencies or []),
        "publishedAt": datetime.now(timezone.utc).isoformat(),
    }
    manifest["manifestDigest"] = manifest_digest_of(manifest)
    return manifest


def build_compatibility_manifest(rid: str, revision: str, artifact_digest: str, manifest_digest: str, entry_point: str) -> dict[str, Any]:
    manifest = {
        "manifestType": "sfx-kernel-manifest.v1",
        "kernelVersion": revision,
        "rid": rid,
        "entryExecutable": entry_point,
        "outputDigest": artifact_digest,
        "manifestDigest": manifest_digest,
    }
    four = {
        "kernelVersion": revision,
        "rid": rid,
        "entryExecutable": entry_point,
        "outputDigest": artifact_digest,
    }
    manifest["compatibilityManifestDigest"] = "sha256:" + sha256_hex(stable_json(four).encode("utf-8"))
    return manifest


def _dependency_closure() -> list[importlib.metadata.Distribution]:
    """The installed distributions for the declared runtime dependencies and
    their transitive requirement closure. A declared dependency that is not
    installed fails the install closed before any tree is admitted."""

    resolved: dict[str, importlib.metadata.Distribution] = {}
    pending = list(PYTHON_RUNTIME_DEPENDENCIES)
    while pending:
        name = pending.pop()
        normalized = name.lower().replace("_", "-")
        if normalized in resolved:
            continue
        try:
            distribution = importlib.metadata.distribution(name)
        except importlib.metadata.PackageNotFoundError as error:
            raise KernelInstallError(
                "KERNEL_RUNTIME_DEPENDENCY_MISSING",
                f"The Python runtime dependency {name!r} is not installed in this environment.",
                4,
                {"missing": [name]},
            ) from error
        resolved[normalized] = distribution
        for requirement in distribution.requires or []:
            if ";" in requirement and re.search(r"\bextra\s*==", requirement.split(";", 1)[1]):
                continue  # extras are not part of the runtime closure
            match = re.match(r"^\s*([A-Za-z0-9][A-Za-z0-9._-]*)", requirement)
            if not match:
                continue
            dependency = match.group(1)
            try:
                importlib.metadata.distribution(dependency)
            except importlib.metadata.PackageNotFoundError:
                continue
            pending.append(dependency)
    return sorted(resolved.values(), key=lambda item: item.metadata["Name"].lower())


def _top_level_staged(relative_paths: list[str], top_level: str) -> bool:
    return any(
        relative == top_level or relative.startswith(f"{top_level}/") or relative.startswith(f"{top_level}.")
        for relative in relative_paths
    )


def _stage_python_dependencies(staging: Path) -> list[dict[str, Any]]:
    site_packages = staging / PYTHON_SITE_PACKAGES
    declared = {item.lower().replace("_", "-") for item in PYTHON_RUNTIME_DEPENDENCIES}
    records: list[dict[str, Any]] = []
    for distribution in _dependency_closure():
        name = distribution.metadata["Name"]
        staged_paths: list[str] = []
        for file in distribution.files or []:
            relative = Path(str(file))
            if relative.is_absolute() or ".." in relative.parts:
                continue
            if "__pycache__" in relative.parts or relative.suffix == ".pyc":
                continue
            source = Path(str(distribution.locate_file(file)))
            if not source.is_file():
                continue
            target = site_packages / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target)
            staged_paths.append(relative.as_posix())
        if not staged_paths:
            raise KernelInstallError("KERNEL_RUNTIME_DEPENDENCY_MISSING", f"No files staged for {name}.", 4, {"missing": [name]})
        if name.lower().replace("_", "-") in declared:
            for top_level in (distribution.read_text("top_level.txt") or "").split():
                if not _top_level_staged(staged_paths, top_level):
                    raise KernelInstallError("KERNEL_RUNTIME_DEPENDENCY_MISSING", f"Staged {name} carries no {top_level} package.", 4, {"missing": [top_level]})
        records.append({"name": name, "version": distribution.version, "kind": "python-distribution"})
    return records


def _publish(source_root: Path, staging: Path) -> list[dict[str, Any]]:
    for relative, destination in PYTHON_KERNEL_INPUTS:
        source = source_root / relative
        if not source.exists():
            raise KernelInstallError("KERNEL_SOURCE_ASSET_MISSING", f"Missing {relative} under the source root.")
        target = staging / destination
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(source, target, dirs_exist_ok=True)
    install_home = staging / "languages/python/src/scenario_kernel/kernel/install"
    if install_home.exists():
        shutil.rmtree(install_home)
    staged_dependencies = _stage_python_dependencies(staging)
    (staging / "KernelEntry.py").write_text(LAUNCHER, encoding="utf-8")
    (staging / "languages").mkdir(parents=True, exist_ok=True)
    (staging / "languages/.kernel-install-root").write_text("sfx-kernel-install-root\n", encoding="utf-8")
    (staging / BOOT_CONFIGURATION_NAME).write_text(
        json.dumps({"configurationType": "sfx-database-memory-runtime.v1", "sdaRoot": "."}, indent=2) + "\n",
        encoding="utf-8",
    )
    return staged_dependencies


@dataclass
class InstallResult:
    status: str
    output_dir: Path
    install_dir: Path
    manifest_path: Path
    manifest: dict[str, Any]
    receipt: dict[str, Any]


def _receipt_of(status: str, manifest: dict[str, Any], install_dir: Path, manifest_path: Path) -> dict[str, Any]:
    return {
        "receiptType": RECEIPT_TYPE,
        "status": status,
        "rid": manifest.get("rid"),
        "kernelLanguage": manifest.get("kernelLanguage"),
        "entryPoint": manifest.get("entryPoint"),
        "entryInterpreter": manifest.get("entryInterpreter"),
        "manifestPath": str(manifest_path),
        "manifestDigest": manifest.get("manifestDigest"),
        "artifactDigest": manifest.get("artifactDigest"),
        "sdaRevision": manifest.get("sdaRevision"),
        "sourceState": manifest.get("sourceState", "clean"),
        "publishCommand": manifest.get("publishCommand"),
        "installRoot": str(install_dir),
        "verified": True,
        "observationChannelStatus": manifest.get("observationChannel", {}).get("status"),
        "vaultRealizationStatus": manifest.get("vaultRealization", {}).get("status"),
        "publishedAt": datetime.now(timezone.utc).isoformat(),
    }


def install_kernel(options: dict[str, Any]) -> InstallResult:
    language = options.get("kernelLanguage") or "python"
    if language != "python":
        raise KernelInstallError("KERNEL_LANGUAGE_UNSUPPORTED", f"Unsupported kernel language {language}.", 2)
    rid = options.get("rid") or host_rid()
    if rid not in RIDS:
        raise KernelInstallError("KERNEL_RID_UNSUPPORTED", f"Unsupported rid {rid}.", 2)
    output_dir = Path(options.get("outputDir") or default_install_root()).resolve()
    source_root = Path(options.get("sourceRoot") or os.environ.get("SDA_ROOT") or DEFAULT_SOURCE_ROOT).resolve()
    entry = source_root / "languages/python/src/scenario_kernel/kernel/bootstrap/entry.py"
    if not entry.exists():
        raise KernelInstallError("KERNEL_SOURCE_NOT_FOUND", f"No {entry} under {source_root}.")
    dirty = _dirty(source_root)
    if dirty is None:
        raise KernelInstallError("KERNEL_SOURCE_NOT_A_REPOSITORY", f"{source_root} is not a git checkout.")
    if dirty and not options.get("allowDirty"):
        raise KernelInstallError("KERNEL_SOURCE_DIRTY", f"The published inputs are dirty:\n{dirty}")
    revision = _git(source_root, ["rev-parse", "HEAD"])
    if not revision:
        raise KernelInstallError("KERNEL_SOURCE_REVISION_UNKNOWN", "Cannot resolve the source revision.")
    source_state = "working-tree" if dirty else "clean"
    output_dir.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=".staging-", dir=output_dir))
    try:
        staged_dependencies = _publish(source_root, staging)
        artifact_digest = artifact_digest_of(staging)
        digest_hex = artifact_digest.split(":", 1)[1]
        install_dir = output_dir / digest_hex
        publish_command = (
            f"python -m scenario_kernel.kernel.install.kernel_install install --rid {rid} "
            f"--output-dir {output_dir} --source-root {source_root} --kernel-language python"
            + (" --allow-dirty" if options.get("allowDirty") else "")
        )
        entry_args = [
            f"{INSTALL_ROOT_TOKEN}/KernelEntry.py",
            "--stdin-envelope",
            "--config",
            BOOT_CONFIGURATION_NAME,
        ]
        manifest = build_manifest(rid, revision, source_state, publish_command, artifact_digest,
                                  "KernelEntry.py", sys.executable, entry_args, staged_dependencies)
        compatibility = build_compatibility_manifest(rid, revision, artifact_digest, manifest["manifestDigest"], "KernelEntry.py")
        manifest_path = Path(options.get("manifest") or install_dir / "kernel-install-manifest.json").resolve()
        if install_dir.exists():
            existing_manifest_path = install_dir / "kernel-install-manifest.json"
            if not existing_manifest_path.exists():
                raise KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH", f"Install root {install_dir} has no manifest.")
            existing = json.loads(existing_manifest_path.read_text(encoding="utf-8-sig"))
            recomputed = artifact_digest_of(install_dir)
            if (existing.get("artifactDigest") != artifact_digest
                    or manifest_digest_of(existing) != existing.get("manifestDigest")
                    or recomputed != artifact_digest
                    or existing.get("rid") != rid
                    or existing.get("kernelLanguage") != "python"):
                raise KernelInstallError(
                    "KERNEL_INSTALL_DIGEST_MISMATCH",
                    f"Existing install {install_dir} does not verify against {artifact_digest}.",
                    4,
                    {"expectedArtifactDigest": artifact_digest, "recomputedArtifactDigest": recomputed},
                )
            receipt = _receipt_of("ALREADY_INSTALLED", existing, install_dir, existing_manifest_path)
            (install_dir / "kernel-install-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
            return InstallResult("ALREADY_INSTALLED", output_dir, install_dir, existing_manifest_path, existing, receipt)
        staging.rename(install_dir)
        (install_dir / "kernel-install-manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        (install_dir / "kernel-manifest.json").write_text(json.dumps(compatibility, indent=2) + "\n", encoding="utf-8")
        verified = artifact_digest_of(install_dir)
        if verified != artifact_digest:
            raise KernelInstallError(
                "KERNEL_INSTALL_DIGEST_MISMATCH",
                f"Installed tree {install_dir} does not verify against {artifact_digest}.",
                4,
                {"expectedArtifactDigest": artifact_digest, "recomputedArtifactDigest": verified},
            )
        actual_manifest = install_dir / "kernel-install-manifest.json"
        receipt = _receipt_of("INSTALLED", manifest, install_dir, actual_manifest)
        (install_dir / "kernel-install-receipt.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
        if manifest_path != actual_manifest:
            manifest_path.parent.mkdir(parents=True, exist_ok=True)
            manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
        return InstallResult("INSTALLED", output_dir, install_dir, manifest_path, manifest, receipt)
    except Exception:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)
        raise


def verify_install(install_root: Path, manifest_file: Path | None = None) -> dict[str, Any]:
    install_root = install_root.resolve()
    manifest_path = (manifest_file or install_root / "kernel-install-manifest.json").resolve()
    if not manifest_path.exists():
        raise KernelInstallError("KERNEL_INSTALL_NOT_FOUND", f"No {manifest_path}.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    if manifest.get("manifestType") != MANIFEST_TYPE:
        raise KernelInstallError("KERNEL_MANIFEST_REJECTED", f"Expected {MANIFEST_TYPE}.")
    artifact_digest = manifest.get("artifactDigest")
    if install_root.name != artifact_digest.split(":", 1)[1]:
        raise KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH", f"Install root {install_root} is not named by {artifact_digest}.")
    if manifest_digest_of(manifest) != manifest.get("manifestDigest"):
        raise KernelInstallError("KERNEL_INSTALL_DIGEST_MISMATCH", f"Manifest {manifest_path} does not verify.")
    recomputed = artifact_digest_of(install_root)
    if recomputed != artifact_digest:
        raise KernelInstallError(
            "KERNEL_INSTALL_DIGEST_MISMATCH",
            f"Install tree {install_root} does not verify against {artifact_digest}.",
            4,
            {"expectedArtifactDigest": artifact_digest, "recomputedArtifactDigest": recomputed},
        )
    return {
        "status": "VERIFIED",
        "installRoot": str(install_root),
        "manifestPath": str(manifest_path),
        "manifest": manifest,
        "artifactDigest": artifact_digest,
        "manifestDigest": manifest["manifestDigest"],
    }


def _newest_manifest(install_root: Path) -> Path:
    candidates = [
        candidate / "kernel-install-manifest.json"
        for candidate in install_root.iterdir()
        if candidate.is_dir() and (candidate / "kernel-install-manifest.json").exists()
    ]
    if not candidates:
        raise KernelInstallError("KERNEL_INSTALL_NOT_FOUND", f"No admitted install under {install_root}.")
    return max(candidates, key=lambda candidate: candidate.stat().st_mtime)


def switch_estate(options: dict[str, Any]) -> dict[str, Any]:
    estate = Path(options.get("estate") or "").resolve()
    config_path = estate / "sfx.config.json"
    if not config_path.exists():
        raise KernelInstallError("ESTATE_CONFIGURATION_NOT_FOUND", f"No {config_path}.")
    config = json.loads(config_path.read_text(encoding="utf-8-sig"))
    if config.get("configurationType") != "sfx-project.v1":
        raise KernelInstallError("ESTATE_CONFIGURATION_REJECTED", "Expected sfx-project.v1.")
    manifest_file = options.get("manifest")
    if manifest_file:
        manifest_path = Path(manifest_file).resolve()
    else:
        if not options.get("installRoot"):
            raise KernelInstallError("KERNEL_INSTALL_ROOT_REQUIRED", "--manifest or --install-root is required.", 2)
        manifest_path = _newest_manifest(Path(options["installRoot"]).resolve())
    install_root = manifest_path.parent
    verified = verify_install(install_root, manifest_path)
    manifest = verified["manifest"]
    deliveries = options.get("deliveries") or list((config.get("deliveries") or {}).keys())
    if not deliveries:
        raise KernelInstallError("ESTATE_DELIVERIES_NOT_FOUND", "The estate declares no deliveries.")
    entry = install_root / manifest["entryPoint"]
    if not entry.exists():
        raise KernelInstallError("KERNEL_ENTRY_NOT_FOUND", f"No {entry}.")
    args = [str(value).replace(INSTALL_ROOT_TOKEN, str(install_root)) for value in manifest.get("entryArgs", [])]
    interpreter = manifest.get("entryInterpreter") or ""
    command = interpreter if interpreter else str(entry)
    for delivery in deliveries:
        if delivery not in (config.get("deliveries") or {}):
            raise KernelInstallError("ESTATE_DELIVERY_NOT_FOUND", f"The estate declares no delivery {delivery}.")
        config["deliveries"][delivery] = {
            "type": "process",
            "command": command,
            "cwd": str(install_root),
            "args": args,
        }
    config_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    return {
        "estate": str(estate),
        "config": str(config_path),
        "installRoot": str(install_root),
        "manifest": str(manifest_path),
        "kernelLanguage": manifest.get("kernelLanguage"),
        "rid": manifest.get("rid"),
        "manifestDigest": verified["manifestDigest"],
        "artifactDigest": verified["artifactDigest"],
        "deliveries": deliveries,
        "command": command,
        "args": args,
    }


def provision_kernel(options: dict[str, Any], secret: str, realization: object = None) -> dict[str, Any]:
    """Store one ground credential directly in the declared vault through the
    host's credential-store realization (resolver 0). The value is supplied in
    memory from stdin, never through the process environment; an existing entry
    is refused unless --replace is explicit; a host with no usable realization
    fails closed with VAULT_SEALED."""

    if not isinstance(secret, str) or not secret:
        raise KernelInstallError("CREDENTIAL_SECRET_REQUIRED", "provision needs a non-empty secret.", 2)
    reference_name = options.get("referenceName") or DEFAULT_CREDENTIAL_REFERENCE
    if not isinstance(reference_name, str) or not reference_name:
        raise KernelInstallError("USAGE_ERROR", "--reference-name needs a non-empty value.", 2)
    maximum_secret_bytes = options.get("maximumSecretBytes") or DEFAULT_MAXIMUM_SECRET_BYTES
    # Provisioning realizes the host's own keystore; a target install for
    # another OS cannot be provisioned from this host and fails closed.
    host_os = {"win32": "windows", "darwin": "macos"}.get(sys.platform, "linux")
    manifest_locator: str | None = None
    if options.get("installRoot"):
        verified = verify_install(
            Path(options["installRoot"]),
            Path(options["manifest"]) if options.get("manifest") else None,
        )
        manifest = verified["manifest"]
        target_host_os = str(manifest.get("hostOs") or "")
        if target_host_os != host_os:
            raise KernelInstallError(
                "VAULT_SEALED", f"The install targets {target_host_os}; this host realizes {host_os}.", 4,
                {"targetHostOs": target_host_os, "hostOs": host_os})
        manifest_realization = manifest.get("vaultRealization") or {}
        manifest_locator = manifest_realization.get("storeLocator")
    elif options.get("rid"):
        if options["rid"] not in RIDS:
            raise KernelInstallError("KERNEL_RID_UNSUPPORTED", f"Unsupported rid {options['rid']}.", 2)
        if RIDS[options["rid"]]["hostOs"] != host_os:
            raise KernelInstallError("VAULT_SEALED", f"The {options['rid']} target cannot be realized on {host_os}.", 4,
                                     {"targetRid": options["rid"], "hostOs": host_os})
    store_locator = options.get("storeLocator") or manifest_locator or VAULT_REALIZATIONS[host_os]["storeLocator"]
    if not isinstance(store_locator, str) or not store_locator:
        raise KernelInstallError("CREDENTIAL_VAULT_LOCATOR_REQUIRED", "No declared vault locator for this host.", 4)

    from scenario_kernel.kernel.bootstrap.credential_realization import create_platform_credential_store_realization
    from scenario_kernel.kernel.bootstrap.credential_store import read_vault, store_secret, vault_file_path
    from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context

    file_path = vault_file_path(store_locator)
    try:
        vault = read_vault(file_path)
    except RuntimeError as error:
        raise KernelInstallError("CREDENTIAL_VAULT_FILE_INVALID", f"No usable {file_path}.", 4) from error
    if vault is not None and reference_name in (vault.get("entries") or {}) and not options.get("replace"):
        raise KernelInstallError(
            "CREDENTIAL_ALREADY_PROVISIONED",
            f"{reference_name} already exists at {file_path}; pass --replace to overwrite it.",
            4,
        )
    platform_realization = realization if realization is not None else create_platform_credential_store_realization()
    effect_context = create_governed_effect_context()
    effect_context.credential_store_realization = platform_realization
    receipt = store_secret(
        {
            "operation": "store",
            "storeLocator": store_locator,
            "allowedReferenceNames": [reference_name],
            "maximumSecretBytes": maximum_secret_bytes,
        },
        {"referenceName": reference_name, "secret": secret},
        effect_context,
    )
    disposition = receipt.get("disposition")
    if disposition == "VAULT_SEALED":
        raise KernelInstallError("VAULT_SEALED", "The host credential-store realization is unavailable.", 4,
                                 {"realization": getattr(platform_realization, "realization_id", "unavailable")})
    if disposition != "CREDENTIAL_STORED":
        raise KernelInstallError("CREDENTIAL_STORE_REJECTED", f"The vault refused the {reference_name} store: {disposition}.", 4,
                                 {"disposition": disposition})
    return {
        "status": "PROVISIONED",
        "referenceName": reference_name,
        "entryId": receipt.get("entryId", "none"),
        "storedAt": receipt.get("storedAt"),
        "realization": getattr(platform_realization, "realization_id", "unavailable"),
        "vaultLocator": store_locator,
        "replacement": bool(options.get("replace")),
    }


def resolve_install_root(options: dict[str, Any]) -> tuple[Path, Path]:
    """The admitted install an acceptance runs against: an explicit manifest,
    an explicit install root, the host default install root, or the newest
    admitted install under it."""

    requested_manifest = options.get("manifest")
    if requested_manifest:
        manifest_path = Path(requested_manifest).resolve()
        return manifest_path.parent, manifest_path
    root = Path(options.get("installRoot") or default_install_root()).resolve()
    direct = root / "kernel-install-manifest.json"
    if direct.exists():
        return root, direct
    if not root.is_dir():
        raise KernelInstallError("KERNEL_INSTALL_NOT_FOUND", f"No {root}.")
    candidates = [
        candidate / "kernel-install-manifest.json"
        for candidate in root.iterdir()
        if candidate.is_dir() and (candidate / "kernel-install-manifest.json").exists()
    ]
    if not candidates:
        raise KernelInstallError("KERNEL_INSTALL_NOT_FOUND", f"No admitted install under {root}.")
    manifest_path = max(candidates, key=lambda candidate: candidate.stat().st_mtime)
    return manifest_path.parent, manifest_path


def delivery_command(manifest: dict[str, Any], install_root: Path) -> tuple[str, list[str], Path]:
    entry_point = str(manifest.get("entryPoint") or "")
    if not entry_point:
        raise KernelInstallError("KERNEL_MANIFEST_REJECTED", "The manifest carries no entry point.")
    entry_path = (install_root / entry_point).resolve()
    args = [
        str(value).replace(INSTALL_ROOT_TOKEN, str(install_root))
        for value in (manifest.get("entryArgs") or [])
    ]
    if not args:
        raise KernelInstallError(
            "KERNEL_ACCEPTANCE_ENTRY_NOT_RESOLVED",
            "The manifest records no entry arguments; the declared delivery command cannot be run for acceptance.",
            4,
        )
    interpreter = manifest.get("entryInterpreter")
    command = str(interpreter) if interpreter else str(entry_path)
    return command, args, entry_path


def acceptance_environment(environment: dict[str, str] | None = None) -> tuple[dict[str, str], list[str]]:
    """The child environment with every credential name removed. The scrub is
    case-insensitive so the same names are absent on every host."""

    source = dict(environment if environment is not None else os.environ)
    forbidden = {name.upper() for name in CREDENTIAL_ENVIRONMENT_NAMES}
    scrubbed = {key: value for key, value in source.items() if key.upper() not in forbidden}
    present = sorted(key for key in source if key.upper() in forbidden)
    return scrubbed, present


def _acceptance_observed(invocation_id: str, delivery: dict[str, Any]) -> dict[str, Any]:
    outcome = delivery.get("outcome")
    if not isinstance(outcome, dict):
        outcome = {}
    if invocation_id == "invoke-say-hello-world":
        result = outcome.get("result")
        if not isinstance(result, dict):
            result = {}
        evidence = outcome.get("evidence")
        if not isinstance(evidence, dict):
            evidence = {}
        graph = evidence.get("graph")
        if not isinstance(graph, dict):
            graph = {}
        return {
            "observedPathDigest": result.get("observedPathDigest"),
            "canonicalGraphDigest": graph.get("canonicalGraphDigest"),
            "realizedGraphDigest": graph.get("realizedGraphDigest"),
        }
    if invocation_id == "invoke-resolve-equity-market-price-evidence":
        result = outcome.get("result")
        if not isinstance(result, dict):
            result = {}
        canonical_outcome = result.get("outcome")
        if not isinstance(canonical_outcome, dict):
            canonical_outcome = {}
        payload = canonical_outcome.get("payload")
        if not isinstance(payload, dict):
            payload = {}
        return {
            "observedPathDigest": result.get("observedPathDigest"),
            "outcomeVariant": result.get("outcomeVariant"),
            "payload": payload,
        }
    return {
        "observedPathDigest": outcome.get("observedPathDigest"),
        "overlay": isinstance(outcome.get("overlay"), dict),
        "story": isinstance(outcome.get("story"), dict),
    }


def _acceptance_expected(invocation_id: str) -> dict[str, Any]:
    if invocation_id == "invoke-say-hello-world":
        return {
            "observedPathDigest": SAY_HELLO_WORLD_OBSERVED_PATH_DIGEST,
            "canonicalGraphDigest": SAY_HELLO_WORLD_CANONICAL_GRAPH_DIGEST,
            "realizedGraphDigest": SAY_HELLO_WORLD_REALIZED_GRAPH_DIGEST,
        }
    if invocation_id == "invoke-resolve-equity-market-price-evidence":
        return {"observedPathDigest": EQUITY_OBSERVED_PATH_DIGEST}
    return {"observedPathDigest": OBJECTIVE_OBSERVED_PATH_DIGEST, "overlay": True, "story": True}


def _acceptance_failure(invocation_id: str, observed: dict[str, Any]) -> str | None:
    expected = _acceptance_expected(invocation_id)
    mismatched = [key for key, value in expected.items() if observed.get(key) != value]
    if mismatched:
        return "digest mismatch on " + ", ".join(mismatched)
    if invocation_id == "invoke-resolve-equity-market-price-evidence":
        payload = observed.get("payload")
        price = payload.get("observedPrice") if isinstance(payload, dict) else None
        if (
            not isinstance(payload, dict)
            or payload.get("symbol") != "AVGO"
            or not isinstance(price, (int, float))
            or isinstance(price, bool)
            or price <= 0
            or not payload.get("marketState")
        ):
            return "the equity payload is not a live AVGO quote"
    return None


def accept_kernel(options: dict[str, Any]) -> dict[str, Any]:
    """Run the three recorded acceptance invocations against the admitted
    entry's declared delivery command with all credential environment names
    absent, compare the outcome digests, write a manifest-stamped
    sfx-kernel-acceptance.v1 receipt next to the install manifest, and fail
    closed on any mismatch."""

    timeout_ms = options.get("timeout") or DEFAULT_ACCEPTANCE_TIMEOUT_MS
    if not isinstance(timeout_ms, int) or timeout_ms < 1:
        raise KernelInstallError("USAGE_ERROR", "--timeout needs a positive integer.", 2)
    install_root, requested_manifest = resolve_install_root(options)
    verified = verify_install(install_root, requested_manifest)
    manifest = verified["manifest"]
    command, arguments, entry_path = delivery_command(manifest, install_root)
    if not entry_path.exists():
        raise KernelInstallError("KERNEL_ENTRY_NOT_FOUND", f"No {entry_path}.")
    child_environment, present_before_scrub = acceptance_environment()

    invocations: list[dict[str, Any]] = []
    failures: list[str] = []
    for spec in ACCEPTANCE_INVOCATIONS:
        envelope = {
            "deliveryType": CARRIER_CONTRACT,
            "operation": spec["operation"],
            "request": spec["request"],
        }
        started = datetime.now(timezone.utc)
        try:
            completed = subprocess.run(
                [command, *arguments],
                cwd=str(install_root),
                env=child_environment,
                input=json.dumps(envelope, separators=(",", ":")),
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=timeout_ms / 1000.0,
                check=False,
            )
            exit_code = completed.returncode
            stdout = completed.stdout
        except subprocess.TimeoutExpired as error:
            raise KernelInstallError(
                "ACCEPTANCE_TIMEOUT",
                f"The acceptance delivery exceeded {timeout_ms}ms.",
                4,
                {"command": command, "timeoutMs": timeout_ms},
            ) from error
        try:
            delivery = json.loads(stdout.lstrip("\ufeff"))
        except ValueError:
            delivery = None
        if not isinstance(delivery, dict):
            delivery = None
        disposition = delivery.get("disposition") if delivery else None
        error_code = (delivery.get("errorCode") if delivery else None) or (None if exit_code == 0 else f"EXIT_{exit_code}")
        observed = _acceptance_observed(spec["id"], delivery or {})
        expected = _acceptance_expected(spec["id"])
        failure: str | None = None
        if exit_code != 0 or disposition != "terminated" or delivery is None or not isinstance(delivery.get("outcome"), dict):
            failure = (
                f"delivery did not terminate (exit {exit_code}, disposition {disposition or 'none'}, "
                f"{error_code or 'no error code'})"
            )
        else:
            failure = _acceptance_failure(spec["id"], observed)
        if failure is not None:
            failures.append(f"{spec['id']}: {failure}")
        invocations.append({
            "id": spec["id"],
            "command": spec["command"],
            "exitCode": exit_code,
            "durationMilliseconds": (datetime.now(timezone.utc) - started).total_seconds() * 1000.0,
            "disposition": disposition,
            "errorCode": error_code,
            "observed": observed,
            "expected": expected,
            "matched": failure is None,
            **({"failure": failure} if failure is not None else {}),
        })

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
        "credentialEnvironment": {
            "scrubbed": list(CREDENTIAL_ENVIRONMENT_NAMES),
            "presentBeforeScrub": present_before_scrub,
            "vaultOnly": True,
            "meaning": (
                "the acceptance child processes ran with every credential environment name absent; "
                "the boot credential and provider credentials resolve only through the declared vault"
            ),
        },
        "invocations": invocations,
        "acceptedAt": datetime.now(timezone.utc).isoformat(),
    }
    receipt_path = install_root / ACCEPTANCE_RECEIPT_NAME
    receipt_path.write_text(json.dumps(receipt, indent=2) + "\n", encoding="utf-8")
    if failures:
        raise KernelInstallError(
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


def _read_secret_from_standard_input() -> str:
    if sys.stdin.isatty():
        raise KernelInstallError("CREDENTIAL_SECRET_REQUIRED", "provision reads the secret from stdin; pipe it and re-run.", 2)
    value = sys.stdin.buffer.read().decode("utf-8-sig")
    if value.endswith("\r\n"):
        value = value[:-2]
    elif value.endswith("\n"):
        value = value[:-1]
    if not value:
        raise KernelInstallError("CREDENTIAL_SECRET_REQUIRED", "provision received an empty secret on stdin.", 2)
    if "\x00" in value:
        raise KernelInstallError("CREDENTIAL_SECRET_REJECTED", "The provision secret contains a NUL.", 2)
    return value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="kernel_install.py", add_help=False)
    subparsers = parser.add_subparsers(dest="mode")
    install = subparsers.add_parser("install", add_help=False)
    install.add_argument("--rid")
    install.add_argument("--output-dir", dest="outputDir")
    install.add_argument("--source-root", dest="sourceRoot")
    install.add_argument("--kernel-language", dest="kernelLanguage", default="python")
    install.add_argument("--manifest")
    install.add_argument("--allow-dirty", dest="allowDirty", action="store_true")
    verify = subparsers.add_parser("verify", add_help=False)
    verify.add_argument("--install-root", dest="installRoot", required=True)
    verify.add_argument("--manifest")
    switch = subparsers.add_parser("switch", add_help=False)
    switch.add_argument("--estate", required=True)
    switch.add_argument("--manifest")
    switch.add_argument("--install-root", dest="installRoot")
    switch.add_argument("--deliveries")
    provision = subparsers.add_parser("provision", add_help=False)
    provision.add_argument("--install-root", dest="installRoot")
    provision.add_argument("--manifest")
    provision.add_argument("--rid")
    provision.add_argument("--reference-name", dest="referenceName")
    provision.add_argument("--store-locator", dest="storeLocator")
    provision.add_argument("--maximum-secret-bytes", dest="maximumSecretBytes", type=int)
    provision.add_argument("--replace", action="store_true")
    accept = subparsers.add_parser("accept", add_help=False)
    accept.add_argument("--install-root", dest="installRoot")
    accept.add_argument("--manifest")
    accept.add_argument("--timeout", type=int)
    return parser


def main(argv: list[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if not arguments or arguments[0] in ("--help", "-h"):
        sys.stdout.write(HELP)
        return 0
    parser = build_parser()
    namespace = parser.parse_args(arguments)
    options = vars(namespace)
    try:
        if options["mode"] == "install":
            result = install_kernel(options)
            sys.stdout.write(json.dumps({
                "status": result.status,
                "kernelLanguage": result.manifest["kernelLanguage"],
                "rid": result.manifest["rid"],
                "outputDir": str(result.output_dir),
                "installRoot": str(result.install_dir),
                "manifest": str(result.manifest_path),
                "manifestDigest": result.manifest["manifestDigest"],
                "artifactDigest": result.manifest["artifactDigest"],
                "sdaRevision": result.manifest["sdaRevision"],
                "publishCommand": result.manifest["publishCommand"],
            }, indent=2) + "\n")
            return 0
        if options["mode"] == "verify":
            verified = verify_install(Path(options["installRoot"]), Path(options["manifest"]) if options.get("manifest") else None)
            sys.stdout.write(json.dumps({
                "status": verified["status"],
                "installRoot": verified["installRoot"],
                "manifest": verified["manifestPath"],
                "kernelLanguage": verified["manifest"]["kernelLanguage"],
                "artifactDigest": verified["artifactDigest"],
                "manifestDigest": verified["manifestDigest"],
            }, indent=2) + "\n")
            return 0
        if options["mode"] == "switch":
            if options.get("deliveries"):
                options["deliveries"] = [item.strip() for item in options["deliveries"].split(",") if item.strip()]
            sys.stdout.write(json.dumps(switch_estate(options), indent=2) + "\n")
            return 0
        if options["mode"] == "provision":
            sys.stdout.write(json.dumps(provision_kernel(options, _read_secret_from_standard_input()), indent=2) + "\n")
            return 0
        if options["mode"] == "accept":
            accepted = accept_kernel(options)
            manifest = accepted["manifest"]
            sys.stdout.write(json.dumps({
                "status": accepted["status"],
                "kernelLanguage": manifest.get("kernelLanguage"),
                "rid": manifest.get("rid"),
                "installRoot": accepted["installRoot"],
                "manifest": accepted["manifestPath"],
                "manifestDigest": manifest.get("manifestDigest"),
                "artifactDigest": manifest.get("artifactDigest"),
                "receipt": accepted["receiptPath"],
                "invocations": accepted["receipt"].get("invocations"),
            }, indent=2) + "\n")
            return 0
        raise KernelInstallError("USAGE_ERROR", "Expected install, verify, switch, provision or accept. Run --help.", 2)
    except KernelInstallError as error:
        record: dict[str, Any] = {"code": error.code, "message": str(error)}
        if error.details is not None:
            record["details"] = error.details
        sys.stderr.write(json.dumps(record) + "\n")
        return error.exit_code
    except Exception as error:  # noqa: BLE001 - the carrier reports any failure as SIDEFX_FAILURE
        sys.stderr.write(json.dumps({"code": "SIDEFX_FAILURE", "message": str(error)}) + "\n")
        return 4


if __name__ == "__main__":
    raise SystemExit(main())
