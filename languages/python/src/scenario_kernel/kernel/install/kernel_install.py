"""SideFX kernel bootstrap installer -- resolver (0) for the Python kernel.

The bootstrap installer is one of the irreducible three (frontdoor/loader,
database runner, bootstrap installer): it cannot be declared, so it lives in
the kernel and every minimum language carries its own native body of the same
contract. This Python body publishes the Python kernel tree, admits it by
digest into a versioned install root, writes the install manifest and receipt,
and switches or verifies an estate's process deliveries against it.

Contract (identical in languages/typescript/src/kernel/install and
languages/csharp/src/ScenarioKernel/Install):

    kernel_install.py install   [--rid <rid>] [--estate <dir>] [--output-dir <dir>] [--allow-dirty]
    kernel_install.py verify    --install-root <dir>
    kernel_install.py switch    --estate <dir> (--manifest FILE | --install-root DIR) [--delivery-type process|resident]
    kernel_install.py provision [--install-root DIR] [--estate DIR] [--reference-name NAME] [--replace]
                                [--store-locator LOCATOR] [--maximum-secret-bytes N]
                                (the secret is read from stdin; never from the environment)
    kernel_install.py accept    [--install-root DIR] [--manifest FILE] [--timeout MS]

schema: sfx-kernel-install-manifest.v1, sfx-kernel-acceptance.v1
"""

from __future__ import annotations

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

# The declared vault realization per host, named by the Python kernel's own
# realization id. The manifest records this language's realization, never
# another language's module path.
VAULT_REALIZATIONS: dict[str, dict[str, str]] = {
    "windows": {
        "providerProfileId": "windows-credential-store-provider",
        "keystore": "DPAPI/CNG",
        "storeLocator": "%LOCALAPPDATA%\\sfx\\vault",
        "module": "scenario_kernel.kernel.bootstrap.credential_realization",
    },
    "macos": {
        "providerProfileId": "macos-keychain-credential-store-provider",
        "keystore": "Keychain",
        "storeLocator": "~/Library/Application Support/sfx/vault",
        "module": "scenario_kernel.kernel.bootstrap.credential_realization",
    },
    "linux": {
        "providerProfileId": "linux-secret-service-credential-store-provider",
        "keystore": "Secret Service/TPM",
        "storeLocator": "${XDG_DATA_HOME:-~/.local/share}/sfx/vault",
        "module": "scenario_kernel.kernel.bootstrap.credential_realization",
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
    "kernel-acceptance-receipt.json", "kernel-acceptance-suite.json",
}
PYTHON_KERNEL_INPUTS = (
    ("languages/python/src/scenario_kernel", "languages/python/src/scenario_kernel"),
    ("kernel/semantic-authority", "kernel/semantic-authority"),
    ("kernel/schemas", "kernel/schemas"),
)

# The declared runtime dependencies per languages/python/pyproject.toml. The
# installed entry cannot decrypt the vault (cryptography)
# without them, so the installer stages the installed distributions and their
# transitive closure into the install root.
PYTHON_RUNTIME_DEPENDENCIES = ("cryptography",)
PYTHON_SITE_PACKAGES = "languages/python/site-packages"
DEFAULT_MAXIMUM_SECRET_BYTES = 8192

ACCEPTANCE_RECEIPT_TYPE = "sfx-kernel-acceptance.v1"
ACCEPTANCE_RECEIPT_NAME = "kernel-acceptance-receipt.json"
DEFAULT_ACCEPTANCE_TIMEOUT_MS = 600_000

# The estate declaration that carries this installation's credential roster.
# The installer reads it from the estate root the install command received and
# stamps it into the manifest's vaultRealization; no credential name is a
# literal in this body.
VAULT_REFERENCES_DECLARATION = "config/kernel-vault-references.json"
VAULT_REFERENCES_DECLARATION_TYPE = "sfx-kernel-vault-references.v1"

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

  kernel_install.py install [--rid <rid>] [--estate <dir>] [--output-dir <dir>] [--allow-dirty]
  kernel_install.py verify  --install-root <dir>
  kernel_install.py switch  --estate <dir> (--manifest FILE | --install-root DIR) [--delivery-type process|resident]
  kernel_install.py provision [--install-root DIR] [--estate DIR] [options]   (secret on stdin)
  kernel_install.py accept  [--install-root DIR] [--manifest FILE] [--timeout MS]

Options:
  --estate DIR               the estate root declaring config/kernel-vault-references.json; install stamps its roster and provision resolves its boot reference
  --reference-name NAME      provision: credential reference (default: the estate's declared boot credential reference)
  --replace                  provision: explicitly overwrite an existing vault entry
  --store-locator LOCATOR    provision: declared vault locator (default: the host profile location)
  --maximum-secret-bytes N   provision: bound on the secret size (default: 8192)
  --timeout MS               accept: per-invocation bound (default: 600000)

provision stores the ground credential directly in the declared vault through
the host's credential-store realization (resolver 0). The secret is read from
standard input; the command never reads it from the environment and refuses to
overwrite an existing entry without --replace. A host whose realization is
unavailable fails closed with VAULT_SEALED.

accept runs the declared acceptance suite (sfx-kernel-acceptance-suite.v1,
served by the installed kernel's declared acceptance-suite read) against the
admitted entry's declared delivery command with every credential environment
name the manifest's vaultRealization declares absent, projects the declared
observed paths, evaluates the declared conditions, writes a manifest-stamped
sfx-kernel-acceptance.v1 receipt next to the install manifest, and exits
nonzero on any mismatch.
"""


class KernelInstallError(Exception):
    def __init__(self, code: str, message: str, exit_code: int = 4, details: object = None):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code
        self.details = details


def read_declared_vault_references(estate_root: object) -> dict[str, Any]:
    """Read the declared credential roster from the estate root the install
    command received. An absent estate path, an absent declaration, or an
    unusable one fails closed with ``KERNEL_VAULT_REFERENCES_NOT_DECLARED``;
    there is no literal fallback."""

    if not isinstance(estate_root, str) or not estate_root:
        raise KernelInstallError(
            "KERNEL_VAULT_REFERENCES_NOT_DECLARED",
            f"install needs the estate root that declares {VAULT_REFERENCES_DECLARATION} (--estate).",
            4,
        )
    estate = Path(estate_root).resolve()
    declaration_path = estate / VAULT_REFERENCES_DECLARATION
    if not declaration_path.is_file():
        raise KernelInstallError(
            "KERNEL_VAULT_REFERENCES_NOT_DECLARED",
            f"The estate {estate} declares no {VAULT_REFERENCES_DECLARATION}.",
            4,
            {"estate": str(estate), "declaration": VAULT_REFERENCES_DECLARATION},
        )
    try:
        declaration = json.loads(declaration_path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as error:
        raise KernelInstallError(
            "KERNEL_VAULT_REFERENCES_NOT_DECLARED",
            f"The estate declaration {declaration_path} is not a usable JSON object.",
            4,
            {"estate": str(estate), "cause": str(error)},
        ) from error
    declared = declaration if isinstance(declaration, dict) else {}
    raw_references = declared.get("credentialReferences")
    credential_references = [
        name for name in raw_references if isinstance(name, str) and name
    ] if isinstance(raw_references, list) else []
    boot_reference = declared.get("bootCredentialReference")
    if (declared.get("declarationType") != VAULT_REFERENCES_DECLARATION_TYPE
            or not credential_references
            or not isinstance(boot_reference, str)
            or boot_reference not in credential_references):
        raise KernelInstallError(
            "KERNEL_VAULT_REFERENCES_NOT_DECLARED",
            f"The estate declaration {declaration_path} carries no usable credentialReferences and bootCredentialReference.",
            4,
            {"estate": str(estate), "declaration": VAULT_REFERENCES_DECLARATION},
        )
    return {"credentialReferences": credential_references, "bootCredentialReference": boot_reference}


def sha256_hex(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def stable_json(value: Any) -> str:
    if isinstance(value, list):
        return "[" + ",".join(stable_json(item) for item in value) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(
            f"{json.dumps(key, ensure_ascii=False)}:{stable_json(value[key])}" for key in sorted(value)
        ) + "}"
    # Text crosses as its UTF-8 characters, as every kernel's stable JSON writes it.
    return json.dumps(value, ensure_ascii=False)


def manifest_digest_of(manifest: dict[str, Any]) -> str:
    digestible = {key: value for key, value in manifest.items() if key not in ("manifestDigest", "publishedAt")}
    return "sha256:" + sha256_hex(stable_json(digestible).encode("utf-8"))


def list_files(root: Path) -> list[str]:
    return sorted(
        path.relative_to(root).as_posix()
        for path in root.rglob("*")
        if path.is_symlink() or path.is_file()
    )


def artifact_digest_of(root: Path, excluded: set[str] | None = None) -> str:
    excluded_files = METADATA_FILES if excluded is None else excluded
    lines = []
    for relative in list_files(root):
        if relative in excluded_files:
            continue
        file = root / relative
        if file.is_symlink():
            target = os.readlink(file)
            lexical = Path(os.path.abspath(file.parent / target))
            try:
                resolved = file.resolve(strict=True)
                if (os.path.isabs(target) or not lexical.is_relative_to(root.absolute())
                        or lexical == root.absolute() or not resolved.is_relative_to(root.resolve())
                        or resolved == root.resolve()
                        or (resolved.is_dir() and file.parent.absolute().is_relative_to(lexical))):
                    raise ValueError("uncontained link")
            except (OSError, RuntimeError, ValueError) as error:
                raise KernelInstallError("KERNEL_INSTALL_LINK_REJECTED", f"Installed link {relative} must resolve inside the installation without a cycle.") from error
            content = ("symlink\0" + Path(os.path.relpath(lexical, file.parent)).as_posix()).encode("utf-8")
        else:
            content = file.read_bytes()
        lines.append(f"{relative}\t{sha256_hex(content)}")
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
        "kernel/schemas",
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
    credential_references: list[str],
    boot_credential_reference: str,
    staged_dependencies: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    if (not credential_references
            or not isinstance(boot_credential_reference, str)
            or not boot_credential_reference
            or boot_credential_reference not in credential_references):
        raise KernelInstallError(
            "KERNEL_VAULT_REFERENCES_NOT_DECLARED",
            "The manifest needs the estate-declared vault credential references; none were supplied.",
            4,
        )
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
            "credentialReferences": list(credential_references),
            "bootCredentialReference": boot_credential_reference,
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
    vault_references = read_declared_vault_references(options.get("estate"))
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
            f"--output-dir {output_dir} --source-root {source_root} --kernel-language python "
            f"--estate {Path(options['estate']).resolve()}"
            + (" --allow-dirty" if options.get("allowDirty") else "")
        )
        entry_args = [
            f"{INSTALL_ROOT_TOKEN}/KernelEntry.py",
            "--stdin-envelope",
            "--config",
            BOOT_CONFIGURATION_NAME,
        ]
        manifest = build_manifest(rid, revision, source_state, publish_command, artifact_digest,
                                  "KernelEntry.py", sys.executable, entry_args,
                                  vault_references["credentialReferences"],
                                  vault_references["bootCredentialReference"],
                                  staged_dependencies)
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
    # A digest-named install root carries its manifest directly. Switch must
    # admit it the same way accept's resolve_install_root does; only an output
    # directory (which holds digest-named installs) picks the newest child.
    direct = install_root / "kernel-install-manifest.json"
    if direct.exists():
        return direct
    candidates = [
        candidate / "kernel-install-manifest.json"
        for candidate in install_root.iterdir()
        if candidate.is_dir() and (candidate / "kernel-install-manifest.json").exists()
    ] if install_root.is_dir() else []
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
    delivery_type = options.get("deliveryType") or "process"
    if delivery_type not in ("process", "resident"):
        raise KernelInstallError(
            "ESTATE_DELIVERY_TYPE_UNSUPPORTED", "--delivery-type must be process or resident.", 2,
            {"deliveryType": delivery_type})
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
    if delivery_type == "resident":
        # The delivery type selects the entry flag; the manifest keeps the
        # process form so acceptance still runs the one-shot form.
        args = ["--resident-envelopes" if value == "--stdin-envelope" else value for value in args]
    interpreter = manifest.get("entryInterpreter") or ""
    command = interpreter if interpreter else str(entry)
    for delivery in deliveries:
        if delivery not in (config.get("deliveries") or {}):
            raise KernelInstallError("ESTATE_DELIVERY_NOT_FOUND", f"The estate declares no delivery {delivery}.")
        config["deliveries"][delivery] = {
            "type": delivery_type,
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
        "deliveryType": delivery_type,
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
    reference_name = options.get("referenceName")
    if reference_name is not None and (not isinstance(reference_name, str) or not reference_name):
        raise KernelInstallError("USAGE_ERROR", "--reference-name needs a non-empty value.", 2)
    maximum_secret_bytes = options.get("maximumSecretBytes") or DEFAULT_MAXIMUM_SECRET_BYTES
    # Provisioning realizes the host's own keystore; a target install for
    # another OS cannot be provisioned from this host and fails closed.
    host_os = {"win32": "windows", "darwin": "macos"}.get(sys.platform, "linux")
    manifest_locator: str | None = None
    manifest_boot_reference: str | None = None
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
        if isinstance(manifest_realization.get("bootCredentialReference"), str):
            manifest_boot_reference = manifest_realization["bootCredentialReference"]
    elif options.get("rid"):
        if options["rid"] not in RIDS:
            raise KernelInstallError("KERNEL_RID_UNSUPPORTED", f"Unsupported rid {options['rid']}.", 2)
        if RIDS[options["rid"]]["hostOs"] != host_os:
            raise KernelInstallError("VAULT_SEALED", f"The {options['rid']} target cannot be realized on {host_os}.", 4,
                                     {"targetRid": options["rid"], "hostOs": host_os})
    if reference_name is None:
        reference_name = manifest_boot_reference
        if not reference_name and options.get("estate"):
            reference_name = read_declared_vault_references(options["estate"])["bootCredentialReference"]
    if not isinstance(reference_name, str) or not reference_name:
        raise KernelInstallError(
            "CREDENTIAL_REFERENCE_NOT_DECLARED",
            "provision needs --reference-name, --estate, or an admitted install whose manifest declares bootCredentialReference.",
            4,
        )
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


INSTALL_VERBS = ("install", "verify", "switch", "provision", "accept")
_TEXT_OPTIONS = {
    "--rid": "rid",
    "--output-dir": "outputDir",
    "--source-root": "sourceRoot",
    "--manifest": "manifest",
    "--install-root": "installRoot",
    "--estate": "estate",
    "--kernel-language": "kernelLanguage",
    "--reference-name": "referenceName",
    "--store-locator": "storeLocator",
}
_POSITIVE_INTEGER_OPTIONS = {"--maximum-secret-bytes": "maximumSecretBytes", "--timeout": "timeout"}


def parse_arguments(argv: list[str], mode: str | None = None) -> dict[str, Any]:
    """Parses the installer's options after the verb: one vocabulary for every
    verb, refused at parse as the csharp, java and node carriers refuse it."""
    values: dict[str, Any] = {}
    index = 0
    while index < len(argv):
        token = argv[index]
        index += 1
        if token in ("--help", "-h"):
            values["help"] = True
            continue
        if not token.startswith("--"):
            raise KernelInstallError("USAGE_ERROR", f"Unknown operand {token}. Run --help.", 2)
        option, separator, inline = token.partition("=")
        if option == "--allow-dirty":
            values["allowDirty"] = True
            continue
        if option == "--replace":
            values["replace"] = True
            continue
        if separator:
            value = inline
        elif index < len(argv):
            value = argv[index]
            index += 1
        else:
            raise KernelInstallError("USAGE_ERROR", f"Option {option} requires a value.", 2)
        if option in _TEXT_OPTIONS:
            values[_TEXT_OPTIONS[option]] = value
        elif option == "--deliveries":
            values["deliveries"] = [item.strip() for item in value.split(",") if item.strip()]
        elif option == "--delivery-type":
            if value not in ("process", "resident"):
                raise KernelInstallError("USAGE_ERROR", "--delivery-type must be process or resident.", 2)
            values["deliveryType"] = value
        elif option in _POSITIVE_INTEGER_OPTIONS:
            if not value.isdigit() or int(value) < 1:
                raise KernelInstallError("USAGE_ERROR", f"{option} requires a positive integer.", 2)
            values[_POSITIVE_INTEGER_OPTIONS[option]] = int(value)
        else:
            raise KernelInstallError("USAGE_ERROR", f"Unknown option {option}. Run --help.", 2)
    if mode is not None:
        values["mode"] = mode
    return values


def main(argv: list[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if not arguments or arguments[0] in ("--help", "-h"):
        sys.stdout.write(HELP)
        return 0
    mode = arguments[0] if arguments[0] in INSTALL_VERBS else None
    try:
        options = parse_arguments(arguments[1:] if mode is not None else arguments, mode)
        if options.get("help"):
            sys.stdout.write(HELP)
            return 0
        if mode == "install":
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
        if mode == "verify":
            if not options.get("installRoot"):
                raise KernelInstallError("KERNEL_INSTALL_ROOT_REQUIRED", "--install-root is required.", 2)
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
        if mode == "switch":
            if not options.get("estate"):
                raise KernelInstallError("ESTATE_REQUIRED", "--estate is required.", 2)
            sys.stdout.write(json.dumps(switch_estate(options), indent=2) + "\n")
            return 0
        if mode == "provision":
            sys.stdout.write(json.dumps(provision_kernel(options, _read_secret_from_standard_input()), indent=2) + "\n")
            return 0
        if mode == "accept":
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


# The declared acceptance evaluator lives in its own module: the evaluator is
# generic (declared suite document, declared observed paths, declared
# conditions), and the installer surface re-exports it for callers that reach
# the contract here.
from scenario_kernel.kernel.install.kernel_acceptance import (  # noqa: E402
    ACCEPTANCE_RECEIPT_NAME,
    ACCEPTANCE_RECEIPT_TYPE,
    DEFAULT_ACCEPTANCE_TIMEOUT_MS,
    accept_kernel,
    acceptance_environment,
)


if __name__ == "__main__":
    raise SystemExit(main())
