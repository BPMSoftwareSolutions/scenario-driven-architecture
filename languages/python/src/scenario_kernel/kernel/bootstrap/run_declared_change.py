"""Run one declared change through the Python lifecycle.

The Python twin of
``languages/typescript/src/kernel/bootstrap/run-declared-change.mjs`` and the
declared-change half of the C# ``provider add`` route. Modes:

    prepare   admit the request on the pinned authority and report the digests
    dry-run   execute uncommitted; guards restored; the transaction rolls back
    preflight execute uncommitted, invoke the declared verification, roll back
    install   execute and commit only after admission, result and guard restore
    verify    admit and run the declared verification without executing

Usage:
    python -m scenario_kernel.kernel.bootstrap.run_declared_change \\
        <prepare|dry-run|preflight|install|verify> <request.json> [--config FILE]
"""

from __future__ import annotations

import json
import sys
from collections.abc import Callable, Mapping, Sequence
from pathlib import Path
from typing import Any

from .database_connect_boundary import connection_string, create_database_connect_boundary
from .database_read_session import (
    PIN_MODEL_STATEMENT,
    ReadQuerySession,
    ReadSessionEvidence,
    _session_policy_statement,
    digest_bytes,
    model_definitions,
    stable,
)
from .data_access import create_data_access, read_ground_authority
from .data_access_authority_schema import assert_data_access_authority
from .declared_change import PyodbcDeclaredChangeTransaction, execute_prepared_change
from .execute_declared_change import resolve_change_in_transaction
from .invocation_boot import counting_query, invoke_declared_capability_in_session
from .runtime_configuration import KernelBootConfiguration, read_kernel_boot_configuration, read_runtime_configuration

_MODES = ("prepare", "dry-run", "preflight", "install", "verify")

# The change scope pins the model exclusively: a write is being prepared on the
# same transaction, so a concurrent model swap must wait rather than interleave.
# A writer riding the circuit shares the pin its caller's read session already
# holds; requesting Exclusive there would deadlock against the caller.
_PIN_CHANGE_APPLOCK = (
    "DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource='sidefx:model-write',"
    "@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=30000; "
    "IF @r<0 THROW 51000,'Cannot pin inspection model',1;"
)
_PIN_CHANGE_APPLOCK_SHARED = (
    "DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource='sidefx:model-write',"
    "@LockMode='Shared',@LockOwner='Transaction',@LockTimeout=30000; "
    "IF @r<0 THROW 51000,'Cannot pin inspection model',1;"
)


def _open_change_session(cursor: Any, query_row_limit: int, lock_mode: str = "Exclusive") -> tuple[ReadQuerySession, Mapping[str, Any], ReadSessionEvidence]:
    evidence = ReadSessionEvidence(connections=1)
    if lock_mode not in ("Exclusive", "Shared"):
        raise RuntimeError("MODEL_PIN_LOCK_MODE_INVALID")
    cursor.execute(_PIN_CHANGE_APPLOCK if lock_mode == "Exclusive" else _PIN_CHANGE_APPLOCK_SHARED)
    while cursor.nextset():
        pass
    cursor.execute(PIN_MODEL_STATEMENT)
    row = cursor.fetchone()
    while cursor.nextset():
        pass
    if row is None:
        raise RuntimeError("NO_LOADED_SNAPSHOT")
    pinned: dict[str, object] = {
        "estate_model_pk": row[0],
        "snapshot_id": row[1],
        "projection_id": row[2],
        "view_definition_digest": None,
    }
    evidence.pins = 1
    session = ReadQuerySession(pinned=pinned, query_row_limit=query_row_limit, _cursor=cursor)
    evidence.queries += 1
    authority = read_ground_authority(session)
    assert_data_access_authority(authority)
    policy = authority.get("sessionPolicy")
    if not isinstance(policy, Mapping):
        raise RuntimeError("DATA_ACCESS_SESSION_POLICY_NOT_DECLARED")
    definitions = model_definitions(cursor, _session_policy_statement(policy, "modelDefinitions"))
    pinned["view_definition_digest"] = digest_bytes(stable(definitions).encode("utf-8"))
    cursor.execute(_session_policy_statement(policy, "impersonation"))
    evidence.reader_switches = 1
    session.authority = authority
    return session, authority, evidence


def run_declared_change(
    *,
    request_file: Path,
    mode: str = "dry-run",
    boot_configuration: KernelBootConfiguration | None = None,
    capability_id: str | None = None,
    input_file: str | None = None,
) -> dict[str, Any]:
    if mode not in _MODES:
        raise RuntimeError("DECLARED_CHANGE_MODE_INVALID")
    if capability_id or input_file:
        raise RuntimeError("DECLARED_CHANGE_VERIFICATION_OVERRIDE_REJECTED")
    request = json.loads(Path(request_file).read_text(encoding="utf-8-sig"))
    config = boot_configuration if boot_configuration is not None else read_kernel_boot_configuration()
    connect = create_database_connect_boundary(
        connection_string_value=connection_string(config),
        connection_name=config.connection_credential_reference,
        request_timeout_ms=config.request_timeout_ms,
    )

    def invoke(cursor: Any) -> dict[str, Any]:
        session, authority, evidence = _open_change_session(cursor, config.query_row_limit)
        read_query = counting_query(session, evidence)
        data_access = create_data_access(query=read_query, authority=authority)
        model_id = str(session.pinned["estate_model_pk"])
        plan, _ = resolve_change_in_transaction(
            request=request,
            authority=authority,
            read=data_access.read,
            model_id=model_id,
            prepare=mode == "prepare",
        )
        if mode == "prepare":
            return {
                "disposition": "PREPARED",
                "changeId": plan.entry.get("changeId"),
                "changeKind": plan.kind.get("changeKind"),
                "authorityDigest": plan.authority_digest,
                "parametersDigest": plan.parameters_digest,
                "modelId": model_id,
            }
        verification: list[dict[str, Any]] | None = None
        outcome: Mapping[str, Any] | None = None
        if mode in ("preflight", "verify"):
            if mode == "preflight":
                execute_prepared_change(plan, PyodbcDeclaredChangeTransaction(cursor))
            from .change_verification import verify_declared_change

            def invoke_port(verification_request: Mapping[str, Any]) -> Mapping[str, Any]:
                return invoke_declared_capability_in_session(
                    request=verification_request,
                    read_query=read_query,
                    data_access=data_access,
                    sda_root=config.sda_root,
                    session_evidence=evidence,
                )

            verification = verify_declared_change(plan, invoke_port)
            if verification:
                outcome = verification[0].get("result") if isinstance(verification[0], Mapping) else None
            return {
                "disposition": "VERIFIED" if mode == "verify" else "ROLLED_BACK",
                "changeKind": plan.kind.get("changeKind"),
                "outcome": outcome,
                "verification": verification,
            }
        transaction = PyodbcDeclaredChangeTransaction(cursor)
        result = execute_prepared_change(plan, transaction)
        return {**result, "disposition": "COMMITTED" if mode == "install" else "ROLLED_BACK"}

    # One owner for the transaction and connection: the scope commits only for
    # install, after admission, result validation and guard restoration.
    from .execute_declared_change import with_declared_change_scope

    return with_declared_change_scope(connect=connect, invoke=invoke, commit=mode == "install")


def main(argv: Sequence[str] | None = None) -> int:
    arguments = list(sys.argv[1:] if argv is None else argv)
    if len(arguments) < 2:
        print("usage: run_declared_change <prepare|dry-run|preflight|install|verify> <request.json> [--config FILE]")
        return 2
    mode, request_file = arguments[0], arguments[1]
    options: dict[str, str] = {}
    rest = arguments[2:]
    for index in range(0, len(rest), 2):
        if rest[index] not in ("--config",) or index + 1 >= len(rest) or rest[index] in options:
            print("DECLARED CHANGE FAILED: DECLARED_CHANGE_ARGUMENT_INVALID")
            return 1
        options[rest[index]] = rest[index + 1]
    try:
        configuration = (
            read_runtime_configuration(Path(options["--config"]))
            if options.get("--config")
            else read_kernel_boot_configuration()
        )
        result = run_declared_change(request_file=Path(request_file), mode=mode, boot_configuration=configuration)
        print("DECLARED_CHANGE " + json.dumps(result, ensure_ascii=False, separators=(",", ":")))
        return 0
    except BaseException as error:  # noqa: BLE001 - the CLI owns its disposition
        print("DECLARED CHANGE FAILED: " + str(error))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
