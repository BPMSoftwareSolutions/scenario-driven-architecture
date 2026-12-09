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
# The boot file is a declared contract (sfx-database-memory-runtime.v1), projected
# into this home so an installed closure carries it: a member it does not declare
# refuses the whole file, whatever its value.
_BOOT_SCHEMA_PATH = Path(__file__).resolve().with_name("sfx-database-memory-runtime.v1.schema.json")


def _admit_boot_file(declared: object) -> None:
    from scenario_kernel.adapters.core import _matches_schema

    schema = json.loads(_BOOT_SCHEMA_PATH.read_text(encoding="utf-8"))
    schema.pop("x-projected-from", None)
    if not _matches_schema(schema, declared):
        raise ValueError("RUNTIME_CONFIGURATION_REJECTED")

DEFAULT_CREDENTIAL_VAULT_STORE_LOCATOR = "%LOCALAPPDATA%\\sfx\\vault"
DEFAULT_CREDENTIAL_VAULT_MAXIMUM_SECRET_BYTES = 8192
DEFAULT_CREDENTIAL_STORE_REALIZATION_ID = "dpapi-credential-store-provider"
DEFAULT_REQUEST_TIMEOUT_MS = 600000

RUNTIME_CONFIGURATION_TYPE = "sfx-database-memory-runtime.v1"


@dataclass(frozen=True)
class KernelBootConfiguration:
    """The boot's ground: root, credential vault, delivery bounds."""

    sda_root: Path
    credential_vault: CredentialVaultConfiguration
    request_timeout_ms: int
    provider_authority_path: Path | None = None
    # The observation channel's queue bounds (rule S12); None keeps the
    # declared defaults.
    observation: ObservationBounds | None = None
    # The resident delivery's bounds (resident delivery R2); None keeps the
    # declared defaults.
    resident: ResidentBounds | None = None


# The longest envelope line a resident kernel reads, in UTF-8 bytes, unless its host declares another
# bound or none (resident delivery R8).
RESIDENT_LINE_BYTES = 8 * 1024 * 1024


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

    def as_document(self) -> dict[str, int | None]:
        """The bounds as the runtime configuration declares them (the node and C# shape)."""

        return {"concurrentEnvelopes": self.concurrent_envelopes, "detachedDeliveries": self.detached_deliveries,
                "maximumEnvelopeLineBytes": self.maximum_envelope_line_bytes}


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
        credential_vault=_credential_vault({}),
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
    _admit_boot_file(declared)
    config = read_kernel_boot_configuration()
    sda_root = declared.get("sdaRoot")
    if isinstance(sda_root, str):
        config = KernelBootConfiguration(
            sda_root=(config_file.parent / sda_root).resolve(),
            credential_vault=config.credential_vault,
            request_timeout_ms=config.request_timeout_ms,
            provider_authority_path=config.provider_authority_path,
        )
    request_timeout_ms = declared.get("requestTimeoutMs", config.request_timeout_ms)
    return KernelBootConfiguration(
        sda_root=config.sda_root,
        credential_vault=_credential_vault(declared),
        request_timeout_ms=request_timeout_ms,
        provider_authority_path=(
            (config_file.parent / declared["providerAuthorityPath"]).resolve()
            if isinstance(declared.get("providerAuthorityPath"), str) and declared["providerAuthorityPath"]
            else config.provider_authority_path
        ),
        observation=observation_bounds(declared["observation"]) if "observation" in declared else None,
        resident=resident_bounds(declared["resident"]) if "resident" in declared else None,
    )
