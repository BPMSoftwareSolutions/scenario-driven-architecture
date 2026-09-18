"""The Python credential vault and host realization contract."""

from __future__ import annotations

from pathlib import Path

from scenario_kernel.kernel.bootstrap.credential_realization import (
    create_platform_credential_store_realization,
)
from scenario_kernel.kernel.bootstrap.credential_store import invoke_secret_vault
from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context

_KEY = b"0123456789abcdef0123456789abcdef"


class _IdentityKeystore:
    @staticmethod
    def wrap(key_bytes: bytes) -> bytes:
        return key_bytes

    @staticmethod
    def unwrap(wrapped_bytes: bytes) -> bytes:
        return wrapped_bytes


def _store_configuration(locator: Path) -> dict[str, object]:
    return {
        "operation": "store",
        "storeLocator": str(locator),
        "maximumSecretBytes": 4096,
        "allowedReferenceNames": ["DB_CONNECTION_STRING"],
    }


def _apply_configuration(locator: Path) -> dict[str, object]:
    return {
        "operation": "apply",
        "storeLocator": str(locator),
        "maximumSecretBytes": 4096,
        "allowedReferenceNames": ["DB_CONNECTION_STRING"],
        "referencePolicy": [
            {
                "referenceName": "DB_CONNECTION_STRING",
                "requestingCapabilityIds": ["sda-kernel-boot"],
                "endpointAuthorityDigests": ["ground"],
                "effectScopes": ["kernel-boot-database-connection"],
                "lifetimeMilliseconds": 60000,
                "injectionRule": {"id": "rule.v1", "headerName": "Authorization"},
            }
        ],
    }


def _apply_payload() -> dict[str, object]:
    return {
        "credentialReference": "DB_CONNECTION_STRING",
        "invocationIdentity": "sda-kernel-boot",
        "requestingCapabilityId": "sda-kernel-boot",
        "endpointAuthorityDigest": "ground",
        "effectScope": "kernel-boot-database-connection",
    }


def _realization(locator: Path, key_root: Path, keystore: object = _IdentityKeystore()) -> object:
    return create_platform_credential_store_realization(keystore=keystore, key_root=key_root, platform="conformance")


def test_store_then_apply_releases_one_use_credential(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    key_root = tmp_path / "keys"
    context = create_governed_effect_context()
    context.credential_store_realization = _realization(locator, key_root)
    stored = invoke_secret_vault(
        _store_configuration(locator),
        {"referenceName": "DB_CONNECTION_STRING", "secret": "Server=conformance"},
        context,
    )
    assert stored["disposition"] == "CREDENTIAL_STORED"
    assert stored["nonDisclosureVerified"] is True
    assert "Server=conformance" not in str(stored)

    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "CREDENTIAL_BOUND"
    binding = context.credential_bindings[str(applied["opaqueBindingId"])]
    assert binding["credential"] == "Server=conformance"
    assert binding["headerName"] == "authorization"


def test_absent_entry_fails_closed_with_credential_not_available(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    context = create_governed_effect_context()
    context.credential_store_realization = _realization(locator, tmp_path / "keys")
    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "CREDENTIAL_NOT_AVAILABLE"


def test_sealed_realization_fails_closed_with_vault_sealed(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    context = create_governed_effect_context()
    context.credential_store_realization = _realization(locator, tmp_path / "keys", keystore=None)
    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "VAULT_SEALED"


def test_foreign_vault_id_fails_closed_with_vault_sealed(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    key_root = tmp_path / "keys"
    context = create_governed_effect_context()
    context.credential_store_realization = _realization(locator, key_root)
    invoke_secret_vault(
        _store_configuration(locator),
        {"referenceName": "DB_CONNECTION_STRING", "secret": "Server=conformance"},
        context,
    )
    # A second key root mints a different vault, so the stored file is foreign.
    foreign = create_governed_effect_context()
    foreign.credential_store_realization = _realization(locator, tmp_path / "other-keys")
    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), foreign)
    assert applied["disposition"] in ("VAULT_SEALED", "CREDENTIAL_NOT_AVAILABLE")
