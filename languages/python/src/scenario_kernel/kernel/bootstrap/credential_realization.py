"""The host's credential-store realization for Python.

The OS-neutral binding point: the vault port reads only the realization the
host selected. Windows uses DPAPI CurrentUser through crypt32 (no native
dependency); macOS uses the Security framework's generic-password Keychain
through ctypes (``SecItemAdd`` / ``SecItemCopyMatching`` / ``SecItemUpdate`` /
``SecItemDelete``) with one stable service and the key-record reference as the
item account. A host that offers no keystore yields a sealed realization and
the vault refuses with VAULT_SEALED. The key-record file lives under the OS
profile location, never the process environment: on Windows it carries the
DPAPI-wrapped key, on macOS the Keychain item owns the key and the record
carries only the item reference.
"""

from __future__ import annotations

import base64
import ctypes
import datetime as dt
import hashlib
import json
import os
import secrets
import sys
import uuid
from collections.abc import Mapping, Sequence
from ctypes import wintypes
from pathlib import Path
from typing import Any

from .credential_store import (
    MASTER_KEY_BYTES,
    MASTER_KEY_VERSION,
    VAULT_KEY_RECORD_FORMAT_VERSION,
    expand_environment_references,
)

CREDENTIAL_STORE_REALIZATION_MECHANIC_ID = "sda-credential-store-realization.v1"
WINDOWS_CREDENTIAL_STORE_REALIZATION_ID = "dpapi-credential-store-provider"
MACOS_CREDENTIAL_STORE_REALIZATION_ID = "macos-keychain-credential-store-provider"

# The Keychain item is a generic password under one stable service; its account
# is the key-record reference derived from the store locator. The Keychain owns
# the key material, so the record file never carries a wrapped key on macOS.
MACOS_KEYCHAIN_SERVICE = "sfx-credential-vault"

_SECURITY_FRAMEWORK = "/System/Library/Frameworks/Security.framework/Security"
_CORE_FOUNDATION_FRAMEWORK = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation"
_CF_STRING_ENCODING_UTF8 = 0x08000100
_KEYCHAIN_SUCCESS = 0
_KEYCHAIN_ITEM_NOT_FOUND = -25300
_KEYCHAIN_DUPLICATE_ITEM = -25299


class _DataBlob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]


def _blob_from_bytes(value: bytes) -> _DataBlob:
    buffer = ctypes.create_string_buffer(value, len(value))
    return _DataBlob(len(value), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_char)))


def _bytes_from_blob(blob: _DataBlob) -> bytes:
    return ctypes.string_at(blob.pbData, blob.cbData)


def _dpapi_protect(value: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    source = _blob_from_bytes(value)
    destination = _DataBlob()
    if not crypt32.CryptProtectData(
        ctypes.byref(source), None, None, None, None, 0, ctypes.byref(destination)
    ):
        raise OSError("DPAPI_PROTECT_FAILED")
    try:
        return _bytes_from_blob(destination)
    finally:
        kernel32.LocalFree(destination.pbData)


def _dpapi_unprotect(value: bytes) -> bytes:
    crypt32 = ctypes.windll.crypt32  # type: ignore[attr-defined]
    kernel32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
    source = _blob_from_bytes(value)
    destination = _DataBlob()
    if not crypt32.CryptUnprotectData(
        ctypes.byref(source), None, None, None, None, 0, ctypes.byref(destination)
    ):
        raise OSError("DPAPI_UNPROTECT_FAILED")
    try:
        return _bytes_from_blob(destination)
    finally:
        kernel32.LocalFree(destination.pbData)


class _WindowsDpapiKeystore:
    keystore_id = "dpapi-native:python-ctypes"

    @staticmethod
    def wrap(key_bytes: bytes) -> bytes:
        return _dpapi_protect(key_bytes)

    @staticmethod
    def unwrap(wrapped_bytes: bytes) -> bytes:
        return _dpapi_unprotect(wrapped_bytes)


class _CfDictionaryCallBacks(ctypes.Structure):
    _fields_ = [
        ("version", ctypes.c_long),
        ("retain", ctypes.c_void_p),
        ("release", ctypes.c_void_p),
        ("copyDescription", ctypes.c_void_p),
        ("equal", ctypes.c_void_p),
        ("hash", ctypes.c_void_p),
    ]


def _cf_symbol(library: ctypes.CDLL, name: str) -> int:
    value = ctypes.c_void_p.in_dll(library, name).value
    if value is None:
        raise OSError(f"KEYCHAIN_SYMBOL_MISSING:{name}")
    return int(value)


class _MacosKeychainKeystore:
    """macOS Keychain custody for the vault master key.

    One generic-password item per store locator: stable service, account = the
    key-record reference. ``wrap_for`` writes the key into the item and returns
    the reference as the record handle; ``unwrap_for`` reads the item back.
    """

    keystore_id = "keychain-native:python-ctypes"

    def __init__(self) -> None:
        security = ctypes.CDLL(_SECURITY_FRAMEWORK)
        core = ctypes.CDLL(_CORE_FOUNDATION_FRAMEWORK)
        self._cf_string = getattr(core, "CFStringCreateWithCString")
        self._cf_string.argtypes = (ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32)
        self._cf_string.restype = ctypes.c_void_p
        self._cf_data = getattr(core, "CFDataCreate")
        self._cf_data.argtypes = (ctypes.c_void_p, ctypes.POINTER(ctypes.c_ubyte), ctypes.c_long)
        self._cf_data.restype = ctypes.c_void_p
        self._cf_data_length = getattr(core, "CFDataGetLength")
        self._cf_data_length.argtypes = (ctypes.c_void_p,)
        self._cf_data_length.restype = ctypes.c_long
        self._cf_data_bytes = getattr(core, "CFDataGetBytePtr")
        self._cf_data_bytes.argtypes = (ctypes.c_void_p,)
        self._cf_data_bytes.restype = ctypes.POINTER(ctypes.c_ubyte)
        self._cf_dictionary = getattr(core, "CFDictionaryCreate")
        self._cf_dictionary.argtypes = (
            ctypes.c_void_p,
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.POINTER(ctypes.c_void_p),
            ctypes.c_long,
            ctypes.POINTER(_CfDictionaryCallBacks),
            ctypes.POINTER(_CfDictionaryCallBacks),
        )
        self._cf_dictionary.restype = ctypes.c_void_p
        self._cf_release = getattr(core, "CFRelease")
        self._cf_release.argtypes = (ctypes.c_void_p,)
        self._cf_release.restype = None
        self._item_add = getattr(security, "SecItemAdd")
        self._item_add.argtypes = (ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))
        self._item_add.restype = ctypes.c_int32
        self._item_copy = getattr(security, "SecItemCopyMatching")
        self._item_copy.argtypes = (ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p))
        self._item_copy.restype = ctypes.c_int32
        self._item_update = getattr(security, "SecItemUpdate")
        self._item_update.argtypes = (ctypes.c_void_p, ctypes.c_void_p)
        self._item_update.restype = ctypes.c_int32
        self._item_delete = getattr(security, "SecItemDelete")
        self._item_delete.argtypes = (ctypes.c_void_p,)
        self._item_delete.restype = ctypes.c_int32
        self._key_callbacks = _CfDictionaryCallBacks.in_dll(core, "kCFTypeDictionaryKeyCallBacks")
        self._value_callbacks = _CfDictionaryCallBacks.in_dll(core, "kCFTypeDictionaryValueCallBacks")
        self._class = _cf_symbol(security, "kSecClass")
        self._class_generic_password = _cf_symbol(security, "kSecClassGenericPassword")
        self._attribute_service = _cf_symbol(security, "kSecAttrService")
        self._attribute_account = _cf_symbol(security, "kSecAttrAccount")
        self._value_data = _cf_symbol(security, "kSecValueData")
        self._return_data = _cf_symbol(security, "kSecReturnData")
        self._match_limit = _cf_symbol(security, "kSecMatchLimit")
        self._match_limit_one = _cf_symbol(security, "kSecMatchLimitOne")
        self._boolean_true = _cf_symbol(core, "kCFBooleanTrue")

    def _new_string(self, value: str) -> int:
        reference = self._cf_string(None, value.encode("utf-8"), _CF_STRING_ENCODING_UTF8)
        if not reference:
            raise OSError("KEYCHAIN_STRING_CREATION_FAILED")
        return int(reference)

    def _new_data(self, value: bytes) -> int:
        buffer = (ctypes.c_ubyte * len(value)).from_buffer_copy(value)
        reference = self._cf_data(None, buffer, len(value))
        if not reference:
            raise OSError("KEYCHAIN_DATA_CREATION_FAILED")
        return int(reference)

    def _new_dictionary(self, pairs: Sequence[tuple[int, int]]) -> int:
        keys = (ctypes.c_void_p * len(pairs))(*[key for key, _ in pairs])
        values = (ctypes.c_void_p * len(pairs))(*[value for _, value in pairs])
        reference = self._cf_dictionary(
            None,
            keys,
            values,
            len(pairs),
            ctypes.byref(self._key_callbacks),
            ctypes.byref(self._value_callbacks),
        )
        if not reference:
            raise OSError("KEYCHAIN_DICTIONARY_CREATION_FAILED")
        return int(reference)

    def _release(self, reference: int) -> None:
        if reference:
            self._cf_release(reference)

    def _account_query(self, reference: str, extra: Sequence[tuple[int, int]] = ()) -> int:
        service = self._new_string(MACOS_KEYCHAIN_SERVICE)
        account = self._new_string(reference)
        try:
            return self._new_dictionary(
                [
                    (self._class, self._class_generic_password),
                    (self._attribute_service, service),
                    (self._attribute_account, account),
                    *extra,
                ]
            )
        finally:
            self._release(service)
            self._release(account)

    def _add(self, reference: str, secret: bytes) -> int:
        value = self._new_data(secret)
        attributes = self._account_query(reference, [(self._value_data, value)])
        try:
            status = int(self._item_add(attributes, None))
            if status == _KEYCHAIN_DUPLICATE_ITEM:
                self._delete(reference)
                status = int(self._item_add(attributes, None))
            return status
        finally:
            self._release(attributes)
            self._release(value)

    def _delete(self, reference: str) -> int:
        query = self._account_query(reference)
        try:
            return int(self._item_delete(query))
        finally:
            self._release(query)

    def wrap_for(self, reference: str, key_bytes: bytes) -> bytes:
        value = self._new_data(base64.b64encode(key_bytes))
        update_query = self._account_query(reference)
        update_values = self._new_dictionary([(self._value_data, value)])
        try:
            status = int(self._item_update(update_query, update_values))
        finally:
            self._release(update_values)
            self._release(update_query)
            self._release(value)
        if status == _KEYCHAIN_ITEM_NOT_FOUND:
            status = self._add(reference, base64.b64encode(key_bytes))
        if status != _KEYCHAIN_SUCCESS:
            raise OSError(f"KEYCHAIN_WRAP_FAILED:{status}")
        return reference.encode("utf-8")

    def unwrap_for(self, reference: str, _wrapped_bytes: bytes) -> bytes:
        query = self._account_query(
            reference,
            [(self._return_data, self._boolean_true), (self._match_limit, self._match_limit_one)],
        )
        result = ctypes.c_void_p()
        try:
            status = int(self._item_copy(query, ctypes.byref(result)))
        finally:
            self._release(query)
        if status == _KEYCHAIN_ITEM_NOT_FOUND:
            raise OSError("KEYCHAIN_ITEM_NOT_FOUND")
        if status != _KEYCHAIN_SUCCESS:
            raise OSError(f"KEYCHAIN_UNWRAP_FAILED:{status}")
        try:
            length = int(self._cf_data_length(result))
            return base64.b64decode(ctypes.string_at(self._cf_data_bytes(result), length))
        finally:
            self._release(result.value or 0)

    def delete_for(self, reference: str) -> None:
        status = self._delete(reference)
        if status not in (_KEYCHAIN_SUCCESS, _KEYCHAIN_ITEM_NOT_FOUND):
            raise OSError(f"KEYCHAIN_DELETE_FAILED:{status}")


def _key_reference(store_locator: object) -> str:
    if not isinstance(store_locator, str) or not store_locator:
        raise RuntimeError("CREDENTIAL_VAULT_LOCATOR_REQUIRED")
    normalized = str(Path(expand_environment_references(store_locator)).resolve()).lower()
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]


def _key_record_path(reference: str, key_root: Path) -> Path:
    return key_root / f"{reference}.json"


def _wrap_key(keystore: object, reference: str, key_bytes: bytes) -> bytes:
    wrap_for = getattr(keystore, "wrap_for", None)
    if callable(wrap_for):
        wrapped_for: bytes = wrap_for(reference, key_bytes)
        return wrapped_for
    wrapped: bytes = keystore.wrap(key_bytes)  # type: ignore[attr-defined]
    return wrapped


def _unwrap_key(keystore: object, reference: str, wrapped_bytes: bytes) -> bytes:
    unwrap_for = getattr(keystore, "unwrap_for", None)
    if callable(unwrap_for):
        unwrapped_for: bytes = unwrap_for(reference, wrapped_bytes)
        return unwrapped_for
    unwrapped: bytes = keystore.unwrap(wrapped_bytes)  # type: ignore[attr-defined]
    return unwrapped


def _default_key_root(platform: str) -> Path:
    if platform == "darwin":
        return Path.home() / "Library" / "Application Support" / "sfx" / "credential-vault-keys"
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home())
    return base / "sfx" / "credential-vault-keys"


class CredentialStoreRealization:
    """The host realization that owns key custody."""

    def __init__(self, keystore: object, key_root: Path, realization_id: str) -> None:
        self.realization_id = realization_id
        self._keystore = keystore
        self._key_root = key_root

    def release_key_handle(self, store_locator: object = None) -> dict[str, Any]:
        keystore = self._keystore
        if keystore is None:
            return {"sealed": True, "rejectionCode": "VAULT_SEALED"}
        try:
            reference = _key_reference(store_locator)
            record_path = _key_record_path(reference, self._key_root)
            if record_path.exists():
                record = json.loads(record_path.read_text(encoding="utf-8"))
                if (
                    not isinstance(record, Mapping)
                    or record.get("formatVersion") != VAULT_KEY_RECORD_FORMAT_VERSION
                    or not isinstance(record.get("vaultId"), str)
                    or not record["vaultId"]
                    or not isinstance(record.get("keyVersion"), int)
                    or not record.get("wrappedKey")
                ):
                    return {"sealed": True, "rejectionCode": "VAULT_SEALED"}
                key_bytes = _unwrap_key(keystore, reference, base64.b64decode(str(record["wrappedKey"])))
                if not isinstance(key_bytes, (bytes, bytearray)) or len(key_bytes) != MASTER_KEY_BYTES:
                    return {"sealed": True, "rejectionCode": "VAULT_SEALED"}
                return {
                    "vaultId": record["vaultId"],
                    "keyVersion": record["keyVersion"],
                    "keyBytes": bytes(key_bytes),
                }
            key_bytes = secrets.token_bytes(MASTER_KEY_BYTES)
            wrapped = _wrap_key(keystore, reference, key_bytes)
            if not isinstance(wrapped, (bytes, bytearray)) or not wrapped:
                return {"sealed": True, "rejectionCode": "VAULT_SEALED"}
            record = {
                "formatVersion": VAULT_KEY_RECORD_FORMAT_VERSION,
                "vaultId": f"vault-{uuid.uuid4()}",
                "keyVersion": MASTER_KEY_VERSION,
                "wrappedKey": base64.b64encode(bytes(wrapped)).decode("ascii"),
                "createdAt": dt.datetime.now(dt.timezone.utc).isoformat(),
            }
            record_path.parent.mkdir(parents=True, exist_ok=True)
            temporary = record_path.with_name(f"{record_path.name}.{uuid.uuid4()}.tmp")
            temporary.write_text(json.dumps(record, indent=2) + "\n", encoding="utf-8")
            os.replace(temporary, record_path)
            return {"vaultId": record["vaultId"], "keyVersion": record["keyVersion"], "keyBytes": key_bytes}
        except Exception:  # noqa: BLE001 - a broken keystore is sealed, never a fallback
            return {"sealed": True, "rejectionCode": "VAULT_SEALED"}


def create_platform_credential_store_realization(
    *, keystore: object = None, key_root: Path | None = None, platform: str | None = None
) -> CredentialStoreRealization:
    """The host's platform keystore realization.

    ``keystore`` is injectable for conformance; otherwise the platform's
    keystore is selected, and the platform dispatches to the platform keystore:
    Windows DPAPI CurrentUser, macOS Security-framework Keychain. A platform
    that offers none, or a host where the framework is unavailable, stays
    sealed -- never an environment fallback.
    """

    resolved_platform = platform if platform is not None else sys.platform
    resolved_keystore = keystore
    if resolved_keystore is None and resolved_platform == "win32":
        resolved_keystore = _WindowsDpapiKeystore()
    elif resolved_keystore is None and resolved_platform == "darwin":
        try:
            resolved_keystore = _MacosKeychainKeystore()
        except OSError:
            resolved_keystore = None
    realization_id = (
        MACOS_CREDENTIAL_STORE_REALIZATION_ID
        if resolved_platform == "darwin"
        else WINDOWS_CREDENTIAL_STORE_REALIZATION_ID
    )
    return CredentialStoreRealization(
        resolved_keystore,
        key_root if key_root is not None else _default_key_root(resolved_platform),
        realization_id,
    )
