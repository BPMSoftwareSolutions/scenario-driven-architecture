"""SideFX kernel bootstrap installer -- resolver (0) for the Python kernel.

The bootstrap installer is one of the irreducible three (frontdoor/loader,
database runner, bootstrap installer): it cannot be declared, so it lives in
the kernel and every minimum language carries its own native body of the same
contract. This Python body publishes the Python kernel tree, admits it by
digest into a versioned install root, writes the install manifest and receipt,
and switches or verifies an estate's process deliveries against it.

Contract (identical in languages/typescript/src/kernel/install and
languages/csharp/src/ScenarioKernel/Install):

    kernel_install.py install [--rid <rid>] [--output-dir <dir>] [--allow-dirty]
    kernel_install.py verify  --install-root <dir>
    kernel_install.py switch  --estate <dir> (--manifest FILE | --install-root DIR)

schema: sfx-kernel-install-manifest.v1
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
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
METADATA_FILES = {"kernel-install-manifest.json", "kernel-manifest.json", "kernel-install-receipt.json"}
PYTHON_KERNEL_INPUTS = (
    ("languages/python/src/scenario_kernel", "languages/python/src/scenario_kernel"),
    ("kernel/semantic-authority", "kernel/semantic-authority"),
)

LAUNCHER = """import os
import runpy
import sys

root = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(root, "languages", "python", "src"))
runpy.run_module("scenario_kernel.kernel.bootstrap.entry", run_name="__main__")
"""

HELP = """SideFX Python kernel install (resolver 0)
Publish the Python ScenarioKernel into a digest-named, immutable install root
with an admission manifest and a receipt, then switch or verify an estate's
process deliveries against it.

  kernel_install.py install [--rid <rid>] [--output-dir <dir>] [--allow-dirty]
  kernel_install.py verify  --install-root <dir>
  kernel_install.py switch  --estate <dir> (--manifest FILE | --install-root DIR)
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


def _publish(source_root: Path, staging: Path) -> None:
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
    (staging / "KernelEntry.py").write_text(LAUNCHER, encoding="utf-8")
    (staging / "languages").mkdir(parents=True, exist_ok=True)
    (staging / "languages/.kernel-install-root").write_text("sfx-kernel-install-root\n", encoding="utf-8")
    (staging / BOOT_CONFIGURATION_NAME).write_text(
        json.dumps({"configurationType": "sfx-database-memory-runtime.v1", "sdaRoot": "."}, indent=2) + "\n",
        encoding="utf-8",
    )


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
        _publish(source_root, staging)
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
                                  "KernelEntry.py", sys.executable, entry_args)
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
        raise KernelInstallError("USAGE_ERROR", "Expected install, verify or switch. Run --help.", 2)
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
