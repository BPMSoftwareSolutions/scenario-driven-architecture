"""SideFX kernel physical entry for the Python target.

Invoke a declared capability with no terminal required: the kernel owns the
carrier (arguments, input, streams, exit disposition) and interprets the
declared graph. The entry resolves the declared command vocabulary, the DB
ground, the declared data-access reads and the declared graph natively; it
never delegates executable semantics to another runtime.
"""

from __future__ import annotations

import json
import os
import re
import sys
import threading
from contextvars import copy_context
from .command_timeline import CommandTimeline, enabled, span, timed, module_startup_ms
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, TextIO

from .command_carrier import execute_database_command, read_command_operations
from .data_access import create_data_access
from .host_authority_bundle import (
    HostAuthorityBundle,
    HostAuthorityRecorder,
    host_authority_evidence,
    served_data_access,
)
from .database_connect_boundary import connection_string, create_database_connect_boundary
from .database_read_session import ReadQuerySession, ReadSessionEvidence, with_database_read_session
from .delivery_observation import DeliveryObservation
from .display_output import StreamClock, emit_display, observation_line
from .invocation_boot import counting_query
from .observation import create_observation_filter
from .observation_channel import ObservationChannel, ObservationSinks, descriptor_writer
from .released_credentials import PROCESS_CREDENTIALS
from .process_isolation import restrict_memory_process
from .resident_session import ResidentReadSession, ResidentSessionFatal
from .runtime_configuration import (
    SDA_KERNEL_ROOT,
    KernelBootConfiguration,
    read_kernel_boot_configuration,
    read_runtime_configuration,
)

_PROCESS_EVIDENCE: dict[str, Any] | None = None

OBSERVATION_ALTITUDES = ("scenario", "mechanic", "provider", "physical")
_INPUT_TYPES = ("json", "text", "number", "boolean")
_CAPABILITY_IDENTITY = re.compile(r"^[a-z][a-z0-9.-]*$")
_MEDIA_IDENTITY = re.compile(r"^[a-f0-9]{64}$")
# A declared provider identity (for example rapidapi/yahoo-finance166): the
# entity name is the provider's own declared id, never a carrier table.
_PROVIDER_IDENTITY = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]*$")
# The default delivery bound is the boot's request bound: the recorded
# acceptance's agent-lane invocation is a live governed model exchange and must
# not be bounded more tightly than the boot's own request timeout.
_DEFAULT_TIMEOUT_MS = 600_000
_MAXIMUM_STANDARD_INPUT_BYTES = 8 * 1024 * 1024
_ERROR_CODE_PREFIX = re.compile(r"^([A-Z][A-Z0-9_]+)(?=:|$)")
_ERROR_CODE = re.compile(r"\b([A-Z][A-Z0-9]*_[A-Z0-9_]+)\b")

_HELP_HEADER = """SideFX kernel entry
Invoke a declared capability with no terminal required: the kernel owns the
carrier (arguments, input, streams, exit disposition) and interprets the
declared graph.

"""

_HELP_OPTIONS = """Options:
  --config FILE      Kernel boot configuration file (default: the kernel's own boot config)
  --stdin-envelope   Read the closed sfx-command-delivery.v1 envelope from standard input
  --resident-envelopes  Serve many envelopes, one per line, on one long-lived process
  --input VALUE      Canonical JSON, @file.json, or - for standard input
  --input-type NAME  Type of a raw input scalar: json (default), text, number, boolean
  --display          Apply the capability's declared display projection
  --namespace NAME   Namespace the declared capability is selected in
  --as VIEW          Selectable view: meaning (default) or circuit
  --format NAME      Declared presentation: text (default) or markdown
  --query VALUE      Search query for find
  --scenario NAME    Select a declared scenario
  --observation-altitude NAME  Stream only the named semantic altitude (repeatable)
  --trace            Select every observation altitude; observe only
  --json             Canonical JSON on standard output
  --timeout MS       Delivery timeout in milliseconds (default 600000)
  --help, -h         Show this help

Exit 0 means delivery completed; inspect the returned domain disposition.
Exit 2: usage/input. Exit 3: not offered by the estate. Exit 4: delivery/integrity.
"""


def render_help(command_operations: Mapping[str, Any] | None) -> str:
    """Render the carrier surface from the declared operation vocabulary.

    Every operation line is a declared row; the entry contributes only the
    framing. A caller whose estate is unreachable renders the option surface
    alone rather than a second, hand-kept operation table.
    """

    lines = [_HELP_HEADER.rstrip("\n"), ""]
    operations = command_operations.get("operations") if isinstance(command_operations, Mapping) else None
    if isinstance(operations, Mapping) and operations:
        for key, spec in operations.items():
            if not isinstance(spec, Mapping):
                continue
            object_name = spec.get("object") if isinstance(spec.get("object"), str) else str(key)
            verb = spec.get("verb") if isinstance(spec.get("verb"), str) else str(key)
            line = f"  <entry> {object_name} {verb}"
            if spec.get("subject") is True:
                line += " <identity>"
            if spec.get("query") is True:
                line += " <query>"
            lines.append(line + " [options]")
    else:
        lines.append("  (the declared operation vocabulary is not reachable; options below)")
    lines.append("  <entry> --stdin-envelope [--config FILE] [--timeout MS]")
    lines.append("  <entry> --resident-envelopes [--config FILE] [--timeout MS]")
    lines.append("")
    return "\n".join(lines) + _HELP_OPTIONS


class KernelCarrierError(Exception):
    def __init__(self, code: str, message: str, exit_code: int = 4, details: object = None) -> None:
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code
        self.details = details


@dataclass
class ParsedCarrier:
    values: dict[str, Any] = field(default_factory=dict)
    help: bool = False
    envelope: bool = False
    resident: bool = False
    verb: str | None = None
    request: dict[str, Any] | None = None
    positionals: list[str] = field(default_factory=list)


_VALUE_OPTIONS = {
    "--config": "config",
    "--input": "input",
    "--input-type": "input-type",
    "--namespace": "namespace",
    "--as": "as",
    "--format": "format",
    "--query": "query",
    "--scenario": "scenario",
    "--workspace": "workspace",
    "--targets": "targets",
    "--codegen-pattern": "codegen-pattern",
    "--observation-altitude": "observation-altitude",
    "--timeout": "timeout",
}
_REPEATABLE = ("--codegen-pattern", "--observation-altitude")
_FLAG_OPTIONS = {
    "--stdin-envelope": "stdin-envelope",
    "--resident-envelopes": "resident-envelopes",
    "--display": "display",
    "--full-mechanics": "full-mechanics",
    "--trace": "trace",
    "--json": "json",
    "--help": "help",
    "-h": "help",
}


def _parse_argv(argv: Sequence[str]) -> dict[str, Any]:
    values: dict[str, Any] = {}
    positionals: list[str] = []
    index = 0
    while index < len(argv):
        token = argv[index]
        if token == "--":
            positionals.extend(argv[index + 1:])
            break
        if token in _FLAG_OPTIONS:
            values[_FLAG_OPTIONS[token]] = True
            index += 1
            continue
        option, _, inline = token.partition("=")
        if option in _VALUE_OPTIONS:
            if inline:
                value = inline
            else:
                if index + 1 >= len(argv):
                    raise KernelCarrierError("USAGE_ERROR", f"Option {option} requires a value.", 2)
                value = argv[index + 1]
                index += 1
            key = _VALUE_OPTIONS[option]
            if option in _REPEATABLE:
                values.setdefault(key, []).append(value)
            else:
                values[key] = value
            index += 1
            continue
        if token.startswith("-") and token != "-":
            raise KernelCarrierError("USAGE_ERROR", f"Unknown option {token}.", 2)
        positionals.append(token)
        index += 1
    return {"values": values, "positionals": positionals}


def preflight_carrier(argv: Sequence[str]) -> ParsedCarrier:
    """Resolve the option surface before the declared vocabulary is consulted."""

    try:
        parsed = _parse_argv(argv)
    except KernelCarrierError:
        raise
    except Exception as error:  # noqa: BLE001 - the carrier owns the usage refusal
        raise KernelCarrierError("USAGE_ERROR", str(error), 2) from error
    values = parsed["values"]
    positionals = parsed["positionals"]
    if values.get("help") is True:
        return ParsedCarrier(values=values, help=True)
    if values.get("stdin-envelope") is True and values.get("resident-envelopes") is True:
        raise KernelCarrierError("USAGE_ERROR", "--stdin-envelope and --resident-envelopes are mutually exclusive.", 2)
    if values.get("stdin-envelope") is True:
        if positionals:
            raise KernelCarrierError("USAGE_ERROR", "--stdin-envelope carries the command; no positional operands are accepted.", 2)
        if values.get("timeout") is not None:
            _validate_timeout(str(values["timeout"]))
        return ParsedCarrier(values=values, envelope=True)
    if values.get("resident-envelopes") is True:
        if positionals:
            raise KernelCarrierError("USAGE_ERROR", "--resident-envelopes carries the commands; no positional operands are accepted.", 2)
        if values.get("timeout") is not None:
            _validate_timeout(str(values["timeout"]))
        return ParsedCarrier(values=values, resident=True)
    if not positionals:
        return ParsedCarrier(values=values, help=True)
    return ParsedCarrier(values=values, positionals=positionals)


def parse_carrier(argv: Sequence[str], command_operations: Mapping[str, Any]) -> ParsedCarrier:
    if not isinstance(command_operations.get("operations"), Mapping):
        raise KernelCarrierError("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED", "The declared operation vocabulary is absent.", 2)
    parsed = _parse_argv(argv)
    values = parsed["values"]
    positionals = parsed["positionals"]
    if values.get("help") is True:
        return ParsedCarrier(values=values, help=True)
    if values.get("stdin-envelope") is True and values.get("resident-envelopes") is True:
        raise KernelCarrierError("USAGE_ERROR", "--stdin-envelope and --resident-envelopes are mutually exclusive.", 2)
    if values.get("stdin-envelope") is True:
        if positionals:
            raise KernelCarrierError("USAGE_ERROR", "--stdin-envelope carries the command; no positional operands are accepted.", 2)
        if values.get("timeout") is not None:
            _validate_timeout(str(values["timeout"]))
        return ParsedCarrier(values=values, envelope=True)
    if values.get("resident-envelopes") is True:
        if positionals:
            raise KernelCarrierError("USAGE_ERROR", "--resident-envelopes carries the commands; no positional operands are accepted.", 2)
        if values.get("timeout") is not None:
            _validate_timeout(str(values["timeout"]))
        return ParsedCarrier(values=values, resident=True)
    if not positionals:
        return ParsedCarrier(values=values, help=True)
    if values.get("timeout") is not None:
        _validate_timeout(str(values["timeout"]))
    input_type = values.get("input-type")
    if input_type is not None and input_type not in _INPUT_TYPES:
        raise KernelCarrierError("USAGE_ERROR", "--input-type must be json, text, number or boolean.", 2)
    object_name, verb, *operands = positionals
    operations = command_operations.get("operations")
    if not isinstance(operations, Mapping) or verb is None:
        raise KernelCarrierError("COMMAND_REJECTED", f"Unknown operation {object_name} {verb}. Run --help.", 2)
    # The entity and operation are resolved against the declared vocabulary: an
    # operation row names its object and its verb (the key when no verb member is
    # declared), so a new entity is a row, not a grammar branch. An operation
    # absent from the declared vocabulary (the projection lifecycle among them)
    # is refused by that absence, never by a rule here.
    operation = next(
        (
            key
            for key, candidate in operations.items()
            if isinstance(candidate, Mapping)
            and candidate.get("object") == object_name
            and (candidate.get("verb") or key) == verb
        ),
        None,
    )
    spec = operations[operation] if operation is not None else None
    if not isinstance(spec, Mapping) or operation is None:
        raise KernelCarrierError("COMMAND_REJECTED", f"Unknown operation {object_name} {verb}. Run --help.", 2)
    request: dict[str, Any] = {"object": object_name, "verb": spec.get("verb") or operation}
    if spec.get("subject"):
        identity = (
            _PROVIDER_IDENTITY
            if spec.get("object") == "provider"
            else _CAPABILITY_IDENTITY
            if spec.get("object") == "capability"
            else _MEDIA_IDENTITY
        )
        if len(operands) != 1 or not identity.match(operands[0]):
            raise KernelCarrierError("USAGE_ERROR", f"Supply one {spec.get('object')} identity for {object_name} {verb}.", 2)
        request["subject"] = operands[0]
    elif spec.get("query"):
        if not operands:
            raise KernelCarrierError("USAGE_ERROR", f"Supply a query for {object_name} {verb}.", 2)
        request["query"] = " ".join(operands)
    elif operands:
        raise KernelCarrierError("USAGE_ERROR", f"{object_name} {verb} takes no identity.", 2)
    for field_name, value in (
        ("namespace", values.get("namespace")),
        ("as", values.get("as")),
        ("format", values.get("format")),
        ("query", values.get("query") if spec.get("query") else None),
        ("scenario", values.get("scenario")),
        ("inputType", values.get("input-type")),
    ):
        if value is not None:
            request[field_name] = value
    if any(values.get(key) is not None for key in ("workspace", "targets", "full-mechanics", "codegen-pattern")):
        raise KernelCarrierError("OPTION_NOT_APPLICABLE", "Projection options apply only to capability project.", 2)
    if values.get("display") is not None:
        request["display"] = values["display"]
    is_observation = spec.get("observationAltitudes") is True
    if values.get("trace") is True and not is_observation:
        raise KernelCarrierError("OPTION_NOT_APPLICABLE", "--trace applies only to observation operations.", 2)
    if values.get("observation-altitude") is not None and not is_observation:
        raise KernelCarrierError("OPTION_NOT_APPLICABLE", "--observation-altitude applies only to observation operations.", 2)
    altitudes = values.get("observation-altitude")
    if altitudes is not None and not all(altitude in OBSERVATION_ALTITUDES for altitude in altitudes):
        raise KernelCarrierError(
            "OPTION_NOT_APPLICABLE",
            "--observation-altitude names a semantic altitude: scenario, mechanic, provider, physical.",
            2,
        )
    if is_observation:
        if altitudes is None:
            request["observationAltitudes"] = list(OBSERVATION_ALTITUDES) if values.get("trace") is True else ["scenario"]
        else:
            request["observationAltitudes"] = altitudes
    return ParsedCarrier(values=values, verb=operation, request=request)


def _validate_timeout(value: str) -> None:
    if not re.fullmatch(r"\d+", value) or int(value) <= 0 or int(value) > 2_147_483_647:
        raise KernelCarrierError("INVALID_TIMEOUT", "--timeout must be a positive integer below 2147483648.", 2)


def _read_standard_input(stdin: TextIO) -> str:
    chunks: list[str] = []
    size = 0
    while True:
        chunk = stdin.read(65536)
        if not chunk:
            break
        size += len(chunk.encode("utf-8"))
        if size > _MAXIMUM_STANDARD_INPUT_BYTES:
            raise KernelCarrierError("INPUT_TOO_LARGE", "Standard input exceeds 8 MiB.", 2)
        chunks.append(chunk)
    return "".join(chunks)


def _read_input(value: str, stdin: TextIO) -> tuple[str, bool]:
    if value.startswith("@"):
        return Path(value[1:]).read_text(encoding="utf-8"), True
    if value == "-":
        return _read_standard_input(stdin), True
    return value, False


def _parse_json_input(text: str) -> object:
    try:
        return json.loads(text.lstrip("\ufeff"))
    except ValueError as error:
        raise KernelCarrierError("INPUT_JSON_REJECTED", f"Input must be valid JSON: {error}", 2) from error


def _canonical_input(values: Mapping[str, Any], stdin: TextIO) -> object:
    if values.get("input") is None:
        return None
    text, carried = _read_input(str(values["input"]), stdin)
    input_type = values.get("input-type")
    if input_type is not None and input_type != "json":
        return text
    if input_type == "json" or carried:
        return _parse_json_input(text)
    return text


def _read_envelope(stdin: TextIO) -> dict[str, Any]:
    text = _read_standard_input(stdin)
    try:
        envelope = json.loads(text.lstrip("\ufeff"))
    except ValueError as error:
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", f"Envelope must be valid JSON: {error}", 2) from error
    if (
        not isinstance(envelope, dict)
        or envelope.get("deliveryType") != "sfx-command-delivery.v1"
    ):
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", "Expected a closed sfx-command-delivery.v1 envelope.", 2)
    return envelope


def _with_timeout(timeout_ms: int, work: Callable[[], Any]) -> Any:
    outcome: dict[str, Any] = {}
    finished = threading.Event()

    def target() -> None:
        try:
            outcome["value"] = work()
        except BaseException as error:  # noqa: BLE001 - the caller re-raises the original
            outcome["error"] = error
        finally:
            finished.set()

    context = copy_context()
    thread = threading.Thread(target=lambda: context.run(target), daemon=True)
    thread.start()
    if not finished.wait(timeout_ms / 1000.0):
        raise KernelCarrierError(
            "DELIVERY_TIMEOUT",
            f"Delivery exceeded {timeout_ms}ms; external effects may be incomplete.",
            4,
        )
    if "error" in outcome:
        raise outcome["error"]
    return outcome.get("value")


def _connect_boundary(boot_configuration: KernelBootConfiguration) -> Any:
    return create_database_connect_boundary(
        connection_string_value=connection_string(boot_configuration),
        connection_name=boot_configuration.connection_credential_reference,
        request_timeout_ms=boot_configuration.request_timeout_ms,
    )


@timed("command-vocabulary")
def load_command_operations_for_entry(boot_configuration: KernelBootConfiguration) -> dict[str, Any]:
    """Resolve the declared operation vocabulary on one pinned read session.

    The physical entry's grammar is the database's declared operation
    vocabulary; a direct argv invocation resolves that authority -- the same
    retained row the delivery validates envelopes against -- before the grammar
    decides anything.
    """

    with with_database_read_session(
        connect=_connect_boundary(boot_configuration),
        query_row_limit=boot_configuration.query_row_limit,
        request_timeout_ms=boot_configuration.request_timeout_ms,
    ) as (session, session_evidence):
        data_access = create_data_access(
            query=counting_query(session, session_evidence), authority=session.authority
        )
        return read_command_operations(data_access)


def _read_observation_telemetry(
    *,
    boot_configuration: KernelBootConfiguration,
    data_access: Any,
    session_evidence: ReadSessionEvidence,
    read_query: Any,
    command_operations: Mapping[str, Any] | None,
) -> Callable[[Mapping[str, Any]], Any]:
    """Only declared telemetry leaves the observation channel.

    The allowlist is declared authority (read-observation-telemetry-authority),
    read once per sampled delivery through the same declared-invocation path;
    the seam applies it. A delivery that is not sampled has no sink and
    resolves nothing.
    """

    telemetry = execute_database_command(
        {
            "deliveryType": "sfx-command-delivery.v1",
            "operation": "invoke",
            "request": {
                "object": "capability",
                "verb": "invoke",
                "subject": "read-observation-telemetry-authority",
                "input": {"contractId": "observation-telemetry-request.v1"},
            },
        },
        sda_root=boot_configuration.sda_root,
        data_access=data_access,
        session_evidence=session_evidence,
        read_query=read_query,
        command_operations=command_operations,
    )
    telemetry_result = (telemetry.get("outcome") or {}).get("result")
    authority_document = (
        telemetry_result.get("outcome")
        if isinstance(telemetry_result, Mapping) and telemetry_result.get("outcome") is not None
        else telemetry_result
    )
    return create_observation_filter(authority_document)


def _execute_kernel_command_in_session(
    envelope: Mapping[str, Any],
    *,
    boot_configuration: KernelBootConfiguration,
    session: ReadQuerySession,
    session_evidence: ReadSessionEvidence,
    command_operations: Mapping[str, Any] | None = None,
    on_observation: Callable[[Mapping[str, Any]], None] | None = None,
    prepare_envelope: Callable[[Mapping[str, Any]], Mapping[str, Any]] | None = None,
    output_context: Mapping[str, Any] | None = None,
    setup_time: float = 0.0,
    started: float | None = None,
    declared_telemetry: bool | None = None,
    host_authority: HostAuthorityBundle | None = None,
    host_recorder: HostAuthorityRecorder | None = None,
) -> dict[str, Any]:
    """One command envelope on an already-pinned read session.

    The one-shot carrier and the resident carrier both drive this exact path;
    only who owns the session differs. A delivery the host bundle serves
    resolves every declaration from the bundle (ADR-0020); one being recorded
    keeps every declared read it makes.
    """

    read_query = counting_query(session, session_evidence)
    if host_authority is not None and host_authority.serves_envelope(envelope):
        data_access = served_data_access(host_authority)
    else:
        data_access = create_data_access(
            query=read_query, authority=session.authority, declarations=session.declarations
        )
        if host_recorder is not None and host_recorder.records_envelope(envelope):
            data_access = host_recorder.recording(data_access)
    if prepare_envelope is not None:
        # Resolve grammar and delivery under this same authority/model pin.
        with span("command-vocabulary"):
            command_operations = read_command_operations(data_access)
            envelope = prepare_envelope(command_operations)
    # A released credential never reaches the observation channel: every record
    # is redacted before anything else reads it, the declared telemetry filter
    # included, so no payload digest covers a credential (C3).
    observation_sink = (
        (lambda value: on_observation(PROCESS_CREDENTIALS.redact(value))) if on_observation is not None else None
    )
    telemetry_declared = (
        declared_telemetry if declared_telemetry is not None else os.environ.get("SIDEFX_OBSERVE") == "1"
    )
    if on_observation is not None and telemetry_declared:
        filter_observation = _read_observation_telemetry(
            boot_configuration=boot_configuration,
            data_access=data_access,
            session_evidence=session_evidence,
            read_query=read_query,
            command_operations=command_operations,
        )
        observation_sink = lambda value: on_observation(filter_observation(PROCESS_CREDENTIALS.redact(value)))
    result = execute_database_command(
        envelope,
        sda_root=boot_configuration.sda_root,
        data_access=data_access,
        session_evidence=session_evidence,
        read_query=read_query,
        command_operations=command_operations,
        on_observation=observation_sink,
        output_context=output_context,
    )
    outcome = result.get("outcome")
    if isinstance(outcome, dict):
        evidence = outcome.get("evidence")
        if isinstance(evidence, dict):
            evidence["readSession"] = session_evidence.as_dict()
            evidence["declarations"] = data_access.declarations.as_dict()
            # A delivery the host bundle served names the bundle and every
            # document it used (H8).
            hosted = host_authority_evidence(data_access)
            if hosted is not None:
                evidence["hostAuthority"] = hosted
            timings = evidence.get("timings")
            if not isinstance(timings, dict):
                timings = {"unit": "milliseconds", "queries": {}}
                evidence["timings"] = timings
            timings["processSetup"] = setup_time
            timings["processTotal"] = (
                (time.perf_counter() - (started if started is not None else time.perf_counter())) * 1000.0
            )
            evidence["process"] = dict(_PROCESS_EVIDENCE) if _PROCESS_EVIDENCE is not None else {"childCalls": []}
    # A recorded delivery carries the bundle recorded so far in its evidence;
    # the host persists it and pins its manifest digest (H9).
    if host_recorder is not None and host_recorder.records_envelope(envelope):
        host_recorder.attach_to(result)
    return result


@timed("command-delivery")
def execute_kernel_command(
    envelope: Mapping[str, Any],
    *,
    boot_configuration: KernelBootConfiguration,
    command_operations: Mapping[str, Any] | None = None,
    on_observation: Callable[[Mapping[str, Any]], None] | None = None,
    prepare_envelope: Callable[[Mapping[str, Any]], Mapping[str, Any]] | None = None,
    output_context: Mapping[str, Any] | None = None,
    declared_telemetry: bool | None = None,
    host_authority: HostAuthorityBundle | None = None,
    host_recorder: HostAuthorityRecorder | None = None,
) -> dict[str, Any]:
    """One command envelope on the kernel ground: one pinned read session.

    A one-shot delivery the host bundle serves resolves its declarations from
    the bundle; its session opens eagerly.
    """

    started = time.perf_counter()
    connect = _connect_boundary(boot_configuration)
    setup_time = (time.perf_counter() - started) * 1000.0
    with with_database_read_session(
        connect=connect,
        query_row_limit=boot_configuration.query_row_limit,
        request_timeout_ms=boot_configuration.request_timeout_ms,
    ) as (session, session_evidence):
        return _execute_kernel_command_in_session(
            envelope,
            boot_configuration=boot_configuration,
            session=session,
            session_evidence=session_evidence,
            command_operations=command_operations,
            on_observation=on_observation,
            prepare_envelope=prepare_envelope,
            output_context=output_context,
            setup_time=setup_time,
            started=started,
            declared_telemetry=declared_telemetry,
            host_authority=host_authority,
            host_recorder=host_recorder,
        )


# The positionals `provider add` after any delivery options. Options that take
# a value are known here only to keep their values out of the scan; the command
# itself parses them again.
_VALUE_OPTIONS_WITHOUT_POSITIONALS = ("--config", "--input", "--estate", "--sda-root", "--workspace", "--timeout")


def _find_provider_add(argv: Sequence[str]) -> int:
    index = 0
    while index < len(argv):
        token = argv[index]
        if token.startswith("--"):
            if token in _VALUE_OPTIONS_WITHOUT_POSITIONALS and index + 1 < len(argv):
                index += 2
                continue
            index += 1
            continue
        if token == "provider" and index + 1 < len(argv) and argv[index + 1] == "add":
            return index
        index += 1
    return -1


def _error_code(error: BaseException) -> str:
    code = getattr(error, "code", None)
    if isinstance(code, str) and code:
        return code
    message = str(error)
    prefix = _ERROR_CODE_PREFIX.match(message)
    if prefix:
        return prefix.group(1)
    match = _ERROR_CODE.search(message) or re.search(r"\b[A-Z][A-Z0-9_]{2,}\b", message)
    return match.group(0) if match else "SIDEFX_FAILURE"


def _error_record(error: BaseException) -> dict[str, Any]:
    record: dict[str, Any] = {"code": _error_code(error), "message": str(error)}
    details = getattr(error, "details", None)
    if details is not None:
        record["details"] = details
    return record


def _write_delivery_failure(stream: TextIO, error: BaseException) -> None:
    """The envelope delivery's one failure line, reused per resident envelope."""

    record = {
        "disposition": "failed",
        "errorCode": _error_code(error),
        "error": _error_record(error),
    }
    stream.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n")
    stream.flush()


class _ResidentLineReader:
    """One bounded UTF-8 envelope line at a time.

    A line over the bound is refused with ``INPUT_TOO_LARGE`` before the JSON is
    touched; blank and whitespace-only lines are skipped; the first line's BOM
    is stripped; a trailing carriage return is stripped.
    """

    def __init__(self, stream: TextIO, maximum_bytes: int) -> None:
        self._stream = stream
        self._maximum = maximum_bytes
        self._first = True

    def __iter__(self) -> "_ResidentLineReader":
        return self

    def __next__(self) -> str:
        while True:
            line = self._stream.readline(self._maximum + 1)
            if line == "":
                raise StopIteration
            if self._first:
                self._first = False
                if line.startswith("\ufeff"):
                    line = line[1:]
            size = len(line.encode("utf-8"))
            while size <= self._maximum and not line.endswith(("\n", "\r")):
                more = self._stream.readline(self._maximum + 1)
                if more == "":
                    break
                line += more
                size = len(line.encode("utf-8"))
            if size > self._maximum:
                raise KernelCarrierError("INPUT_TOO_LARGE", "Envelope line exceeds 8 MiB.", 2)
            stripped = line.rstrip("\r\n")
            if stripped.strip():
                return stripped


def _text_writer(stream: TextIO) -> Callable[[str], None]:
    """The observation channel's writer on a text stream (a terminal or a host's own stream)."""

    def write(line: str) -> None:
        stream.write(line)
        stream.flush()

    return write


def _resident_envelope(line: str) -> dict[str, Any]:
    try:
        envelope = json.loads(line)
    except ValueError as error:
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", f"Envelope must be valid JSON: {error}", 2) from error
    if not isinstance(envelope, dict) or envelope.get("deliveryType") != "sfx-command-delivery.v1":
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", "Expected a closed sfx-command-delivery.v1 envelope.", 2)
    return envelope


def _resident_session(*, boot_configuration: KernelBootConfiguration) -> ResidentReadSession:
    return ResidentReadSession(
        connect=_connect_boundary(boot_configuration),
        query_row_limit=boot_configuration.query_row_limit,
        request_timeout_ms=boot_configuration.request_timeout_ms,
    )


def run_resident_envelopes(
    *,
    boot_configuration: KernelBootConfiguration,
    timeout_ms: int,
    stdin: TextIO,
    stdout: TextIO,
    on_observation: Callable[[Mapping[str, Any]], None] | None = None,
    output_context: Mapping[str, Any] | None = None,
    session: ResidentReadSession | None = None,
    process_observation: bool = False,
    observation_channel: ObservationSinks | None = None,
    host_authority: HostAuthorityBundle | None = None,
    host_recorder: HostAuthorityRecorder | None = None,
    stderr: TextIO | None = None,
) -> int:
    """Serve envelopes from one long-lived process, one line in and out.

    The process connects once and owns one private connection. EOF exits 0; a
    protocol rejection or an oversized line writes the failure line and exits
    2; a per-envelope timeout writes the failure line, abandons the
    still-working connection and exits 4. An envelope whose execution fails
    writes the one-shot failure line and the resident process keeps serving the
    stream; a session condition that cannot be reverted is fatal.

    Each envelope's observation is decided once, at admission, before its
    session begins (S1, S2): ``on_observation`` is the process default's sink
    and ``observation_channel`` the channel an explicitly sampled envelope
    writes to. The stream closes before every result or failure line the loop
    continues past; an exit leaves it open (S7).
    """

    active_session = session if session is not None else _resident_session(boot_configuration=boot_configuration)
    abandoned = False
    try:
        for line in _ResidentLineReader(stdin, _MAXIMUM_STANDARD_INPUT_BYTES):
            try:
                envelope = _resident_envelope(line)
            except KernelCarrierError as error:
                _write_delivery_failure(stdout, error)
                return error.exit_code
            envelope_started = time.perf_counter()
            delivery = DeliveryObservation.admit(
                envelope,
                process_observation=process_observation,
                process_sink=on_observation,
                channel=observation_channel,
            )
            delivery.open()

            def deliver(
                session_state: ReadQuerySession,
                session_evidence: ReadSessionEvidence,
                envelope: Mapping[str, Any] = envelope,
                envelope_started: float = envelope_started,
                delivery: DeliveryObservation = delivery,
            ) -> dict[str, Any]:
                return _execute_kernel_command_in_session(
                    envelope,
                    boot_configuration=boot_configuration,
                    session=session_state,
                    session_evidence=session_evidence,
                    on_observation=delivery.observe,
                    output_context=output_context,
                    setup_time=session_evidence.setup_ms,
                    started=envelope_started,
                    declared_telemetry=delivery.sampled,
                    host_authority=host_authority,
                    host_recorder=host_recorder,
                )

            # A delivery the host bundle serves resolves every declaration from
            # it and begins the estate envelope only at its first data query (H5).
            run = (
                active_session.run_deferred
                if host_authority is not None and host_authority.serves_envelope(envelope)
                else active_session.run_envelope
            )
            try:
                result = _with_timeout(
                    timeout_ms,
                    lambda: run(envelope, execute=deliver),
                )
            except KernelCarrierError as error:
                _write_delivery_failure(stdout, error)
                if error.code == "DELIVERY_TIMEOUT":
                    # The worker thread still owns the connection; only process
                    # exit can tear it down, so it is not closed here.
                    abandoned = True
                return error.exit_code
            except ResidentSessionFatal as error:
                _write_delivery_failure(stdout, error)
                return error.exit_code
            except BaseException as error:  # noqa: BLE001 - the envelope's own failure is one line
                delivery.close()
                _write_delivery_failure(stdout, error)
                continue
            delivery.close()
            stdout.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
            stdout.flush()
        return 0
    finally:
        if not abandoned:
            active_session.close()


def run_kernel_entry(
    argv: Sequence[str],
    *,
    stdout: TextIO | None = None,
    stderr: TextIO | None = None,
    stdin: TextIO | None = None,
) -> int:
    out = stdout if stdout is not None else sys.stdout
    err = stderr if stderr is not None else sys.stderr
    source = stdin if stdin is not None else sys.stdin
    json_output = "--json" in argv
    command_operations: dict[str, Any] | None = None
    timeline = command_span = None
    delivery: DeliveryObservation | None = None
    observation_channel: ObservationChannel | None = None
    try:
        # The bootstrap installer commands are resolver (0), not declared
        # operations: they are dispatched before the capability carrier,
        # exactly as the C# entry dispatches them.
        if argv and argv[0] in ("install", "verify", "switch", "provision", "accept"):
            from ..install.kernel_install import main as run_install_cli

            return run_install_cli(list(argv))
        # `provider add` is resolver (0), not a declared operation: it drives the
        # declared provider change and the declared lifecycle and is dispatched
        # before the capability carrier, exactly as the C# entry dispatches it.
        provider_add = _find_provider_add(argv)
        if provider_add >= 0:
            from ..install.provider_add import run_cli as run_provider_add_cli

            rest = [token for index, token in enumerate(argv) if index not in (provider_add, provider_add + 1)]
            return run_provider_add_cli(rest, stdout=out, stderr=err, stdin=source)
        preflight = preflight_carrier(argv)
        if enabled(preflight.positionals, preflight.values.get("trace") is True,
                   os.environ.get("SIDEFX_OBSERVE") == "1", preflight.help):
            timeline = CommandTimeline(err, json_output, module_startup_ms(), trace=preflight.values.get("trace") is True,
                                       environment=os.environ.get("SIDEFX_OBSERVE") == "1", setting=os.environ.get("SFX_TIMING"),
                                       capture=os.environ.get("SFX_TIMING_CAPTURE") == "1")
            command_span = timeline.open("kernel-command")
            command_span.start = 0
            command_span.__enter__()
            timeline.record_startup("module-startup")
        boot = read_kernel_boot_configuration()
        if preflight.help:
            help_configuration = boot
            help_config = preflight.values.get("config")
            if help_config is not None:
                help_configuration = read_runtime_configuration(Path(str(help_config)))
            try:
                help_operations = load_command_operations_for_entry(help_configuration)
            except BaseException:  # noqa: BLE001 - an unreachable estate renders options alone
                help_operations = None
            out.write(render_help(help_operations))
            return 0
        values = preflight.values
        boot_configuration = boot
        if values.get("config") is not None:
            boot_configuration = read_runtime_configuration(Path(str(values["config"])))
        # A host's own authority is admitted before anything is served; a
        # bundle that does not admit refuses the process (H1).
        host_authority: HostAuthorityBundle | None = None
        host_recorder: HostAuthorityRecorder | None = None
        declared_host = boot_configuration.host_authority
        if declared_host is not None and declared_host.serves is not None:
            host_recorder = HostAuthorityRecorder(str(declared_host.bundle_id), declared_host.serves)
        elif declared_host is not None:
            host_authority = HostAuthorityBundle.admit(str(declared_host.manifest_path), str(declared_host.manifest_digest))
        # The observation channel is the SFX_OBSERVATION stream. An envelope
        # delivery decides per envelope whether it writes there
        # (delivery-observation.v1); the process default decides for an
        # envelope that does not say and for a direct command. The channel is
        # one bounded queue drained by its own writer, so recording never waits
        # on the reader (S11).
        process_observation = os.environ.get("SIDEFX_OBSERVE") == "1"
        if process_observation or preflight.envelope or preflight.resident:
            observation_channel = ObservationChannel(
                descriptor_writer(2) if err is sys.stderr and not err.isatty() else _text_writer(err),
                boot_configuration.observation,
            )

        def machine_line(value: Mapping[str, Any]) -> str:
            return "SFX_OBSERVATION " + json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n"

        # The channel is the last guard: a record that carries a released
        # credential is redacted, and one that cannot be redacted is refused,
        # never written (C3, C6).
        def guarded(value: Mapping[str, Any]) -> Mapping[str, Any] | None:
            try:
                return PROCESS_CREDENTIALS.redact(value)
            except Exception:  # noqa: BLE001 - an unredactable record is refused
                return None

        def record_machine_line(value: Mapping[str, Any]) -> bool:
            observed = guarded(value)
            return observed is not None and observation_channel.record(machine_line(observed))

        channel = ObservationSinks(
            record=record_machine_line,
            frame=lambda value: observation_channel.frame(machine_line(value)),
        )
        observe: Callable[[Mapping[str, Any]], bool] | None = None
        if process_observation:
            if json_output:
                observe = channel.record
            else:
                # The declared display entry owns the streamed bytes; the
                # terminal renders the glyph, time and framing. --json keeps the
                # machine stream exactly as the estate reports it.
                clock = StreamClock()

                def observe_human(value: Mapping[str, Any]) -> bool:
                    observed = guarded(value)
                    if observed is None:
                        return False
                    return observation_channel.record(observation_line(observed, clock.gap(observed)) + "\n")

                observe = observe_human
        timeout_ms = _DEFAULT_TIMEOUT_MS if values.get("timeout") is None else int(values["timeout"])
        if preflight.resident:
            return run_resident_envelopes(
                boot_configuration=boot_configuration,
                timeout_ms=timeout_ms,
                stdin=source,
                stdout=out,
                on_observation=observe,
                process_observation=process_observation,
                observation_channel=channel,
                host_authority=host_authority,
                host_recorder=host_recorder,
                stderr=err,
                output_context={
                    "json": json_output,
                    "envelope": True,
                    "trace": values.get("trace") is True,
                    "profile": os.environ.get("SFX_OUTPUT_PROFILE"),
                    "setting": os.environ.get("SFX_TIMING"),
                    "environment": os.environ.get("SIDEFX_OBSERVE") == "1",
                },
            )
        parsed = preflight

        def prepare_envelope(operations):
            nonlocal parsed, command_operations
            command_operations = operations
            parsed = parse_carrier(argv, command_operations)
            if parsed.request is None:
                raise KernelCarrierError("USAGE_ERROR", "A command operand is required.", 2)
            request = dict(parsed.request)
            declared_spec = (
                command_operations["operations"].get(parsed.verb)
                if isinstance(command_operations.get("operations"), Mapping)
                else None
            )
            if isinstance(declared_spec, Mapping) and declared_spec.get("observationAltitudes") is True and request.get("display") is None:
                request["display"] = True
            # A human invocation asks for the capability's declared display
            # document, because the declared document is the human reading.
            # --json carries the canonical result and asks only what was
            # requested.
            elif (
                not json_output
                and request.get("display") is None
                and isinstance(declared_spec, Mapping)
                and declared_spec.get("display") is True
            ):
                request["display"] = True
            if values.get("input") is not None:
                request["input"] = _canonical_input(values, source)
            return {"deliveryType": "sfx-command-delivery.v1", "operation": parsed.verb, "request": request}

        envelope = _read_envelope(source) if preflight.envelope else {}
        if preflight.envelope:
            delivery = DeliveryObservation.admit(
                envelope, process_observation=process_observation, process_sink=observe, channel=channel
            )
            delivery.open()
        result = _with_timeout(
            timeout_ms,
            lambda: execute_kernel_command(
                envelope,
                boot_configuration=boot_configuration,
                command_operations=command_operations,
                on_observation=observe if delivery is None else delivery.observe,
                declared_telemetry=process_observation if delivery is None else delivery.sampled,
                prepare_envelope=None if preflight.envelope else prepare_envelope,
                output_context={"json": json_output, "envelope": preflight.envelope,
                                "trace": values.get("trace") is True,
                                "profile": os.environ.get("SFX_OUTPUT_PROFILE"),
                                "setting": os.environ.get("SFX_TIMING"),
                                "environment": os.environ.get("SIDEFX_OBSERVE") == "1"},
                host_authority=host_authority,
                host_recorder=host_recorder,
            ),
        )
        if delivery is not None:
            delivery.close()
        if timeline and isinstance(result.get("outcome"), dict):
            result["outcome"].setdefault("evidence", {})["commandSpansBeforeOutput"] = timeline.snapshot()
        with span("render-and-write-output"):
            if parsed.envelope:
                out.write(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
            else:
                # The envelope is the wire protocol; a direct invocation reads the
                # declared output: --json is the canonical result, human mode is the
                # declared display document, emitted by the generic block mechanic.
                # No raw result is dumped as a human reading.
                outcome = result.get("outcome", result)
                if json_output:
                    out.write(json.dumps(outcome, ensure_ascii=False, indent=2) + "\n")
                else:
                    out.write(emit_display(outcome, values.get("format")) + "\n")
            out.flush()
        if command_span:
            command_span.status = "completed"
        return 0
    except BrokenPipeError:
        return 0
    except BaseException as error:  # noqa: BLE001 - the entry owns the process disposition
        if command_span:
            command_span.status = "failed"
        if isinstance(error, KeyboardInterrupt):
            err.write("DELIVERY_INTERRUPTED: Delivery was interrupted; effects may have occurred.\n")
            return 4
        error_code = _error_code(error)
        error_record = _error_record(error)
        # A one-shot delivery queues its closing frame with its own failure line
        # and the line does not wait for it; a timeout abandons the delivery and
        # leaves the stream open (S5, S7).
        if delivery is not None and error_code != "DELIVERY_TIMEOUT":
            delivery.close()
        envelope_delivery = "--stdin-envelope" in argv or "--resident-envelopes" in argv
        # A direct command's diagnostics follow its observations on the same
        # stream, so the process-end drain comes first there.
        if not envelope_delivery and observation_channel is not None:
            observation_channel.drain()
        if envelope_delivery:
            out.write(json.dumps({"disposition": "failed", "errorCode": error_code, "error": error_record},
                                 ensure_ascii=False, separators=(",", ":")) + "\n")
        elif json_output:
            err.write(json.dumps({"error": error_record}, ensure_ascii=False, separators=(",", ":")) + "\n")
        else:
            details = error_record.get("details")
            stderr_text = f"{error_code}: {error_record['message']}"
            if details is not None:
                stderr_text += "\n" + json.dumps(details, ensure_ascii=False, indent=2)
            err.write(stderr_text + "\n")
        return error.exit_code if isinstance(error, KernelCarrierError) else 4
    finally:
        # Process end: the writer drains for at most the drain deadline; a
        # stream left without its closing frame reads as incomplete (S7, S11).
        if observation_channel is not None:
            observation_channel.drain()
        if command_span:
            command_span.close()


def main(argv: Sequence[str] | None = None) -> int:
    global _PROCESS_EVIDENCE
    arguments = list(sys.argv[1:] if argv is None else argv)
    # Command delivery is UTF-8 even when Windows redirects stdout to a pipe
    # whose default code page cannot represent declared display text. The
    # resident envelope stream is UTF-8 by contract, so its stdin is too.
    streams = [sys.stdout, sys.stderr]
    if "--resident-envelopes" in arguments:
        streams.append(sys.stdin)
    for stream in streams:
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    _PROCESS_EVIDENCE = restrict_memory_process(SDA_KERNEL_ROOT)
    return run_kernel_entry(arguments)


if __name__ == "__main__":
    raise SystemExit(main())
