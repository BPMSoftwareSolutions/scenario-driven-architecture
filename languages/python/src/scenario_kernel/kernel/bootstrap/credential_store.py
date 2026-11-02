"""The declared credential vault's native Python realization.

The vault file format is ``sda-secret-vault.v1``. Entries are AES-256-GCM
ciphertexts under a per-vault master key; the master key is wrapped by the
host's OS keystore realization (Windows DPAPI CurrentUser). The vault port
applies or stores one credential and returns declared evidence; it never
reveals key material or plaintext outside the effect context. A sealed or
absent realization fails closed with VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE.
"""

from __future__ import annotations

import base64
import json
import os
import re
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, cast
from .released_credentials import PROCESS_CREDENTIALS

VAULT_FORMAT_VERSION = "sda-secret-vault.v1"
VAULT_KEY_RECORD_FORMAT_VERSION = "sda-credential-vault-key.v1"
MASTER_KEY_BYTES = 32
NONCE_BYTES = 12
MASTER_KEY_VERSION = 1
DEFAULT_CREDENTIAL_LIFETIME_MILLISECONDS = 120000

_ENVIRONMENT_REFERENCE = re.compile(r"%([A-Za-z_][A-Za-z0-9_]*)%")
_VARIABLE_REFERENCE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}")


def _resolved_host_reference(name: str) -> str | None:
    resolved = os.environ.get(name)
    return resolved if isinstance(resolved, str) and resolved else None


def expand_environment_references(value: object) -> str:
    """Resolve declared host-path references through the OS API.

    ``%NAME%`` and ``${NAME:-fallback}`` are host path roots (non-secret boot
    configuration only): a set value wins, the declared fallback is used when
    the value is absent, and an unknown reference is left verbatim so the
    provider fails closed rather than guessing. A leading ``~`` names the
    profile home and resolves through the OS API, never the environment.
    """

    text = _ENVIRONMENT_REFERENCE.sub(
        lambda match: _resolved_host_reference(match.group(1)) or match.group(0), str(value)
    )

    def replace_variable(match: re.Match[str]) -> str:
        resolved = _resolved_host_reference(match.group(1))
        if resolved is not None:
            return resolved
        fallback = match.group(2)
        return fallback if fallback is not None else match.group(0)

    text = _VARIABLE_REFERENCE.sub(replace_variable, text)
    if text == "~":
        return str(Path.home())
    if text.startswith("~/") or text.startswith("~\\"):
        return str(Path.home() / text[2:])
    return text


def _has_unresolved_reference(value: str) -> bool:
    return bool(_ENVIRONMENT_REFERENCE.search(value) or _VARIABLE_REFERENCE.search(value))


def vault_file_path(locator: object) -> Path:
    if not isinstance(locator, str) or not locator:
        raise RuntimeError("CREDENTIAL_VAULT_LOCATOR_REQUIRED")
    resolved_text = expand_environment_references(locator)
    if _has_unresolved_reference(resolved_text):
        raise RuntimeError("CREDENTIAL_VAULT_LOCATOR_UNRESOLVED")
    resolved = Path(resolved_text)
    return resolved if resolved.suffix.lower() == ".json" else resolved / "vault.json"


def vault_store_locator(configuration: object) -> object:
    if isinstance(configuration, Mapping):
        locator = configuration.get("storeLocator")
        if isinstance(locator, str) and locator:
            return locator
        return configuration.get("vaultLocator")
    return None


def resolve_vault_store_locator(configuration: object, effect_context: object) -> str | None:
    """Resolve the declared locator through the host mapping before key release.

    A declared locator that still contains an environment reference after
    expansion is invalid; it must not become a literal directory.
    """

    declared = vault_store_locator(configuration)
    if not isinstance(declared, str) or not declared:
        return None
    bindings = getattr(effect_context, "vault_locator_bindings", None)
    mapped = bindings.get(declared) if isinstance(bindings, Mapping) else None
    resolved = expand_environment_references(mapped if isinstance(mapped, str) and mapped else declared)
    return None if _has_unresolved_reference(resolved) else resolved


def read_vault(file_path: Path) -> dict[str, Any] | None:
    if not file_path.exists():
        return None
    try:
        parsed = json.loads(file_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise RuntimeError("CREDENTIAL_VAULT_FILE_INVALID") from error
    if (
        not isinstance(parsed, dict)
        or not isinstance(parsed.get("vaultId"), str)
        or not parsed["vaultId"]
        or not isinstance(parsed.get("entries"), dict)
    ):
        raise RuntimeError("CREDENTIAL_VAULT_FILE_INVALID")
    return parsed


def write_vault(file_path: Path, vault: Mapping[str, Any]) -> None:
    file_path.parent.mkdir(parents=True, exist_ok=True)
    temporary = file_path.with_name(f"{file_path.name}.{uuid.uuid4()}.tmp")
    temporary.write_text(json.dumps(vault, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, file_path)


def normalize_key_handle(handle: object) -> dict[str, Any] | None:
    if not isinstance(handle, Mapping) or handle.get("sealed") is True:
        return None
    key_bytes = handle.get("keyBytes")
    if not isinstance(key_bytes, (bytes, bytearray)) or len(key_bytes) != MASTER_KEY_BYTES:
        return None
    vault_id = handle.get("vaultId")
    if not isinstance(vault_id, str) or not vault_id:
        return None
    key_version = handle.get("keyVersion")
    version = key_version if isinstance(key_version, int) and not isinstance(key_version, bool) and key_version > 0 else 1
    return {"keyBytes": bytes(key_bytes), "vaultId": vault_id, "keyVersion": version}


def release_vault_key(effect_context: object, store_locator: object) -> dict[str, Any]:
    realization = getattr(effect_context, "credential_store_realization", None)
    if realization is not None:
        realization_id = getattr(realization, "realization_id", None) or "unavailable"
        release = getattr(realization, "release_key_handle", None)
        if not callable(release):
            return {"handle": None, "realization": realization_id}
        try:
            released = release(store_locator=store_locator)
        except Exception:  # noqa: BLE001 - a broken realization is sealed, never a fallback
            released = None
        if not isinstance(released, Mapping) or released.get("sealed") is True:
            return {"handle": None, "realization": realization_id}
        return {"handle": normalize_key_handle(released), "realization": realization_id}
    injected = getattr(effect_context, "secret_vault_key_handle", None)
    realization_name = injected.get("realization") if isinstance(injected, Mapping) else None
    return {
        "handle": normalize_key_handle(injected),
        "realization": realization_name if isinstance(realization_name, str) and realization_name else "injected-key-handle",
    }


def _entry_additional_data(reference_name: str, key_version: int, vault_id: str) -> bytes:
    return json.dumps(
        {"keyVersion": key_version, "referenceName": reference_name, "vaultId": vault_id},
        separators=(",", ":"),
    ).encode("utf-8")


def unwrap_vault_payload(input_value: object) -> Mapping[str, Any]:
    if not isinstance(input_value, Mapping):
        raise RuntimeError("CREDENTIAL_VAULT_REQUEST_REQUIRED")
    if input_value.get("contractId") is not None and isinstance(input_value.get("payload"), Mapping):
        return cast(Mapping[str, Any], input_value["payload"])
    return cast(Mapping[str, Any], input_value)


def _effect_now(effect_context: object) -> datetime:
    now = getattr(effect_context, "now", None)
    value = now() if callable(now) else datetime.now(timezone.utc)
    return value if isinstance(value, datetime) else datetime.fromtimestamp(float(value), tz=timezone.utc)


def _effect_random_id(effect_context: object) -> str:
    random_id = getattr(effect_context, "random_id", None)
    return str(random_id()) if callable(random_id) else str(uuid.uuid4())


def entry_id_for(reference_name: str) -> str:
    return f"vault-entry:{reference_name}"


def store_secret(configuration: object, input_value: object, effect_context: object) -> dict[str, Any]:
    payload = unwrap_vault_payload(input_value)
    reference_name = payload.get("referenceName") if isinstance(payload.get("referenceName"), str) else "unavailable"

    def receipt(disposition: str, values: Mapping[str, Any] | None = None) -> dict[str, Any]:
        resolved = values or {}
        return {
            "disposition": disposition,
            "referenceName": reference_name,
            "entryId": resolved.get("entryId", "none"),
            "storedAt": resolved.get("storedAt"),
            "formatVersion": VAULT_FORMAT_VERSION,
            "nonDisclosureVerified": True,
        }

    store_locator = resolve_vault_store_locator(configuration, effect_context)
    if store_locator is None:
        return receipt("CREDENTIAL_STORE_REJECTED")
    released = release_vault_key(effect_context, store_locator)
    handle = released["handle"]
    if not handle:
        return receipt("VAULT_SEALED")
    allowed = configuration.get("allowedReferenceNames") if isinstance(configuration, Mapping) else None
    maximum = configuration.get("maximumSecretBytes") if isinstance(configuration, Mapping) else None
    secret = payload.get("secret")
    if not reference_name or reference_name == "unavailable" or not isinstance(secret, str) or not secret:
        return receipt("CREDENTIAL_STORE_REJECTED")
    if not isinstance(allowed, list) or reference_name not in allowed:
        return receipt("CREDENTIAL_STORE_REJECTED")
    secret_bytes = secret.encode("utf-8")
    if not isinstance(maximum, int) or isinstance(maximum, bool) or maximum < 1 or len(secret_bytes) > maximum:
        return receipt("CREDENTIAL_STORE_REJECTED")
    file_path = vault_file_path(store_locator)
    try:
        vault = read_vault(file_path)
    except RuntimeError:
        return receipt("CREDENTIAL_STORE_REJECTED")
    if vault is not None and vault.get("vaultId") != handle["vaultId"]:
        return receipt("VAULT_SEALED")
    if vault is not None and vault.get("formatVersion") not in (None, VAULT_FORMAT_VERSION):
        return receipt("CREDENTIAL_STORE_REJECTED")
    vault_id = vault.get("vaultId") if isinstance(vault, Mapping) else None
    vault_id = vault_id or handle["vaultId"]
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # type: ignore[import-not-found]

    nonce = os.urandom(NONCE_BYTES)
    ciphertext = AESGCM(handle["keyBytes"]).encrypt(
        nonce, secret_bytes, _entry_additional_data(reference_name, handle["keyVersion"], vault_id)
    )
    stored_at = _effect_now(effect_context).isoformat()
    entries = dict(vault.get("entries") if isinstance(vault, Mapping) and isinstance(vault.get("entries"), Mapping) else {})
    entries[reference_name] = {
        "name": reference_name,
        "keyVersion": handle["keyVersion"],
        "nonce": base64.b64encode(nonce).decode("ascii"),
        "ciphertext": base64.b64encode(ciphertext[:-16]).decode("ascii"),
        "tag": base64.b64encode(ciphertext[-16:]).decode("ascii"),
        "createdAt": stored_at,
    }
    try:
        write_vault(file_path, {"formatVersion": VAULT_FORMAT_VERSION, "vaultId": vault_id, "entries": entries})
    except OSError:
        return receipt("CREDENTIAL_STORE_REJECTED")
    return receipt("CREDENTIAL_STORED", {"entryId": entry_id_for(reference_name), "storedAt": stored_at})


def apply_credential(configuration: object, input_value: object, effect_context: object) -> dict[str, Any]:
    payload = unwrap_vault_payload(input_value)
    store_locator = resolve_vault_store_locator(configuration, effect_context)
    released = (
        {"handle": None, "realization": "unavailable"}
        if store_locator is None
        else release_vault_key(effect_context, store_locator)
    )

    def evidence(disposition: str, values: Mapping[str, Any] | None = None) -> dict[str, Any]:
        resolved = values or {}
        reference = payload.get("credentialReference") if isinstance(payload, Mapping) else None
        scope = payload.get("effectScope") if isinstance(payload, Mapping) else None
        return {
            "disposition": disposition,
            "opaqueBindingId": resolved.get("opaqueBindingId", "none"),
            "referenceName": reference if isinstance(reference, str) and reference else "unavailable",
            "effectScope": scope if isinstance(scope, str) and scope else "unavailable",
            "expiresAt": resolved.get("expiresAt"),
            "nonDisclosureVerified": True,
            "realization": released["realization"],
        }

    if store_locator is None:
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    handle = released["handle"]
    if not handle:
        return evidence("VAULT_SEALED")
    required = ("credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope")
    if any(not isinstance(payload.get(field), str) or not payload.get(field) for field in required):
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    policy = configuration.get("referencePolicy") if isinstance(configuration, Mapping) else None
    allowed = configuration.get("allowedReferenceNames") if isinstance(configuration, Mapping) else None
    authority = next(
        (
            entry
            for entry in (policy if isinstance(policy, list) else [])
            if isinstance(entry, Mapping) and entry.get("referenceName") == payload.get("credentialReference")
        ),
        None,
    )
    if (
        authority is None
        or not isinstance(allowed, list)
        or payload.get("credentialReference") not in allowed
    ):
        return evidence("UNAUTHORIZED_REFERENCE")
    injection_rule = authority.get("injectionRule")
    if (
        not isinstance(injection_rule, Mapping)
        or not isinstance(injection_rule.get("id"), str)
        or not isinstance(injection_rule.get("headerName"), str)
    ):
        return evidence("UNAUTHORIZED_REFERENCE")
    if (
        payload.get("requestingCapabilityId") not in (authority.get("requestingCapabilityIds") or [])
        or payload.get("endpointAuthorityDigest") not in (authority.get("endpointAuthorityDigests") or [])
        or payload.get("effectScope") not in (authority.get("effectScopes") or [])
    ):
        return evidence("IDENTITY_MISMATCH")
    try:
        vault = read_vault(vault_file_path(store_locator))
    except RuntimeError:
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    if vault is None:
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    if vault.get("vaultId") != handle["vaultId"]:
        return evidence("VAULT_SEALED")
    entries = vault.get("entries")
    entry = entries.get(payload["credentialReference"]) if isinstance(entries, Mapping) else None
    if not isinstance(entry, Mapping) or entry.get("keyVersion") != handle["keyVersion"]:
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM  # type: ignore[import-not-found]

    try:
        nonce = base64.b64decode(str(entry.get("nonce")))
        if len(nonce) != NONCE_BYTES:
            return evidence("CREDENTIAL_NOT_AVAILABLE")
        ciphertext = base64.b64decode(str(entry.get("ciphertext"))) + base64.b64decode(str(entry.get("tag")))
        credential = AESGCM(handle["keyBytes"]).decrypt(
            nonce,
            ciphertext,
            _entry_additional_data(payload["credentialReference"], int(entry["keyVersion"]), str(vault["vaultId"])),
        ).decode("utf-8")
    except Exception:  # noqa: BLE001 - a failed unseal is an unavailable credential
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    if not credential:
        return evidence("CREDENTIAL_NOT_AVAILABLE")
    # A credential the kernel's own boundary releases is never observed (C1).
    PROCESS_CREDENTIALS.register(credential)
    opaque_binding_id = f"opaque-credential-binding:{_effect_random_id(effect_context)}"
    lifetime = authority.get("lifetimeMilliseconds")
    lifetime_milliseconds = (
        lifetime if isinstance(lifetime, int) and not isinstance(lifetime, bool) and lifetime > 0
        else DEFAULT_CREDENTIAL_LIFETIME_MILLISECONDS
    )
    expires_at = _effect_now(effect_context).timestamp() * 1000 + lifetime_milliseconds
    bindings = getattr(effect_context, "credential_bindings", None)
    if isinstance(bindings, dict):
        bindings[opaque_binding_id] = {
            "credential": credential,
            "invocationIdentity": payload["invocationIdentity"],
            "requestingCapabilityId": payload["requestingCapabilityId"],
            "endpointAuthorityDigest": payload["endpointAuthorityDigest"],
            "effectScope": payload["effectScope"],
            "credentialInjectionRuleId": injection_rule["id"],
            "headerName": injection_rule["headerName"].lower(),
            "expiresAt": expires_at,
        }
    return evidence(
        "CREDENTIAL_BOUND",
        {
            "opaqueBindingId": opaque_binding_id,
            "expiresAt": datetime.fromtimestamp(expires_at / 1000, tz=timezone.utc).isoformat(),
        },
    )


def invoke_secret_vault(configuration: object, input_value: object, effect_context: object) -> dict[str, Any]:
    operation = configuration.get("operation") if isinstance(configuration, Mapping) else None
    if operation == "store":
        return store_secret(configuration, input_value, effect_context)
    if operation == "apply":
        return apply_credential(configuration, input_value, effect_context)
    raise RuntimeError(f"CREDENTIAL_VAULT_OPERATION_UNSUPPORTED: '{operation or 'unavailable'}'")
