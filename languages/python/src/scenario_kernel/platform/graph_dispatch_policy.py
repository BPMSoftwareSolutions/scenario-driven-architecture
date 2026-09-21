"""The pinned graph-dispatch policy host for the Python target.

Every dispatch decision comes from the shared SEJ authority
(admit-dispatch, plan-dispatch, reduce-completion, admit-join) under
``kernel/semantic-authority/consumer/``. This adapter only supplies host facts
(the admitted execution features, the declared host capacity ceilings, the
graph declarations) and returns the resolver's ruling. Refusals propagate as
the shared refusal codes on the raised exception's ``code`` attribute.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any, cast

from ..adapters.semantic_transformation_program import load_transformation_program

_CONSUMER_DIRECTORY = Path(__file__).resolve().parents[5] / "kernel/semantic-authority/consumer"
_BUNDLE_FILENAME = "graph-dispatch-policy.sej.bundle.v1.json"

# The adapter's public loader is deliberately untyped; the host calls it
# through this explicit contract so strict typing survives at the boundary.
_LOAD_PROGRAM: Callable[[bytes, bytes, dict[str, Any]], Any] = cast(
    Callable[[bytes, bytes, dict[str, Any]], Any], load_transformation_program
)

# The Python host's single declared capacity fact. A host with different
# physical capacity changes these constants, not the SEJ policy.
HOST_MAXIMUM_ACTIVE_BRANCHES = 8
HOST_MAXIMUM_IN_FLIGHT_EFFECTS = 8

# The execution features this host admits. A declaration outside this list
# never reaches a provider.
ADMITTED_EXECUTION_FEATURES: tuple[str, ...] = ("declared-concurrent-dispatch.v1",)

_program: Any | None = None


def _dispatch_program() -> Any:
    global _program
    if _program is None:
        bundle = json.loads((_CONSUMER_DIRECTORY / _BUNDLE_FILENAME).read_text(encoding="utf-8"))
        authority = (_CONSUMER_DIRECTORY / str(bundle["authorityRef"])).read_bytes()
        profile = (_CONSUMER_DIRECTORY / str(bundle["profileRef"])).read_bytes()
        _program = _LOAD_PROGRAM(authority, profile, bundle)
    return _program


def admits_execution_feature(feature: str) -> bool:
    return feature in ADMITTED_EXECUTION_FEATURES


def admit_dispatch(
    dispatch_authorities: Sequence[Mapping[str, Any]],
    required_execution_features: Sequence[str],
) -> dict[str, Any]:
    """The shared admit-dispatch entry: graph-v2 dispatch declarations are
    admitted against the host's declared features and ceilings before any
    provider runs."""

    return cast(dict[str, Any], _dispatch_program().execute("admit-dispatch", {
        "requiredExecutionFeatures": list(required_execution_features),
        "featureSupport": list(ADMITTED_EXECUTION_FEATURES),
        "hostCeilings": {
            "maximumActiveBranches": HOST_MAXIMUM_ACTIVE_BRANCHES,
            "maximumInFlightEffects": HOST_MAXIMUM_IN_FLIGHT_EFFECTS,
        },
        "dispatchAuthorities": [dict(authority) for authority in dispatch_authorities],
    }))


def plan_dispatch(
    dispatch_authority: Mapping[str, Any],
    ready: Sequence[Mapping[str, Any]],
    active_count: int,
    available_branch_permits: int,
    available_effect_permits: int,
    cancelled: bool,
    deadline_expired: bool,
) -> dict[str, Any]:
    """The shared plan-dispatch entry: one authority, its ready descriptors,
    the active/branch/effect permit facts, and the cancellation/deadline facts
    in, the exact start decision out."""

    return cast(dict[str, Any], _dispatch_program().execute("plan-dispatch", {
        "dispatchAuthority": dict(dispatch_authority),
        "ready": [dict(entry) for entry in ready],
        "activeCount": active_count,
        "availableBranchPermits": available_branch_permits,
        "availableEffectPermits": available_effect_permits,
        "cancelled": cancelled,
        "deadlineExpired": deadline_expired,
    }))


def reduce_completion(
    dispatch_authority: Mapping[str, Any],
    join_authority: Mapping[str, Any],
    completion: Mapping[str, Any],
    state: Mapping[str, Any],
) -> dict[str, Any]:
    """The shared reduce-completion entry: one terminal settlement and the
    current slot state in, the updated state and join ruling out."""

    return cast(dict[str, Any], _dispatch_program().execute("reduce-completion", {
        "dispatchAuthority": dict(dispatch_authority),
        "joinAuthority": dict(join_authority),
        "completion": dict(completion),
        "state": dict(state),
    }))


def admit_join(join_authority: Mapping[str, Any], slots: Mapping[str, Any]) -> dict[str, Any]:
    """The shared admit-join entry: named slot settlements in, the
    wait/admitted ruling out."""

    return cast(dict[str, Any], _dispatch_program().execute("admit-join", {
        "joinAuthority": dict(join_authority),
        "slots": dict(slots),
    }))
