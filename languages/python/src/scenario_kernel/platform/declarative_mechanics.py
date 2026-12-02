"""The declared value and projection mechanics.

What a port or a transition projection returns is the binding's own
configuration, or the binding's declared transformation of the value it
receives. Each is a generic entry over a binding's configuration and names no
capability; the same entries java (DeclarativeMechanics) and node
(declarative-mechanics.mjs) carry.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping
from typing import Any

from ..adapters import SemanticTransformationEngine


def declared_outcome(configuration: Mapping[str, Any] | None) -> object:
    """The binding's declared outcome, whatever the input (a declarative value port)."""
    return copy.deepcopy(configuration.get("outcome")) if isinstance(configuration, Mapping) else None


def declared_output(configuration: Mapping[str, Any] | None) -> object:
    """The binding's declared output, whatever the outcome (a declarative state projection)."""
    return copy.deepcopy(configuration.get("output")) if isinstance(configuration, Mapping) else None


def authority_transformation(
    configuration: Mapping[str, Any] | None, input_value: object, context: Mapping[str, Any] | None
) -> object:
    """The binding's declared transformation of the value it receives, with the
    invocation's root input as root (an authority transformation port or an
    authority state projection)."""
    expression = configuration.get("expression") if isinstance(configuration, Mapping) else None
    if not isinstance(expression, dict):
        raise TypeError("Transformation expression is invalid")
    root = context.get("rootInput") if isinstance(context, Mapping) else None
    return SemanticTransformationEngine().transform(expression, input_value, root)
