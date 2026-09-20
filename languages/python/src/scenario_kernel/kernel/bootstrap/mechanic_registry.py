"""The Python target's admitted mechanic registry.

A Port that names a platform mechanic by ``platformCapabilityId`` carries no
module path; the boot resolves the per-language implementation from the
registry. The registry is declared authority; this loader only reads it.
"""

from __future__ import annotations

import importlib
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from scenario_kernel.platform.execution_graph import Provider

MECHANIC_REGISTRY_REF = "kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json"

_REGISTRIES: dict[str, dict[str, Any]] = {}


def read_python_mechanic_registry(sda_root: Path) -> dict[str, Any]:
    key = str(sda_root)
    if key not in _REGISTRIES:
        registry_path = sda_root / MECHANIC_REGISTRY_REF
        document = json.loads(registry_path.read_text(encoding="utf-8"))
        if not isinstance(document, dict):
            raise RuntimeError("MECHANIC_REGISTRY_INVALID")
        _REGISTRIES[key] = document
    return _REGISTRIES[key]


def _module_name(provider_module: str) -> str:
    if provider_module.endswith(".py"):
        return "scenario_kernel." + provider_module[:-3].replace("/", ".")
    return provider_module


def _load_export(provider_module: str, provider_export: str) -> object:
    module = importlib.import_module(_module_name(provider_module))
    return getattr(module, provider_export, None)


def resolve_platform_mechanic(binding: Mapping[str, Any], sda_root: Path, *, invocation: str = "configuration") -> Callable[..., object] | None:
    if invocation not in ("configuration", "effects"):
        return None
    platform_capability_id = binding.get("platformCapabilityId")
    if not isinstance(platform_capability_id, str) or not platform_capability_id:
        return None
    registry = read_python_mechanic_registry(sda_root)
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
            export = _load_export(str(entry["providerModule"]), str(entry["providerExport"]))
            if callable(export):
                return export
    return None


def resolve_effect_ports(sda_root: Path) -> dict[str, Callable[..., object]]:
    """Bind declared effect exports; context and options remain invocation-owned."""
    ports: dict[str, Callable[..., object]] = {}
    for entry in read_python_mechanic_registry(sda_root).get("eventPorts", []):
        if not isinstance(entry, Mapping) or entry.get("invocation") != "effects":
            continue
        mechanic = resolve_platform_mechanic(entry, sda_root, invocation="effects")
        identity = entry.get("platformCapabilityId")
        if mechanic is None or not isinstance(identity, str) or identity in ports:
            raise RuntimeError("PLATFORM_EFFECT_DECLARATION_INVALID")
        ports[identity] = mechanic
    return ports


def resolve_scheduler_providers(sda_root: Path, host: Mapping[str, Any]) -> dict[str, Provider]:
    """Resolve every declared scheduler provider profile natively, per invocation.

    A factory export builds one provider per invocation, which keeps
    collection-recurrence occurrence state from leaking between runs.
    """

    registry = read_python_mechanic_registry(sda_root)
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
            export = _load_export(provider_module, provider_export)
            if not callable(export):
                raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + provider_export)
            provider = export(host) if entry.get("factory") is True else export
            if not callable(provider):
                raise RuntimeError("SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID:" + profile_id)
            providers[profile_id] = provider
    return providers
