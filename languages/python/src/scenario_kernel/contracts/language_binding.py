"""Projected from kernel/schemas/language-binding.schema.json.

BindingStatus is intentionally narrow (DECLARED/IMPLEMENTING only) —
CONFORMING/ADMITTED are proven facts computed by the conformance harness,
never hand-set here. See the schema's own description for why.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

Language = Literal["csharp", "node", "python", "java"]
BindingStatus = Literal["DECLARED", "IMPLEMENTING"]

BINDING_TYPE: Literal["scenario-kernel-language-binding.v1"] = "scenario-kernel-language-binding.v1"


@dataclass(frozen=True)
class LanguageBindingProjectReferences:
    contracts: str | None = None
    kernel: str | None = None
    execution: str | None = None
    adapters: str | None = None
    generated: str | None = None
    conformance_tests: str | None = None


@dataclass(frozen=True)
class LanguageBinding:
    kernel_specification: str
    language: Language
    implementation_id: str
    implements: tuple[str, ...]
    conformance_corpus: str
    name: str | None = None
    status: BindingStatus | None = None
    implementation_version: str | None = None
    implementation_digest: str | None = None
    project_references: LanguageBindingProjectReferences | None = None
    created: str | None = None
