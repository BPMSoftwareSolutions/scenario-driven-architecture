"""A dependency is admitted by its estate declaration and realized by the kernel when it starts.

The estate keeps each wheel a dependency declares as digest-pinned parts. Before
the process-isolation boundary the kernel reads the dependencies its language's
runtime admits, verifies every part, the whole wheel and each file its RECORD
names, keeps the wheel in a read-only store and puts that store on the import
path. Nothing is installed in a run, and a dependency that cannot be realized is
reported, never half-loaded.
"""

from __future__ import annotations

import base64
import hashlib
import importlib
import io
import json
import os
import stat
import subprocess
import sys
import zipfile
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import declared_dependencies as realizer

from .repository_paths import REPOSITORY_ROOT

_PART_SIZE = 96


def _record_hash(data: bytes) -> str:
    return "sha256=" + base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b"=").decode("ascii")


def _wheel(module: str, members: Mapping[str, bytes], *, record_override: Mapping[str, bytes] | None = None) -> bytes:
    dist_info = f"{module}-1.0.dist-info"
    files = dict(members)
    files[f"{dist_info}/WHEEL"] = b"Wheel-Version: 1.0\nRoot-Is-Purelib: true\nTag: py3-none-any\n"
    files[f"{dist_info}/METADATA"] = f"Metadata-Version: 2.1\nName: {module}\nVersion: 1.0\n".encode()
    recorded = {**files, **(record_override or {})}
    record = "".join(f"{name},{_record_hash(data)},{len(data)}\n" for name, data in recorded.items())
    record += f"{dist_info}/RECORD,,\n"
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
        archive.writestr(f"{dist_info}/RECORD", record)
    return buffer.getvalue()


class _Estate:
    """The two declared reads, answered from declarations the test makes."""

    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []
        self.artifacts: dict[str, bytes] = {}
        self.reads: list[tuple[str, object]] = []
        self.declared = {realizer.ADMITTED_DEPENDENCIES_READ, realizer.DEPENDENCY_ARTIFACT_READ}

    def declare(self, dependency_id: str, wheel: bytes, *, file: str | None = None, parts: bool = True,
                part_text: Mapping[int, bytes] | None = None, wheel_sha256: str | None = None) -> str:
        sha = wheel_sha256 or hashlib.sha256(wheel).hexdigest()
        text = base64.b64encode(wheel)
        declared_parts = []
        for index, start in enumerate(range(0, len(text), _PART_SIZE)):
            chunk = text[start:start + _PART_SIZE]
            digest = hashlib.sha256(chunk).hexdigest()
            self.artifacts[digest] = (part_text or {}).get(index, chunk)
            declared_parts.append({"artifactKind": f"python-wheel-part:{sha}:{index}", "sha256": digest, "bytes": len(chunk)})
        wheel_entry: dict[str, Any] = {
            "package": dependency_id, "version": "1.0", "file": file or f"{dependency_id}-1.0-py3-none-any.whl",
            "sha256": sha, "size": len(wheel), "tag": "py3-none-any",
        }
        if parts:
            wheel_entry["parts"] = declared_parts
        self.rows.append({
            "declared_id": dependency_id,
            "namespace_id": "sidefx:dependencies",
            "definition_digest": "sha256:" + hashlib.sha256(dependency_id.encode()).hexdigest(),
            "runtime_json": json.dumps({"package": "importlib", "export": "import_module", "modules": [dependency_id]}),
            "source_json": json.dumps({"wheels": [wheel_entry]}),
        })
        return sha

    def read(self, read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        self.reads.append((read_id, input_value))
        if read_id not in self.declared:
            raise RuntimeError("DATA_ACCESS_READ_NOT_DECLARED:" + read_id)
        if read_id == realizer.ADMITTED_DEPENDENCIES_READ:
            assert input_value == {"language": "python"}
            return {"recordsets": [list(self.rows)]}
        assert isinstance(input_value, Mapping)
        digest = str(input_value["digest"])
        content = self.artifacts.get(digest)
        rows = [] if content is None else [{"content_digest": digest, "byte_length": len(content), "content_bytes": content}]
        return {"recordsets": [rows]}


@pytest.fixture()
def path_entries() -> Iterator[list[str]]:
    entries: list[str] = []
    yield entries
    for entry in entries:
        while entry in sys.path:
            sys.path.remove(entry)
    for name in [name for name in sys.modules if name.startswith("sfxprobe")]:
        del sys.modules[name]


def _realize(estate: _Estate, store: Path, entries: list[str]) -> dict[str, Any]:
    evidence = realizer.realize_admitted_dependencies(estate.read, store_root=store, path=entries)
    for entry in entries:
        if entry not in sys.path:
            sys.path.append(entry)
    importlib.invalidate_caches()
    return evidence


def test_a_declared_wheel_is_realized_into_a_read_only_store_on_the_import_path(tmp_path: Path, path_entries: list[str]) -> None:
    estate = _Estate()
    sha = estate.declare("sfxprobe", _wheel("sfxprobe", {"sfxprobe/__init__.py": b"VALUE = 42\n"}))

    evidence = _realize(estate, tmp_path, path_entries)

    store = tmp_path / sha
    assert evidence["language"] == "python"
    assert evidence["unrealized"] == []
    assert evidence["realized"] == [{
        "dependencyId": "sfxprobe",
        "definitionDigest": estate.rows[0]["definition_digest"],
        "wheels": [{"file": "sfxprobe-1.0-py3-none-any.whl", "sha256": sha, "store": str(store), "how": "extracted"}],
    }]
    assert path_entries == [str(store)]
    assert importlib.import_module("sfxprobe").VALUE == 42
    assert not os.access(store / "sfxprobe" / "__init__.py", os.W_OK)
    assert stat.S_IMODE((store / "sfxprobe" / "__init__.py").stat().st_mode) & 0o222 == 0
    assert [read_id for read_id, _ in estate.reads].count(realizer.DEPENDENCY_ARTIFACT_READ) == len(
        json.loads(estate.rows[0]["source_json"])["wheels"][0]["parts"])


def test_a_kept_store_is_verified_again_without_reading_its_parts(tmp_path: Path, path_entries: list[str]) -> None:
    estate = _Estate()
    sha = estate.declare("sfxprobe", _wheel("sfxprobe", {"sfxprobe/__init__.py": b"VALUE = 7\n"}))
    _realize(estate, tmp_path, [])
    estate.reads.clear()

    evidence = _realize(estate, tmp_path, path_entries)

    assert evidence["realized"][0]["wheels"][0]["how"] == "verified"
    assert [read_id for read_id, _ in estate.reads] == [realizer.ADMITTED_DEPENDENCIES_READ]
    assert path_entries == [str(tmp_path / sha)]
    assert importlib.import_module("sfxprobe").VALUE == 7


def test_a_kept_store_that_diverged_is_realized_again(tmp_path: Path, path_entries: list[str]) -> None:
    estate = _Estate()
    sha = estate.declare("sfxprobe", _wheel("sfxprobe", {"sfxprobe/__init__.py": b"VALUE = 9\n"}))
    _realize(estate, tmp_path, [])
    module = tmp_path / sha / "sfxprobe" / "__init__.py"
    module.chmod(0o644)
    module.write_bytes(b"VALUE = 'tampered'\n")

    evidence = _realize(estate, tmp_path, path_entries)

    assert evidence["realized"][0]["wheels"][0]["how"] == "extracted"
    assert importlib.import_module("sfxprobe").VALUE == 9


@pytest.mark.parametrize(
    ("case", "code"),
    [
        ("part", "PART_DIGEST_MISMATCH"),
        ("wheel", "WHEEL_DIGEST_MISMATCH"),
        ("record", "WHEEL_RECORD_MISMATCH"),
        ("unsafe", "WHEEL_MEMBER_UNSAFE"),
        ("tag", "WHEEL_TAG_NOT_SUPPORTED"),
        ("parts", "WHEEL_ARTIFACTS_NOT_DECLARED"),
        ("retained", "ARTIFACT_NOT_RETAINED"),
    ],
)
def test_a_dependency_that_cannot_be_verified_is_reported_and_never_loaded(
        tmp_path: Path, path_entries: list[str], case: str, code: str) -> None:
    estate = _Estate()
    members = {"sfxprobe/__init__.py": b"VALUE = 1\n"}
    if case == "part":
        estate.declare("sfxprobe", _wheel("sfxprobe", members), part_text={0: b"QUJD" * 24})
    elif case == "wheel":
        estate.declare("sfxprobe", _wheel("sfxprobe", members), wheel_sha256="0" * 64)
    elif case == "record":
        estate.declare("sfxprobe", _wheel("sfxprobe", members, record_override={"sfxprobe/__init__.py": b"VALUE = 2\n"}))
    elif case == "unsafe":
        estate.declare("sfxprobe", _wheel("sfxprobe", {**members, "../outside.py": b"x = 1\n"}))
    elif case == "tag":
        estate.declare("sfxprobe", _wheel("sfxprobe", members), file="sfxprobe-1.0-cp27-cp27m-win32.whl")
    elif case == "parts":
        estate.declare("sfxprobe", _wheel("sfxprobe", members), parts=False)
    else:
        estate.declare("sfxprobe", _wheel("sfxprobe", members))
        estate.artifacts.pop(next(iter(estate.artifacts)))

    evidence = _realize(estate, tmp_path, path_entries)

    assert evidence["realized"] == []
    assert evidence["unrealized"] == [{"dependencyId": "sfxprobe", "code": "DEPENDENCY_NOT_REALIZED:sfxprobe:" + code}]
    assert path_entries == []
    assert [entry.name for entry in tmp_path.iterdir()] == []
    with pytest.raises(ModuleNotFoundError):
        importlib.import_module("sfxprobe")


def test_a_dependency_the_runtime_resolves_itself_needs_nothing_realized(tmp_path: Path, path_entries: list[str]) -> None:
    estate = _Estate()
    estate.rows.append({
        "declared_id": "cpython-statistics-v1", "namespace_id": "sidefx:dependencies",
        "definition_digest": "sha256:" + "2" * 64,
        "runtime_json": json.dumps({"package": "importlib", "export": "import_module"}),
        "source_json": json.dumps({"url": "https://docs.python.org/3/library/statistics.html"}),
    })

    evidence = _realize(estate, tmp_path, path_entries)

    assert evidence["realized"] == [] and evidence["unrealized"] == []
    assert [read_id for read_id, _ in estate.reads] == [realizer.ADMITTED_DEPENDENCIES_READ]
    assert path_entries == []


def test_one_dependency_failing_leaves_the_others_realized(tmp_path: Path, path_entries: list[str]) -> None:
    estate = _Estate()
    estate.declare("sfxprobe_bad", _wheel("sfxprobe_bad", {"sfxprobe_bad/__init__.py": b""}), wheel_sha256="1" * 64)
    sha = estate.declare("sfxprobe", _wheel("sfxprobe", {"sfxprobe/__init__.py": b"VALUE = 3\n"}))

    evidence = _realize(estate, tmp_path, path_entries)

    assert [entry["dependencyId"] for entry in evidence["realized"]] == ["sfxprobe"]
    assert evidence["unrealized"] == [
        {"dependencyId": "sfxprobe_bad", "code": "DEPENDENCY_NOT_REALIZED:sfxprobe_bad:WHEEL_DIGEST_MISMATCH"}]
    assert path_entries == [str(tmp_path / sha)]


def test_an_authority_that_declares_no_dependency_read_reports_it_and_the_kernel_goes_on(
        tmp_path: Path, path_entries: list[str]) -> None:
    estate = _Estate()
    estate.declared = set()

    evidence = _realize(estate, tmp_path, path_entries)

    assert evidence == {
        "language": "python", "store": str(tmp_path), "realized": [], "unrealized": [],
        "code": "DATA_ACCESS_READ_NOT_DECLARED:" + realizer.ADMITTED_DEPENDENCIES_READ,
    }
    assert path_entries == []


@pytest.mark.parametrize(
    "file",
    [
        "numpy-2.2.6-cp312-cp312-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
        "markdown-3.7-py3-none-any.whl",
        "nh3-0.2.20-cp38-abi3-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
    ],
)
def test_a_linux_interpreter_supports_the_tags_its_wheels_declare(file: str) -> None:
    interpreter = realizer.Interpreter(implementation="cp", version=(3, 12), system="linux", machine="x86_64", glibc=(2, 35))
    assert realizer.wheel_supported(file, interpreter)


@pytest.mark.parametrize(
    "file",
    [
        "numpy-2.2.6-cp311-cp311-manylinux_2_17_x86_64.manylinux2014_x86_64.whl",
        "numpy-2.2.6-cp312-cp312-manylinux_2_39_x86_64.whl",
        "numpy-2.2.6-cp312-cp312-manylinux_2_17_aarch64.manylinux2014_aarch64.whl",
        "numpy-2.2.6-cp312-cp312-musllinux_1_2_x86_64.whl",
        "numpy-2.2.6-cp312-cp312-win_amd64.whl",
        "thing-1.0-cp313-abi3-manylinux_2_17_x86_64.whl",
    ],
)
def test_a_linux_interpreter_refuses_tags_it_cannot_load(file: str) -> None:
    interpreter = realizer.Interpreter(implementation="cp", version=(3, 12), system="linux", machine="x86_64", glibc=(2, 35))
    assert not realizer.wheel_supported(file, interpreter)


def test_the_entry_realizes_dependencies_before_it_installs_the_write_boundary() -> None:
    environment = dict(os.environ)
    source_root = str(REPOSITORY_ROOT / "languages" / "python" / "src")
    existing = environment.get("PYTHONPATH")
    environment["PYTHONPATH"] = source_root if not existing else source_root + os.pathsep + existing
    script = """
import json, sys
from scenario_kernel.kernel.bootstrap import entry
order = []
entry.realize_declared_dependencies_for_entry = lambda argv: (order.append('realize'), {'realized': []})[1]
def hook(root):
    order.append('boundary')
    return {'childCalls': []}
entry.restrict_memory_process = hook
def deliver(argv):
    order.append('deliver')
    print(json.dumps({'order': order, 'evidence': entry._PROCESS_EVIDENCE}))
    return 0
entry.run_kernel_entry = deliver
raise SystemExit(entry.main(['--resident-envelopes']))
"""
    result = subprocess.run([sys.executable, "-c", script], env=environment, capture_output=True, timeout=30, stdin=subprocess.DEVNULL)
    assert result.returncode == 0, result.stderr.decode("utf-8", errors="replace")
    answer = json.loads(result.stdout.decode("utf-8").strip())
    assert answer["order"] == ["realize", "boundary", "deliver"]
    assert answer["evidence"]["dependencies"] == {"realized": []}


@pytest.mark.parametrize("argv", [["install", "--rid", "linux-x64"], ["--help"], ["verify"]])
def test_the_entry_realizes_nothing_for_an_installer_or_help_command(argv: list[str]) -> None:
    assert realizer.entry_delivers(argv) is False


@pytest.mark.parametrize("argv", [["--resident-envelopes"], ["--stdin-envelope"], ["observe", "capability", "x", "--input", "{}"]])
def test_the_entry_realizes_for_every_delivering_carrier(argv: list[str]) -> None:
    assert realizer.entry_delivers(argv) is True
