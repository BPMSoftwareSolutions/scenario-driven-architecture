"""The host's credential-store realization for Python.

The OS-neutral binding point: the vault port reads only the realization the
host selected. Windows uses DPAPI CurrentUser through crypt32 (no native
dependency); a host that offers no keystore yields a sealed realization and
the vault refuses with VAULT_SEALED. The wrapped key record lives under the OS
profile location, never the process environment.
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
from collections.abc import Mapping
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


def _default_key_root() -> Path:
    base = Path(os.environ.get("LOCALAPPDATA") or Path.home())
    return base / "sfx" / "credential-vault-keys"


def _key_record_path(store_locator: object, key_root: Path) -> Path:
    if not isinstance(store_locator, str) or not store_locator:
        raise RuntimeError("CREDENTIAL_VAULT_LOCATOR_REQUIRED")
    normalized = str(Path(expand_environment_references(store_locator)).resolve()).lower()
    key_id = hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:32]
    return key_root / f"{key_id}.json"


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
            record_path = _key_record_path(store_locator, self._key_root)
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
                key_bytes = keystore.unwrap(  # type: ignore[attr-defined]
                    base64.b64decode(str(record["wrappedKey"]))
                )
                if not isinstance(key_bytes, (bytes, bytearray)) or len(key_bytes) != MASTER_KEY_BYTES:
                    return {"sealed": True, "rejectionCode": "VAULT_SEALED"}
                return {
                    "vaultId": record["vaultId"],
                    "keyVersion": record["keyVersion"],
                    "keyBytes": bytes(key_bytes),
                }
            key_bytes = secrets.token_bytes(MASTER_KEY_BYTES)
            wrapped = keystore.wrap(key_bytes)  # type: ignore[attr-defined]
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
    keystore is selected. A platform that offers none stays sealed.
    """

    resolved_platform = platform if platform is not None else sys.platform
    resolved_keystore = keystore
    if resolved_keystore is None and resolved_platform == "win32":
        resolved_keystore = _WindowsDpapiKeystore()
    return CredentialStoreRealization(
        resolved_keystore,
        key_root if key_root is not None else _default_key_root(),
        WINDOWS_CREDENTIAL_STORE_REALIZATION_ID,
    )
