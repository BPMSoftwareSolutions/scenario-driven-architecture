"""A source-kind provider for declared MySQL reads.

The kernel boot resolves a declared read by source kind; this module owns only
the MySQL-specific parameter binding and driver boundary. No kernel file names
MySQL. The query executor is injectable, so the provider contract can be proved
without a live server.
"""

from __future__ import annotations

import base64
import datetime as dt
import decimal
import json
from collections.abc import Callable, Mapping, Sequence
from typing import Any
from urllib.parse import unquote, urlparse


def create_mysql_source_resolver(
    query: Callable[..., object], *, parameter_style: str = "positional"
) -> Callable[[Mapping[str, Any], object, Mapping[str, Any]], object]:
    if not callable(query):
        raise RuntimeError("MYSQL_QUERY_RUNNER_REQUIRED")

    def resolve(entry: Mapping[str, Any], input_value: object, context: Mapping[str, Any]) -> object:
        read_id = entry.get("readId", "unknown")
        statement = entry.get("statement")
        if not isinstance(statement, str) or not statement.strip():
            raise RuntimeError("DATA_ACCESS_STATEMENT_MISSING:" + str(read_id))
        parameters = bind_mysql_parameters(entry, input_value, context, parameter_style)
        result = query(statement, parameters, context)
        if not isinstance(result, Mapping) or not isinstance(result.get("recordsets"), list):
            raise RuntimeError("DATA_ACCESS_RESULT_RECORDSETS_MISSING:" + str(read_id))
        return result

    return resolve


def bind_mysql_parameters(
    entry: Mapping[str, Any],
    input_value: object,
    context: Mapping[str, Any],
    parameter_style: str = "positional",
) -> object:
    descriptors = entry.get("parameters") if isinstance(entry.get("parameters"), list) else []
    positional: list[object] = []
    named: dict[str, object] = {}
    pinned = context.get("pinnedSession") if isinstance(context, Mapping) else None
    for descriptor in descriptors:
        if not isinstance(descriptor, Mapping):
            continue
        name = descriptor.get("parameter")
        if not isinstance(name, str) or not name:
            raise RuntimeError("DATA_ACCESS_PARAMETER_NAME_REQUIRED:" + str(entry.get("readId", "unknown")))
        kind = descriptor.get("kind")
        if kind == "invocation-input-json":
            value = None if input_value is None else json.dumps(input_value, ensure_ascii=False, separators=(",", ":"))
        elif kind == "pinned-session":
            if not isinstance(pinned, Mapping) or name not in pinned:
                raise RuntimeError("DATABASE_PINNED_SESSION_REQUIRED:" + name)
            value = pinned[name]
        else:
            raise RuntimeError("DATA_ACCESS_PARAMETER_KIND_UNSUPPORTED:" + str(kind))
        positional.append(value)
        named[name] = value
    return named if parameter_style == "named" else positional


def create_pymysql_query_executor(
    connection_factory: Callable[[], Any], *, setup_statements: Sequence[str] = ()
) -> Callable[..., dict[str, object]]:
    if not callable(connection_factory):
        raise RuntimeError("MYSQL_CONNECTION_FACTORY_REQUIRED")

    def query(statement: str, parameters: object, context: Mapping[str, Any] | None = None) -> dict[str, object]:
        connection = connection_factory()
        try:
            cursor = connection.cursor()
            try:
                for setup in setup_statements:
                    cursor.execute(setup)
                cursor.execute(statement, parameters)
                recordsets: list[list[dict[str, object]]] = []
                while True:
                    if cursor.description:
                        columns = [column[0] for column in cursor.description]
                        recordsets.append([
                            {column: normalize_mysql_value(value) for column, value in zip(columns, row, strict=True)}
                            for row in cursor.fetchall()
                        ])
                    if not cursor.nextset():
                        break
                return {"recordsets": recordsets}
            finally:
                cursor.close()
        finally:
            connection.close()

    return query


def create_pymysql_connection_factory(connection_string: str, **overrides: object) -> Callable[[], Any]:
    if not isinstance(connection_string, str) or not connection_string:
        raise RuntimeError("INVALID_MYSQL_CONNECTION_CONFIGURATION")
    parsed = urlparse(connection_string)
    if parsed.scheme != "mysql" or not parsed.hostname:
        raise RuntimeError("INVALID_MYSQL_CONNECTION_CONFIGURATION")
    options: dict[str, object] = {
        "host": parsed.hostname,
        "port": parsed.port or 3306,
        "user": unquote(parsed.username or ""),
        "password": unquote(parsed.password or ""),
        "database": unquote(parsed.path.lstrip("/")),
        "charset": "utf8mb4",
        "autocommit": False,
        **overrides,
    }
    options = {key: value for key, value in options.items() if value not in (None, "")}

    def factory() -> Any:
        import pymysql  # type: ignore[import-not-found]

        return pymysql.connect(**options)

    return factory


def normalize_mysql_value(value: object) -> object:
    if value is None:
        return None
    if isinstance(value, dt.datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=dt.timezone.utc)
        return value.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    if isinstance(value, (dt.date, dt.time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray, memoryview)):
        return {"sqlType": "varbinary", "base64": base64.b64encode(bytes(value)).decode("ascii")}
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, (list, tuple)):
        return [normalize_mysql_value(item) for item in value]
    if isinstance(value, Mapping):
        return {str(key): normalize_mysql_value(item) for key, item in value.items()}
    return value
