"""Declared-change scope and pinned resolution for the Python resolver home.

The Python twin of ``languages/typescript/src/kernel/bootstrap/execute-declared-change.mjs``:
authority is read on the same model pin and connection as the write, and the
prepared digest/model identity is retained so dry-run/preflight/install cannot
silently resolve different declarations or a different selected estate. This
scope owns exactly one transaction; commit is reachable only after result
admission and guard restoration.
"""

from __future__ import annotations

import copy
from dataclasses import replace
from collections.abc import Callable, Mapping
from typing import Any

from .declared_change import DeclaredChangeError, PreparedChange, prepare_declared_change

_REQUEST_KEYS = ("requestType", "change", "authorityDigest", "parametersDigest", "modelId")


def _validate_request(request: object) -> None:
    if (
        not isinstance(request, dict)
        or request.get("requestType") != "declared-change-request.v2"
        or any(key not in _REQUEST_KEYS for key in request)
    ):
        raise DeclaredChangeError("DECLARED_CHANGE_REQUEST_INVALID")


def admit_change(plan: PreparedChange, read: Callable[..., Mapping[str, Any]]) -> PreparedChange:
    """Run the kind's admission read and require its single ADMITTED record."""

    admission = read(plan.admission["readId"], plan.change["payload"], {"retainObjects": False})
    recordsets = admission.get("recordsets") if isinstance(admission, Mapping) else None
    disposition = None
    if isinstance(recordsets, list) and len(recordsets) == 1 and recordsets[0]:
        disposition = recordsets[0][0].get("disposition")
    if (
        admission.get("truncated")  # type: ignore[union-attr]
        or not isinstance(recordsets, list)
        or len(recordsets) != 1
        or not recordsets[0]
        or disposition != "ADMITTED"
        or not plan.validate_admission(recordsets)
    ):
        reason = recordsets[0][0].get("reason") if isinstance(recordsets, list) and recordsets and recordsets[0] else "ADMITTED_RESULT_REQUIRED"
        raise DeclaredChangeError("DECLARED_CHANGE_ADMISSION_HELD", f"{plan.kind.get('changeKind')}:{reason}")
    return replace(plan, admission_result=copy.deepcopy(recordsets[0][0]))


def resolve_change_in_transaction(
    *,
    request: object,
    authority: Mapping[str, Any],
    read: Callable[..., Mapping[str, Any]],
    model_id: str,
    prepare: bool = False,
) -> tuple[PreparedChange, str]:
    """Admit one request against the pinned authority on the live transaction.

    ``read`` is the declared-read port (the same contract ``DataAccess.read``
    exposes). The caller owns the transaction and the pin; this function only
    resolves and admits.
    """

    _validate_request(request)
    plan = prepare_declared_change(authority, request["change"])  # type: ignore[index]
    if not prepare and (request["authorityDigest"] != plan.authority_digest or request.get("modelId") != model_id):  # type: ignore[index]
        raise DeclaredChangeError("DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE")
    if not prepare and request["parametersDigest"] != plan.parameters_digest:  # type: ignore[index]
        raise DeclaredChangeError("DECLARED_CHANGE_PARAMETERS_CHANGED_REPREPARE")
    return admit_change(plan, read), model_id


def with_declared_change_scope(
    *,
    connect: Callable[[], Any],
    invoke: Callable[[Any], Any],
    commit: bool = False,
) -> Any:
    """One connection, one serializable transaction, one owner.

    Named procedures must not manage the transaction lifetime. Driver-initiated
    rollback is accounted for; the connection always closes.
    """

    connection = connect()
    began = False
    try:
        cursor = connection.cursor()
        cursor.execute("SET TRANSACTION ISOLATION LEVEL SERIALIZABLE")
        cursor.execute("BEGIN TRANSACTION")
        began = True
        result = invoke(cursor)
        if commit:
            connection.commit()
        else:
            connection.rollback()
        return result
    except BaseException:
        if began:
            try:
                connection.rollback()
            except BaseException:  # noqa: BLE001 - the original failure stands
                pass
        raise
    finally:
        connection.close()


__all__ = [
    "admit_change",
    "resolve_change_in_transaction",
    "with_declared_change_scope",
]
