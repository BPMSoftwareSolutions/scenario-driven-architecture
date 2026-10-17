"""Declared-change admission and execution for the Python resolver home.

The Python twin of ``languages/typescript/src/kernel/bootstrap/declared-change.mjs``
and the declared-change half of
``languages/csharp/src/ScenarioKernel/Install/ProviderAddCommand.cs``. Admission
is completed before any guard is suspended: the envelope selects one admitted
kind, the kind's payload and admission contracts validate the document, the
installer and guard scopes are checked against the kind's separate admission,
and the effect operation must be an admitted serializable-procedure change with
enumerated restore-required guards. Execution owns one native transaction and
restores every observed guard before returning; no commit is reachable from
this module.

The physical T-SQL realization lives behind ``DeclaredChangeTransaction`` so a
test can prove the ordering and restoration laws without a live estate. The
default ``PyodbcDeclaredChangeTransaction`` is the native driver port.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import re
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any


class DeclaredChangeError(RuntimeError):
    """A refusal carrying the neutral code every target surfaces."""

    def __init__(self, code: str, detail: object = None) -> None:
        message = code if detail is None else f"{code}:{detail}"
        super().__init__(message)
        self.code = code
        self.detail = detail


def _fail(code: str, detail: object = None) -> None:
    raise DeclaredChangeError(code, detail)


def _object(value: object) -> bool:
    return isinstance(value, dict)


def _text(value: object) -> bool:
    return isinstance(value, str) and len(value) > 0


def _identifier(value: object) -> bool:
    return _text(value) and len(str(value)) <= 128 and "\0" not in str(value)


# The declared grant vocabulary: one principal name and one schema-qualified
# object name, both admitted as identifiers by the declaration itself.
_DECLARED_NAME = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_GRANT_TARGET = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$")


def _canonical(value: object) -> str:
    if isinstance(value, list):
        return "[" + ",".join(_canonical(item) for item in value) + "]"
    if _object(value):
        members = sorted(str(key) for key in value)  # type: ignore[union-attr]
        return "{" + ",".join(
            json.dumps(key, ensure_ascii=False) + ":" + _canonical(value[key])  # type: ignore[index]
            for key in members
        ) + "}"
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def change_authority_digest(authority: object) -> str:
    return "sha256:" + hashlib.sha256(_canonical(authority).encode("utf-8")).hexdigest()


def _contract_validator(authority: Mapping[str, Any], contract_id: object) -> Callable[[object], bool]:
    contracts = authority.get("changeContracts")
    if not _object(contracts) or not _text(contract_id) or contract_id not in contracts:  # type: ignore[operator]
        _fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED", contract_id)
    schema = contracts[contract_id]  # type: ignore[index]
    if not _text(contract_id) or not _object(schema):
        _fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED", contract_id)

    def validate(value: object) -> bool:
        # The generic platform adapter is the same bounded JSON-Schema subset
        # the boot authority uses; an unsupported construct fails closed.
        from scenario_kernel.adapters.core import JsonSchemaContractValidator
        from scenario_kernel.contracts import ContractReference

        validator = JsonSchemaContractValidator({str(contract_id): schema})
        try:
            asyncio.run(validator.admit(ContractReference(str(contract_id)), value))
            return True
        except Exception:  # noqa: BLE001 - every rejection is one contract refusal
            return False

    return validate


def _one(entries: object, key: str, value: object, code: str) -> Mapping[str, Any]:
    if not _text(value):
        _fail(code, value)
    matches = (
        [entry for entry in entries if _object(entry) and entry.get(key) == value]  # type: ignore[union-attr]
        if isinstance(entries, list)
        else []
    )
    if len(matches) != 1:
        _fail(code, value)
    return matches[0]


@dataclass(frozen=True)
class PreparedChange:
    entry: Mapping[str, Any]
    change: Mapping[str, Any]
    kind: Mapping[str, Any]
    admission: Mapping[str, Any]
    parameters: Mapping[str, Any]
    guards: Sequence[Mapping[str, Any]]
    validate_result: Callable[[object], bool]
    validate_admission: Callable[[object], bool]
    authority_digest: str
    parameters_digest: str
    # The admitted row is the change's authorization and before-state evidence;
    # the governed runner carries it into the mutation receipt.
    admission_result: Mapping[str, Any] | None = None
    # The declared execute-grant provisioning: the admission's single grantee
    # and the document's validated targets in declared order. Both are empty
    # when the change grants nothing.
    grantee: str | None = None
    grant_targets: Sequence[Mapping[str, str]] = field(default_factory=list)


@dataclass(frozen=True)
class _ResolvedKind:
    kind: Mapping[str, Any]
    admission: Mapping[str, Any]
    privileges: Mapping[str, Any]
    validate_admission: Callable[[object], bool]
    grantee: str | None
    grant_targets: Sequence[Mapping[str, str]]


def _resolve_kind(authority: Mapping[str, Any], change: object) -> _ResolvedKind:
    """The envelope's kind, admission, installer grant, guards and declared grants.

    The envelope is the only caller-controlled install selection. The kind's
    separately declared admission policy grants one installer, named guard
    scopes and (optionally) one execute-grant principal; a request can never
    supply SQL, privileges, a changeId, or parameters. A document carrying
    ``grantExecuteOn`` is admitted only against an admission that declares the
    single ``grantExecuteTo`` grantee.
    """

    if (
        not _object(change)
        or change.get("contractId") != "declared-change.v1"  # type: ignore[union-attr]
        or not _text(change.get("changeKind"))  # type: ignore[union-attr]
        or not _object(change.get("payload"))  # type: ignore[union-attr]
        or any(key not in ("contractId", "changeKind", "payload", "grantExecuteOn") for key in change)  # type: ignore[union-attr]
    ):
        _fail("DECLARED_CHANGE_ENVELOPE_INVALID")
    kind = _one(authority.get("changeKinds"), "changeKind", change["changeKind"], "DECLARED_CHANGE_KIND_NOT_ADMITTED")  # type: ignore[index]
    admission = _one(authority.get("changeAdmissions"), "admissionId", kind.get("admissionId"), "DECLARED_CHANGE_ADMISSION_REQUIRED")
    if (
        admission.get("lifecycle") != "ADMITTED"
        or admission.get("changeKind") != kind.get("changeKind")
        or admission.get("payloadContract") != kind.get("payloadContract")
        or change["payload"].get("contractId") != kind.get("payloadContract")  # type: ignore[union-attr]
    ):
        _fail("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", kind.get("changeKind"))
    if (
        not _contract_validator(authority, kind.get("payloadContract"))(change["payload"])  # type: ignore[index]
        or not _contract_validator(authority, admission.get("payloadAdmissionContract"))(change["payload"])  # type: ignore[index]
    ):
        _fail("DECLARED_CHANGE_INPUT_REJECTED", kind.get("changeKind"))
    install = kind.get("install")
    if (
        not _object(install)
        or not _text(install.get("changeId"))  # type: ignore[union-attr]
        or not _text(install.get("parameterName"))  # type: ignore[union-attr]
        or admission.get("changeId") != install.get("changeId")  # type: ignore[union-attr]
        or admission.get("parameterName") != install.get("parameterName")  # type: ignore[union-attr]
    ):
        _fail("DECLARED_CHANGE_INSTALL_NOT_GRANTED", kind.get("changeKind"))
    privileges = admission.get("privileges")
    if (
        not _object(privileges)
        or any(key not in ("executeProcedure", "suspendGuardSets", "grantExecuteTo") for key in privileges)  # type: ignore[union-attr]
        or not _object(privileges.get("executeProcedure"))  # type: ignore[union-attr]
        or any(key not in ("sourceKind", "name") for key in privileges["executeProcedure"])  # type: ignore[index]
        or not isinstance(privileges.get("suspendGuardSets"), list)  # type: ignore[union-attr]
        or not all(_text(item) for item in privileges["suspendGuardSets"])  # type: ignore[index]
        or (
            "grantExecuteTo" in privileges  # type: ignore[operator]
            and not (isinstance(privileges.get("grantExecuteTo"), str) and _DECLARED_NAME.fullmatch(privileges["grantExecuteTo"]))  # type: ignore[union-attr,index]
        )
    ):
        _fail("DECLARED_CHANGE_PRIVILEGES_REQUIRED", kind.get("changeKind"))
    grantee = privileges["grantExecuteTo"] if "grantExecuteTo" in privileges else None  # type: ignore[index,operator]
    grant_targets: list[Mapping[str, str]] = []
    if "grantExecuteOn" in change:  # type: ignore[operator]
        declared_targets = change["grantExecuteOn"]  # type: ignore[index]
        if not isinstance(declared_targets, list) or len(declared_targets) == 0:
            _fail("DECLARED_CHANGE_GRANT_TARGET_INVALID", kind.get("changeKind"))
        for target in declared_targets:
            if not (isinstance(target, str) and _GRANT_TARGET.fullmatch(target)):
                _fail("DECLARED_CHANGE_GRANT_TARGET_INVALID", kind.get("changeKind"))
            schema, name = target.split(".", 1)
            grant_targets.append({"schema": schema, "name": name})
        if grantee is None:
            _fail("DECLARED_CHANGE_GRANT_NOT_GRANTED", kind.get("changeKind"))
    if not _text(admission.get("readId")):
        _fail("DECLARED_CHANGE_ADMISSION_READ_REQUIRED", kind.get("changeKind"))
    read = _one(authority.get("reads"), "readId", admission.get("readId"), "DECLARED_CHANGE_ADMISSION_READ_REQUIRED")
    if read.get("classification") != "observation":
        _fail("DECLARED_CHANGE_ADMISSION_READ_REQUIRED", kind.get("changeKind"))
    validate_admission = _contract_validator(authority, admission.get("resultContract"))
    from .change_verification import resolve_change_verification

    resolve_change_verification(kind.get("verification"), change["payload"])  # type: ignore[index]
    return _ResolvedKind(
        kind=kind,
        admission=admission,
        privileges=privileges,  # type: ignore[arg-type]
        validate_admission=validate_admission,
        grantee=grantee,
        grant_targets=grant_targets,
    )


def prepare_declared_change(authority: Mapping[str, Any], change: object) -> PreparedChange:
    """Admission of one declared-change envelope against one selected authority.

    The envelope is the only caller-controlled install selection. The kind's
    separately declared admission policy grants one installer and named guard
    scopes; a request cannot supply SQL, privileges, a changeId, or parameters.
    Admission is complete before execution: the payload contracts validate the
    document, the installer and guard scopes are checked against the kind's
    separate admission, and a declared grant set is admitted only against the
    admission's declared grantee.
    """

    resolved = _resolve_kind(authority, change)
    kind, admission, privileges = resolved.kind, resolved.admission, resolved.privileges
    install = kind.get("install")
    change_id = install.get("changeId") if _object(install) else None  # type: ignore[union-attr]
    parameters: dict[str, Any] = {install.get("parameterName"): change["payload"]}  # type: ignore[union-attr,index]
    operations = authority.get("changeOperations")
    if not isinstance(operations, list):
        _fail("DECLARED_CHANGE_NOT_DECLARED", change_id)
    matches = [entry for entry in operations if _object(entry) and entry.get("changeId") == change_id]
    if len(matches) != 1:
        _fail("DECLARED_CHANGE_ID_DUPLICATED" if matches else "DECLARED_CHANGE_NOT_DECLARED", change_id)
    entry = copy.deepcopy(matches[0])
    if (
        entry.get("sourceKind") != privileges["executeProcedure"].get("sourceKind")
        or entry.get("operation", {}).get("kind") != "procedure"  # type: ignore[union-attr]
        or entry.get("operation", {}).get("name") != privileges["executeProcedure"].get("name")
    ):
        _fail("DECLARED_CHANGE_INSTALL_NOT_GRANTED", kind.get("changeKind"))
    if entry.get("classification") != "effect":
        _fail("DECLARED_CHANGE_EFFECT_REQUIRED", change_id)
    if entry.get("sourceKind") != "tsql":
        _fail("DECLARED_CHANGE_SOURCE_NOT_SUPPORTED", entry.get("sourceKind"))
    scope = entry.get("scope")
    if not _object(scope) or scope.get("transaction") != "required" or scope.get("isolation") != "serializable":  # type: ignore[union-attr]
        _fail("DECLARED_CHANGE_SCOPE_REQUIRED", change_id)
    operation = entry.get("operation")
    if (
        not _object(operation)
        or not _text(operation.get("name"))  # type: ignore[union-attr]
        or len(operation["name"].split(".")) != 2  # type: ignore[union-attr,index]
        or not all(_identifier(part) for part in operation["name"].split("."))  # type: ignore[union-attr,index]
    ):
        _fail("DECLARED_CHANGE_PROCEDURE_REQUIRED", change_id)
    entry_parameters = entry.get("parameters")
    if not isinstance(entry_parameters, list) or len(entry_parameters) == 0:
        _fail("DECLARED_CHANGE_PARAMETERS_REQUIRED", change_id)
    if (
        len(entry_parameters) != 1
        or not _object(entry_parameters[0])
        or entry_parameters[0].get("name") != install.get("parameterName")  # type: ignore[union-attr]
        or entry_parameters[0].get("contract") != kind.get("payloadContract")  # type: ignore[union-attr]
    ):
        _fail("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", kind.get("changeKind"))
    names: set[str] = set()
    for parameter in entry_parameters:
        name = parameter.get("name") if _object(parameter) else None
        if (
            not isinstance(name, str)
            or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,127}", name)
            or name in names
            or parameter.get("binding") != "parameter"  # type: ignore[union-attr]
            or parameter.get("encoding") != "json"  # type: ignore[union-attr]
        ):
            _fail("DECLARED_CHANGE_PARAMETER_INVALID", change_id)
        names.add(name)
        if name not in parameters or not _contract_validator(authority, parameter.get("contract"))(parameters[name]):  # type: ignore[union-attr]
            _fail("DECLARED_CHANGE_INPUT_REJECTED", name)
    if any(name not in names for name in parameters):
        _fail("DECLARED_CHANGE_PARAMETER_UNDECLARED", change_id)
    preconditions = entry.get("preconditions")
    if not isinstance(preconditions, list):
        _fail("DECLARED_CHANGE_PRECONDITIONS_REQUIRED", change_id)
    guards: list[Mapping[str, Any]] = []
    guard_names: set[str] = set()
    suspensions = authority.get("guardSuspensions")
    for condition in preconditions:
        if not _object(condition) or not _text(condition.get("declaredGuardSuspension")) or condition.get("restoreRequired") is not True:  # type: ignore[union-attr]
            _fail("DECLARED_CHANGE_GUARD_RESTORE_REQUIRED", change_id)
        declared = condition["declaredGuardSuspension"]  # type: ignore[index]
        if declared not in privileges["suspendGuardSets"]:  # type: ignore[index]
            _fail("DECLARED_CHANGE_GUARD_NOT_GRANTED", declared)
        sets = [entry for entry in suspensions if _object(entry) and entry.get("guardSetId") == declared] if isinstance(suspensions, list) else []
        if len(sets) != 1 or not isinstance(sets[0].get("guards"), list):
            _fail("DECLARED_CHANGE_GUARD_SET_NOT_DECLARED", declared)
        for guard in sets[0]["guards"]:
            if not _object(guard) or not all(_identifier(guard.get(key)) for key in ("schema", "table", "trigger")):
                _fail("DECLARED_CHANGE_GUARD_INVALID", declared)
            key = json.dumps([guard["schema"], guard["table"], guard["trigger"]], ensure_ascii=False)
            if key in guard_names:
                _fail("DECLARED_CHANGE_GUARD_DUPLICATED", key)
            guard_names.add(key)
            guards.append(copy.deepcopy(guard))
    validate_result = _contract_validator(authority, entry.get("resultContract"))
    return PreparedChange(
        entry=entry,
        change=copy.deepcopy(change),
        kind=copy.deepcopy(kind),
        admission=copy.deepcopy(admission),
        parameters=copy.deepcopy(parameters),
        guards=guards,
        validate_result=validate_result,
        validate_admission=resolved.validate_admission,
        authority_digest=change_authority_digest(authority),
        parameters_digest=change_authority_digest(change),
        grantee=resolved.grantee,
        grant_targets=list(resolved.grant_targets),
    )


@dataclass(frozen=True)
class ProcedureResult:
    return_value: int
    recordsets: list[list[Mapping[str, Any]]]


class DeclaredChangeTransaction:
    """The native transaction port the execution law is written against."""

    def assert_scope(self) -> None:
        raise NotImplementedError

    def observe_guard(self, guard: Mapping[str, Any]) -> Mapping[str, Any]:
        raise NotImplementedError

    def set_guard_disabled(self, guard: Mapping[str, Any], disabled: bool) -> None:
        raise NotImplementedError

    def observe_instant(self) -> Any:
        """The server instant that bounds which objects this change may grant."""

        raise NotImplementedError

    def observe_grant_target(self, target: Mapping[str, Any]) -> Sequence[Mapping[str, Any]]:
        """Every catalog row for one declared target; the law requires exactly one."""

        raise NotImplementedError

    def grant_execute(self, target: Mapping[str, Any], grantee: str) -> None:
        """The one fixed grant shape, identifiers quoted from validated declarations."""

        raise NotImplementedError

    def execute_procedure(self, name: str, parameters: Mapping[str, Any]) -> ProcedureResult:
        raise NotImplementedError


def _quote(identifier: str) -> str:
    return "[" + identifier.replace("]", "]]") + "]"


def _qualified(schema: str, name: str) -> str:
    return _quote(schema) + "." + _quote(name)


def _aggregate(first: BaseException, second: BaseException) -> BaseException:
    error = DeclaredChangeError("DECLARED_CHANGE_AND_GUARD_RESTORE_FAILED")
    error.__cause__ = first
    error.args = (f"{first}; {second}",)
    return error


def _grant_target_name(target: Mapping[str, Any]) -> str:
    return f"{target['schema']}.{target['name']}"


def execute_prepared_change(plan: PreparedChange, transaction: DeclaredChangeTransaction) -> dict[str, Any]:
    """Execute one admitted change, restoring every observed guard.

    Admission is complete before the first guard is suspended. The two guard
    toggles and the one grant shape are the only identifier-realized
    statements; identifiers come from admitted authority and are quoted, and
    every document uses bound parameters. When the plan declares grant targets,
    the runner captures the server instant before the installer runs, proves
    each declared target's catalog fact after the installer returns, and then
    provisions the EXECUTE grant inside the change's own transaction. If the
    transaction is doomed, restoration can also fail: the owner must roll back,
    and neither failure is ever converted into commit permission.
    """

    transaction.assert_scope()
    # The server instant that bounds which objects this change may grant. It is
    # captured only when the plan declares targets, immediately after the scope
    # assertion and before the installer runs.
    observed_at = transaction.observe_instant() if plan.grant_targets else None
    observed = [(guard, transaction.observe_guard(guard)) for guard in plan.guards]
    failure: BaseException | None = None
    result: ProcedureResult | None = None
    provisioned: list[dict[str, Any]] = []
    try:
        for guard, state in observed:
            if not state.get("is_disabled"):
                transaction.set_guard_disabled(guard, True)
        parameters = {name: plan.parameters[name] for name in plan.parameters}
        result = transaction.execute_procedure(str(plan.entry["operation"]["name"]), parameters)
        transaction.assert_scope()
        if result.return_value != 0 or not plan.validate_result(result.recordsets):
            _fail("DECLARED_CHANGE_RESULT_REJECTED", plan.entry.get("changeId"))
        for target in plan.grant_targets:
            object_name = _grant_target_name(target)
            rows = transaction.observe_grant_target(target)
            if len(rows) != 1:
                _fail(
                    "DECLARED_CHANGE_GRANT_TARGET_MISSING",
                    f"{object_name}:{'missing' if len(rows) == 0 else 'ambiguous'}",
                )
            state = rows[0]
            modify_date = state.get("modify_date")
            if (
                not isinstance(observed_at, datetime)
                or not isinstance(modify_date, datetime)
                or modify_date < observed_at - timedelta(milliseconds=5)
            ):
                _fail("DECLARED_CHANGE_GRANT_TARGET_MISSING", f"{object_name}:stale")
            transaction.grant_execute(target, str(plan.grantee))
            provisioned.append({
                "object": object_name,
                "objectId": state.get("object_id"),
                "type": state.get("type"),
                "grantee": plan.grantee,
            })
    except BaseException as error:  # noqa: BLE001 - restored and re-raised below
        failure = error
    finally:
        try:
            for guard, state in observed:
                current = transaction.observe_guard(guard)
                if (
                    current.get("object_id") != state.get("object_id")
                    or current.get("parent_id") != state.get("parent_id")
                    or current.get("definition_digest") != state.get("definition_digest")
                ):
                    _fail("DECLARED_CHANGE_GUARD_CHANGED", guard.get("trigger"))
                if bool(current.get("is_disabled")) != bool(state.get("is_disabled")):
                    transaction.set_guard_disabled(guard, bool(state.get("is_disabled")))
                restored = transaction.observe_guard(guard)
                if (
                    bool(restored.get("is_disabled")) != bool(state.get("is_disabled"))
                    or restored.get("object_id") != state.get("object_id")
                    or restored.get("definition_digest") != state.get("definition_digest")
                ):
                    _fail("DECLARED_CHANGE_GUARD_NOT_RESTORED", guard.get("trigger"))
        except BaseException as error:  # noqa: BLE001 - the restore failure is the finding
            failure = _aggregate(failure, error) if failure is not None else error
    if failure is not None:
        raise failure
    receipt: dict[str, Any] = {
        "changeId": plan.entry.get("changeId"),
        "changeKind": plan.kind.get("changeKind"),
        "authorityDigest": plan.authority_digest,
        "guardsRestored": len(observed),
        "recordsets": result.recordsets if result is not None else [],
    }
    # The receipt gains `grants` only when at least one grant was provisioned.
    if provisioned:
        receipt["grants"] = provisioned
    return receipt


class PyodbcDeclaredChangeTransaction(DeclaredChangeTransaction):
    """The native pyodbc realization of the transaction port.

    One owner for the locked transaction and its live connection: the caller
    opens the connection and begins the serializable transaction; this object
    only speaks its cursor. ``mssql``'s RPC parameter binding is realized with
    the driver's own parameter markers and T-SQL ``EXEC``; the driver-level
    difference carries no admission meaning.
    """

    # sys.dm_exec_sessions.transaction_isolation_level: 4 is SERIALIZABLE.
    _SERIALIZABLE = 4

    def __init__(self, cursor: Any) -> None:
        self._cursor = cursor

    def assert_scope(self) -> None:
        self._cursor.execute(
            "SELECT @@TRANCOUNT AS transaction_count, XACT_STATE() AS transaction_state, "
            "transaction_isolation_level AS isolation_level "
            "FROM sys.dm_exec_sessions WHERE session_id=@@SPID;"
        )
        row = self._cursor.fetchone()
        while self._cursor.nextset():
            pass
        if row is None or row[0] != 1 or row[1] != 1 or row[2] != self._SERIALIZABLE:
            _fail("DECLARED_CHANGE_TRANSACTION_REQUIRED")

    def observe_guard(self, guard: Mapping[str, Any]) -> Mapping[str, Any]:
        self._cursor.execute(
            "SELECT t.object_id, t.parent_id, t.is_disabled, "
            "CONVERT(varchar(64), HASHBYTES('SHA2_256', m.definition), 2) AS definition_digest "
            "FROM sys.triggers t JOIN sys.tables p ON p.object_id=t.parent_id "
            "JOIN sys.schemas s ON s.schema_id=p.schema_id "
            "JOIN sys.sql_modules m ON m.object_id=t.object_id "
            "WHERE s.name=? AND p.name=? AND t.name=?;",
            str(guard["schema"]),
            str(guard["table"]),
            str(guard["trigger"]),
        )
        row = self._cursor.fetchone()
        while self._cursor.nextset():
            pass
        if row is None or not row[3]:
            _fail("DECLARED_CHANGE_GUARD_NOT_FOUND", guard.get("trigger"))
        return {"object_id": row[0], "parent_id": row[1], "is_disabled": bool(row[2]), "definition_digest": row[3]}

    def set_guard_disabled(self, guard: Mapping[str, Any], disabled: bool) -> None:
        toggle = "DISABLE TRIGGER " if disabled else "ENABLE TRIGGER "
        statement = (
            toggle
            + _qualified(str(guard["schema"]), str(guard["trigger"]))
            + " ON "
            + _qualified(str(guard["schema"]), str(guard["table"]))
            + ";"
        )
        self._cursor.execute(statement)
        while self._cursor.nextset():
            pass

    def observe_instant(self) -> Any:
        self._cursor.execute("SELECT SYSDATETIME() AS observed_at;")
        row = self._cursor.fetchone()
        while self._cursor.nextset():
            pass
        # An absent or unexpected instant admits no target: the freshness check
        # refuses every declared target as stale.
        return None if row is None else row[0]

    def observe_grant_target(self, target: Mapping[str, Any]) -> Sequence[Mapping[str, Any]]:
        self._cursor.execute(
            "SELECT o.object_id, o.type, o.modify_date "
            "FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id "
            "WHERE s.name=? AND o.name=?;",
            str(target["schema"]),
            str(target["name"]),
        )
        rows = self._cursor.fetchall()
        while self._cursor.nextset():
            pass
        return [{"object_id": row[0], "type": row[1], "modify_date": row[2]} for row in rows]

    def grant_execute(self, target: Mapping[str, Any], grantee: str) -> None:
        statement = (
            "GRANT EXECUTE ON OBJECT::"
            + _qualified(str(target["schema"]), str(target["name"]))
            + " TO "
            + _quote(grantee)
            + ";"
        )
        self._cursor.execute(statement)
        while self._cursor.nextset():
            pass

    def execute_procedure(self, name: str, parameters: Mapping[str, Any]) -> ProcedureResult:
        parts = name.split(".")
        if len(parts) != 2 or not all(_identifier(part) for part in parts):
            _fail("DECLARED_CHANGE_PROCEDURE_REQUIRED", name)
        markers = ", ".join("@" + key + "=?" for key in parameters)
        statement = (
            "DECLARE @return_value int;\n"
            f"EXEC @return_value = {_qualified(parts[0], parts[1])} {markers};\n"
            "SELECT @return_value AS declared_change_return_value;"
        )
        self._cursor.execute(statement, *[json.dumps(value, ensure_ascii=False, separators=(",", ":")) for value in parameters.values()])
        recordsets: list[list[Mapping[str, Any]]] = []
        while True:
            columns = [column[0] for column in self._cursor.description] if self._cursor.description else []
            if columns:
                recordsets.append([
                    {column: row[index] for index, column in enumerate(columns)}
                    for row in self._cursor.fetchall()
                ])
            if not self._cursor.nextset():
                break
        if not recordsets or not recordsets[-1]:
            _fail("DECLARED_CHANGE_RESULT_REJECTED", name)
        return_value = int(recordsets[-1][0]["declared_change_return_value"])
        return ProcedureResult(return_value=return_value, recordsets=recordsets[:-1])


__all__ = [
    "DeclaredChangeError",
    "DeclaredChangeTransaction",
    "PreparedChange",
    "ProcedureResult",
    "PyodbcDeclaredChangeTransaction",
    "change_authority_digest",
    "execute_prepared_change",
    "prepare_declared_change",
]
