"""Declared data-access authority for the kernel boot.

The kernel boot's irreducible ground is one fixed statement that fetches the
declared data-access authority itself. Declarations are rows; if this read were
declared, discovering that declaration would require already being able to read
the database -- circular. Every other read the boot needs is declared inside the
authority this single statement returns; no statement text, and no repository
path, is kept here.
"""

from __future__ import annotations

from .command_timeline import span

import base64
import hashlib
import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .declaration_cache import DeclarationEnvelope, uncached_declarations
from .declared_read_port import read_through_declared_read_port
from .delivery_lifetime import DELIVERY_LIFETIME_MEMBER, DeliveryLifetime

DATA_ACCESS_AUTHORITY_ID = "sda-kernel-boot-data-access.v1"
DATA_ACCESS_AUTHORITY_GROUND_READ = """SELECT co.byte_length,
       LOWER(CONVERT(varchar(64),co.content_digest,2)) AS content_digest,
       co.content_bytes
FROM analysis.v_selected_semantic_definition d
JOIN source.content_object co
  ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
WHERE d.estate_model_pk=@estate_model_pk
  AND d.object_kind='AUTHORITY'
  AND d.declared_id=N'sda-kernel-boot-data-access.v1'"""

QueryRunner = Callable[..., dict[str, object]]
SourceResolver = Callable[[Mapping[str, Any], object, Mapping[str, Any]], object]

_SOURCE_RESOLVERS: dict[str, SourceResolver] = {}


def ensure_object(value: object, code: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise RuntimeError(code)
    return value


def content_bytes(value: object) -> bytes:
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if isinstance(value, Mapping) and isinstance(value.get("base64"), str):
        return base64.b64decode(value["base64"])
    if isinstance(value, str):
        return base64.b64decode(value)
    raise RuntimeError("DATA_ACCESS_AUTHORITY_CONTENT_UNREADABLE")


def read_ground_authority(query: QueryRunner) -> dict[str, Any]:
    result = query(DATA_ACCESS_AUTHORITY_GROUND_READ, {"retainObjects": False, "rowLimit": 10})
    if not isinstance(result, Mapping):
        raise RuntimeError("DATA_ACCESS_AUTHORITY_NOT_DECLARED:" + DATA_ACCESS_AUTHORITY_ID)
    recordsets = result.get("recordsets")
    record = recordsets[0][0] if isinstance(recordsets, list) and recordsets and recordsets[0] else None
    if not isinstance(record, Mapping):
        raise RuntimeError("DATA_ACCESS_AUTHORITY_NOT_DECLARED:" + DATA_ACCESS_AUTHORITY_ID)
    raw = content_bytes(record.get("content_bytes"))
    digest = hashlib.sha256(raw).hexdigest()
    declared_digest = record.get("content_digest")
    if isinstance(declared_digest, str) and declared_digest and declared_digest.lower() != digest:
        raise RuntimeError("DATA_ACCESS_AUTHORITY_CONTENT_DIVERGED:" + DATA_ACCESS_AUTHORITY_ID)
    try:
        authority = json.loads(raw.decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise RuntimeError("DATA_ACCESS_AUTHORITY_MALFORMED:" + DATA_ACCESS_AUTHORITY_ID) from error
    if not isinstance(authority, Mapping) or not isinstance(authority.get("reads"), list):
        raise RuntimeError("DATA_ACCESS_AUTHORITY_MALFORMED:" + DATA_ACCESS_AUTHORITY_ID)
    return dict(authority)


def register_data_source_resolver(source_kind: str, resolver: SourceResolver) -> None:
    if not source_kind:
        raise RuntimeError("DATA_ACCESS_SOURCE_KIND_REQUIRED")
    _SOURCE_RESOLVERS[source_kind] = resolver


def _tsql_resolver(entry: Mapping[str, Any], input_value: object, context: Mapping[str, Any]) -> object:
    query = context.get("query")
    if not callable(query):
        raise RuntimeError("DATA_ACCESS_QUERY_RUNNER_REQUIRED:" + str(entry.get("readId")))
    return query(
        str(entry["statement"]),
        {"input": input_value, "rowLimit": context.get("rowLimit"), "retainObjects": context.get("retainObjects", False)},
    )


register_data_source_resolver("tsql", _tsql_resolver)


def map_declared_recordsets(entry: Mapping[str, Any], result: object) -> object:
    mapping = entry.get("resultMapping")
    declared = mapping.get("recordsets") if isinstance(mapping, Mapping) else None
    if not isinstance(declared, list) or not declared:
        return result
    if not isinstance(result, Mapping) or not isinstance(result.get("recordsets"), list):
        raise RuntimeError("DATA_ACCESS_RESULT_RECORDSETS_MISSING:" + str(entry.get("readId")))
    recordsets = result["recordsets"]
    for recordset in declared:
        index = recordset.get("index") if isinstance(recordset, Mapping) else None
        if not isinstance(index, int) or index >= len(recordsets):
            raise RuntimeError(f"DATA_ACCESS_RESULT_MAPPING_MISMATCH:{entry.get('readId')}:{index}")
    return result


@dataclass(frozen=True)
class DataAccess:
    authority: Mapping[str, Any]
    read: Callable[[str, object, Mapping[str, Any] | None], object]
    # The envelope's view of the resolver's declaration cache. Only the source
    # that reports the envelope's generation (the resident session) supplies
    # one that caches; every other data access reads every resolution.
    declarations: DeclarationEnvelope = field(default_factory=uncached_declarations)
    authority_revision: str | None = None
    # The identity of every capability authority assembled through this data
    # access, in read order (D10); a delivery reports the ones it read.
    assembled_authorities: list[Mapping[str, Any]] = field(default_factory=list)
    # The delivery's lifetime (D18): one per delivery, carried in the port
    # provider's context, and ended with the delivery.
    lifetime: DeliveryLifetime = field(default_factory=DeliveryLifetime)

    def end(self) -> None:
        """Ends the delivery this data access serves: its lifetime's releases run (D18)."""

        self.lifetime.end()


def create_data_access(
    *,
    query: QueryRunner,
    authority: Mapping[str, Any] | None = None,
    declarations: DeclarationEnvelope | None = None,
    declared_read: Callable[..., object] | None = None,
    authority_revision: str | None = None,
    lifetime: DeliveryLifetime | None = None,
) -> DataAccess:
    """``declared_read`` is the provider the host binds to the declared-read port;
    when present it serves every read and the built-in sources serve none (D1).
    ``lifetime`` is the delivery's when it began before this data access (a
    resident envelope's, whose generation read it covers); otherwise the data
    access begins one (D18)."""

    resolved = authority if authority is not None else read_ground_authority(query)
    reads: dict[str, Mapping[str, Any]] = {}
    for entry in resolved.get("reads") or []:
        read_id = entry.get("readId") if isinstance(entry, Mapping) else None
        if not isinstance(read_id, str) or not read_id:
            raise RuntimeError("DATA_ACCESS_READ_ID_REQUIRED")
        if read_id in reads:
            raise RuntimeError("DATA_ACCESS_READ_ID_DUPLICATED:" + read_id)
        reads[read_id] = entry

    def read_built_in(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        entry = reads.get(read_id)
        if entry is None:
            raise RuntimeError("DATA_ACCESS_READ_NOT_DECLARED:" + read_id)
        source_kind = entry.get("sourceKind")
        resolver = _SOURCE_RESOLVERS.get(str(source_kind))
        if resolver is None:
            raise RuntimeError(f"DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:{source_kind}:{read_id}")
        effective = dict(options or {})
        context: dict[str, Any] = {"query": query, "authority": resolved, **effective}
        return map_declared_recordsets(entry, resolver(entry, input_value, context))

    def built_in_read(request: Mapping[str, Any]) -> object:
        """The port's pass-through (D9): a declared-read-request.v1 answered by the
        built-in reads on this data access's own session."""

        read_id = request.get("readId") if isinstance(request, Mapping) else None
        if not isinstance(read_id, str) or not read_id:
            raise RuntimeError("DECLARED_READ_REQUEST_INVALID")
        return read_built_in(read_id, request.get("input"), request.get("options"))

    # This data access without the port: the built-in reads on the same session.
    # The port's provider runs on it, so the provider's own reads never reach
    # the port (D9, D13). Its declarations are this delivery's envelope under
    # the built-in scope. The port's provider and the data access it runs on
    # share the delivery's lifetime (D18).
    if declared_read is not None and authority_revision is not None:
        provider = declared_read

        def pinned(request: Mapping[str, Any], context: dict[str, Any]) -> object:
            return provider({**request, "authorityRevision": authority_revision}, context)

        declared_read = pinned
    port_context: dict[str, Any] = {}
    envelope = declarations if declarations is not None else uncached_declarations()
    delivery_lifetime = lifetime if lifetime is not None else DeliveryLifetime()

    def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        with span("declared-read:" + read_id):
            if declared_read is not None:
                if not port_context:
                    port_context.update(builtInRead=built_in_read,
                                        dataAccess=create_data_access(query=query, authority=resolved,
                                                                      declarations=envelope.scoped("built-in"),
                                                                      lifetime=delivery_lifetime),
                                        **{DELIVERY_LIFETIME_MEMBER: delivery_lifetime})
                answered = read_through_declared_read_port(declared_read, read_id, input_value, options, port_context)
                declared_entry = reads.get(read_id)
                return answered if declared_entry is None else map_declared_recordsets(declared_entry, answered)
            return read_built_in(read_id, input_value, options)

    return DataAccess(
        authority=resolved,
        read=read,
        declarations=envelope,
        authority_revision=authority_revision,
        lifetime=delivery_lifetime,
    )
