"""Projected from kernel/schemas/semantic-primitives.schema.json.

semanticId/semanticVersion/digest are string patterns in the schema, not
objects — represented here as plain ``str`` rather than wrapper types.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class ContractReference:
    contract_id: str
    schema_id: str | None = None
    version: str | None = None
    digest: str | None = None


@dataclass(frozen=True)
class KernelSpecificationReference:
    specification_id: str
    version: str
    digest: str | None = None
