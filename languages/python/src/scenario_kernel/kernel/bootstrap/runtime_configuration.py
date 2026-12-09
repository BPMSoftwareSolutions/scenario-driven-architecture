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
from .carried_line_fit import RESIDENT_LINE_BYTES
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
    # The resident delivery's bounds (resident delivery R2); None keeps the
    # declared defaults.
    resident: ResidentBounds | None = None


@dataclass(frozen=True)
class ResidentBounds:
    """How many tagged envelopes a resident kernel serves at once (R2), how
    many detached deliveries it holds, pending or running (R4; none unless the
    host declares them), and the longest envelope line it reads, in UTF-8 bytes:
    8 MiB unless the host declares its own; None when the host declares none, so
    that its own declarations, not the transport, bound a request."""

    concurrent_envelopes: int = 1
    detached_deliveries: int = 0
    maximum_envelope_line_bytes: int | None = RESIDENT_LINE_BYTES


_RESIDENT_BOUND_RANGES = {
    "concurrentEnvelopes": ("concurrent_envelopes", 1, 64),
    "detachedDeliveries": ("detached_deliveries", 0, 256),
}


def resident_bounds(declared: object) -> ResidentBounds:
    """The ``resident`` object of the runtime configuration is host data: an absent
    member keeps its default; an unknown member, or one that is not an integer
    within its range, rejects the configuration. ``maximumEnvelopeLineBytes`` is
    an integer from 1, or null for no bound."""

    if not isinstance(declared, dict) or not all(
            key in _RESIDENT_BOUND_RANGES or key == "maximumEnvelopeLineBytes" for key in declared):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
    values: dict[str, int | None] = {}
    if "maximumEnvelopeLineBytes" in declared:
        line = declared["maximumEnvelopeLineBytes"]
        if line is not None and (not isinstance(line, int) or isinstance(line, bool) or line < 1):
            raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
        values["maximum_envelope_line_bytes"] = line
    for key, (field_name, minimum, maximum) in _RESIDENT_BOUND_RANGES.items():
        if key not in declared:
            continue
        value = declared[key]
        if not isinstance(value, int) or isinstance(value, bool) or not minimum <= value <= maximum:
            raise ValueError("RUNTIME_CONFIGURATION_REJECTED")
        values[field_name] = value
    return ResidentBounds(**values)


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
        resident=resident_bounds(declared["resident"]) if "resident" in declared else None,
    )
