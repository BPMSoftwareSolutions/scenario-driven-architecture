"""The resident delivery's long-lived, pinned read session (resolver 0).

The resident delivery owns one private connection for the life of the process.
Per envelope it pins the model under the same shared applock as the one-shot
path, resolves the declared ``reuse-generation`` read to decide whether the
cached ground authority and model-definition digest may be reused, impersonates
the declared reader with a revert cookie, and runs the envelope through the
same carrier path. Every envelope reverts the cookie and rolls back in
``finally``, so no transaction, lock or identity survives it.

The reuse key is estate data: the declared read's statement is what proves the
cache unchanged. An authority that predates the read never proves it, so the
ground is re-read; the kernel never reuses on an unproven generation. A
declared impersonation that returns no cookie fails closed: without the cookie
the connection can never return to the boot login.

A lost connection is never served again. One the driver reports lost (an ODBC
connection exception, SQLSTATE class 08) or that cannot roll back is closed,
and the session's next envelope opens a fresh one. A reused connection lost
while it idled is found as the envelope's transaction begins, before anything
of the envelope has run, so that envelope begins once more on a fresh
connection; a second loss is the envelope's failure.
"""

from __future__ import annotations

import re
import time
from collections.abc import Callable, Mapping
from typing import Any

from .command_timeline import span
from .data_access import DataAccess, create_data_access, read_ground_authority
from .data_access_authority_schema import assert_data_access_authority
from .declaration_cache import PROCESS_DECLARATION_CACHE, DeclarationCache
from .delivery_lifetime import DeliveryLifetime
from .database_read_session import (
    ReadQuerySession,
    ReadSessionEvidence,
    _session_policy_statement,
    digest_bytes,
    execute_session_impersonation,
    model_definitions,
    pin_model,
    revert_session_impersonation,
    stable,
)
from .invocation_boot import counting_query

# The boot authority's declared row-generation read: the estate re-declares the
# authority with this read, and its statement returns a ``reuse_key`` that
# changes whenever the cached ground authority or model-definition digest would.
REUSE_GENERATION_READ_ID = "reuse-generation"
_REUSE_KEY_MEMBER = "reuse_key"
# The reuse row's declared declaration generation: a value the estate declares
# to change on every committed write that can change a declaration read's
# result. A row without it reports no generation, so the resolver's declaration
# cache stays off.
DECLARATION_GENERATION_COLUMN = "declaration_generation"

# The sentinel for "the loaded authority declares no reuse key": it never
# compares equal to a captured key, so the cache is never reused unproven.
_NO_REUSE_KEY = object()

# An ODBC connection exception (SQLSTATE class 08), such as 08S01 when the
# network dropped the connection. The driver raises it with the SQLSTATE first.
_CONNECTION_EXCEPTION = re.compile(r"08[0-9A-Z]{3}")


def connection_lost(error: BaseException) -> bool:
    """Whether a failure lost its connection: an ODBC connection exception is the
    failure or one of its causes."""

    seen: set[int] = set()
    current: BaseException | None = error
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        state = current.args[0] if current.args else None
        if isinstance(state, str) and _CONNECTION_EXCEPTION.fullmatch(state):
            return True
        current = current.__cause__ or current.__context__
    return False


class ResidentSessionFatal(RuntimeError):
    """A resident-session condition the process cannot continue past."""

    def __init__(self, code: str, message: str, exit_code: int = 4) -> None:
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code


def reuse_generation_row(data_access: DataAccess) -> Mapping[str, Any] | None:
    """Execute the declared reuse read and return its row, or ``None`` when undeclared.

    An absent read is not a reuse proof: the ground and definitions are re-read
    for that envelope. A read that exists but returns no ``reuse_key`` is a
    declaration defect and refuses the envelope rather than reusing.
    """

    try:
        result = data_access.read(REUSE_GENERATION_READ_ID, {}, {"rowLimit": 1})
    except RuntimeError as error:
        if str(error).startswith("DATA_ACCESS_READ_NOT_DECLARED:"):
            return None
        raise
    recordsets = result.get("recordsets") if isinstance(result, Mapping) else None
    rows = recordsets[0] if isinstance(recordsets, list) and recordsets and isinstance(recordsets[0], list) else None
    row = rows[0] if rows else None
    if not isinstance(row, Mapping) or row.get(_REUSE_KEY_MEMBER) is None:
        raise ResidentSessionFatal(
            "DATA_ACCESS_REUSE_GENERATION_MALFORMED:" + REUSE_GENERATION_READ_ID,
            f"The declared {REUSE_GENERATION_READ_ID} read returned no reuse_key.",
        )
    return row


def reuse_generation_key(data_access: DataAccess) -> object:
    """The declared reuse read's key, or ``_NO_REUSE_KEY`` when the read is undeclared."""

    row = reuse_generation_row(data_access)
    return _NO_REUSE_KEY if row is None else row[_REUSE_KEY_MEMBER]


def declaration_generation(row: Mapping[str, Any] | None, pinned: Mapping[str, object]) -> dict[str, Any] | None:
    """The generation the declaration cache keys on.

    The estate's declared declaration generation joined with this envelope's
    snapshot pin, so a changed pin refreshes exactly as a changed generation
    does. A reuse row without the declared column reports none.
    """

    if row is None or row.get(DECLARATION_GENERATION_COLUMN) is None:
        return None
    return {
        "declarationGeneration": row[DECLARATION_GENERATION_COLUMN],
        "snapshotId": pinned.get("snapshot_id"),
        "projectionDigest": pinned.get("projection_id"),
        "viewDefinitionDigest": pinned.get("view_definition_digest"),
    }


def _fatal_code(error: BaseException) -> str:
    code = getattr(error, "code", None)
    if isinstance(code, str) and code:
        return code
    head = str(error).split(":", 1)[0].strip().split(" ", 1)[0]
    return head if re.fullmatch(r"[A-Z][A-Z0-9_]+", head) else "DATABASE_CONNECTION_FAILED"


class ResidentReadSession:
    """One private connection, one pinned envelope transaction at a time."""

    def __init__(
        self,
        *,
        connect: Callable[[], Any],
        query_row_limit: int,
        request_timeout_ms: int,
        declaration_cache: DeclarationCache | None = None,
        declared_read: Callable[..., object] | None = None,
    ) -> None:
        self._connect = connect
        self._query_row_limit = query_row_limit
        self._request_timeout_ms = request_timeout_ms
        self._declared_read = declared_read
        self._declaration_cache = declaration_cache if declaration_cache is not None else PROCESS_DECLARATION_CACHE
        self._connection: Any = None
        self._authority: Mapping[str, Any] | None = None
        self._view_definition_digest: str | None = None
        self._reuse_key: object = _NO_REUSE_KEY

    def close(self) -> None:
        connection, self._connection = self._connection, None
        if connection is not None:
            try:
                connection.close()
            except Exception:  # noqa: BLE001 - teardown cannot change the disposition
                pass

    def _open(self) -> Any:
        if self._connection is None:
            try:
                self._connection = self._connect()
            except BaseException as error:
                raise ResidentSessionFatal(_fatal_code(error), str(error)) from error
        return self._connection

    def _begin(self, connection: Any, *, reused: bool, evidence: ReadSessionEvidence) -> Any:
        """Begin the envelope's transaction and return its cursor.

        A reused connection the driver reports lost as the transaction begins was
        lost while it idled. Nothing of the envelope has run on it, so it is
        closed and the envelope begins once more on a fresh connection.
        """

        try:
            return self._begin_transaction(connection)
        except Exception as error:
            if not (reused and connection_lost(error)):
                raise
        self.close()
        evidence.connections = 1
        return self._begin_transaction(self._open())

    def _begin_transaction(self, connection: Any) -> Any:
        connection.timeout = max(1, self._request_timeout_ms // 1000)
        cursor = connection.cursor()
        cursor.execute("BEGIN TRANSACTION")
        return cursor

    def _resolve_authority(
        self,
        cursor: Any,
        session: ReadQuerySession,
        read_query: Callable[..., Any],
        evidence: ReadSessionEvidence,
        lifetime: DeliveryLifetime,
    ) -> tuple[Mapping[str, Any], str, Mapping[str, Any] | None]:
        """The authority, model-definition digest and reuse row this envelope runs under.

        The declared reuse read runs under the same applock as the pin, within
        the lifetime of the envelope it keys (D18). When it equals the cached
        key and the cache exists, both cached values are reused; otherwise the
        ground authority and the declared definitions are re-read and the cache
        is refreshed.
        """

        if self._authority is not None and self._view_definition_digest is not None:
            row = reuse_generation_row(create_data_access(query=read_query, authority=self._authority,
                                                          lifetime=lifetime))
            key = _NO_REUSE_KEY if row is None else row[_REUSE_KEY_MEMBER]
            if key is not _NO_REUSE_KEY and key == self._reuse_key:
                return self._authority, self._view_definition_digest, row
        evidence.queries += 1
        authority = read_ground_authority(session)
        assert_data_access_authority(authority)
        policy = authority.get("sessionPolicy")
        if not isinstance(policy, Mapping):
            raise ResidentSessionFatal(
                "DATA_ACCESS_SESSION_POLICY_NOT_DECLARED",
                "The loaded data-access authority declares no session policy.",
            )
        row = reuse_generation_row(create_data_access(query=read_query, authority=authority, lifetime=lifetime))
        key = _NO_REUSE_KEY if row is None else row[_REUSE_KEY_MEMBER]
        definitions = model_definitions(cursor, _session_policy_statement(policy, "modelDefinitions"))
        view_definition_digest = digest_bytes(stable(definitions).encode("utf-8"))
        self._authority = authority
        self._view_definition_digest = view_definition_digest
        self._reuse_key = key
        return authority, view_definition_digest, row

    def run_envelope(
        self,
        envelope: Mapping[str, Any],
        *,
        execute: Callable[[ReadQuerySession, ReadSessionEvidence], dict[str, Any]],
    ) -> dict[str, Any]:
        """One envelope under the boot's own connection and one pinned transaction."""

        evidence = ReadSessionEvidence()
        started = time.perf_counter()
        opening = self._connection is None
        connection = self._open()
        evidence.connections = 1 if opening else 0
        cursor: Any = None
        cookie: object | None = None
        lost = False
        # The envelope's lifetime begins before its generation read, so that
        # read is made within it, and the delivery on this envelope ends it
        # after its last read; an envelope whose setup fails ends it here (D18).
        lifetime = DeliveryLifetime()
        try:
            with span("session-setup-pin-and-reader"):
                cursor = self._begin(connection, reused=not opening, evidence=evidence)
                pinned = pin_model(cursor)
                evidence.pins = 1
                pinned["view_definition_digest"] = None
                session = ReadQuerySession(
                    pinned=pinned, query_row_limit=self._query_row_limit, _cursor=cursor
                )
                read_query = counting_query(session, evidence)
                authority, view_definition_digest, reuse_row = self._resolve_authority(
                    cursor, session, read_query, evidence, lifetime
                )
                pinned["view_definition_digest"] = view_definition_digest
                session.authority = authority
                session.lifetime = lifetime
                generation = declaration_generation(reuse_row, pinned)
                policy = authority.get("sessionPolicy")
                if not isinstance(policy, Mapping):
                    raise ResidentSessionFatal(
                        "DATA_ACCESS_SESSION_POLICY_NOT_DECLARED",
                        "The loaded data-access authority declares no session policy.",
                    )
                cookie = execute_session_impersonation(
                    cursor, _session_policy_statement(policy, "impersonation")
                )
                if cookie is None:
                    raise ResidentSessionFatal(
                        "SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
                        "The declared impersonation returned no cookie; the resident session cannot return to the boot login.",
                    )
                evidence.reader_switches = 1
                evidence.setup_ms = (time.perf_counter() - started) * 1000.0
            request = envelope.get("request")
            requested = request.get("authorityRevision") if isinstance(request, Mapping) else None
            read_id = getattr(self._declared_read, "revision_read_id", None)
            if read_id is not None:
                access = create_data_access(query=read_query, authority=authority,
                                            declared_read=self._declared_read, lifetime=lifetime)
                selection = {} if requested is None else {"authorityRevision": requested}
                sets = access.read(read_id, selection, None)["recordsets"]
                revision = sets[0][0].get("authorityRevision") if len(sets) == 1 and len(sets[0]) == 1 else None
                if not isinstance(revision, str) or not revision.strip() or (requested is not None and requested != revision):
                    raise RuntimeError("DECLARED_READ_REVISION_UNAVAILABLE")
                session.authority_revision = revision
                if generation is not None:
                    generation["authorityRevision"] = revision
            elif requested is not None:
                raise RuntimeError("DECLARED_READ_REVISION_UNAVAILABLE")
            session.declarations = self._declaration_cache.begin(generation)
            return execute(session, evidence)
        except BaseException as error:
            lost = connection_lost(error)
            raise
        finally:
            # Releases run before the envelope's transaction is reverted and
            # rolled back; after a delivery that ran, this end does nothing.
            lifetime.end()
            with span("session-rollback-and-close"):
                try:
                    if cookie is not None:
                        try:
                            revert_session_impersonation(cursor, cookie)
                        except BaseException as error:
                            raise ResidentSessionFatal(
                                "SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
                                "The resident session could not revert the declared impersonation.",
                            ) from error
                finally:
                    # The envelope's connection: a fresh one if it began on one.
                    connection = self._connection
                    if connection is not None:
                        try:
                            connection.rollback()
                        except BaseException:  # noqa: BLE001 - teardown cannot change the disposition
                            lost = True
                        if lost:
                            self.close()
                    evidence.total_ms = (time.perf_counter() - started) * 1000.0
