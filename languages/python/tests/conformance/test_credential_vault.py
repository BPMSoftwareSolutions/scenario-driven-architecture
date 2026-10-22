"""The Python credential vault and host realization contract."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path

from scenario_kernel.kernel.bootstrap.credential_realization import (
    LINUX_CREDENTIAL_STORE_REALIZATION_ID,
    MACOS_CREDENTIAL_STORE_REALIZATION_ID,
    SECRET_SERVICE_COLLECTION,
    SECRET_SERVICE_ITEM_LABEL,
    SECRET_SERVICE_KEY_ATTRIBUTE,
    SECRET_SERVICE_SERVICE_ATTRIBUTE,
    WINDOWS_CREDENTIAL_STORE_REALIZATION_ID,
    create_platform_credential_store_realization,
    secret_service_item_attributes,
)
from scenario_kernel.kernel.bootstrap.credential_store import (
    expand_environment_references,
    invoke_secret_vault,
)
from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context

_KEY = b"0123456789abcdef0123456789abcdef"


class _IdentityKeystore:
    @staticmethod
    def wrap(key_bytes: bytes) -> bytes:
        return key_bytes

    @staticmethod
    def unwrap(wrapped_bytes: bytes) -> bytes:
        return wrapped_bytes


class _ReferenceKeystore:
    """A keychain-shaped keystore: custody is addressed by the account reference."""

    def __init__(self) -> None:
        self.items: dict[str, bytes] = {}

    def wrap_for(self, reference: str, key_bytes: bytes) -> bytes:
        self.items[reference] = bytes(key_bytes)
        return reference.encode("utf-8")

    def unwrap_for(self, reference: str, wrapped_bytes: bytes) -> bytes:
        return self.items[reference]

    def delete_for(self, reference: str) -> None:
        self.items.pop(reference, None)


class _BrokenKeystore:
    """A keystore whose bus is unavailable: every custody call fails."""

    def wrap_for(self, reference: str, key_bytes: bytes) -> bytes:
        raise RuntimeError("SECRET_SERVICE_UNAVAILABLE")

    def unwrap_for(self, reference: str, wrapped_bytes: bytes) -> bytes:
        raise RuntimeError("SECRET_SERVICE_UNAVAILABLE")

    def delete_for(self, reference: str) -> None:
        raise RuntimeError("SECRET_SERVICE_UNAVAILABLE")


def _key_reference(locator: Path) -> str:
    normalized = str(locator.resolve()).lower()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]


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


def test_host_locator_mapping_is_shared_by_store_and_apply(tmp_path: Path) -> None:
    declared = "%SDA_DECLARED_VAULT%\\sfx\\vault"
    host_locator = tmp_path / "host" / "sfx" / "vault"
    context = create_governed_effect_context({"vaultLocatorBindings": {declared: str(host_locator)}})
    context.credential_store_realization = _realization(host_locator, tmp_path / "keys")
    store_configuration = {
        "operation": "store",
        "storeLocator": declared,
        "maximumSecretBytes": 4096,
        "allowedReferenceNames": ["DB_CONNECTION_STRING"],
    }
    stored = invoke_secret_vault(
        store_configuration,
        {"referenceName": "DB_CONNECTION_STRING", "secret": "Server=locator-map"},
        context,
    )
    assert stored["disposition"] == "CREDENTIAL_STORED"
    assert (host_locator / "vault.json").exists()

    apply_configuration = {
        **_apply_configuration(host_locator),
        "storeLocator": declared,
    }
    applied = invoke_secret_vault(apply_configuration, _apply_payload(), context)
    assert applied["disposition"] == "CREDENTIAL_BOUND"
    binding = context.credential_bindings[str(applied["opaqueBindingId"])]
    assert binding["credential"] == "Server=locator-map"


def test_unresolved_locator_does_not_create_a_vault(tmp_path: Path) -> None:
    declared = "%SDA_CONFORMANCE_UNRESOLVED_VAULT%\\sfx\\vault"
    context = create_governed_effect_context()
    context.credential_store_realization = _realization(tmp_path / "host", tmp_path / "keys")
    store_configuration = {
        "operation": "store",
        "storeLocator": declared,
        "maximumSecretBytes": 4096,
        "allowedReferenceNames": ["DB_CONNECTION_STRING"],
    }
    stored = invoke_secret_vault(
        store_configuration,
        {"referenceName": "DB_CONNECTION_STRING", "secret": "Server=unresolved"},
        context,
    )
    assert stored["disposition"] == "CREDENTIAL_STORE_REJECTED"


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


def test_platform_selection_names_the_host_keystore(tmp_path: Path) -> None:
    windows = create_platform_credential_store_realization(platform="win32", key_root=tmp_path / "windows-keys")
    macos = create_platform_credential_store_realization(platform="darwin", key_root=tmp_path / "macos-keys")
    linux = create_platform_credential_store_realization(platform="linux", key_root=tmp_path / "linux-keys")
    assert windows.realization_id == WINDOWS_CREDENTIAL_STORE_REALIZATION_ID
    assert macos.realization_id == MACOS_CREDENTIAL_STORE_REALIZATION_ID
    assert linux.realization_id == LINUX_CREDENTIAL_STORE_REALIZATION_ID


def test_a_platform_without_a_keystore_stays_sealed(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    context = create_governed_effect_context()
    context.credential_store_realization = create_platform_credential_store_realization(
        platform="freebsd", key_root=tmp_path / "keys"
    )
    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "VAULT_SEALED"


def test_macos_keychain_custody_is_addressed_by_the_key_reference(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    key_root = tmp_path / "keys"
    keystore = _ReferenceKeystore()
    context = create_governed_effect_context()
    context.credential_store_realization = create_platform_credential_store_realization(
        keystore=keystore, key_root=key_root, platform="darwin"
    )
    stored = invoke_secret_vault(
        _store_configuration(locator),
        {"referenceName": "DB_CONNECTION_STRING", "secret": "Server=keychain-conformance"},
        context,
    )
    assert stored["disposition"] == "CREDENTIAL_STORED"
    reference = _key_reference(locator)
    assert list(keystore.items) == [reference]
    assert len(keystore.items[reference]) == 32
    record_text = (key_root / f"{reference}.json").read_text(encoding="utf-8")
    assert keystore.items[reference].hex() not in record_text

    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "CREDENTIAL_BOUND"
    assert applied["realization"] == MACOS_CREDENTIAL_STORE_REALIZATION_ID
    binding = context.credential_bindings[str(applied["opaqueBindingId"])]
    assert binding["credential"] == "Server=keychain-conformance"


def test_macos_keychain_realization_fails_closed_without_a_keystore(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    context = create_governed_effect_context()
    context.credential_store_realization = create_platform_credential_store_realization(
        keystore=None, key_root=tmp_path / "keys", platform="darwin"
    )
    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "VAULT_SEALED"
    assert applied["realization"] == MACOS_CREDENTIAL_STORE_REALIZATION_ID


def test_linux_secret_service_custody_is_addressed_by_the_key_reference(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    key_root = tmp_path / "keys"
    keystore = _ReferenceKeystore()
    context = create_governed_effect_context()
    context.credential_store_realization = create_platform_credential_store_realization(
        keystore=keystore, key_root=key_root, platform="linux"
    )
    stored = invoke_secret_vault(
        _store_configuration(locator),
        {"referenceName": "DB_CONNECTION_STRING", "secret": "Server=secret-service-conformance"},
        context,
    )
    assert stored["disposition"] == "CREDENTIAL_STORED"
    reference = _key_reference(locator)
    assert list(keystore.items) == [reference]
    assert len(keystore.items[reference]) == 32
    record_text = (key_root / f"{reference}.json").read_text(encoding="utf-8")
    assert keystore.items[reference].hex() not in record_text

    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "CREDENTIAL_BOUND"
    assert applied["realization"] == LINUX_CREDENTIAL_STORE_REALIZATION_ID
    binding = context.credential_bindings[str(applied["opaqueBindingId"])]
    assert binding["credential"] == "Server=secret-service-conformance"


def test_linux_secret_service_realization_fails_closed_without_a_keystore(tmp_path: Path) -> None:
    locator = tmp_path / "vault"
    context = create_governed_effect_context()
    context.credential_store_realization = create_platform_credential_store_realization(
        keystore=None, key_root=tmp_path / "keys", platform="linux"
    )
    applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    assert applied["disposition"] == "VAULT_SEALED"
    assert applied["realization"] == LINUX_CREDENTIAL_STORE_REALIZATION_ID


def test_linux_secret_service_broken_bus_stays_sealed_without_an_environment_fallback(
    tmp_path: Path,
) -> None:
    locator = tmp_path / "vault"
    context = create_governed_effect_context()
    context.credential_store_realization = create_platform_credential_store_realization(
        keystore=_BrokenKeystore(), key_root=tmp_path / "keys", platform="linux"
    )
    previous = os.environ.get("DB_CONNECTION_STRING")
    os.environ["DB_CONNECTION_STRING"] = "Server=environment-decoy"
    try:
        applied = invoke_secret_vault(_apply_configuration(locator), _apply_payload(), context)
    finally:
        if previous is None:
            os.environ.pop("DB_CONNECTION_STRING", None)
        else:
            os.environ["DB_CONNECTION_STRING"] = previous
    assert applied["disposition"] == "VAULT_SEALED"
    assert applied["realization"] == LINUX_CREDENTIAL_STORE_REALIZATION_ID
    assert applied["opaqueBindingId"] == "none"
    assert applied["nonDisclosureVerified"] is True


def test_linux_secret_service_item_scope_is_shared() -> None:
    reference = "0123456789abcdef0123456789abcdef"
    assert SECRET_SERVICE_COLLECTION == "default"
    assert SECRET_SERVICE_ITEM_LABEL == "sfx-credential-vault"
    assert SECRET_SERVICE_SERVICE_ATTRIBUTE == "service"
    assert SECRET_SERVICE_KEY_ATTRIBUTE == "key"
    assert secret_service_item_attributes(reference) == {
        "service": "sfx-credential-vault",
        "key": reference,
    }


def test_declared_linux_vault_locator_resolves_the_xdg_data_home_reference(tmp_path: Path) -> None:
    declared = "${XDG_DATA_HOME:-~/.local/share}/sfx/vault"
    previous = os.environ.get("XDG_DATA_HOME")
    try:
        os.environ["XDG_DATA_HOME"] = str(tmp_path / "data")
        assert expand_environment_references(declared).replace("\\", "/") == (
            tmp_path / "data" / "sfx" / "vault"
        ).as_posix()
        del os.environ["XDG_DATA_HOME"]
        assert expand_environment_references(declared).replace("\\", "/") == (
            Path.home() / ".local" / "share" / "sfx" / "vault"
        ).as_posix()
    finally:
        if previous is None:
            os.environ.pop("XDG_DATA_HOME", None)
        else:
            os.environ["XDG_DATA_HOME"] = previous
    assert expand_environment_references(
        "~/Library/Application Support/sfx/vault"
    ).replace("\\", "/") == (
        Path.home() / "Library" / "Application Support" / "sfx" / "vault"
    ).as_posix()
    assert expand_environment_references("${SDA_BOOT_UNSET}/sfx/vault") == "${SDA_BOOT_UNSET}/sfx/vault"
