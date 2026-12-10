"""SideFX kernel physical entry for the Python target.

Invoke a declared capability with no terminal required: the kernel owns the
carrier (arguments, input, streams, exit disposition) and interprets the
declared graph. The entry resolves the declared command vocabulary, the DB
ground, the declared data-access reads and the declared graph natively; it
never delegates executable semantics to another runtime.
"""

from __future__ import annotations

import copy
import json
import os
import queue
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

from .cli_invocation_contract import (
    contract_document,
    declared_identity_admitted,
    input_type_offered,
    observation_altitudes_offered,
    read_cli_invocation_contract,
    resolve_operation,
    telemetry_envelope,
)
from .carried_line_fit import RESIDENT_LINE_BYTES, compact, fit_answer, over
from .command_carrier import execute_database_command, read_command_operations
from .delivery_scope import (
    DELIVERY_SCOPE,
    DeliveryScope,
    admit_crossings,
    admit_detached_request,
    admit_host_invocation_request,
    answered_value,
)
from .delivery_transport import DELIVERY_TYPE, ENVELOPE_ID_MEMBER, ENVELOPE_ID_PATTERN
from .data_access import create_data_access
from .declared_dependencies import entry_delivers, realize_admitted_dependencies
from .declared_read_port import resolve_declared_read_port
from .database_connect_boundary import connection_string, create_database_connect_boundary
from .database_read_session import ReadQuerySession, ReadSessionEvidence, with_database_read_session
from .delivery_observation import DELIVERY_OBSERVATION_MEMBER, DeliveryObservation
from .display_output import StreamClock, emit_display, observation_line
from .invocation_boot import counting_query
from .observation import create_observation_filter
from .observation_channel import ObservationChannel, ObservationSinks, descriptor_writer, machine_line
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

# The default delivery bound is the boot's request bound: the recorded
# acceptance's agent-lane invocation is a live governed model exchange and must
# not be bounded more tightly than the boot's own request timeout.
_DEFAULT_TIMEOUT_MS = 600_000
_MAXIMUM_STANDARD_INPUT_BYTES = RESIDENT_LINE_BYTES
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


def _alternatives(values: Sequence[str]) -> str:
    return values[0] if len(values) == 1 else ", ".join(values[:-1]) + " or " + values[-1]


def parse_carrier(argv: Sequence[str], command_operations: Mapping[str, Any],
                  cli_invocation_contract: Mapping[str, Any]) -> ParsedCarrier:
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
    contract = contract_document(cli_invocation_contract)
    input_type = values.get("input-type")
    if input_type is not None and not input_type_offered(input_type, contract):
        raise KernelCarrierError("USAGE_ERROR", f"--input-type must be {_alternatives(contract['inputTypes'])}.", 2)
    object_name, verb, *operands = positionals
    operations = command_operations.get("operations")
    if not isinstance(operations, Mapping) or verb is None:
        raise KernelCarrierError("COMMAND_REJECTED", f"Unknown operation {object_name} {verb}. Run --help.", 2)
    # The entity and operation are resolved by the contract's declared selection
    # over the operation vocabulary: a new entity is a row, not a grammar branch.
    # An operation absent from the declared vocabulary (the projection lifecycle
    # among them) is refused by that absence, never by a rule here.
    declared = resolve_operation(command_operations, {"object": object_name, "verb": verb}, contract)
    operation = declared.get("key") if isinstance(declared, Mapping) else None
    spec = declared.get("value") if isinstance(declared, Mapping) else None
    if not isinstance(spec, Mapping) or not isinstance(operation, str):
        raise KernelCarrierError("COMMAND_REJECTED", f"Unknown operation {object_name} {verb}. Run --help.", 2)
    request: dict[str, Any] = {"object": object_name, "verb": spec.get("verb") or operation}
    if spec.get("subject"):
        if len(operands) != 1 or not declared_identity_admitted(contract, spec.get("object"), operands[0]):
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
    offered = contract["observationAltitudes"]
    if altitudes is not None and not observation_altitudes_offered(altitudes, contract):
        raise KernelCarrierError(
            "OPTION_NOT_APPLICABLE",
            "--observation-altitude names a semantic altitude: " + ", ".join(offered) + ".",
            2,
        )
    if is_observation:
        if altitudes is None:
            request["observationAltitudes"] = list(
                contract["traceObservationAltitudes"] if values.get("trace") is True
                else contract["defaultObservationAltitudes"])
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
        or envelope.get("deliveryType") != DELIVERY_TYPE
    ):
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", f"Expected a closed {DELIVERY_TYPE} envelope.", 2)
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
            query=counting_query(session, session_evidence), authority=session.authority,
            declared_read=resolve_declared_read_port(boot_configuration),
        )
        try:
            return read_command_operations(data_access)
        finally:
            # The vocabulary's reads are a delivery of their own (D18).
            data_access.end()


def _read_observation_telemetry(
    *,
    boot_configuration: KernelBootConfiguration,
    data_access: Any,
    session_evidence: ReadSessionEvidence,
    read_query: Any,
    command_operations: Mapping[str, Any] | None,
    cli_invocation_contract: Mapping[str, Any] | None = None,
) -> Callable[[Mapping[str, Any]], Any]:
    """Only declared telemetry leaves the observation channel.

    The allowlist is declared authority (read-observation-telemetry-authority),
    read once per sampled delivery through the same declared-invocation path;
    the seam applies it. A delivery that is not sampled has no sink and
    resolves nothing.
    """

    contract = cli_invocation_contract if cli_invocation_contract is not None else read_cli_invocation_contract(data_access)
    telemetry = execute_database_command(
        telemetry_envelope(contract),
        sda_root=boot_configuration.sda_root,
        provider_authority_path=getattr(boot_configuration, "provider_authority_path", None),
        data_access=data_access,
        session_evidence=session_evidence,
        read_query=read_query,
        command_operations=command_operations,
        cli_invocation_contract=contract,
    )
    telemetry_result = (telemetry.get("outcome") or {}).get("result")
    authority_document = (
        telemetry_result.get("outcome")
        if isinstance(telemetry_result, Mapping) and telemetry_result.get("outcome") is not None
        else telemetry_result
    )
    return create_observation_filter(authority_document)


def _refuse_crossings_outside_resident(envelope: object) -> None:
    """A declared crossing is executed by the host on another kernel (R6); a
    delivery outside a resident kernel has no host to execute it, so its
    declared crossings fail it at command entry and it never runs in-process."""

    request = envelope.get("request") if isinstance(envelope, Mapping) else None
    if DELIVERY_SCOPE.get() is None and isinstance(request, Mapping) and "crossings" in request:
        raise RuntimeError("HOST_INVOCATION_NOT_BOUND")


def _execute_kernel_command_in_session(
    envelope: Mapping[str, Any],
    *,
    boot_configuration: KernelBootConfiguration,
    session: ReadQuerySession,
    session_evidence: ReadSessionEvidence,
    command_operations: Mapping[str, Any] | None = None,
    on_observation: Callable[[Mapping[str, Any]], None] | None = None,
    prepare_envelope: Callable[[Mapping[str, Any], Mapping[str, Any]], Mapping[str, Any]] | None = None,
    output_context: Mapping[str, Any] | None = None,
    setup_time: float = 0.0,
    started: float | None = None,
    declared_telemetry: bool | None = None,
) -> dict[str, Any]:
    """One command envelope on an already-pinned read session.

    The one-shot carrier and the resident carrier both drive this exact path;
    only who owns the session differs.
    """

    _refuse_crossings_outside_resident(envelope)
    read_query = counting_query(session, session_evidence)
    # The provider the host binds to the declared-read port serves the
    # delivery's declared reads (D1). The delivery's lifetime is the
    # session's when its envelope began one (a resident envelope's, D18).
    data_access = create_data_access(
        query=read_query, authority=session.authority, declarations=session.declarations,
        declared_read=resolve_declared_read_port(boot_configuration),
        lifetime=getattr(session, "lifetime", None),
        authority_revision=getattr(session, "authority_revision", None),
    )
    try:
        cli_invocation_contract: Mapping[str, Any] | None = None
        if prepare_envelope is not None:
            # Resolve grammar and delivery under this same authority/model pin.
            with span("command-vocabulary"):
                command_operations = read_command_operations(data_access)
                cli_invocation_contract = read_cli_invocation_contract(data_access)
                envelope = prepare_envelope(command_operations, cli_invocation_contract)
                _refuse_crossings_outside_resident(envelope)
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
                cli_invocation_contract=cli_invocation_contract,
            )
            observation_sink = lambda value: on_observation(filter_observation(PROCESS_CREDENTIALS.redact(value)))
        result = execute_database_command(
            envelope,
            sda_root=boot_configuration.sda_root,
            provider_authority_path=getattr(boot_configuration, "provider_authority_path", None),
            data_access=data_access,
            session_evidence=session_evidence,
            read_query=read_query,
            command_operations=command_operations,
            on_observation=observation_sink,
            output_context=output_context,
            cli_invocation_contract=cli_invocation_contract,
        )
        outcome = result.get("outcome")
        if isinstance(outcome, dict):
            evidence = outcome.get("evidence")
            if isinstance(evidence, dict):
                evidence["readSession"] = session_evidence.as_dict()
                evidence["declarations"] = data_access.declarations.as_dict()
                timings = evidence.get("timings")
                if not isinstance(timings, dict):
                    timings = {"unit": "milliseconds", "queries": {}}
                    evidence["timings"] = timings
                timings["processSetup"] = setup_time
                timings["processTotal"] = (
                    (time.perf_counter() - (started if started is not None else time.perf_counter())) * 1000.0
                )
                evidence["process"] = dict(_PROCESS_EVIDENCE) if _PROCESS_EVIDENCE is not None else {"childCalls": []}
        return result
    finally:
        # The delivery ends after its last read, whatever its disposition (D18).
        data_access.end()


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
) -> dict[str, Any]:
    """One command envelope on the kernel ground: one pinned read session."""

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
        )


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
    touched; a None bound reads any line; blank and whitespace-only lines are
    skipped; the first line's BOM is stripped; a trailing carriage return is
    stripped.
    """

    def __init__(self, stream: TextIO, maximum_bytes: int | None) -> None:
        self._stream = stream
        self._maximum = maximum_bytes
        self._first = True

    def __iter__(self) -> "_ResidentLineReader":
        return self

    def __next__(self) -> str:
        while True:
            limit = -1 if self._maximum is None else self._maximum + 1
            line = self._stream.readline(limit)
            if line == "":
                raise StopIteration
            if self._first:
                self._first = False
                if line.startswith("\ufeff"):
                    line = line[1:]
            if self._maximum is not None:
                size = len(line.encode("utf-8"))
                while size <= self._maximum and not line.endswith(("\n", "\r")):
                    more = self._stream.readline(limit)
                    if more == "":
                        break
                    line += more
                    size = len(line.encode("utf-8"))
                if size > self._maximum:
                    raise KernelCarrierError(
                        "INPUT_TOO_LARGE", f"Envelope line exceeds {self._maximum} bytes.", 2)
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
    if not isinstance(envelope, dict) or envelope.get("deliveryType") != DELIVERY_TYPE:
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", f"Expected a closed {DELIVERY_TYPE} envelope.", 2)
    return envelope


def _resident_session(*, boot_configuration: KernelBootConfiguration) -> ResidentReadSession:
    return ResidentReadSession(
        declared_read=resolve_declared_read_port(boot_configuration),
        connect=_connect_boundary(boot_configuration),
        query_row_limit=boot_configuration.query_row_limit,
        request_timeout_ms=boot_configuration.request_timeout_ms,
    )


class _ResidentOutput:
    """One compact line per answer, written whole and flushed, whichever envelope
    in flight finishes first. A tagged answer carries its envelope id first (R2)."""

    def __init__(self, stream: TextIO) -> None:
        self._stream = stream
        self._lock = threading.Lock()

    def answer(self, envelope_id: str | None, line: Mapping[str, Any]) -> None:
        """A delivery's answer. One another kernel could not carry is written
        without its execution record (R7); parts, invocations and failures are
        written as they are."""

        tagged = self._tagged(envelope_id, line)
        text = compact(tagged)
        if over(text):
            text = compact(fit_answer(tagged))
        self._write_text(text + "\n")

    def write(self, envelope_id: str | None, line: Mapping[str, Any]) -> None:
        self._write_text(compact(self._tagged(envelope_id, line)) + "\n")

    @staticmethod
    def _tagged(envelope_id: str | None, line: Mapping[str, Any]) -> dict[str, Any]:
        return dict(line) if envelope_id is None else {
            ENVELOPE_ID_MEMBER: envelope_id, **{key: value for key, value in line.items() if key != ENVELOPE_ID_MEMBER}}

    def _write_text(self, text: str) -> None:
        with self._lock:
            self._stream.write(text)
            self._stream.flush()

    def failure(self, envelope_id: str | None, error: BaseException) -> None:
        self.write(envelope_id, {"disposition": "failed", "errorCode": _error_code(error), "error": _error_record(error)})


class _ResidentSessionPool:
    """One pinned session per envelope in flight (R2). The first session is the
    caller's own, as before; the rest come from the session factory. A session an
    envelope abandoned (its worker still owns the connection) is never served
    again and never closed here; only process exit tears it down."""

    def __init__(self, first: Any, create: Callable[[], Any]) -> None:
        self._create = create
        self._lock = threading.Lock()
        self._idle: list[Any] = [first]
        self._open: list[Any] = [first]

    def rent(self) -> Any:
        with self._lock:
            if self._idle:
                return self._idle.pop()
            session = self._create()
            self._open.append(session)
            return session

    def give_back(self, session: Any) -> None:
        with self._lock:
            self._idle.append(session)

    def abandon(self, session: Any) -> None:
        with self._lock:
            if session in self._open:
                self._open.remove(session)

    def close(self) -> None:
        with self._lock:
            sessions, self._open, self._idle = list(self._open), [], []
        for session in sessions:
            session.close()


class _DeliveryStream:
    """A delivery's stream: its parts, numbered from 1 across every envelope the
    stream continues as (R3), and its host invocations, numbered the same way
    (R5)."""

    def __init__(self, envelope_id: str | None, output: _ResidentOutput) -> None:
        self._envelope_id = envelope_id
        self._output = output
        self._lock = threading.Lock()
        self._sequence = 0
        self._invocations = 0
        self._invocation_lock = threading.Lock()

    @property
    def envelope_id(self) -> str | None:
        return self._envelope_id

    def invoke(self, invocations: "_HostInvocations", language: str, envelope: Mapping[str, Any]) -> "_HostInvocation":
        """Numbers the delivery's next invocation and writes its line, in that order."""

        with self._invocation_lock:
            self._invocations += 1
            return invocations.begin(self._envelope_id, {"sequence": self._invocations, "language": language,
                                                         "envelope": envelope})

    def write(self, part: object) -> int:
        with self._lock:
            self._sequence += 1
            self._output.write(self._envelope_id, {"sequence": self._sequence, "part": part})
            return self._sequence


class _HostInvocation:
    """One invocation a delivery waits on until its host answers it (R5)."""

    def __init__(self, key: tuple[str | None, int]) -> None:
        self.key = key
        self._done = threading.Event()
        self._delivery: object = None
        self._error: BaseException | None = None

    def settle(self, delivery: object = None, error: BaseException | None = None) -> None:
        self._delivery, self._error = delivery, error
        self._done.set()

    def wait(self) -> object:
        self._done.wait()
        if self._error is not None:
            raise self._error
        return self._delivery


class _HostInvocations:
    """The invocations a resident kernel's deliveries wait on (R5), keyed by the
    delivery's envelope id (none for an untagged one) and the invocation's
    sequence. An invocation's line is written once it waits, so its answer
    finds it. An invocation that ended with its delivery's bound stays known,
    so its late answer is dropped. Once closed, at the end of the input or at a
    protocol rejection, every waiting invocation is abandoned and no new one
    waits, since no answer can come."""

    def __init__(self, output: _ResidentOutput) -> None:
        self._output = output
        self._lock = threading.Lock()
        self._waiting: dict[tuple[str | None, int], _HostInvocation] = {}
        self._ended: set[tuple[str | None, int]] = set()
        self._closed = False

    def begin(self, envelope_id: str | None, invocation: Mapping[str, Any]) -> _HostInvocation:
        key = (envelope_id, int(invocation["sequence"]))
        waiter = _HostInvocation(key)
        with self._lock:
            if self._closed:
                raise RuntimeError("HOST_INVOCATION_ABANDONED")
            self._ended.discard(key)
            self._waiting[key] = waiter
        self._output.write(envelope_id, {"invocation": invocation})
        return waiter

    def answer(self, envelope_id: str | None, sequence: int, delivery: object) -> bool:
        """Routes an answer to the invocation that waits for it; False when it
        names no invocation that waits or ended."""

        key = (envelope_id, sequence)
        with self._lock:
            waiter = self._waiting.pop(key, None)
            if waiter is None:
                return key in self._ended
            self._ended.add(key)
        waiter.settle(delivery=delivery)
        return True

    def end(self, keys: Sequence[tuple[str | None, int]]) -> None:
        """Ends the invocations of a delivery that ended at its bound."""

        with self._lock:
            ended = [self._waiting.pop(key) for key in keys if key in self._waiting]
            self._ended.update(keys)
        for waiter in ended:
            waiter.settle(error=RuntimeError("HOST_INVOCATION_ABANDONED"))

    def close(self) -> None:
        with self._lock:
            self._closed = True
            waiters, self._waiting = list(self._waiting.values()), {}
            self._ended.update(waiter.key for waiter in waiters)
        for waiter in waiters:
            waiter.settle(error=RuntimeError("HOST_INVOCATION_ABANDONED"))


def _invocation_answer(line: str) -> tuple[str | None, int, object] | None:
    """A host's answer to an invocation (host-invocation-answer.v1), or None for
    any other line; an answer outside its shape is a protocol rejection."""

    if "invocationAnswer" not in line:
        return None
    try:
        value = json.loads(line)
    except ValueError:
        return None
    if not isinstance(value, dict) or "invocationAnswer" not in value:
        return None
    answer = value["invocationAnswer"]
    envelope_id = value.get(ENVELOPE_ID_MEMBER)
    sequence = answer.get("sequence") if isinstance(answer, dict) else None
    if (set(value) - {"invocationAnswer", ENVELOPE_ID_MEMBER} or not isinstance(answer, dict)
            or set(answer) != {"sequence", "delivery"} or isinstance(sequence, bool)
            or not isinstance(sequence, int) or sequence < 1
            or (ENVELOPE_ID_MEMBER in value and not isinstance(envelope_id, str))):
        raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", "The invocation answer is not host-invocation-answer.v1.", 2)
    return envelope_id, sequence, answer["delivery"]


def detached_envelope(declared: Mapping[str, Any], envelope_id: str | None) -> dict[str, Any]:
    """The envelope a detached delivery or a stream continuation runs as: the
    declared operation and request, with the transport's delivery type, and a
    stream continuation's envelope id (R4)."""

    envelope: dict[str, Any] = {"deliveryType": DELIVERY_TYPE, "operation": declared["operation"],
                                "request": copy.deepcopy(declared["request"])}
    if envelope_id is not None:
        envelope[ENVELOPE_ID_MEMBER] = envelope_id
    return envelope


class _DetachedDeliveries:
    """The detached deliveries a resident kernel holds (R4): each runs as its own
    envelope after the envelope that admitted it ended, optionally after its
    declared delay with no session held. Its answer is the request input of its
    then delivery, which runs in its place; it is never written to the host. The
    host's bound counts the deliveries held, pending or running; with no bound
    declared none is offered. Once closed, no new delivery is admitted, waiting
    ones are dropped, and running ones answer."""

    def __init__(self, bound: int, run_step: Callable[..., dict[str, Any]], report_exit: Callable[[int], None]) -> None:
        self._bound = bound
        self._run_step = run_step
        self._report_exit = report_exit
        self._lock = threading.Lock()
        self._closing = threading.Event()
        self._threads: list[threading.Thread] = []
        self._held = 0

    def admit(self) -> None:
        with self._lock:
            if self._bound <= 0:
                raise RuntimeError("DETACHED_DELIVERY_NOT_OFFERED")
            if self._closing.is_set():
                raise RuntimeError("DETACHED_DELIVERY_CLOSED")
            if self._held >= self._bound:
                raise RuntimeError("DETACHED_DELIVERY_BOUND_EXCEEDED")
            self._held += 1

    def start(self, admitted: list[dict[str, Any]]) -> None:
        for declared in admitted:
            worker = threading.Thread(target=copy_context().run, args=(self._run, declared), daemon=True)
            with self._lock:
                self._threads.append(worker)
            worker.start()

    def _run(self, declared: dict[str, Any]) -> None:
        try:
            after = declared.get("afterMs", 0)
            if after > 0 and self._closing.wait(after / 1000.0):
                return
            envelope, then = declared["envelope"], declared.get("then")
            while True:
                outcome = self._run_step(detached_envelope(envelope, None), None, "detached")
                self.start(outcome["admitted"])
                if outcome["exit"] is not None:
                    self._report_exit(outcome["exit"])
                    return
                if then is None:
                    return
                # The then delivery runs in this one's place, with its answer as input.
                envelope = {**then, "request": {**copy.deepcopy(then["request"]), "input": outcome["line"]}}
                then = None
        except BaseException:  # noqa: BLE001 - a detached delivery's failure is never the host's
            pass
        finally:
            with self._lock:
                self._held -= 1

    def close(self) -> None:
        self._closing.set()

    def drain(self) -> None:
        while True:
            with self._lock:
                alive = [worker for worker in self._threads if worker.is_alive()]
            if not alive:
                return
            for worker in alive:
                worker.join()


def _envelope_id(envelope: Mapping[str, Any]) -> str | None:
    """The transport's envelope id: absent for an untagged envelope; a value that
    is not the transport's id shape is a protocol rejection."""

    if ENVELOPE_ID_MEMBER not in envelope:
        return None
    value = envelope[ENVELOPE_ID_MEMBER]
    if isinstance(value, str) and re.fullmatch(ENVELOPE_ID_PATTERN, value):
        return value
    raise KernelCarrierError("DELIVERY_PROTOCOL_REJECTED", "The envelope id is not the transport's envelope id.", 2)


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
    concurrent_envelopes: int | None = None,
    session_factory: Callable[[], Any] | None = None,
    detached_deliveries: int | None = None,
    sda_root: object = None,
) -> int:
    """Serve envelopes from one long-lived process, one line in and out.

    The process connects once per session and owns each session's private
    connection. EOF exits 0; a protocol rejection or an oversized line writes the
    failure line and exits 2; an untagged envelope's timeout writes the failure
    line, abandons the still-working connection and exits 4. An envelope whose
    execution fails writes the one-shot failure line and the resident process
    keeps serving the stream; a session condition that cannot be reverted is
    fatal.

    An envelope that carries the transport's envelope id is tagged: tagged
    envelopes run at once up to the declared bound, each on its own session,
    and each answer carries its id; a tagged envelope's timeout fails it alone
    (resident delivery R2). An untagged envelope is served alone, after every
    envelope in flight has answered.

    Each envelope's observation is decided once, at admission, before its
    session begins (S1, S2): ``on_observation`` is the process default's sink
    and ``observation_channel`` the channel an explicitly sampled envelope
    writes to. The stream closes before every result or failure line the loop
    continues past; an exit leaves it open (S7).
    """

    resident = getattr(boot_configuration, "resident", None)
    bound = max(1, concurrent_envelopes if concurrent_envelopes is not None else (
        resident.concurrent_envelopes if resident is not None else 1))
    detached_bound = detached_deliveries if detached_deliveries is not None else (
        resident.detached_deliveries if resident is not None else 0)
    line_bound = _MAXIMUM_STANDARD_INPUT_BYTES if resident is None else getattr(
        resident, "maximum_envelope_line_bytes", _MAXIMUM_STANDARD_INPUT_BYTES)
    root = sda_root if sda_root is not None else getattr(boot_configuration, "sda_root", None)
    sessions = _ResidentSessionPool(
        session if session is not None else (session_factory() if session_factory is not None
                                             else _resident_session(boot_configuration=boot_configuration)),
        session_factory if session_factory is not None else (lambda: _resident_session(boot_configuration=boot_configuration)),
    )
    output = _ResidentOutput(stdout)
    invocations = _HostInvocations(output)
    in_flight: dict[str, threading.Thread] = {}
    settled = threading.Condition()
    exits: list[int] = []

    def step(envelope: Mapping[str, Any], stream: _DeliveryStream | None, kind: str) -> dict[str, Any]:
        """One envelope on its own session, pin and transaction (R3, R4). Its
        parts go to the stream; a detached delivery has none. An untagged
        envelope's timeout or protocol rejection ends the process, a tagged
        one's timeout fails it alone, and a detached one's failures are its
        answer."""

        # The crossings the envelope's request declares are admitted before
        # anything of the envelope runs (R6).
        try:
            crossings = admit_crossings(root, envelope.get("request"))
        except RuntimeError as error:
            return {"exit": None, "line": {"disposition": "failed", "errorCode": _error_code(error),
                                           "error": _error_record(error)}, "admitted": []}
        envelope_started = time.perf_counter()
        delivery = DeliveryObservation.admit(
            envelope,
            process_observation=process_observation,
            process_sink=on_observation,
            channel=observation_channel,
        )
        delivery.open()
        admitted: list[dict[str, Any]] = []
        continued: dict[str, Any] = {}
        guard = threading.Lock()

        def write_part(value: object) -> int:
            if stream is None:
                raise RuntimeError("DELIVERY_PART_NOT_STREAMED")
            return stream.write(value)

        def detach(declared: dict[str, Any]) -> dict[str, Any]:
            admit_detached_request(root, declared)
            if declared.get("continues") == "stream":
                if stream is None:
                    raise RuntimeError("DETACHED_STREAM_NOT_OPEN")
                with guard:
                    if continued:
                        raise RuntimeError("DETACHED_STREAM_ALREADY_CONTINUED")
                    continued["declared"] = declared
                return {"admitted": True, "continues": "stream"}
            detached.admit()
            with guard:
                admitted.append(declared)
            return {"admitted": True, "continues": "none"}

        invoked: list[tuple[str | None, int]] = []

        def invoke(declared: dict[str, Any]) -> object:
            requested = admit_host_invocation_request(root, declared)
            if stream is None:
                raise RuntimeError("HOST_INVOCATION_NOT_STREAMED")
            target = requested["envelope"]
            outgoing: dict[str, Any] = {"deliveryType": DELIVERY_TYPE, "operation": target["operation"],
                                        "request": copy.deepcopy(target["request"])}
            if DELIVERY_OBSERVATION_MEMBER in envelope:
                outgoing[DELIVERY_OBSERVATION_MEMBER] = copy.deepcopy(envelope[DELIVERY_OBSERVATION_MEMBER])
            waiter = stream.invoke(invocations, requested["language"], outgoing)
            with guard:
                invoked.append(waiter.key)
            return answered_value(waiter.wait())

        active_session = sessions.rent()

        def deliver(
            session_state: ReadQuerySession,
            session_evidence: ReadSessionEvidence,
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
            )

        def failure(error: BaseException) -> dict[str, Any]:
            return {"disposition": "failed", "errorCode": _error_code(error), "error": _error_record(error)}

        token = DELIVERY_SCOPE.set(DeliveryScope(write_part=write_part, detach=detach, invoke=invoke,
                                                 crossings=crossings))
        try:
            result = _with_timeout(timeout_ms, lambda: active_session.run_envelope(envelope, execute=deliver))
        except KernelCarrierError as error:
            if error.code == "DELIVERY_TIMEOUT":
                # The worker thread still owns the connection; only process
                # exit can tear it down, so it is not closed here. A tagged or
                # detached envelope's slot serves the next envelope. Its host
                # invocations end with it, and their late answers are dropped (R5).
                with guard:
                    ended = list(invoked)
                invocations.end(ended)
                sessions.abandon(active_session)
                return {"exit": error.exit_code if kind == "untagged" else None, "line": failure(error), "admitted": admitted}
            return {"exit": None if kind == "detached" else error.exit_code, "line": failure(error), "admitted": admitted}
        except ResidentSessionFatal as error:
            return {"exit": error.exit_code, "line": failure(error), "admitted": admitted}
        except BaseException as error:  # noqa: BLE001 - the envelope's own failure is one line
            delivery.close()
            sessions.give_back(active_session)
            return {"exit": None, "line": failure(error), "admitted": admitted}
        finally:
            DELIVERY_SCOPE.reset(token)
        delivery.close()
        sessions.give_back(active_session)
        return {"exit": None, "line": result, "continuation": continued.get("declared"), "admitted": admitted}

    def serve(envelope: Mapping[str, Any], envelope_id: str | None) -> int | None:
        """One delivery: its envelope, and every envelope its stream continues as.
        A step that continues the stream withholds its own answer; the last
        step's answer is the delivery's. A step's admitted deliveries start once
        its line is written, so they run after it answered."""

        stream = _DeliveryStream(envelope_id, output)
        current = envelope
        while True:
            outcome = step(current, stream, "untagged" if envelope_id is None else "tagged")
            line = outcome["line"]
            continuation = outcome.get("continuation") if line.get("disposition") != "failed" else None
            if continuation is None:
                output.answer(envelope_id, line)
            detached.start(outcome["admitted"])
            if outcome["exit"] is not None or continuation is None:
                return outcome["exit"]
            if continuation.get("afterMs", 0) > 0:
                time.sleep(continuation["afterMs"] / 1000.0)
            current = detached_envelope(continuation["envelope"], envelope_id)

    def report_exit(exit_code: int) -> None:
        with settled:
            exits.append(exit_code)
            settled.notify_all()

    detached = _DetachedDeliveries(detached_bound, step, report_exit)

    def run_tagged(envelope: Mapping[str, Any], envelope_id: str) -> None:
        try:
            exit_code = serve(envelope, envelope_id)
        except BaseException as error:  # noqa: BLE001 - an unexpected transport failure ends the process
            output.failure(envelope_id, error)
            exit_code = 4
        with settled:
            in_flight.pop(envelope_id, None)
            if exit_code is not None:
                exits.append(exit_code)
            settled.notify_all()

    def drain() -> int | None:
        with settled:
            settled.wait_for(lambda: not in_flight)
            return exits[0] if exits else None

    # The input is read on its own thread, so a delivery that waits for its
    # host's answer, tagged or untagged, receives it (R5): an answer is routed to
    # the invocation that waits, and every other line is served in order, as
    # before. An answer that names no invocation abandons the waiting ones and is
    # a protocol rejection; the input's end abandons them too.
    items: "queue.Queue[tuple[str, Any]]" = queue.Queue()

    def read_input() -> None:
        try:
            for read_line in _ResidentLineReader(stdin, line_bound):
                try:
                    answer = _invocation_answer(read_line)
                    if answer is not None and not invocations.answer(*answer):
                        raise KernelCarrierError(
                            "DELIVERY_PROTOCOL_REJECTED", "The invocation answer names no invocation that waits.", 2)
                except KernelCarrierError as error:
                    invocations.close()
                    items.put(("rejected", error))
                    return
                if answer is None:
                    items.put(("line", read_line))
            invocations.close()
            items.put(("end", None))
        except BaseException as error:  # noqa: BLE001 - the reader's own failure ends the loop as before
            invocations.close()
            items.put(("raise", error))

    threading.Thread(target=read_input, daemon=True).start()

    try:
        while True:
            kind, item = items.get()
            if kind == "end":
                break
            if kind == "raise":
                raise item
            if kind == "rejected":
                drain()
                output.failure(None, item)
                return exits[0] if exits else item.exit_code
            line = item
            try:
                envelope = _resident_envelope(line)
                envelope_id = _envelope_id(envelope)
                with settled:
                    if envelope_id is not None and envelope_id in in_flight:
                        raise KernelCarrierError(
                            "DELIVERY_PROTOCOL_REJECTED", "The envelope id names an envelope still in flight.", 2)
            except KernelCarrierError as error:
                drain()
                output.failure(None, error)
                return exits[0] if exits else error.exit_code
            if envelope_id is None:
                drained = drain()
                if drained is not None:
                    return drained
                exit_code = serve(envelope, None)
                if exit_code is not None:
                    return exit_code
                continue
            with settled:
                settled.wait_for(lambda: len(in_flight) < bound or bool(exits))
                if exits:
                    break
                worker = threading.Thread(target=copy_context().run, args=(run_tagged, envelope, envelope_id), daemon=True)
                in_flight[envelope_id] = worker
            worker.start()
        drained = drain()
        return drained if drained is not None else 0
    finally:
        # At the end of the input no new detached delivery is admitted; the ones
        # running answer, and the ones still waiting are dropped (R4).
        detached.close()
        detached.drain()
        sessions.close()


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

        # The channel is the last guard: a record that carries a released
        # credential is redacted, and one that cannot be redacted is refused,
        # never written (C3, C6). A redacted record another kernel could not
        # carry is written as its identifying members (R7); frames as they are.
        def guarded(value: Mapping[str, Any]) -> Mapping[str, Any] | None:
            try:
                return PROCESS_CREDENTIALS.redact(value)
            except Exception:  # noqa: BLE001 - an unredactable record is refused
                return None

        def record_machine_line(value: Mapping[str, Any]) -> bool:
            observed = guarded(value)
            return observed is not None and observation_channel.record_machine(observed)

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

        def prepare_envelope(operations, contract):
            nonlocal parsed, command_operations
            command_operations = operations
            parsed = parse_carrier(argv, command_operations, contract)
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
            return {"deliveryType": contract["deliveryType"], "operation": parsed.verb, "request": request}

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


def realize_declared_dependencies_for_entry(argv: Sequence[str]) -> dict[str, Any] | None:
    """Realize the dependencies the estate admits for this language, before the write boundary.

    The boot's own read, on one pinned read session of its own and the built-in
    reads the boot data-access authority declares, before any delivery. Nothing
    here stops the kernel: what cannot be realized is the process evidence's to
    report, and a run that imports it fails as it would have.
    """

    if not entry_delivers(argv):
        return None
    try:
        boot_configuration = read_kernel_boot_configuration()
        values = _parse_argv(argv)
        if values.get("config") is not None:
            boot_configuration = read_runtime_configuration(Path(str(values["config"])))
        with with_database_read_session(
            connect=_connect_boundary(boot_configuration),
            query_row_limit=boot_configuration.query_row_limit,
            request_timeout_ms=boot_configuration.request_timeout_ms,
        ) as (session, session_evidence):
            data_access = create_data_access(query=counting_query(session, session_evidence), authority=session.authority)
            try:
                return realize_admitted_dependencies(data_access.read)
            finally:
                data_access.end()
    except Exception as error:  # noqa: BLE001 - the kernel starts; the evidence says why nothing was realized
        return {"language": "python", "realized": [], "unrealized": [], "code": _error_code(error)}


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
    # A declared dependency is realized when the kernel starts, before the
    # boundary that refuses every write (product contract, declared dependency
    # realization); a run imports it and changes nothing.
    dependencies = realize_declared_dependencies_for_entry(arguments)
    _PROCESS_EVIDENCE = restrict_memory_process(SDA_KERNEL_ROOT)
    if dependencies is not None:
        _PROCESS_EVIDENCE["dependencies"] = dependencies
    return run_kernel_entry(arguments)


if __name__ == "__main__":
    raise SystemExit(main())
