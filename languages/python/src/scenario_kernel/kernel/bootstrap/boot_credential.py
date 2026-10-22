"""The kernel boot's own credential ground.

The boot's database connection string resolves from the declared credential
vault through the host realization -- the same provider body and the same key
custody the declared vault Port uses. This is resolver (0) boot code: the
reference name, the store locator and the realization profile are non-secret
boot configuration, and the OS keystore releases the key into the process for
the lifetime of the connect boundary only. A sealed or absent entry fails
closed with the declared refusal (VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE);
there is no environment fallback.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any

from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context

from .credential_realization import create_platform_credential_store_realization
from .credential_store import invoke_secret_vault

KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID = "sda-kernel-boot"
KERNEL_BOOT_CREDENTIAL_ENDPOINT_DIGEST = "sda-kernel-boot-database-ground"
KERNEL_BOOT_CREDENTIAL_EFFECT_SCOPE = "kernel-boot-database-connection"
KERNEL_BOOT_CREDENTIAL_INJECTION_RULE_ID = "sda-kernel-boot-credential-reference.v1"


@dataclass(frozen=True)
class CredentialVaultConfiguration:
    """The boot's declared vault ground: locator, bound, realization."""

    store_locator: str
    maximum_secret_bytes: int
    realization_id: str
    locator_bindings: Mapping[str, str] = field(default_factory=dict)


def _boot_vault_configuration(reference_name: str, vault: CredentialVaultConfiguration) -> dict[str, Any]:
    return {
        "operation": "apply",
        "storeLocator": vault.store_locator,
        "maximumSecretBytes": vault.maximum_secret_bytes,
        "allowedReferenceNames": [reference_name],
        "referencePolicy": [
            {
                "referenceName": reference_name,
                "requestingCapabilityIds": [KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID],
                "endpointAuthorityDigests": [KERNEL_BOOT_CREDENTIAL_ENDPOINT_DIGEST],
                "effectScopes": [KERNEL_BOOT_CREDENTIAL_EFFECT_SCOPE],
                "lifetimeMilliseconds": 600000,
                "injectionRule": {
                    "id": KERNEL_BOOT_CREDENTIAL_INJECTION_RULE_ID,
                    "headerName": "x-sda-kernel-boot-credential",
                },
            }
        ],
    }


def release_boot_credential(
    *, reference_name: str, vault: CredentialVaultConfiguration, sda_root: object = None
) -> str:
    """Release one vault-held credential into the boot's connect boundary."""

    if not isinstance(reference_name, str) or not reference_name:
        raise RuntimeError("BOOT_CREDENTIAL_REFERENCE_REQUIRED")
    realization = create_platform_credential_store_realization()
    effect_context = create_governed_effect_context({"vaultLocatorBindings": vault.locator_bindings})
    effect_context.credential_store_realization = realization
    configuration = _boot_vault_configuration(reference_name, vault)
    evidence = invoke_secret_vault(
        configuration,
        {
            "credentialReference": reference_name,
            "invocationIdentity": KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID,
            "requestingCapabilityId": KERNEL_BOOT_CREDENTIAL_CAPABILITY_ID,
            "endpointAuthorityDigest": KERNEL_BOOT_CREDENTIAL_ENDPOINT_DIGEST,
            "effectScope": KERNEL_BOOT_CREDENTIAL_EFFECT_SCOPE,
        },
        effect_context,
    )
    if evidence.get("disposition") != "CREDENTIAL_BOUND":
        raise RuntimeError("VAULT_SEALED" if evidence.get("disposition") == "VAULT_SEALED" else "CREDENTIAL_NOT_AVAILABLE")
    binding = effect_context.credential_bindings.get(str(evidence.get("opaqueBindingId")))
    if not isinstance(binding, dict) or not isinstance(binding.get("credential"), str) or not binding["credential"]:
        raise RuntimeError("CREDENTIAL_NOT_AVAILABLE")
    return str(binding["credential"])
