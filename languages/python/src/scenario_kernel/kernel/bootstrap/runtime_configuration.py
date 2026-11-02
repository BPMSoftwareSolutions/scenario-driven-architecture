"""Kernel boot configuration: the delivery's own database ground.

This is resolver (0) boot config (docs/transistor-model.md), not declared
capability meaning. The kernel names one vault credential reference for the
connection string; the secret itself resolves from the declared credential
vault at boot through the host realization before the connect boundary opens.
There is no connection environment variable and no environment fallback. The
store locator and the read bounds are non-secret boot configuration. The kernel
resolves its own root from this module's location.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path

from .boot_credential import CredentialVaultConfiguration
from .observation_channel import ObservationBounds, observation_bounds

# languages/python/src/scenario_kernel/kernel/bootstrap/runtime_configuration.py
#   bootstrap -> kernel -> scenario_kernel -> src -> python -> languages -> repo
SDA_KERNEL_ROOT = Path(__file__).resolve().parents[6]

DEFAULT_CONNECTION_CREDENTIAL_REFERENCE = "DB_CONNECTION_STRING"
DEFAULT_CREDENTIAL_VAULT_STORE_LOCATOR = "%LOCALAPPDATA%\\sfx\\vault"
DEFAULT_CREDENTIAL_VAULT_MAXIMUM_SECRET_BYTES = 8192
DEFAULT_CREDENTIAL_STORE_REALIZATION_ID = "dpapi-credential-store-provider"
DEFAULT_QUERY_ROW_LIMIT = 1000
DEFAULT_REQUEST_TIMEOUT_MS = 600000

RUNTIME_CONFIGURATION_TYPE = "sfx-database-memory-runtime.v1"


@dataclass(frozen=True)
class KernelBootConfiguration:
    """The boot's database ground: root, vault reference, read bounds."""

    sda_root: Path
    connection_credential_reference: str
    credential_vault: CredentialVaultConfiguration
    query_row_limit: int
    request_timeout_ms: int
    # The governed declared-change execution class defaults to the proof mode
    # (execute and roll back); an operator opts a host into durable installs.
    declared_change_mode: str = "preflight"
    provider_authority_path: Path | None = None
    # The observation channel's queue bounds (rule S12); None keeps the
    # declared defaults.
    observation: ObservationBounds | None = None
    # The host's own authority (ADR-0020): a pinned bundle to serve, or one to
    # record from the estate.
    host_authority: "HostAuthorityConfiguration | None" = None


@dataclass(frozen=True)
class HostAuthorityConfiguration:
    """The runtime configuration's ``hostAuthority``; the manifest path resolves against the configuration file."""

    manifest_path: Path | None = None
    manifest_digest: str | None = None
    bundle_id: str | None = None
    serves: tuple[str, ...] | None = None


def _host_authority(declared: object, root: Path) -> HostAuthorityConfiguration:
    """A bundle to serve names its manifest and pin; one to record, ``record: {bundleId, serves}``, its identity and subjects."""

    def text(value: object) -> bool:
        return isinstance(value, str) and len(value) > 0

    if not isinstance(declared, dict):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    if "record" in declared:
        record = declared["record"]
        serves = record.get("serves") if isinstance(record, dict) else None
        if (
            len(declared) != 1
            or not isinstance(record, dict)
            or any(key not in ("bundleId", "serves") for key in record)
            or not text(record.get("bundleId"))
            or not isinstance(serves, list)
            or not serves
            or not all(text(item) for item in serves)
        ):
            raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
        return HostAuthorityConfiguration(bundle_id=record["bundleId"], serves=tuple(serves))
    if not text(declared.get("path")) or not text(declared.get("digest")) or any(key not in ("path", "digest") for key in declared):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    return HostAuthorityConfiguration(manifest_path=(root / declared["path"]).resolve(), manifest_digest=declared["digest"])


def _credential_vault(declared: dict[str, object]) -> CredentialVaultConfiguration:
    store_locator = declared.get("credentialVaultStoreLocator")
    maximum = declared.get("credentialVaultMaximumSecretBytes")
    bindings = declared.get("credentialVaultLocatorBindings")
    locator_bindings = {
        str(key): str(value)
        for key, value in bindings.items()
        if isinstance(key, str) and isinstance(value, str) and value
    } if isinstance(bindings, dict) else {}
    return CredentialVaultConfiguration(
        store_locator=store_locator if isinstance(store_locator, str) and store_locator
        else DEFAULT_CREDENTIAL_VAULT_STORE_LOCATOR,
        maximum_secret_bytes=maximum if isinstance(maximum, int) and not isinstance(maximum, bool)
        else DEFAULT_CREDENTIAL_VAULT_MAXIMUM_SECRET_BYTES,
        realization_id=DEFAULT_CREDENTIAL_STORE_REALIZATION_ID,
        locator_bindings=locator_bindings,
    )


def read_kernel_boot_configuration() -> KernelBootConfiguration:
    return KernelBootConfiguration(
        sda_root=SDA_KERNEL_ROOT,
        connection_credential_reference=DEFAULT_CONNECTION_CREDENTIAL_REFERENCE,
        credential_vault=_credential_vault({}),
        query_row_limit=DEFAULT_QUERY_ROW_LIMIT,
        request_timeout_ms=DEFAULT_REQUEST_TIMEOUT_MS,
    )


def read_runtime_configuration(configuration_file: Path) -> KernelBootConfiguration:
    """Read a declared boot configuration file.

    Only the keys above are boot config and a relative ``sdaRoot`` resolves
    against the file. A file that still names a connection environment variable
    is rejected: the retired env contract is not a lookalike the boot honors.
    Unknown keys are not retained.
    """

    config_file = Path(configuration_file).resolve()
    declared = json.loads(config_file.read_text(encoding="utf-8"))
    if not isinstance(declared, dict) or declared.get("configurationType") != RUNTIME_CONFIGURATION_TYPE:
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    if declared.get("connectionEnvironmentVariable") is not None:
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    config = read_kernel_boot_configuration()
    sda_root = declared.get("sdaRoot")
    if isinstance(sda_root, str):
        config = KernelBootConfiguration(
            sda_root=(config_file.parent / sda_root).resolve(),
            connection_credential_reference=config.connection_credential_reference,
            credential_vault=config.credential_vault,
            query_row_limit=config.query_row_limit,
            request_timeout_ms=config.request_timeout_ms,
            provider_authority_path=config.provider_authority_path,
        )
    reference = declared.get("connectionCredentialReference", config.connection_credential_reference)
    query_row_limit = declared.get("queryRowLimit", config.query_row_limit)
    request_timeout_ms = declared.get("requestTimeoutMs", config.request_timeout_ms)
    if not isinstance(reference, str) or not reference:
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    if not isinstance(query_row_limit, int) or isinstance(query_row_limit, bool):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    if not isinstance(request_timeout_ms, int) or isinstance(request_timeout_ms, bool):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    declared_change_mode = declared.get("declaredChangeMode", config.declared_change_mode)
    if declared_change_mode not in ("preflight", "install"):
        raise ValueError("DECLARED_CHANGE_RUNNER_MODE_INVALID")
    return KernelBootConfiguration(
        sda_root=config.sda_root,
        connection_credential_reference=reference,
        credential_vault=_credential_vault(declared),
        query_row_limit=query_row_limit,
        request_timeout_ms=request_timeout_ms,
        declared_change_mode=declared_change_mode,
        provider_authority_path=(
            (config_file.parent / declared["providerAuthorityPath"]).resolve()
            if isinstance(declared.get("providerAuthorityPath"), str) and declared["providerAuthorityPath"]
            else config.provider_authority_path
        ),
        observation=observation_bounds(declared["observation"]) if "observation" in declared else None,
        host_authority=_host_authority(declared["hostAuthority"], config_file.parent) if "hostAuthority" in declared else None,
    )
