"""The CLI provider declares the execution capability and its carrier mappings.

The authority reader declares the default target. Neither is chosen here. Both
recordsets come with the declared execution-delivery read.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any

from .data_access import DataAccess


def read_execution_delivery(data_access: DataAccess) -> dict[str, Any]:
    """Resolve through the envelope's declaration cache, like the authority read."""

    return data_access.declarations.resolve(
        {"read": "execution-delivery"}, lambda: _read_declared_delivery(data_access)
    )


def _read_declared_delivery(data_access: DataAccess) -> dict[str, Any]:
    result = data_access.read("execution-delivery", None, {"retainObjects": False, "rowLimit": 100})
    if not isinstance(result, Mapping) or result.get("truncated"):
        raise RuntimeError("EXECUTION_DELIVERY_NOT_RESOLVED")
    recordsets = result.get("recordsets")
    if not isinstance(recordsets, list) or len(recordsets) < 2 or len(recordsets[0]) != 1 or len(recordsets[1]) != 1:
        raise RuntimeError("EXECUTION_DELIVERY_NOT_RESOLVED")
    declaration = json.loads(str(recordsets[0][0]["configuration"]))
    default_target = recordsets[1][0]["default_target"]
    if (
        not isinstance(declaration, dict)
        or not isinstance(declaration.get("capabilityId"), str)
        or not declaration.get("requestExpression")
        or not declaration.get("resultExpression")
        or not isinstance(default_target, str)
        or not default_target
    ):
        raise RuntimeError("EXECUTION_DELIVERY_NOT_RESOLVED")
    return {
        **declaration,
        "defaultTarget": default_target,
        "providerId": recordsets[0][0]["provider_id"],
        "snapshotId": result.get("snapshotId"),
        "projectionDigest": result.get("projectionDigest"),
        "viewDefinitionDigest": result.get("viewDefinitionDigest"),
    }
