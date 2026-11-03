"""The Python target's admitted mechanic registry.

A Port that names a platform mechanic by ``platformCapabilityId`` carries no
module path; the boot resolves the per-language implementation from the
registry. The registry is declared authority; this loader only reads it.
"""

from __future__ import annotations

import importlib
import importlib.util
import inspect
import json
import sys
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import TYPE_CHECKING, Any

from .released_credentials import PROCESS_CREDENTIALS

if TYPE_CHECKING:
    from scenario_kernel.platform.execution_graph import Provider

MECHANIC_REGISTRY_REF = "kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json"

_REGISTRIES: dict[str, dict[str, Any]] = {}


def _merge_registry(built_in: Mapping[str, Any], host: Mapping[str, Any]) -> dict[str, Any]:
    merged = json.loads(json.dumps(built_in))
    for section in ("graphProviderProfiles", "schedulerProviders", "contractAdmissions", "eventPorts", "stateProjections", "executionPatterns",
                    "overlayBindings", "declaredProviders"):
        host_entries = host.get(section)
        if not isinstance(host_entries, list):
            continue
        target = merged.setdefault(section, [])
        identity = (
            "providerProfileId" if section in ("schedulerProviders", "declaredProviders")
            else "mechanicId" if section == "overlayBindings"
            else "profileId" if section == "graphProviderProfiles"
            else "patternType" if section == "executionPatterns"
            else "platformCapabilityId"
        )
        present = {
            entry.get(identity) for entry in target
            if isinstance(entry, Mapping) and isinstance(entry.get(identity), str)
        }
        for entry in host_entries:
            if not isinstance(entry, Mapping):
                continue
            entry_id = entry.get(identity)
            if not isinstance(entry_id, str) or not entry_id or entry_id in present:
                raise RuntimeError("PROVIDER_AUTHORITY_DUPLICATE:" + (entry_id if isinstance(entry_id, str) and entry_id else "unknown"))
            present.add(entry_id)
            target.append(json.loads(json.dumps(entry)))
    if isinstance(host.get("providerModuleRoot"), str) and not isinstance(merged.get("providerModuleRoot"), str):
        merged["providerModuleRoot"] = host["providerModuleRoot"]
    return merged


def read_python_mechanic_registry(sda_root: Path, provider_authority_path: object = None) -> dict[str, Any]:
    key = str(sda_root) + "\0" + (str(provider_authority_path) if provider_authority_path else "")
    if key not in _REGISTRIES:
        registry_path = sda_root / MECHANIC_REGISTRY_REF
        document = json.loads(registry_path.read_text(encoding="utf-8"))
        if not isinstance(document, dict):
            raise RuntimeError("MECHANIC_REGISTRY_INVALID")
        if provider_authority_path:
            host_path = Path(provider_authority_path).resolve()
            try:
                host = json.loads(host_path.read_text(encoding="utf-8"))
            except OSError as error:
                raise RuntimeError("PROVIDER_AUTHORITY_NOT_FOUND:" + str(host_path)) from error
            if not isinstance(host, dict):
                raise RuntimeError("PROVIDER_AUTHORITY_INVALID:" + str(host_path))
            document = _merge_registry(document, host)
        _REGISTRIES[key] = document
    return _REGISTRIES[key]


def _module_name(provider_module: str) -> str:
    if provider_module.endswith(".py"):
        return "scenario_kernel." + provider_module[:-3].replace("/", ".")
    return provider_module


def _load_export(
    provider_module: str, provider_export: str, provider_module_root: object = None
) -> object:
    candidate = Path(provider_module)
    if provider_module_root and not candidate.is_absolute():
        candidate = Path(str(provider_module_root)) / candidate
    if candidate.is_absolute() and candidate.suffix == ".py":
        module_name = f"sda_host_provider_{abs(hash(str(candidate)))}"
        spec = importlib.util.spec_from_file_location(module_name, candidate)
        if spec is None or spec.loader is None:
            return None
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
        return getattr(module, provider_export, None)
    module = importlib.import_module(_module_name(provider_module))
    return getattr(module, provider_export, None)


def resolve_platform_mechanic(
    binding: Mapping[str, Any],
    sda_root: Path,
    *,
    invocation: str = "configuration",
    provider_authority_path: object = None,
) -> Callable[..., object] | None:
    resolved = resolve_platform_binding(
        binding, sda_root, invocation=invocation, provider_authority_path=provider_authority_path
    )
    return None if resolved is None else resolved[0]


def resolve_platform_binding(
    binding: Mapping[str, Any],
    sda_root: Path,
    *,
    invocation: str = "configuration",
    provider_authority_path: object = None,
) -> tuple[Callable[..., object], Mapping[str, Any]] | None:
    """The resolved mechanic with the registry entry that binds it. A kernel boot
    port has no binding of its own, so it takes the configuration the entry
    declares (declared-read port rule D12)."""

    if invocation not in ("configuration", "effects"):
        return None
    platform_capability_id = binding.get("platformCapabilityId")
    if not isinstance(platform_capability_id, str) or not platform_capability_id:
        return None
    registry = read_python_mechanic_registry(sda_root, provider_authority_path)
    entries: list[Mapping[str, Any]] = []
    for section in (("eventPorts",) if invocation == "effects" else ("contractAdmissions", "eventPorts", "stateProjections")):
        values = registry.get(section)
        if isinstance(values, list):
            entries.extend(entry for entry in values if isinstance(entry, Mapping))
    for entry in entries:
        if (
            entry.get("platformCapabilityId") == platform_capability_id
            and entry.get("kind") == "direct"
            and entry.get("invocation") == invocation
            and isinstance(entry.get("providerModule"), str)
            and isinstance(entry.get("providerExport"), str)
        ):
            export = _load_export(
                str(entry["providerModule"]),
                str(entry["providerExport"]),
                entry.get("providerModuleRoot", registry.get("providerModuleRoot")),
            )
            if callable(export):
                return _releasing(export, entry.get("credentialPointers")), entry
    return None


def _releasing(export: Callable[..., object], declared: object) -> Callable[..., object]:
    """A provider whose entry declares credentialPointers returns released
    credentials at those pointers; they are registered before the result reaches
    any cell, so no observation can carry them (C1)."""

    pointers = [item for item in declared if isinstance(item, str)] if isinstance(declared, list) else []
    if not pointers:
        return export

    def releasing(*args: object, **kwargs: object) -> object:
        result = export(*args, **kwargs)
        if inspect.isawaitable(result):
            async def settled() -> object:
                value = await result
                PROCESS_CREDENTIALS.register_at(value, pointers)
                return value

            return settled()
        PROCESS_CREDENTIALS.register_at(result, pointers)
        return result

    return releasing


def resolve_effect_ports(sda_root: Path, provider_authority_path: object = None) -> dict[str, Callable[..., object]]:
    """Bind declared effect exports; context and options remain invocation-owned."""
    ports: dict[str, Callable[..., object]] = {}
    for entry in read_python_mechanic_registry(sda_root, provider_authority_path).get("eventPorts", []):
        if not isinstance(entry, Mapping) or entry.get("invocation") != "effects":
            continue
        mechanic = resolve_platform_mechanic(
            entry, sda_root, invocation="effects", provider_authority_path=provider_authority_path)
        identity = entry.get("platformCapabilityId")
        if mechanic is None or not isinstance(identity, str) or identity in ports:
            raise RuntimeError("PLATFORM_EFFECT_DECLARATION_INVALID")
        ports[identity] = mechanic
    return ports


def resolve_scheduler_providers(
    sda_root: Path, host: Mapping[str, Any], provider_authority_path: object = None
) -> dict[str, Provider]:
    """Resolve every declared scheduler provider profile natively, per invocation.

    A factory export builds one provider per invocation, which keeps
    collection-recurrence occurrence state from leaking between runs.
    """

    registry = read_python_mechanic_registry(sda_root, provider_authority_path)
    providers: dict[str, Provider] = {}
    scheduler_providers = registry.get("schedulerProviders")
    if isinstance(scheduler_providers, list):
        for entry in scheduler_providers:
            if not isinstance(entry, Mapping):
                continue
            profile_id = entry.get("providerProfileId")
            provider_module = entry.get("providerModule")
            provider_export = entry.get("providerExport")
            if not isinstance(profile_id, str) or not isinstance(provider_module, str) or not isinstance(provider_export, str):
                raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID")
            export = _load_export(
                provider_module,
                provider_export,
                entry.get("providerModuleRoot", registry.get("providerModuleRoot")),
            )
            if not callable(export):
                raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + provider_export)
            provider = export(host) if entry.get("factory") is True else export
            if not callable(provider):
                raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID:" + profile_id)
            providers[profile_id] = provider
    return providers
