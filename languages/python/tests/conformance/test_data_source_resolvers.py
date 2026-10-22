from __future__ import annotations

import datetime as dt
import json
from pathlib import Path

import pytest

from scenario_kernel.kernel.bootstrap.data_access import create_data_access, register_data_source_resolver
from scenario_kernel.kernel.bootstrap.mysql_data_source_provider import (
    create_mysql_source_resolver,
    create_pymysql_query_executor,
)

AUTHORITY = {
    "reads": [
        {
            "readId": "mysql-read",
            "sourceKind": "mysql",
            "statement": "SELECT %s, %s",
            "parameters": [
                {"parameter": "input", "kind": "invocation-input-json"},
                {"parameter": "estate_model_pk", "kind": "pinned-session"},
            ],
        }
    ]
}


def _query(*_args, **_kwargs):
    raise RuntimeError("the ground read must not run")


def test_a_mysql_source_kind_resolves_through_the_boot_registry() -> None:
    calls: list[tuple[str, object, object]] = []

    def query(statement: str, parameters: object, context: object) -> dict[str, object]:
        calls.append((statement, parameters, context))
        return {"recordsets": [[{"value": 7}]]}

    register_data_source_resolver("mysql", create_mysql_source_resolver(query))
    access = create_data_access(query=_query, authority=AUTHORITY)

    result = access.read("mysql-read", {"seed": 7}, {"pinnedSession": {"estate_model_pk": 42}})

    assert calls[0][0] == "SELECT %s, %s"
    assert calls[0][1] == ['{"seed":7}', 42]
    assert result == {"recordsets": [[{"value": 7}]]}


def test_an_unregistered_source_kind_fails_closed() -> None:
    access = create_data_access(
        query=_query,
        authority={
            "reads": [{"readId": "missing-read", "sourceKind": "missing", "statement": "SELECT 1"}]
        },
    )

    with pytest.raises(RuntimeError, match="DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:missing:missing-read"):
        access.read("missing-read", None)


def test_provider_authority_declares_the_python_mysql_adapter() -> None:
    root = Path(__file__).resolve().parents[4]
    authority = json.loads((
        root / "kernel/semantic-authority/consumer/persistence-providers.authority.v1.json"
    ).read_text(encoding="utf-8"))
    mysql = next(provider for provider in authority["providers"] if provider["sourceKind"] == "mysql")
    assert mysql["implementations"]["python"].endswith("mysql_data_source_provider.py")


def test_pymysql_executor_applies_setup_and_normalizes_results() -> None:
    calls: list[tuple[str, object]] = []

    class Cursor:
        description = None

        def execute(self, statement: str, parameters: object = None) -> None:
            calls.append((statement, parameters))
            self.description = (("value",), ("when",)) if statement.startswith("SELECT") else None

        def fetchall(self):
            return [(1, dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc))]

        def nextset(self) -> bool:
            return False

        def close(self) -> None:
            return None

    class Connection:
        def cursor(self) -> Cursor:
            return Cursor()

        def close(self) -> None:
            return None

    executor = create_pymysql_query_executor(
        lambda: Connection(), setup_statements=("SET time_zone='+00:00'",)
    )

    result = executor("SELECT %s", [7])

    assert calls == [("SET time_zone='+00:00'", None), ("SELECT %s", [7])]
    assert result == {
        "recordsets": [[{"value": 1, "when": "2026-01-01T00:00:00.000Z"}]]
    }
