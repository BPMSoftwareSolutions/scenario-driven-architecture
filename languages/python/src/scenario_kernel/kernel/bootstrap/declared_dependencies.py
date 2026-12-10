"""Declared dependencies, realized when the kernel starts.

A dependency is admitted by its estate declaration: the DEPENDENCY names its
artifacts and their digests, and the estate keeps their bytes. The kernel loads
every admitted dependency of its language before its process-isolation
boundary, never by an image change and never inside a run (product contract,
"declared dependency realization").

For Python the artifacts are wheels. A wheel is kept in the estate as base64
text parts, each a content object addressed by its own sha256. The kernel reads
the dependencies its runtime admits through the boot data-access authority's
declared reads, verifies every part, the whole wheel, its tags against this
interpreter, the safety of every member path and each file's RECORD hash, and
keeps the wheel in a read-only store named by its digest. The store goes on the
import path; the process-isolation boundary then refuses every write, so a run
can import the dependency and change nothing.

A dependency that cannot be realized is reported in the process evidence and
left off the path; the kernel still starts. A store already kept from an earlier
start is verified again before it is used.
"""

from __future__ import annotations

import base64
import binascii
import csv
import hashlib
import importlib
import io
import json
import os
import platform
import re
import shutil
import stat
import sys
import tempfile
import zipfile
from collections.abc import Callable, Mapping, MutableSequence, Sequence
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any

from .data_access import content_bytes

ADMITTED_DEPENDENCIES_READ = "admitted-language-dependencies"
DEPENDENCY_ARTIFACT_READ = "dependency-artifact"
LANGUAGE = "python"
STORE_MARKER = ".sfx-dependency.json"

_INSTALLER_COMMANDS = frozenset({"install", "verify", "switch", "provision", "accept"})
_SHA256 = re.compile(r"^[0-9a-f]{64}$")
_LEGACY_MANYLINUX = {"manylinux1": (2, 5), "manylinux2010": (2, 12), "manylinux2014": (2, 17)}
_SIGNATURES = ("RECORD.jws", "RECORD.p7s")

Read = Callable[..., object]


class DependencyNotRealized(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Interpreter:
    implementation: str
    version: tuple[int, int]
    system: str
    machine: str
    glibc: tuple[int, int] | None

    @classmethod
    def current(cls) -> "Interpreter":
        implementation = {"cpython": "cp", "pypy": "pp"}.get(sys.implementation.name, sys.implementation.name)
        glibc: tuple[int, int] | None = None
        try:
            libc = os.confstr("CS_GNU_LIBC_VERSION") if hasattr(os, "confstr") else None
        except (OSError, ValueError):
            libc = None
        found = re.search(r"(\d+)\.(\d+)", libc or "")
        if found is None and sys.platform.startswith("linux"):
            name, version = platform.libc_ver()
            found = re.search(r"(\d+)\.(\d+)", version) if name == "glibc" else None
        if found is not None:
            glibc = (int(found.group(1)), int(found.group(2)))
        machine = platform.machine().lower()
        machine = {"amd64": "x86_64", "arm64": "aarch64"}.get(machine, machine) if sys.platform.startswith("linux") else machine
        system = "linux" if sys.platform.startswith("linux") else ("windows" if sys.platform == "win32" else sys.platform)
        return cls(implementation, (sys.version_info[0], sys.version_info[1]), system, machine, glibc)


def wheel_tags(file: str) -> list[tuple[str, str, str]]:
    """The (python, abi, platform) tags a wheel's file name declares, its compressed tag sets expanded."""

    if not file.endswith(".whl"):
        raise DependencyNotRealized("WHEEL_FILE_NAME_INVALID")
    parts = file[: -len(".whl")].split("-")
    if len(parts) not in (5, 6):
        raise DependencyNotRealized("WHEEL_FILE_NAME_INVALID")
    pythons, abis, platforms = parts[-3].split("."), parts[-2].split("."), parts[-1].split(".")
    return [(python, abi, plat) for python in pythons for abi in abis for plat in platforms]


def _python_supported(python: str, abi: str, interpreter: Interpreter) -> bool:
    major, minor = interpreter.version
    exact = f"{interpreter.implementation}{major}{minor}"
    if abi == "abi3":
        found = re.fullmatch(r"cp(\d)(\d+)", python)
        return (interpreter.implementation == "cp" and found is not None and int(found.group(1)) == major
                and int(found.group(2)) <= minor)
    if abi not in ("none", exact):
        return False
    return python in (exact, f"py{major}{minor}", f"py{major}") or (abi == "none" and python == f"py{major}")


def _platform_supported(plat: str, interpreter: Interpreter) -> bool:
    if plat == "any":
        return True
    if interpreter.system == "linux":
        if interpreter.glibc is None:
            return False
        found = re.fullmatch(r"manylinux_(\d+)_(\d+)_(.+)", plat)
        if found is not None:
            needed = (int(found.group(1)), int(found.group(2)))
            return found.group(3) == interpreter.machine and needed <= interpreter.glibc
        for legacy, needed in _LEGACY_MANYLINUX.items():
            if plat == f"{legacy}_{interpreter.machine}":
                return needed <= interpreter.glibc
        return False
    if interpreter.system == "windows":
        return plat == {"amd64": "win_amd64", "x86": "win32", "arm64": "win_arm64"}.get(interpreter.machine)
    return False


def wheel_supported(file: str, interpreter: Interpreter) -> bool:
    return any(_python_supported(python, abi, interpreter) and _platform_supported(plat, interpreter)
               for python, abi, plat in wheel_tags(file))


def _rows(result: object) -> list[Mapping[str, Any]]:
    recordsets = result.get("recordsets") if isinstance(result, Mapping) else None
    rows = recordsets[0] if isinstance(recordsets, list) and recordsets else []
    return [row for row in rows if isinstance(row, Mapping)] if isinstance(rows, list) else []


def _json(value: object) -> object:
    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return None
    return value


def _sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _declared_digest(value: object) -> str | None:
    text = str(value).lower().removeprefix("sha256:") if isinstance(value, str) else ""
    return text if _SHA256.fullmatch(text) else None


def _record_digest(entry: str) -> bytes | None:
    algorithm, _, encoded = entry.partition("=")
    if algorithm != "sha256" or not encoded:
        return None
    try:
        return base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4))
    except (binascii.Error, ValueError):
        return None


def _safe_member(name: str) -> PurePosixPath:
    if not name or "\\" in name or name.startswith("/") or ":" in name.split("/", 1)[0]:
        raise DependencyNotRealized("WHEEL_MEMBER_UNSAFE")
    path = PurePosixPath(name)
    if any(part in ("", ".", "..") for part in path.parts):
        raise DependencyNotRealized("WHEEL_MEMBER_UNSAFE")
    return path


def _record(archive: zipfile.ZipFile, members: Sequence[str]) -> tuple[str, dict[str, tuple[bytes, int | None]]]:
    records = [name for name in members if re.fullmatch(r"[^/]+\.dist-info/RECORD", name)]
    if len(records) != 1:
        raise DependencyNotRealized("WHEEL_RECORD_MISSING")
    lines = archive.read(records[0]).decode("utf-8").splitlines()
    recorded: dict[str, tuple[bytes, int | None]] = {}
    for line in lines:
        if not line.strip():
            continue
        fields = next(csv.reader([line]))
        if len(fields) != 3:
            raise DependencyNotRealized("WHEEL_RECORD_MISMATCH")
        name, hash_entry, size = fields
        if name == records[0] or name.endswith(_SIGNATURES):
            continue
        digest = _record_digest(hash_entry)
        if digest is None:
            raise DependencyNotRealized("WHEEL_RECORD_MISMATCH")
        recorded[name] = (digest, int(size) if size.isdigit() else None)
    return records[0], recorded


def _destination(name: str) -> PurePosixPath | None:
    """Where a wheel member lives in the store: purelib and platlib data at the root, other schemes not at all."""

    path = PurePosixPath(name)
    first = path.parts[0]
    if first.endswith(".data") and len(path.parts) > 2:
        return PurePosixPath(*path.parts[2:]) if path.parts[1] in ("purelib", "platlib") else None
    return path


def _verified_wheel(wheel: bytes) -> tuple[zipfile.ZipFile, list[str]]:
    try:
        archive = zipfile.ZipFile(io.BytesIO(wheel))
    except zipfile.BadZipFile as error:
        raise DependencyNotRealized("WHEEL_ARCHIVE_INVALID") from error
    members = [info.filename for info in archive.infolist() if not info.is_dir()]
    for name in [info.filename for info in archive.infolist()]:
        _safe_member(name.rstrip("/") if name.endswith("/") else name)
    record_name, recorded = _record(archive, members)
    listed = {name for name in members if name != record_name and not name.endswith(_SIGNATURES)}
    if listed != set(recorded):
        raise DependencyNotRealized("WHEEL_RECORD_MISMATCH")
    for name in listed:
        data = archive.read(name)
        digest, size = recorded[name]
        if hashlib.sha256(data).digest() != digest or (size is not None and size != len(data)):
            raise DependencyNotRealized("WHEEL_RECORD_MISMATCH")
    return archive, members


def _store_verified(store: Path, sha256: str) -> bool:
    """A kept store is used only when its marker names this wheel and every file its RECORD names still matches."""

    try:
        marker = json.loads((store / STORE_MARKER).read_text(encoding="utf-8"))
        if not isinstance(marker, Mapping) or marker.get("sha256") != sha256:
            return False
        files = marker.get("files")
        if not isinstance(files, Mapping) or not files:
            return False
        for relative, digest in files.items():
            if hashlib.sha256((store / _safe_member(str(relative))).read_bytes()).hexdigest() != digest:
                return False
        return True
    except (OSError, ValueError, DependencyNotRealized):
        return False


def _writable(path: Path) -> None:
    for root, _directories, files in os.walk(path):
        os.chmod(root, stat.S_IRWXU)
        for name in files:
            os.chmod(os.path.join(root, name), stat.S_IRUSR | stat.S_IWUSR)


def _remove(path: Path) -> None:
    if not path.exists():
        return
    try:
        _writable(path)
        shutil.rmtree(path)
    except OSError:
        pass


def _read_only(path: Path) -> None:
    for root, _directories, files in os.walk(path, topdown=False):
        for name in files:
            os.chmod(os.path.join(root, name), stat.S_IRUSR | stat.S_IRGRP | stat.S_IROTH)
        os.chmod(root, stat.S_IRUSR | stat.S_IXUSR | stat.S_IRGRP | stat.S_IXGRP | stat.S_IROTH | stat.S_IXOTH)


def _read_wheel(read: Read, wheel: Mapping[str, Any], sha256: str) -> bytes:
    parts = wheel.get("parts")
    if not isinstance(parts, list) or not parts:
        raise DependencyNotRealized("WHEEL_ARTIFACTS_NOT_DECLARED")
    text = bytearray()
    for part in parts:
        digest = _declared_digest(part.get("sha256")) if isinstance(part, Mapping) else None
        if digest is None:
            raise DependencyNotRealized("WHEEL_ARTIFACTS_NOT_DECLARED")
        rows = _rows(read(DEPENDENCY_ARTIFACT_READ, {"digest": digest}))
        if not rows:
            raise DependencyNotRealized("ARTIFACT_NOT_RETAINED")
        data = content_bytes(rows[0].get("content_bytes"))
        declared_bytes = part.get("bytes")
        if _sha256(data) != digest or (isinstance(declared_bytes, int) and declared_bytes != len(data)):
            raise DependencyNotRealized("PART_DIGEST_MISMATCH")
        text.extend(data)
    try:
        wheel_bytes = base64.b64decode(bytes(text), validate=True)
    except (binascii.Error, ValueError) as error:
        raise DependencyNotRealized("WHEEL_DIGEST_MISMATCH") from error
    size = wheel.get("size")
    if _sha256(wheel_bytes) != sha256 or (isinstance(size, int) and size != len(wheel_bytes)):
        raise DependencyNotRealized("WHEEL_DIGEST_MISMATCH")
    return wheel_bytes


def _extract(wheel_bytes: bytes, store: Path, sha256: str) -> None:
    archive, members = _verified_wheel(wheel_bytes)
    staging = Path(tempfile.mkdtemp(prefix=f".{sha256[:16]}.", dir=store.parent))
    try:
        files: dict[str, str] = {}
        for name in members:
            destination = _destination(name)
            if destination is None:
                continue
            data = archive.read(name)
            target = staging.joinpath(*destination.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            files[destination.as_posix()] = _sha256(data)
        (staging / STORE_MARKER).write_text(json.dumps({"sha256": sha256, "files": files}, sort_keys=True), encoding="utf-8")
        _read_only(staging)
        try:
            os.rename(staging, store)
        except OSError:
            # Another kernel kept the same wheel first: its store is used once verified.
            if not _store_verified(store, sha256):
                raise
    finally:
        _remove(staging)


def _realize_wheel(read: Read, wheel: Mapping[str, Any], store_root: Path, interpreter: Interpreter) -> dict[str, Any]:
    sha256 = _declared_digest(wheel.get("sha256"))
    file = wheel.get("file")
    if sha256 is None or not isinstance(file, str):
        raise DependencyNotRealized("WHEEL_ARTIFACTS_NOT_DECLARED")
    if not wheel_supported(file, interpreter):
        raise DependencyNotRealized("WHEEL_TAG_NOT_SUPPORTED")
    store = store_root / sha256
    how = "verified"
    if not _store_verified(store, sha256):
        if store.exists():
            _remove(store)
        wheel_bytes = _read_wheel(read, wheel, sha256)
        _extract(wheel_bytes, store, sha256)
        how = "extracted"
    return {"file": file, "sha256": sha256, "store": str(store), "how": how}


def _error_code(error: BaseException) -> str:
    return error.args[0] if error.args and isinstance(error.args[0], str) and error.args[0] else type(error).__name__


def realize_admitted_dependencies(
    read: Read,
    *,
    store_root: Path | None = None,
    path: MutableSequence[str] | None = None,
    interpreter: Interpreter | None = None,
) -> dict[str, Any]:
    """Realize every dependency the estate admits for Python; answer the evidence of what was realized."""

    root = Path(store_root) if store_root is not None else Path(tempfile.gettempdir()) / "sfx-python-dependencies"
    import_path = path if path is not None else sys.path
    running = interpreter if interpreter is not None else Interpreter.current()
    evidence: dict[str, Any] = {"language": LANGUAGE, "store": str(root), "realized": [], "unrealized": []}
    try:
        rows = _rows(read(ADMITTED_DEPENDENCIES_READ, {"language": LANGUAGE}))
    except Exception as error:  # noqa: BLE001 - an estate that declares no read leaves nothing realized
        evidence["code"] = _error_code(error)
        return evidence
    for row in rows:
        dependency_id = str(row.get("declared_id"))
        source = _json(row.get("source_json"))
        if not isinstance(source, Mapping) or "wheels" not in source:
            # The runtime resolves it itself (a standard library module): nothing to realize.
            continue
        wheels = source.get("wheels")
        try:
            if not isinstance(wheels, list) or not wheels or not all(isinstance(wheel, Mapping) for wheel in wheels):
                raise DependencyNotRealized("WHEEL_ARTIFACTS_NOT_DECLARED")
            root.mkdir(parents=True, exist_ok=True)
            realized = [_realize_wheel(read, wheel, root, running) for wheel in wheels]
        except DependencyNotRealized as error:
            evidence["unrealized"].append({"dependencyId": dependency_id, "code": f"DEPENDENCY_NOT_REALIZED:{dependency_id}:{error.code}"})
            continue
        except Exception as error:  # noqa: BLE001 - one dependency's failure never stops the kernel
            evidence["unrealized"].append(
                {"dependencyId": dependency_id, "code": f"DEPENDENCY_NOT_REALIZED:{dependency_id}:{_error_code(error)}"})
            continue
        for wheel in realized:
            if wheel["store"] not in import_path:
                import_path.append(wheel["store"])
        evidence["realized"].append({
            "dependencyId": dependency_id,
            "definitionDigest": row.get("definition_digest"),
            "wheels": realized,
        })
    if evidence["realized"]:
        importlib.invalidate_caches()
    return evidence


def entry_delivers(argv: Sequence[str]) -> bool:
    """Whether the physical entry will deliver: every carrier but the installer commands and help."""

    arguments = list(argv)
    if not arguments or arguments[0] in _INSTALLER_COMMANDS:
        return False
    return not any(argument in ("--help", "-h") for argument in arguments)
