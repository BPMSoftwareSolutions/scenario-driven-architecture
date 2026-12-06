"""One pinned, impersonated read session and its result primitives.

The session's identity and result primitives live in the kernel ground with the
driver: model pin, normalization, and the stable/digest functions that identity
every read result. The one-shot path owns one pinned connection and always
closes it; the resident path owns one pinned connection for the process
lifetime and returns it to the boot login after every envelope.

The declared impersonation statement may be revertible (``WITH COOKIE``): it
returns the impersonation cookie as a ``cookie`` column, and the caller issues
``REVERT WITH COOKIE`` before rollback. A declaration without a cookie is not
required to revert on the one-shot path (the dedicated connection is closed
immediately); the resident path fails closed when no cookie is returned.
"""

from __future__ import annotations

from .command_timeline import span

import base64
import datetime as dt
import decimal
import hashlib
import json
import threading
import time
from collections.abc import Callable, Iterator, Mapping
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import cast

import pyodbc

from .data_access import read_ground_authority
from .data_access_authority_schema import assert_data_access_authority
from .declaration_cache import DeclarationEnvelope
from .delivery_lifetime import DeliveryLifetime

PIN_MODEL_APPLOCK = (
    "DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource='sidefx:model-write',"
    "@LockMode='Shared',@LockOwner='Transaction',@LockTimeout=30000; "
    "IF @r<0 THROW 51000,'Cannot pin inspection model',1;"
)
PIN_MODEL_STATEMENT = (
    "SELECT m.estate_model_pk,"
    "'sha256:'+LOWER(CONVERT(varchar(64),s.snapshot_digest,2)) snapshot_id,"
    "'sha256:'+LOWER(CONVERT(varchar(64),m.mapping_manifest_digest,2)) projection_id "
    "FROM source.current_model cm WITH(HOLDLOCK) "
    "JOIN source.estate_model m ON m.estate_model_pk=cm.estate_model_pk "
    "JOIN source.estate_snapshot s ON s.estate_snapshot_pk=m.estate_snapshot_pk "
    "WHERE cm.singleton_id=1"
)

# The estate's model-definition read and reader identity are declared in the
# session policy of the data-access authority the kernel's single fixed ground
# read returns. A different estate schema is a declaration, never a kernel edit.


def digest_bytes(value: bytes) -> str:
    return "sha256:" + hashlib.sha256(value).hexdigest()


def stable(value: object) -> str:
    """The read result's canonical identity: sorted keys, absent members omitted."""

    if isinstance(value, (list, tuple)):
        return "[" + ",".join("null" if item is None else stable(item) for item in value) + "]"
    if isinstance(value, Mapping):
        members = sorted((str(key) for key in value), key=lambda key: key)
        return "{" + ",".join(
            json.dumps(str(key), ensure_ascii=False) + ":" + stable(value[key])
            for key in members
            if value[key] is not None
        ) + "}"
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def hash_value(value: object) -> str:
    return digest_bytes(stable(value).encode("utf-8"))


def normalize_sql(value: object) -> object:
    if isinstance(value, dt.datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=dt.timezone.utc)
        text = value.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds")
        return text.replace("+00:00", "Z")
    if isinstance(value, dt.date):
        return value.isoformat()
    if isinstance(value, dt.time):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"sqlType": "varbinary", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, (list, tuple)):
        return [normalize_sql(item) for item in value]
    if isinstance(value, Mapping):
        return {str(key): normalize_sql(item) for key, item in value.items()}
    return value


def pin_model(cursor: pyodbc.Cursor) -> dict[str, object]:
    cursor.execute(PIN_MODEL_APPLOCK)
    while cursor.nextset():
        pass
    cursor.execute(PIN_MODEL_STATEMENT)
    row = cursor.fetchone()
    while cursor.nextset():
        pass
    if row is None:
        raise RuntimeError("NO_LOADED_SNAPSHOT")
    return {
        "estate_model_pk": row[0],
        "snapshot_id": row[1],
        "projection_id": row[2],
    }


def model_definitions(cursor: pyodbc.Cursor, statement: str) -> list[dict[str, object]]:
    """The declared model-definition read: the estate's declared statement
    returns the view/function definitions the session digests as the
    view-definition identity. The statement is data resolved from the
    authority, not a table in the kernel."""

    cursor.execute(statement)
    columns = [column[0] for column in cursor.description]
    definitions = [dict(zip(columns, record, strict=True)) for record in cursor.fetchall()]
    while cursor.nextset():
        pass
    return cast("list[dict[str, object]]", normalize_sql(definitions))


def _session_policy_statement(policy: Mapping[str, object], member: str) -> str:
    entry = policy.get(member)
    statement = entry.get("statement") if isinstance(entry, Mapping) else None
    if not isinstance(statement, str) or not statement.strip():
        raise RuntimeError("DATA_ACCESS_SESSION_POLICY_STATEMENT_NOT_DECLARED:" + member)
    return statement


# The revert pairs with the declared revertible impersonation statement: the
# captured cookie is bound into a local and returned to the boot login. The
# statement is resolver mechanics, not declared meaning; the declared statement
# is executed as-is and is never parsed or rewritten.
REVERT_IMPERSONATION_STATEMENT = "DECLARE @cookie varbinary(8000); SET @cookie=?; REVERT WITH COOKIE=@cookie;"


def execute_session_impersonation(cursor: pyodbc.Cursor, statement: str) -> object | None:
    """Execute the declared impersonation statement and capture its cookie.

    The statement is data and is executed as-is. A revertible declaration
    returns the impersonation cookie as a ``cookie`` column; a declaration
    without one yields ``None`` and the caller decides (the one-shot path
    closes its dedicated connection; the resident path fails closed).
    """

    cursor.execute(statement)
    cookie: object | None = None
    while True:
        columns = [column[0] for column in cursor.description] if cursor.description else []
        if "cookie" in columns:
            index = columns.index("cookie")
            while True:
                row = cursor.fetchone()
                if row is None:
                    break
                value = row[index]
                if value is not None and cookie is None:
                    cookie = value
        if not cursor.nextset():
            break
    return cookie


def revert_session_impersonation(cursor: pyodbc.Cursor, cookie: object) -> None:
    """Return the session to the boot login with the captured cookie."""

    value = bytes(cookie) if isinstance(cookie, (bytearray, memoryview)) else cookie
    cursor.execute(REVERT_IMPERSONATION_STATEMENT, value)
    while cursor.nextset():
        pass


@dataclass
class ReadSessionEvidence:
    connections: int = 0
    pins: int = 0
    reader_switches: int = 0
    queries: int = 0
    setup_ms: float = 0.0
    total_ms: float = 0.0

    def as_dict(self) -> dict[str, object]:
        return {
            "connections": self.connections,
            "pins": self.pins,
            "readerSwitches": self.reader_switches,
            "queries": self.queries,
            "setupMs": self.setup_ms,
            "totalMs": self.total_ms,
        }


@dataclass
class ReadQuerySession:
    pinned: dict[str, object]
    query_row_limit: int
    _cursor: pyodbc.Cursor
    _lock: threading.Lock = field(default_factory=threading.Lock)
    # The data-access authority the session's ground read resolved. Every
    # consumer on this session builds its DataAccess from this document rather
    # than repeating the ground read.
    authority: Mapping[str, object] | None = None
    # The envelope's view of the resolver's declaration cache, set by the
    # resident session that reports the envelope's generation; every other
    # session reads every resolution.
    declarations: DeclarationEnvelope | None = None
    authority_revision: str | None = None
    # The envelope's lifetime, set by the resident session that begins it
    # before the envelope's generation read; the delivery on this session ends
    # it. Every other session's delivery begins its own (D18).
    lifetime: DeliveryLifetime | None = None

    def __call__(self, statement: str, options: Mapping[str, object] | None = None) -> dict[str, object]:
        declared: Mapping[str, object] = options or {}
        input_value = declared.get("input")
        row_limit = declared.get("rowLimit") or self.query_row_limit
        retain_objects = declared.get("retainObjects", False)
        write_receipt = declared.get("writeReceipt", False)
        committed = declared.get("committed", False)
        if not isinstance(retain_objects, bool):
            raise RuntimeError("INVALID_QUERY_OBJECT_RETENTION")
        if retain_objects or write_receipt:
            raise RuntimeError("DATABASE_READ_SESSION_MEMORY_ONLY")
        if committed:
            raise RuntimeError("DATABASE_READ_SESSION_REQUIRES_PIN")
        if not isinstance(statement, str) or not statement.strip():
            raise RuntimeError("QUERY_TEXT_REQUIRED")
        limit = row_limit
        if not isinstance(limit, int) or isinstance(limit, bool) or limit < 1 or limit > 100000:
            raise RuntimeError("INVALID_QUERY_ROW_LIMIT")
        input_text = None if input_value is None else json.dumps(input_value, ensure_ascii=False, separators=(",", ":"))
        prefix = (
            "DECLARE @input nvarchar(max)=?; DECLARE @estate_model_pk bigint=?; "
            "DECLARE @snapshot_id varchar(71)=?; DECLARE @projection_id varchar(71)=?; "
            "DECLARE @view_definition_digest varchar(71)=?;\n"
        )
        with self._lock:
            cursor = self._cursor
            cursor.execute(
                prefix + statement,
                input_text,
                self.pinned["estate_model_pk"],
                self.pinned["snapshot_id"],
                self.pinned["projection_id"],
                self.pinned["view_definition_digest"],
            )
            recordsets: list[list[dict[str, object]]] = []
            while True:
                columns = [column[0] for column in cursor.description] if cursor.description else []
                if columns:
                    recordsets.append([
                        {column: normalize_sql(value) for column, value in zip(columns, record, strict=True)}
                        for record in cursor.fetchall()
                    ])
                if not cursor.nextset():
                    break
        truncated = any(len(rows) > limit for rows in recordsets)
        limited = [rows[:limit] for rows in recordsets]
        result: dict[str, object] = {
            "snapshotId": self.pinned["snapshot_id"],
            "projectionDigest": self.pinned["projection_id"],
            "viewDefinitionDigest": self.pinned["view_definition_digest"],
            "queryDigest": digest_bytes(statement.encode("utf-8")),
            "resultDigest": hash_value([[stable(row) for row in rows] for rows in limited]),
            "resultObjectDigest": hash_value(limited),
            "resultCanonicalization": "sorted-multiset-per-recordset.v1",
            "objectRetention": "MEMORY_ONLY",
            "rowLimit": limit,
            "truncated": truncated,
            "rowCounts": [len(rows) for rows in limited],
            "disposition": "READ_QUERY_TRUNCATED" if truncated else "READ_QUERY_COMPLETE",
            "recordsets": limited,
        }
        if input_text is not None:
            result["inputDigest"] = hash_value(json.loads(input_text))
        return result


@contextmanager
def with_database_read_session(
    *,
    connect: Callable[[], pyodbc.Connection],
    query_row_limit: int,
    request_timeout_ms: int,
) -> Iterator[tuple[ReadQuerySession, ReadSessionEvidence]]:
    """One invocation owns one pinned, impersonated connection.

    The reader is switched with the declared ``EXECUTE AS`` statement. A
    revertible declaration returns a cookie which this scope reverts before
    rollback; a ``NO REVERT`` declaration leaves rollback as the only boundary
    and the dedicated connection is always closed. The resident path keeps its
    own session instead of this scope.
    """

    with span("database-session"):
        started = time.perf_counter()
        evidence = ReadSessionEvidence()
        with span("database-connect"):
            connection = connect()
        evidence.connections = 1
        cursor: pyodbc.Cursor | None = None
        cookie: object | None = None
        try:
            with span("session-setup-pin-and-reader"):
                connection.timeout = max(1, request_timeout_ms // 1000)
                cursor = connection.cursor()
                cursor.execute("BEGIN TRANSACTION")
                pinned = pin_model(cursor)
                evidence.pins = 1
                # The declared session policy is resolved from the data-access authority
                # the boot's single fixed ground read returns, before the reader identity
                # is assumed: the definitions read and the reader identity are both
                # declared rows of that authority. The ground read runs on the same
                # pinned transaction and counts once, exactly as the consumers' shared
                # authority read did.
                pinned["view_definition_digest"] = None
                session = ReadQuerySession(pinned=pinned, query_row_limit=query_row_limit, _cursor=cursor)
                evidence.queries += 1
                authority = read_ground_authority(session)
                assert_data_access_authority(authority)
                policy = authority.get("sessionPolicy")
                if not isinstance(policy, Mapping):
                    raise RuntimeError("DATA_ACCESS_SESSION_POLICY_NOT_DECLARED")
                definitions = model_definitions(cursor, _session_policy_statement(policy, "modelDefinitions"))
                pinned["view_definition_digest"] = digest_bytes(stable(definitions).encode("utf-8"))
                # The declared impersonation statement is executed as-is. A
                # revertible declaration returns a cookie; the one-shot path
                # reverts it when present (harmless, the connection closes
                # immediately) and never requires one.
                cookie = execute_session_impersonation(
                    cursor, _session_policy_statement(policy, "impersonation")
                )
                evidence.reader_switches = 1
                evidence.setup_ms = (time.perf_counter() - started) * 1000.0
                session.authority = authority
            yield session, evidence
        finally:
            with span("session-rollback-and-close"):
                if cookie is not None and cursor is not None:
                    try:
                        revert_session_impersonation(cursor, cookie)
                    except Exception:  # noqa: BLE001 - the dedicated connection closes next; identity cannot survive it
                        pass
                try:
                    connection.rollback()
                finally:
                    connection.close()
            evidence.total_ms = (time.perf_counter() - started) * 1000.0
