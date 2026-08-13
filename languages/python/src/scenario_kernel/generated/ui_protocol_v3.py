# generated from ui-protocol-binding-model.v1; do not edit
from dataclasses import dataclass
from enum import Enum
from hashlib import sha256
PROTOCOL_TYPE = "sda-ui-presentation-ir.v3"
PROTOCOL_SCHEMA_DIGEST = "sha256:a075cd28d63f51500018549feacca600f2dacb769c06f386c559d9e39b2f8f53"
class CapabilityCategory(str, Enum):
    COMPOSITION = "COMPOSITION"
    CONTENT = "CONTENT"
    INTERACTION = "INTERACTION"
    ADAPTATION = "ADAPTATION"
    ACCESSIBILITY = "ACCESSIBILITY"
    PROFILE = "PROFILE"
    TOKEN = "TOKEN"
class EvidenceCapability(str, Enum):
    ACCESSIBILITY = "ACCESSIBILITY"
    ADAPTATION = "ADAPTATION"
    OBSERVATION = "OBSERVATION"
@dataclass(frozen=True)
class UiCapabilityRequirement:
    capability_id: str
    category: CapabilityCategory
    source_refs: tuple[str, ...]
    evidence_requirements: tuple[EvidenceCapability, ...]
@dataclass(frozen=True)
class UiEmbodimentPlanV1:
    plan_type: str
    canonical_digest: str
def digest_canonical_json(value: str) -> str:
    return "sha256:" + sha256(value.encode("utf-8")).hexdigest()
