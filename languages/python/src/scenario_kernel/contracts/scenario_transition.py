"""Projected from kernel/schemas/scenario-transition.schema.json.

bindingAuthorityId is optional only for a direct contract-to-contract
pass-through (from.contractId == to.contractId) — see
kernel/semantic-authority/transitions/binding-authority.semantic-authority.json.
That equivalence check is not something this type can express or enforce
by itself; it's a semantic-authority-layer rule, not a shape rule.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

SemanticProgress = Literal["narrowing", "termination"]


@dataclass(frozen=True)
class ScenarioTransitionFrom:
    scenario_id: str
    outcome_id: str
    contract_id: str


@dataclass(frozen=True)
class ScenarioTransitionTo:
    scenario_id: str
    input_id: str
    contract_id: str


@dataclass(frozen=True)
class ScenarioTransition:
    transition_id: str
    # "from" is a reserved keyword in Python — cannot be a field name.
    # from_ is the standard idiom for this exact collision (same family as
    # class_/type_/import_). A real, language-forced memberMapping
    # divergence from the schema's literal "from" property, not a stylistic
    # choice.
    from_: ScenarioTransitionFrom
    to: ScenarioTransitionTo
    semantic_progress: SemanticProgress
    binding_authority_id: str | None = None
