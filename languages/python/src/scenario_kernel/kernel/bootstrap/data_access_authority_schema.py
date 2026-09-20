"""Structural admission of the kernel boot's data-access authority.

The authority the boot's single fixed ground read returns is declared data; this
module validates it against the schema single-sourced under ``kernel/schemas/``
and projected byte-for-byte into this home by
``tools/scripts/project-kernel-bootstrap-authority-schemas.mjs``. The projection
annotation is repository provenance, not contract vocabulary, so it is removed
before admission. A missing or unadmitted authority fails closed: the boot never
proceeds on an authority this module could not admit.

The bounded JSON-Schema mechanics are the platform adapters' existing generic
adapter; no authority-specific validation code is written here.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Mapping

DATA_ACCESS_AUTHORITY_SCHEMA_FILE = "sda-kernel-boot-data-access-authority.v1.schema.json"
_SCHEMA_PATH = Path(__file__).resolve().with_name(DATA_ACCESS_AUTHORITY_SCHEMA_FILE)


def _projected_schema() -> dict[str, object]:
    try:
        projected = json.loads(_SCHEMA_PATH.read_text(encoding="utf-8"))
    except OSError as error:
        raise RuntimeError(
            "DATA_ACCESS_AUTHORITY_SCHEMA_UNAVAILABLE:" + DATA_ACCESS_AUTHORITY_SCHEMA_FILE
        ) from error
    if not isinstance(projected, dict):
        raise RuntimeError(
            "DATA_ACCESS_AUTHORITY_SCHEMA_UNAVAILABLE:" + DATA_ACCESS_AUTHORITY_SCHEMA_FILE
        )
    projected.pop("x-projected-from", None)
    return projected


def assert_data_access_authority(authority: Mapping[str, object]) -> Mapping[str, object]:
    """Admit the loaded authority or raise ``DATA_ACCESS_AUTHORITY_SCHEMA_INVALID``.

    The load path calls this after the ground read and before any consumer sees
    the authority, so a malformed authority is refused at the declaration rather
    than failing somewhere downstream.
    """

    from scenario_kernel.adapters.core import JsonSchemaContractValidator
    from scenario_kernel.contracts import ContractReference

    identity = authority.get("authorityId")
    declaring_identity = identity if isinstance(identity, str) else "unknown"
    validator = JsonSchemaContractValidator({DATA_ACCESS_AUTHORITY_SCHEMA_FILE: _projected_schema()})
    try:
        asyncio.run(validator.admit(ContractReference(DATA_ACCESS_AUTHORITY_SCHEMA_FILE), authority))
    except Exception as error:  # noqa: BLE001 - every rejection is the same named disposition
        raise RuntimeError(
            "DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:" + declaring_identity + ":" + str(error)
        ) from error
    return authority
