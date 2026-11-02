"""The Python resident delivery's framing and session reuse (resolver 0).

The loop framing tests drive the entry with a fake resident session and no
database; the session tests drive ``ResidentReadSession`` through a fake
pyodbc-shaped seam that records connects, declares the model, the ground
authority, the declared reads and the impersonation cookie.
"""

from __future__ import annotations

import hashlib
import io
import json
import time
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import entry as bootstrap_entry
from scenario_kernel.kernel.bootstrap.resident_session import (
    ResidentReadSession,
    ResidentSessionFatal,
)

DEFINITIONS_STATEMENT = "SELECT object_name, definition FROM fixture.model_definitions"
REUSE_STATEMENT = "SELECT generation_value AS reuse_key FROM fixture.reuse_generation"
IMPERSONATION_STATEMENT = (
    "DECLARE @cookie varbinary(8000); "
    "EXECUTE AS USER='sidefx_reader' WITH COOKIE INTO @cookie; "
    "SET LOCK_TIMEOUT 30000; SELECT @cookie AS cookie;"
)
ENVELOPE = {
    "deliveryType": "sfx-command-delivery.v1",
    "operation": "invoke",
    "request": {"object": "capability", "verb": "invoke", "subject": "fixture", "input": {}},
}


def _authority() -> dict[str, object]:
    return {
        "$schema": (
            "https://schemas.scenario-driven.dev/kernel/"
            "sda-kernel-boot-data-access-authority.v1.schema.json"
        ),
        "dataAccessType": "kernel-boot-data-access-authority.v1",
        "authorityId": "sda-kernel-boot-data-access.v1",
        "authorityVersion": "1.0.0",
        "lifecycle": "ADMITTED",
        "family": "resident-conformance",
        "runtimeResolution": {
            "authorityRef": (
                "kernel/semantic-authority/consumer/"
                "sda-kernel-boot-data-access.authority.v1.json"
            ),
            "resolutionKind": "declared-constant",
            "resolverConstant": "DATA_ACCESS_AUTHORITY_REF",
            "resolvedBy": "fixture",
            "base": "fixture",
        },
        "sourceKinds": [
            {
                "sourceKind": "tsql",
                "meaning": "fixture",
                "realization": "fixture",
                "executorParameter": "query",
            }
        ],
        "reads": [
            {
                "readId": "reuse-generation",
                "purpose": "row-generation key",
                "sourceKind": "tsql",
                "statement": REUSE_STATEMENT,
                "resultMapping": {
                    "recordsets": [{"index": 0, "role": "reuse", "columns": ["reuse_key"]}]
                },
            }
        ],
        "digestAlgorithm": "sha256 of canonical recursive-key-order JSON excluding authorityDigest",
        "sessionPolicy": {
            "modelDefinitions": {"statement": DEFINITIONS_STATEMENT, "purpose": "fixture"},
            "impersonation": {"statement": IMPERSONATION_STATEMENT, "purpose": "fixture"},
        },
        "guardSuspensions": [],
        "changeContracts": {},
        "changeOperations": [],
        "changeKinds": [],
        "changeAdmissions": [],
        "authorityDigest": "sha256:" + "0" * 64,
    }


def _resultset(columns: list[str], rows: list[tuple[object, ...]]) -> dict[str, Any]:
    return {"columns": columns, "rows": rows}


class _FakeCursor:
    def __init__(self, database: "_FakeDatabase") -> None:
        self.database = database
        self.description: list[tuple[str]] | None = None
        self._sets: list[dict[str, Any]] = []
        self._rows: list[tuple[object, ...]] = []
        self._index = 0

    def execute(self, statement: str, *parameters: object) -> None:
        self.database.statements.append(statement)
        self._sets = list(self.database.result_sets(statement))
        self._advance()

    def _advance(self) -> None:
        if self._sets:
            current = self._sets.pop(0)
            self.description = [(column,) for column in current["columns"]]
            self._rows = list(current["rows"])
            self._index = 0
        else:
            self.description = None
            self._rows = []
            self._index = 0

    def nextset(self) -> bool:
        if self._sets:
            self._advance()
            return True
        return False

    def fetchone(self) -> tuple[object, ...] | None:
        if self._index >= len(self._rows):
            return None
        row = self._rows[self._index]
        self._index += 1
        return row

    def fetchall(self) -> list[tuple[object, ...]]:
        rows = self._rows[self._index:]
        self._index = len(self._rows)
        return rows


class _FakeConnection:
    def __init__(self, database: "_FakeDatabase") -> None:
        self.database = database
        self.timeout = 0

    def cursor(self) -> _FakeCursor:
        return _FakeCursor(self.database)

    def rollback(self) -> None:
        self.database.events.append("rollback")

    def close(self) -> None:
        self.database.events.append("close")


class _FakeDatabase:
    def __init__(self, authority: dict[str, object]) -> None:
        self.authority_bytes = json.dumps(authority, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.authority_digest = hashlib.sha256(self.authority_bytes).hexdigest()
        self.reuse_key = "generation-1"
        self.reuse_key_column = True
        self.cookie: bytes | None = b"resident-cookie"
        self.connect_calls = 0
        self.ground_reads = 0
        self.definition_reads = 0
        self.reuse_reads = 0
        self.impersonations = 0
        self.events: list[str] = []
        self.statements: list[str] = []

    def connect(self) -> _FakeConnection:
        self.connect_calls += 1
        return _FakeConnection(self)

    def result_sets(self, statement: str) -> list[dict[str, object]]:
        if "sp_getapplock" in statement:
            return []
        if "current_model" in statement:
            return [_resultset(
                ["estate_model_pk", "snapshot_id", "projection_id"],
                [(1, "sha256:" + "a" * 64, "sha256:" + "b" * 64)],
            )]
        if "v_selected_semantic_definition" in statement:
            self.ground_reads += 1
            return [_resultset(
                ["byte_length", "content_digest", "content_bytes"],
                [(len(self.authority_bytes), self.authority_digest, self.authority_bytes)],
            )]
        if statement == DEFINITIONS_STATEMENT:
            self.definition_reads += 1
            return [_resultset(
                ["object_name", "definition"],
                [("greeting", "SELECT greeting FROM dbo.greeting")],
            )]
        if "reuse_key" in statement:
            self.reuse_reads += 1
            if not self.reuse_key_column:
                return [_resultset(["other_key"], [("value",)])]
            return [_resultset(["reuse_key"], [(self.reuse_key,)])]
        if "EXECUTE AS USER" in statement:
            self.impersonations += 1
            if self.cookie is None:
                return [_resultset([], [])]
            return [_resultset(["cookie"], [(self.cookie,)])]
        if "REVERT WITH COOKIE" in statement:
            self.events.append("revert")
            return []
        return []


def _run(session: ResidentReadSession) -> dict[str, Any]:
    def execute(session_state: Any, evidence: Any) -> dict[str, Any]:
        assert session_state.authority is not None
        return {"disposition": "terminated", "outcome": {"result": {}}}

    return session.run_envelope(ENVELOPE, execute=execute)


def test_resident_session_connects_once_and_reuses_an_unchanged_generation() -> None:
    database = _FakeDatabase(_authority())
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    _run(session)
    _run(session)
    session.close()

    assert database.connect_calls == 1
    assert database.ground_reads == 1
    assert database.definition_reads == 1
    # One declared generation read per envelope: the first proves the refresh,
    # the second proves the cache.
    assert database.reuse_reads == 2
    assert database.impersonations == 2
    assert database.events[:4] == ["revert", "rollback", "revert", "rollback"]
    assert database.events[4:] == ["close"]


def test_resident_session_rereads_ground_and_definitions_when_generation_changes() -> None:
    database = _FakeDatabase(_authority())
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    _run(session)
    database.reuse_key = "generation-2"
    _run(session)
    session.close()

    assert database.connect_calls == 1
    assert database.ground_reads == 2
    assert database.definition_reads == 2
    assert database.reuse_reads == 3
    assert database.events[:4] == ["revert", "rollback", "revert", "rollback"]
    assert database.events[4:] == ["close"]


def test_resident_session_reverts_before_rollback_in_the_same_envelope() -> None:
    database = _FakeDatabase(_authority())
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    _run(session)
    session.close()

    assert database.events[:2] == ["revert", "rollback"]
    assert database.events[2:] == ["close"]


def test_resident_session_rereads_ground_when_the_reuse_read_is_absent() -> None:
    authority = _authority()
    authority["reads"] = [{
        "readId": "other-read",
        "purpose": "fixture",
        "sourceKind": "tsql",
        "statement": "SELECT 1 AS value",
    }]
    database = _FakeDatabase(authority)
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    _run(session)
    _run(session)
    session.close()

    assert database.connect_calls == 1
    assert database.ground_reads == 2
    assert database.definition_reads == 2
    assert database.reuse_reads == 0


def test_resident_session_refuses_a_reuse_declaration_without_the_key_column() -> None:
    database = _FakeDatabase(_authority())
    database.reuse_key_column = False
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    with pytest.raises(ResidentSessionFatal) as refusal:
        _run(session)

    assert str(refusal.value.code).startswith("DATA_ACCESS_REUSE_GENERATION_MALFORMED:")


def test_resident_session_connect_failure_is_fatal() -> None:
    def refuse() -> None:
        raise RuntimeError("DATABASE_CONNECTION_FAILED:08001")

    session = ResidentReadSession(connect=refuse, query_row_limit=1000, request_timeout_ms=600000)
    with pytest.raises(ResidentSessionFatal) as refusal:
        _run(session)

    assert refusal.value.code == "DATABASE_CONNECTION_FAILED"
    assert refusal.value.exit_code == 4


def test_resident_session_fails_closed_when_the_declared_impersonation_has_no_cookie() -> None:
    database = _FakeDatabase(_authority())
    database.cookie = None
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    with pytest.raises(ResidentSessionFatal) as refusal:
        _run(session)

    assert refusal.value.code == "SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE"
    # No revert without a cookie; rollback still leaves no transaction behind.
    assert database.events == ["rollback"]


def test_a_deferred_envelope_that_queries_no_data_never_connects() -> None:
    database = _FakeDatabase(_authority())
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )

    def execute(session_state: Any, evidence: Any) -> dict[str, Any]:
        assert session_state.authority is None
        return {"disposition": "terminated", "outcome": {"evidence": evidence.as_dict()}}

    result = session.run_deferred(ENVELOPE, execute=execute)
    session.close()

    assert database.connect_calls == 0
    assert database.events == []
    assert result["outcome"]["evidence"]["connections"] == 0
    assert result["outcome"]["evidence"]["pins"] == 0


def test_a_deferred_envelope_begins_the_estate_once_at_its_first_data_query_and_rolls_it_back() -> None:
    database = _FakeDatabase(_authority())
    session = ResidentReadSession(
        connect=database.connect, query_row_limit=1000, request_timeout_ms=600000
    )
    observed: dict[str, Any] = {}

    def execute(session_state: Any, evidence: Any) -> dict[str, Any]:
        assert database.connect_calls == 0
        session_state("SELECT value FROM consumer.data", {"rowLimit": 10})
        session_state("SELECT value FROM consumer.data", {"rowLimit": 10})
        observed["evidence"] = evidence
        return {"disposition": "terminated"}

    session.run_deferred(ENVELOPE, execute=execute)
    session.close()

    assert database.connect_calls == 1
    assert database.statements.count("BEGIN TRANSACTION") == 1
    assert database.events[:2] == ["revert", "rollback"]
    assert observed["evidence"].connections == 1
    assert observed["evidence"].pins == 1
    assert observed["evidence"].reader_switches == 1


def test_a_deferred_envelope_whose_estate_cannot_begin_fails_the_query_that_needed_it() -> None:
    def refuse() -> None:
        raise RuntimeError("DATABASE_CONNECTION_FAILED:08001")

    session = ResidentReadSession(connect=refuse, query_row_limit=1000, request_timeout_ms=600000)
    with pytest.raises(ResidentSessionFatal) as refusal:
        session.run_deferred(ENVELOPE, execute=lambda session_state, evidence: session_state("SELECT 1", None))

    assert refusal.value.code == "DATABASE_CONNECTION_FAILED"


class _FakeResidentSession:
    def __init__(self) -> None:
        self.envelopes: list[dict[str, Any]] = []
        self.closed = False
        self.delay = 0.0

    def run_envelope(self, envelope: dict[str, Any], *, execute: Any) -> dict[str, Any]:
        self.envelopes.append(dict(envelope))
        if self.delay:
            time.sleep(self.delay)
        return {
            "disposition": "terminated",
            "outcome": {"capabilityId": envelope["request"]["subject"], "result": {}},
        }

    def close(self) -> None:
        self.closed = True


def _install_fake_session(monkeypatch: pytest.MonkeyPatch, session: _FakeResidentSession) -> None:
    monkeypatch.setattr(
        bootstrap_entry,
        "_resident_session",
        lambda *, boot_configuration: session,
    )


def _envelope(subject: str) -> str:
    return json.dumps({
        "deliveryType": "sfx-command-delivery.v1",
        "operation": "invoke",
        "request": {"object": "capability", "verb": "invoke", "subject": subject, "input": {}},
    })


def test_resident_loop_writes_two_ordered_compact_lines_and_skips_blank_lines(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = _FakeResidentSession()
    _install_fake_session(monkeypatch, session)
    stdout, stderr = io.StringIO(), io.StringIO()
    stream = f"\ufeff{_envelope('one')}\r\n\n   \n{_envelope('two')}\n"
    code = bootstrap_entry.run_kernel_entry(
        ["--resident-envelopes"], stdout=stdout, stderr=stderr, stdin=io.StringIO(stream)
    )

    assert code == 0
    lines = stdout.getvalue().splitlines()
    assert [json.loads(line)["outcome"]["capabilityId"] for line in lines] == ["one", "two"]
    assert all(", " not in line for line in lines)
    assert [envelope["request"]["subject"] for envelope in session.envelopes] == ["one", "two"]
    assert session.closed is True
    assert stderr.getvalue() == ""


def test_resident_loop_eof_exits_zero_without_a_line(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = _FakeResidentSession()
    _install_fake_session(monkeypatch, session)
    stdout = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["--resident-envelopes"], stdout=stdout, stderr=io.StringIO(), stdin=io.StringIO("")
    )

    assert code == 0
    assert stdout.getvalue() == ""
    assert session.closed is True


def test_resident_loop_protocol_rejection_writes_a_failure_line_and_exits_two(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = _FakeResidentSession()
    _install_fake_session(monkeypatch, session)
    stdout = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["--resident-envelopes"],
        stdout=stdout,
        stderr=io.StringIO(),
        stdin=io.StringIO('{"deliveryType":"not-the-protocol.v1"}\n'),
    )

    assert code == 2
    failure = json.loads(stdout.getvalue())
    assert failure["disposition"] == "failed"
    assert failure["errorCode"] == "DELIVERY_PROTOCOL_REJECTED"
    assert session.envelopes == []
    assert session.closed is True


def test_resident_loop_timeout_writes_a_failure_line_and_exits_four(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = _FakeResidentSession()
    session.delay = 0.5
    _install_fake_session(monkeypatch, session)
    stdout = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["--resident-envelopes", "--timeout", "10"],
        stdout=stdout,
        stderr=io.StringIO(),
        stdin=io.StringIO(_envelope("slow") + "\n"),
    )

    assert code == 4
    failure = json.loads(stdout.getvalue())
    assert failure["errorCode"] == "DELIVERY_TIMEOUT"


def test_resident_envelopes_and_stdin_envelope_are_mutually_exclusive(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = _FakeResidentSession()
    _install_fake_session(monkeypatch, session)
    stdout, stderr = io.StringIO(), io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["--resident-envelopes", "--stdin-envelope"],
        stdout=stdout,
        stderr=stderr,
        stdin=io.StringIO(_envelope("one") + "\n"),
    )

    assert code == 2
    assert json.loads(stdout.getvalue())["errorCode"] == "USAGE_ERROR"
    assert session.envelopes == []


def test_resident_loop_oversized_line_writes_a_failure_line_and_exits_two(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    session = _FakeResidentSession()
    _install_fake_session(monkeypatch, session)
    monkeypatch.setattr(bootstrap_entry, "_MAXIMUM_STANDARD_INPUT_BYTES", 32)
    stdout = io.StringIO()
    code = bootstrap_entry.run_kernel_entry(
        ["--resident-envelopes"],
        stdout=stdout,
        stderr=io.StringIO(),
        stdin=io.StringIO("x" * 64 + "\n"),
    )

    assert code == 2
    assert json.loads(stdout.getvalue())["errorCode"] == "INPUT_TOO_LARGE"
    assert session.closed is True


def test_resident_line_reader_refuses_an_oversized_line_without_touching_it() -> None:
    reader = bootstrap_entry._ResidentLineReader(io.StringIO("x" * 32 + "\n"), 16)
    with pytest.raises(bootstrap_entry.KernelCarrierError) as refusal:
        next(iter(reader))

    assert refusal.value.code == "INPUT_TOO_LARGE"
    assert refusal.value.exit_code == 2
