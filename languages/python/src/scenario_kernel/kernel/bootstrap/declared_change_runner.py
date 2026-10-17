"""The governed declared-change runner: the Python host binding twin of the
Node ``declared-change-runner.mjs`` and the C# ``DeclaredChangeRunner``.

A declared change resolves and admits against the selected boot authority and
executes in its own explicit serializable transaction with the exclusive model
pin, guard suspension and restore-required, and declared result-contract
validation. The receipt carries the admitted before-state, the installer
recordsets (actual post-write state), and the provisioned execute grants when
the change declares them. ``install`` commits; ``preflight`` proves the same
write and rolls it back. No writer is invented: the estate's admitted change
vocabulary names every installer.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from typing import Any

from .data_access import create_data_access
from .database_connect_boundary import connection_string, create_database_connect_boundary
from .declared_change import PyodbcDeclaredChangeTransaction, execute_prepared_change
from .execute_declared_change import resolve_change_in_transaction, with_declared_change_scope
from .invocation_boot import counting_query
from .run_declared_change import _open_change_session
from .runtime_configuration import KernelBootConfiguration, read_kernel_boot_configuration

_MODES = ("preflight", "install")


def create_declared_change_runner(
    boot_configuration: KernelBootConfiguration | None = None,
    mode: str | None = None,
) -> Callable[..., Mapping[str, Any]]:
    """One governed writer per host: the delegate a graph provider consumes."""

    config = boot_configuration if boot_configuration is not None else read_kernel_boot_configuration()
    resolved_mode = mode if mode is not None else config.declared_change_mode
    if resolved_mode not in _MODES:
        raise RuntimeError("DECLARED_CHANGE_RUNNER_MODE_INVALID")

    def execute_declared_change(change: object, options: Mapping[str, Any] | None = None) -> Mapping[str, Any]:
        if (
            not isinstance(change, Mapping)
            or change.get("contractId") != "declared-change.v1"
            or not isinstance(change.get("changeKind"), str)
            or not change.get("changeKind")
            or not isinstance(change.get("payload"), Mapping)
            or any(key not in ("contractId", "changeKind", "payload", "grantExecuteOn") for key in change)
        ):
            raise RuntimeError("DECLARED_CHANGE_ENVELOPE_INVALID")
        declared_mode = (options or {}).get("mode", resolved_mode)
        if declared_mode not in _MODES:
            raise RuntimeError("DECLARED_CHANGE_RUNNER_MODE_INVALID")
        connect = create_database_connect_boundary(
            connection_string_value=connection_string(config),
            connection_name=config.connection_credential_reference,
            request_timeout_ms=config.request_timeout_ms,
        )

        def invoke(cursor: Any) -> Mapping[str, Any]:
            session, authority, evidence = _open_change_session(cursor, config.query_row_limit, lock_mode="Shared")
            read_query = counting_query(session, evidence)
            data_access = create_data_access(query=read_query, authority=authority)
            model_id = str(session.pinned["estate_model_pk"])
            request = {"requestType": "declared-change-request.v2", "change": change}
            plan, _ = resolve_change_in_transaction(
                request=request,
                authority=authority,
                read=data_access.read,
                model_id=model_id,
                prepare=True,
            )
            result = execute_prepared_change(plan, PyodbcDeclaredChangeTransaction(cursor))
            receipt = {
                "contractId": "declared-change-receipt.v1",
                "changeId": plan.entry.get("changeId"),
                "changeKind": plan.kind.get("changeKind"),
                "authorityDigest": plan.authority_digest,
                "parametersDigest": plan.parameters_digest,
                "modelId": model_id,
                "mode": declared_mode,
                "disposition": "COMMITTED" if declared_mode == "install" else "ROLLED_BACK",
                "guardsRestored": result.get("guardsRestored"),
                "before": plan.admission_result,
                "result": result.get("recordsets"),
            }
            # The receipt names the grants only when at least one was provisioned.
            if result.get("grants"):
                receipt["grants"] = result["grants"]
            return receipt

        return with_declared_change_scope(connect=connect, invoke=invoke, commit=declared_mode == "install")

    return execute_declared_change


__all__ = ["create_declared_change_runner"]
