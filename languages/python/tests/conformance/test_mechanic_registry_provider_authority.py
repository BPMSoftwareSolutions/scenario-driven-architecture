"""Host/estate provider authority overlays the language registry."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_scheduler_providers
from scenario_kernel.kernel.bootstrap.runtime_configuration import SDA_KERNEL_ROOT


def _authority(directory: Path, profile_id: str) -> Path:
    provider = directory / "provider.py"
    provider.write_text(
        "def create(host):\n"
        "    return lambda input_value, context, cancellation_token: None\n",
        encoding="utf-8",
    )
    authority = directory / "providers.json"
    authority.write_text(json.dumps({
        "registryType": "host-provider-authority.v1",
        "schedulerProviders": [{
            "providerProfileId": profile_id,
            "providerModule": str(provider),
            "providerExport": "create",
            "factory": True,
        }],
    }), encoding="utf-8")
    return authority


def test_host_provider_authority_adds_a_scheduler_provider(tmp_path: Path) -> None:
    providers = resolve_scheduler_providers(
        SDA_KERNEL_ROOT, {}, _authority(tmp_path, "host-test-provider.v1"))
    assert callable(providers["host-test-provider.v1"])
    assert callable(providers["sda-platform-effect-graph-provider.v1"])


def test_host_provider_authority_rejects_a_duplicate_profile(tmp_path: Path) -> None:
    with pytest.raises(RuntimeError, match="PROVIDER_AUTHORITY_DUPLICATE"):
        resolve_scheduler_providers(
            SDA_KERNEL_ROOT, {}, _authority(tmp_path, "sda-platform-effect-graph-provider.v1"))
