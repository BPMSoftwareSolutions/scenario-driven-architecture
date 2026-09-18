"""One pinned, impersonated read session and its result primitives.

The session's identity and result primitives live in the kernel ground with the
driver: model pin, normalization, and the stable/digest functions that identity
every read result. One invocation owns one pinned connection; it is never
reused across invocations and is always closed.
"""

from __future__ import annotations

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

import pyodbc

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
PIN_MODEL_DEFINITIONS = (
    "SELECT s.name+'.'+o.name AS object_name,o.type,m.definition "
    "FROM sys.objects o JOIN sys.schemas s ON s.schema_id=o.schema_id "
    "JOIN sys.sql_modules m ON m.object_id=o.object_id "
    "WHERE s.name IN('sidefx','analysis') AND o.type IN('V','IF','TF','FN') "
    "ORDER BY s.name COLLATE Latin1_General_100_BIN2,o.name COLLATE Latin1_General_100_BIN2"
)
READER_IMPERSONATION = "EXECUTE AS USER='sidefx_reader' WITH NO REVERT; SET LOCK_TIMEOUT 30000;"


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
    pinned: dict[str, object] = {
        "estate_model_pk": row[0],
        "snapshot_id": row[1],
        "projection_id": row[2],
    }
    cursor.execute(PIN_MODEL_DEFINITIONS)
    definitions = [dict(zip([column[0] for column in cursor.description], record, strict=True))
                   for record in cursor.fetchall()]
    while cursor.nextset():
        pass
    pinned["definitions"] = normalize_sql(definitions)
    pinned["view_definition_digest"] = digest_bytes(stable(pinned["definitions"]).encode("utf-8"))
    return pinned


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

    The reader is switched with ``EXECUTE AS`` and never reverted: NO REVERT
    survives rollback, so the dedicated connection is always closed.
    """

    started = time.perf_counter()
    evidence = ReadSessionEvidence()
    connection = connect()
    evidence.connections = 1
    try:
        connection.timeout = max(1, request_timeout_ms // 1000)
        cursor = connection.cursor()
        cursor.execute("BEGIN TRANSACTION")
        pinned = pin_model(cursor)
        evidence.pins = 1
        cursor.execute(READER_IMPERSONATION)
        evidence.reader_switches = 1
        evidence.setup_ms = (time.perf_counter() - started) * 1000.0
        session = ReadQuerySession(pinned=pinned, query_row_limit=query_row_limit, _cursor=cursor)
        yield session, evidence
    finally:
        try:
            connection.rollback()
        finally:
            connection.close()
        evidence.total_ms = (time.perf_counter() - started) * 1000.0
