"""Scheduler-shaped contract admission over a compiled plan's ``contractCatalog``.

The Python embodiment of the admission the C#, Java, Go and Node kernels carry
(``SemanticContractCatalogAdmission`` / ``createSynchronousSchemaAdmission``):
every declared schema digest is verified, an entry that is not a schema
authority is refused, the platform ``semantic-value.v1`` carrier schema is
supplied when the catalog omits it, aliases (``schemaRef``, ``schemaId``,
``$id`` and their file names) resolve cross-document references, and an
unknown contract is a missing platform capability rather than a silent pass.
A value the supported schema mechanics cannot judge is not admitted.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from typing import Any

from .core import _matches_schema

_SEMANTIC_VALUE_CONTRACT_ID = "semantic-value.v1"
_SEMANTIC_VALUE_SCHEMA: dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "$id": "https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json",
    "oneOf": [
        {"type": "null"},
        {"type": "boolean"},
        {"type": "number"},
        {"type": "string"},
        {"type": "array"},
        {"type": "object"},
    ],
}


def _schema_digest(schema: object) -> str:
    text = json.dumps(schema, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _verify_digest(entry: Mapping[str, Any], schema: object, contract_id: str) -> None:
    declared = entry.get("schemaDigest")
    if not isinstance(declared, str) or declared == "":
        return
    expected = declared[len("sha256:"):] if declared.startswith("sha256:") else declared
    if _schema_digest(schema).lower() != expected.lower():
        subject = entry.get("schemaId") if isinstance(entry.get("schemaId"), str) else contract_id
        raise RuntimeError(f"CONTRACT_AUTHORITY_DIGEST_MISMATCH: '{subject}'")


class SemanticContractCatalogAdmission:
    """Admits values against the contracts of one declared contract catalog."""

    def __init__(self, contract_catalog: object) -> None:
        contracts = contract_catalog.get("contracts") if isinstance(contract_catalog, Mapping) else None
        if not isinstance(contracts, Mapping):
            raise RuntimeError("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.")
        self._schemas: dict[str, Mapping[str, Any]] = {}
        self._documents: dict[str, Mapping[str, Any]] = {}
        for raw_id, entry in contracts.items():
            contract_id = str(raw_id)
            if not isinstance(entry, Mapping) or not isinstance(entry.get("schema"), Mapping):
                raise RuntimeError(f"CONTRACT_AUTHORITY_INVALID: '{contract_id}'.")
            schema: Mapping[str, Any] = entry["schema"]
            _verify_digest(entry, schema, contract_id)
            self._schemas[contract_id] = schema
            for alias in (entry.get("schemaRef"), entry.get("schemaId"), schema.get("$id")):
                if isinstance(alias, str) and alias != "":
                    self._documents.setdefault(alias, schema)
                    name = alias.rsplit("/", 1)[-1]
                    if name != "":
                        self._documents.setdefault(name, schema)
        self._schemas.setdefault(_SEMANTIC_VALUE_CONTRACT_ID, _SEMANTIC_VALUE_SCHEMA)

    def admits(self, contract_id: str, value: object) -> bool:
        schema = self._schemas.get(contract_id)
        if schema is None:
            raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: schema '{contract_id}' is unavailable.")
        try:
            return _matches_schema(schema, value, documents=self._documents)
        except NotImplementedError:
            return False
