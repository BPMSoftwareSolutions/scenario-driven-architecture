"""In-memory loading provider for native Python scenario bodies.

This is the Python embodiment of the memory scenario loader. A scenario body is
a set of source modules carried as ``plan.files`` (relative path, content and
``sha256`` digest). The source is compiled unchanged; only its storage and
import boundary differ. Modules are resolved from an in-memory resource map
instead of the filesystem, and every resource read is retained as access
evidence. This is not a security sandbox or an admitted replacement for the
estate execution surface.
"""

from __future__ import annotations

import hashlib
import importlib
import importlib.machinery
import re
import sys
import tomllib
import types
from collections.abc import Callable, Mapping, Sequence
from importlib.abc import Loader, MetaPathFinder
from importlib.metadata import PackageNotFoundError, version as installed_version
from typing import Any, TypedDict

ORIGIN = "sidefx-memory://body/"
_ROOT_PACKAGE = "_sda_memory"


class MemoryFile(TypedDict):
    relativePath: str
    content: str
    digest: str


class MemoryResourceAccess(TypedDict):
    kind: str
    id: str
    digest: str


class MemoryModuleEvidence(TypedDict):
    id: str
    digest: str


class MemoryExternalDependency(TypedDict):
    name: str
    version: str


class MemoryScenario(TypedDict):
    create_scenario: Callable[..., Any]
    accesses: list[MemoryResourceAccess]
    modules: list[MemoryModuleEvidence]
    external_dependencies: list[MemoryExternalDependency]


def _hash(content: str) -> str:
    return "sha256:" + hashlib.sha256(content.encode("utf-8")).hexdigest()


def _resource_id(relative_path: str) -> str:
    if ".." in relative_path.split("/") or relative_path.startswith("/"):
        raise RuntimeError("MEMORY_RESOURCE_PATH_INVALID")
    if "?" in relative_path or "#" in relative_path:
        raise RuntimeError("MEMORY_RESOURCE_PATH_INVALID")
    return ORIGIN + relative_path


def _segment(segment: str) -> str:
    out: list[str] = []
    for char in segment:
        if char.isascii() and char.isalnum() and not (not out and char.isdigit()):
            out.append(char)
        else:
            out.append("_x" + format(ord(char), "x"))
    name = "".join(out) or "_"
    return name


def _module_name(relative_path: str) -> str | None:
    if not relative_path.endswith(".py"):
        return None
    stem = relative_path[: -len(".py")]
    parts = [part for part in stem.split("/") if part]
    if parts and parts[-1] == "__init__":
        parts = parts[:-1]
    if not parts:
        return None
    return ".".join([_ROOT_PACKAGE, *(_segment(part) for part in parts)])


def _package_names(module_names: Sequence[str]) -> set[str]:
    packages = {_ROOT_PACKAGE}
    for name in module_names:
        parts = name.split(".")
        for index in range(1, len(parts)):
            packages.add(".".join(parts[:index]))
    return packages


class _SourceLoader(Loader):
    def __init__(self, source: str, identifier: str) -> None:
        self._source = source
        self._identifier = identifier

    def exec_module(self, module: types.ModuleType) -> None:
        module.__dict__.setdefault("__file__", self._identifier)
        code = compile(self._source, self._identifier, "exec")
        exec(code, module.__dict__)


class _PackageLoader(Loader):
    def exec_module(self, module: types.ModuleType) -> None:
        module.__dict__.setdefault("__path__", [])


class _BuiltinLoader(Loader):
    def __init__(self, values: Mapping[str, Any]) -> None:
        self._values = values

    def exec_module(self, module: types.ModuleType) -> None:
        for name, value in self._values.items():
            setattr(module, name, value)


class _MemoryFinder(MetaPathFinder):
    def __init__(
        self,
        resources: Mapping[str, tuple[str, str, bool]],
        packages: set[str],
        builtins: Mapping[str, Mapping[str, Any]],
        record: Callable[[str, str], None],
    ) -> None:
        self._resources = resources
        self._packages = packages
        self._builtins = builtins
        self._record = record

    def find_spec(
        self,
        fullname: str,
        path: Sequence[str] | None = None,
        target: types.ModuleType | None = None,
    ) -> importlib.machinery.ModuleSpec | None:
        if fullname in self._resources:
            identifier, source, is_package = self._resources[fullname]
            self._record(identifier, _hash(source))
            return importlib.machinery.ModuleSpec(
                fullname,
                _SourceLoader(source, identifier),
                origin=identifier,
                is_package=is_package,
            )
        if fullname in self._packages:
            return importlib.machinery.ModuleSpec(fullname, _PackageLoader(), is_package=True)
        if fullname in self._builtins:
            return importlib.machinery.ModuleSpec(fullname, _BuiltinLoader(self._builtins[fullname]))
        return None


def _memory_file_system(resource: Callable[[str], MemoryFile]) -> dict[str, Any]:
    def read_file_sync(reference: str, encoding: str | None = "utf-8") -> str | bytes:
        content = resource(reference)["content"]
        return content if encoding is None else content.encode(encoding).decode(encoding)

    return {"read_file_sync": read_file_sync, "readFileSync": read_file_sync}


def _normalize_distribution(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def _parse_requirement(requirement: str) -> tuple[str, str | None]:
    text = requirement.split(";", 1)[0].strip()
    match = re.match(r"^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(?:==\s*([^\s,]+))?", text)
    if match is None:
        raise RuntimeError("MEMORY_EXTERNAL_DEPENDENCY_UNPARSEABLE:" + requirement)
    return _normalize_distribution(match.group(1)), match.group(2)


def _declared_dependencies(files: Mapping[str, MemoryFile]) -> list[tuple[str, str | None]]:
    declared: list[tuple[str, str | None]] = []
    for file in files.values():
        if file["relativePath"].endswith("/body/pyproject.toml"):
            project = tomllib.loads(file["content"]).get("project") or {}
            for requirement in project.get("dependencies") or []:
                declared.append(_parse_requirement(str(requirement)))
        elif file["relativePath"].endswith("/body/requirements.txt"):
            for line in file["content"].splitlines():
                stripped = line.strip()
                if stripped and not stripped.startswith("#"):
                    declared.append(_parse_requirement(stripped))
    return declared


def _external_dependencies(
    files: Mapping[str, MemoryFile], plan: Mapping[str, Any]
) -> tuple[list[MemoryExternalDependency], dict[str, Mapping[str, Any]]]:
    admitted = {
        _normalize_distribution(str(entry["name"])): entry
        for entry in plan.get("admittedExternalDependencies") or []
    }
    evidence: list[MemoryExternalDependency] = []
    for name, pinned in _declared_dependencies(files):
        entry = admitted.get(name)
        if entry is None:
            raise RuntimeError("MEMORY_EXTERNAL_DEPENDENCY_NOT_ADMITTED:" + name)
        try:
            observed = installed_version(name)
        except PackageNotFoundError as error:
            raise RuntimeError("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + name) from error
        if (pinned is not None and observed != pinned) or (
            entry.get("version") is not None and observed != str(entry["version"])
        ):
            raise RuntimeError("MEMORY_EXTERNAL_DEPENDENCY_VERSION_MISMATCH:" + name)
        evidence.append({"name": name, "version": observed})
    return evidence, admitted


async def load_memory_scenario(plan: Mapping[str, Any]) -> MemoryScenario:
    files: dict[str, MemoryFile] = {}
    for candidate in plan["files"]:
        if "/body/" not in candidate["relativePath"]:
            continue
        identifier = _resource_id(candidate["relativePath"])
        if identifier in files:
            raise RuntimeError("MEMORY_RESOURCE_COLLISION")
        if _hash(candidate["content"]) != candidate["digest"]:
            raise RuntimeError("MEMORY_RESOURCE_DIGEST_MISMATCH:" + candidate["relativePath"])
        files[identifier] = dict(candidate)

    accesses: list[MemoryResourceAccess] = []
    loaded: dict[str, str] = {}

    def resource(reference: str) -> MemoryFile:
        identifier = str(reference)
        file = files.get(identifier)
        if file is None:
            raise RuntimeError("MEMORY_RESOURCE_UNAVAILABLE:" + identifier)
        accesses.append({"kind": "resource", "id": identifier, "digest": file["digest"]})
        return file

    external_dependencies, admitted = _external_dependencies(files, plan)

    def create_require(reference: str) -> Callable[[str], Any]:
        resource(reference)

        def bound_require(specifier: str) -> Any:
            name = _normalize_distribution(specifier.split(".")[0])
            if name not in admitted:
                raise RuntimeError("MEMORY_EXTERNAL_DEPENDENCY_UNBOUND:" + specifier)
            version = str(admitted[name].get("version") or "")
            accesses.append({"kind": "installed-dependency", "specifier": specifier, "version": version})
            return importlib.import_module(specifier)

        return bound_require

    builtins: dict[str, dict[str, Any]] = {
        "crypto": {"default": hashlib, **{name: getattr(hashlib, name) for name in dir(hashlib) if not name.startswith("_")}},
        "fs": _memory_file_system(resource),
        "module": {"create_require": create_require, "createRequire": create_require},
    }

    resources: dict[str, tuple[str, str, bool]] = {}
    for identifier, file in files.items():
        name = _module_name(file["relativePath"])
        if name is None:
            continue
        resources[name] = (identifier, file["content"], file["relativePath"].endswith("/__init__.py"))

    def record(identifier: str, digest: str) -> None:
        resource(identifier)
        loaded[identifier] = digest

    finder = _MemoryFinder(resources, _package_names(list(resources)), builtins, record)
    previous_meta_path = list(sys.meta_path)
    displaced = {name: sys.modules.pop(name, None) for name in builtins}
    sys.meta_path.insert(0, finder)
    try:
        entry = next(
            (receipt for receipt in plan["receipts"] if receipt["plan"]["scenarioId"] == plan["selectedScenarioId"]),
            None,
        )
        if entry is None:
            raise RuntimeError("MEMORY_SELECTED_SCENARIO_MISSING")
        entry_relative = entry["base"] + "/body/composition.py"
        entry_name = _module_name(entry_relative)
        if entry_name is not None and entry_name not in resources:
            raise RuntimeError("MEMORY_MODULE_TYPE_UNSUPPORTED:" + ORIGIN + entry_relative)
        if entry_name is None:
            raise RuntimeError("MEMORY_SELECTED_SCENARIO_MISSING")
        root = importlib.import_module(entry_name)
        create_scenario = getattr(root, "create_scenario", None)
        if not callable(create_scenario):
            raise RuntimeError("MEMORY_COMPOSITION_ENTRY_MISSING")
    finally:
        sys.meta_path[:] = previous_meta_path
        for name in [name for name in sys.modules if name == _ROOT_PACKAGE or name.startswith(_ROOT_PACKAGE + ".")]:
            del sys.modules[name]
        for name, module in displaced.items():
            if module is not None:
                sys.modules[name] = module
    return {
        "create_scenario": create_scenario,
        "accesses": accesses,
        "modules": [{"id": identifier, "digest": digest} for identifier, digest in loaded.items()],
        "external_dependencies": external_dependencies,
    }
