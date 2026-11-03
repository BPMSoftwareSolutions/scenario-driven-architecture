"""The kernel carrier's declared operation vocabulary and command execution.

The verbs, the entity each addresses, the input contract, the reader capability
and the presentation options are one admitted authority document; this module
holds no operation table of its own. A new operation is a row there, not a
dispatch rule here.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from scenario_kernel.adapters.semantic_transformation_evaluator import evaluate

from .authority_read import authorities_since, read_authority
from .data_access import DataAccess, content_bytes
from .database_read_session import ReadSessionEvidence
from .declared_operation_carrier import DECLARED_GRAPH_RUNNER, CarrierContext, execute_declared_capability
from .cli_invocation_contract import (
    admit_command_operations,
    admits_delivery_observation,
    admits_request,
    contract_document,
    is_declared_delivery,
    is_format_style,
    read_cli_invocation_contract,
    resolve_operation,
)
from .delivery_observation import DELIVERY_OBSERVATION_MEMBER
from .invocation_boot import (
    derive_reading,
    invoke_declared_capability_in_session,
    read_cli_configuration,
)

# The kernel carrier's declared operation vocabulary is one admitted authority
# row in the database; this module holds no operation table of its own. A new
# operation is a row there, not a dispatch rule here. The authority is resolved
# at runtime through the kernel's declared `provider-authority` read, which
# serves the exact retained row content.
COMMAND_OPERATIONS_AUTHORITY_ID = "sda-kernel-command-operations.v1"
COMMAND_OPERATIONS_READ_ID = "provider-authority"

def _named_presentation_operation(command_operations: Mapping[str, Any], name: object) -> str | None:
    if not isinstance(name, str):
        return None
    operations = command_operations.get("operations") if isinstance(command_operations, Mapping) else None
    spec = operations.get(name) if isinstance(operations, Mapping) else None
    reader = spec.get("reader") if isinstance(spec, Mapping) else None
    return name if isinstance(reader, str) and reader else None


def _declared_operation(command_operations: Mapping[str, Any], request: object,
                        contract: Mapping[str, Any]) -> Mapping[str, Any] | None:
    """The declared spec for a request: the contract's resolution expression
    selects it by the pair (object, verb)."""

    if not isinstance(request, Mapping):
        return None
    found = resolve_operation(command_operations, request, contract)
    value = found.get("value") if isinstance(found, Mapping) else None
    return value if isinstance(value, Mapping) else None


def _resolved_operation(
    command_operations: Mapping[str, Any], operation: object, request: object, contract: Mapping[str, Any]
) -> Mapping[str, Any] | None:
    """The declared operation a closed envelope names.

    The (object, verb) pair resolves first; a retained capability operation is
    keyed by its own operation name.
    """

    paired = _declared_operation(command_operations, request, contract)
    if isinstance(paired, Mapping):
        return paired
    operations = command_operations.get("operations") if isinstance(command_operations, Mapping) else None
    if isinstance(operations, Mapping) and isinstance(operation, str):
        direct = operations.get(operation)
        if isinstance(direct, Mapping):
            return direct
    return None


def _declared_reader(spec: Mapping[str, Any], view: object) -> str | None:
    """The declared reader for the selected view.

    A view entry may name its reader directly or declare it with the input
    projection that view fixes.
    """

    readers = spec.get("readers")
    if isinstance(view, str) and isinstance(readers, Mapping):
        entry = readers.get(view)
        if isinstance(entry, str):
            return entry
        if isinstance(entry, Mapping):
            declared = entry.get("reader")
            if isinstance(declared, str):
                return declared
    reader = spec.get("reader")
    return reader if isinstance(reader, str) else None


def _apply_input_projection(target: dict[str, Any], projection: object) -> None:
    if not isinstance(projection, Mapping):
        return
    for member, value in projection.items():
        target[str(member)] = copy.deepcopy(value)


def _build_executed_testimony_request(
    contract_id: str,
    subject: object,
    scenario_id: str | None,
    testimony: Mapping[str, Any] | None,
    plan: Mapping[str, Any] | None,
) -> dict[str, Any]:
    canonical = plan.get("canonicalGraph") if isinstance(plan, Mapping) else None
    plan_graph = canonical if isinstance(canonical, Mapping) else plan
    planned_cells = [
        {"cellId": cell.get("cellId"), "parentCellId": cell.get("parentCellId"), "altitude": cell.get("altitude")}
        for cell in ((plan_graph.get("cells") or []) if isinstance(plan_graph, Mapping) else [])
        if isinstance(cell, Mapping)
    ]
    cell_testimony = testimony.get("cellTestimony") if isinstance(testimony, Mapping) else None
    edge_testimony = testimony.get("edgeTestimony") if isinstance(testimony, Mapping) else None
    payload: dict[str, Any] = {
        "capabilityId": copy.deepcopy(subject),
        "cellTestimony": copy.deepcopy(cell_testimony) if isinstance(cell_testimony, list) else [],
        "edgeTestimony": copy.deepcopy(edge_testimony) if isinstance(edge_testimony, list) else [],
        "plannedCells": planned_cells,
    }
    if scenario_id is not None:
        payload["scenarioId"] = scenario_id
    return {"contractId": contract_id, "payload": payload}


class DatabaseCommandRejected(RuntimeError):
    """A command envelope the declared vocabulary does not admit."""


def read_command_operations(data_access: DataAccess) -> dict[str, Any]:
    """The vocabulary is a declaration like any other: a resident kernel reads it
    once per generation and pin, through the envelope's declaration cache."""

    return data_access.declarations.resolve(
        {"read": "command-operations", "authorityId": COMMAND_OPERATIONS_AUTHORITY_ID},
        lambda: _read_declared_operations(data_access),
    )


def _read_declared_operations(data_access: DataAccess) -> dict[str, Any]:
    result = data_access.read(
        COMMAND_OPERATIONS_READ_ID,
        {"authorityId": COMMAND_OPERATIONS_AUTHORITY_ID},
        {"retainObjects": False, "rowLimit": 10},
    )
    recordsets = result.get("recordsets") if isinstance(result, Mapping) else None
    record = recordsets[0][0] if isinstance(recordsets, list) and recordsets and recordsets[0] else None
    if not isinstance(record, Mapping):
        raise RuntimeError("COMMAND_OPERATIONS_AUTHORITY_NOT_DECLARED:" + COMMAND_OPERATIONS_AUTHORITY_ID)
    try:
        document = json.loads(content_bytes(record.get("content_bytes")).decode("utf-8"))
    except (ValueError, UnicodeDecodeError) as error:
        raise RuntimeError("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + COMMAND_OPERATIONS_AUTHORITY_ID) from error
    if not isinstance(document, Mapping) or not isinstance(document.get("operations"), Mapping) or not document["operations"]:
        raise RuntimeError("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + COMMAND_OPERATIONS_AUTHORITY_ID)
    return {
        "operations": dict(document["operations"]),
        "defaultView": document.get("defaultView") if isinstance(document.get("defaultView"), str) else "meaning",
        "defaultFormat": document.get("defaultFormat") if isinstance(document.get("defaultFormat"), str) else "text",
    }


def _present(value: object) -> bool:
    return isinstance(value, str) and len(value) > 0


def validate_database_command(envelope: object, command_operations: Mapping[str, Any],
                              cli_invocation_contract: Mapping[str, Any]) -> dict[str, Any]:
    operations = command_operations.get("operations")
    if not isinstance(operations, Mapping):
        raise DatabaseCommandRejected("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED")
    contract = contract_document(cli_invocation_contract)
    admit_command_operations(command_operations, contract)
    if not is_declared_delivery(envelope, contract):
        raise DatabaseCommandRejected("DELIVERY_PROTOCOL_REJECTED")
    assert isinstance(envelope, Mapping)
    if DELIVERY_OBSERVATION_MEMBER in envelope and not admits_delivery_observation(
            envelope[DELIVERY_OBSERVATION_MEMBER], contract):
        raise DatabaseCommandRejected("DELIVERY_PROTOCOL_REJECTED")
    request = envelope.get("request")
    operation = envelope.get("operation")
    spec = _resolved_operation(command_operations, operation, request, contract)
    declared_verb = (spec.get("verb") or operation) if isinstance(spec, Mapping) else operation
    if (
        not isinstance(spec, Mapping)
        or not isinstance(request, Mapping)
        or request.get("object") != spec.get("object")
        or request.get("verb") != declared_verb
    ):
        raise DatabaseCommandRejected("DATABASE_OPERATION_NOT_OFFERED")
    # The request shape is the contract's own admitted schema; the declared
    # member set, types and closed-object rule are data, never a carrier table.
    if not admits_request(request, contract):
        raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    if bool(spec.get("subject")) != ("subject" in request) or (spec.get("subject") and not _present(request.get("subject"))):
        raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    if not spec.get("subject") and request.get("subject") is not None:
        raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    if bool(spec.get("query")) != ("query" in request) or (spec.get("query") and not _present(request.get("query"))):
        raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    # An option the declared operation does not offer is not applicable; only a
    # malformed value for an offered option is an envelope rejection. A declared
    # `formats: true` admits any named format the carrier offers (the
    # observation's circuit view), exactly as a declared format list restricts it.
    if "namespace" in request and not _present(request.get("namespace")):
        raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    if "scenario" in request:
        if not spec.get("scenario"):
            raise DatabaseCommandRejected("OPTION_NOT_APPLICABLE")
        if not _present(request.get("scenario")):
            raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    if "as" in request:
        if not spec.get("views"):
            raise DatabaseCommandRejected("OPTION_NOT_APPLICABLE")
        if not _present(request.get("as")):
            raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    if "display" in request and spec.get("display") is not True:
        raise DatabaseCommandRejected("OPTION_NOT_APPLICABLE")
    if "inputType" in request and spec.get("inputType") is not True:
        raise DatabaseCommandRejected("OPTION_NOT_APPLICABLE")
    if "observationAltitudes" in request and spec.get("observationAltitudes") is not True:
        raise DatabaseCommandRejected("OPTION_NOT_APPLICABLE")
    if "format" in request:
        if not spec.get("formats"):
            raise DatabaseCommandRejected("OPTION_NOT_APPLICABLE")
        if not _present(request.get("format")):
            raise DatabaseCommandRejected("DATABASE_COMMAND_REJECTED")
    views = spec.get("views")
    if isinstance(views, list) and "as" in request and request.get("as") not in views:
        raise DatabaseCommandRejected("CAPABILITY_VIEW_NOT_OFFERED")
    formats = spec.get("formats")
    if isinstance(formats, list) and "format" in request and request.get("format") not in formats:
        raise DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED")
    # `formats: true` admits the declared document's rendering styles and the
    # named presentations the operation vocabulary offers (an operation that
    # declares a reader); any other name is refused with the declared format
    # code rather than rendering another document.
    if spec.get("formats") is True and "format" in request:
        if (not is_format_style(request.get("format"), contract)
                and _named_presentation_operation(command_operations, request.get("format")) is None):
            raise DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED")
    # Only the narrated view is formatted. A retained circuit is delivered as the
    # publication retains it, so a format there is refused rather than ignored.
    if isinstance(formats, list) and "format" in request and (request.get("as") or command_operations.get("defaultView")) != "meaning":
        raise DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED")
    if spec.get("input") == "required" and "input" not in request:
        raise DatabaseCommandRejected("CAPABILITY_INPUT_REQUIRED")
    if spec.get("input") == "rejected" and "input" in request:
        raise DatabaseCommandRejected(
            "PREPARATION_INPUT_NOT_OFFERED" if operation == "prepare" else "OPERATION_INPUT_NOT_OFFERED"
        )
    return dict(request)


def execute_database_command(
    envelope: Mapping[str, Any],
    *,
    sda_root: Path,
    data_access: DataAccess,
    session_evidence: ReadSessionEvidence,
    read_query: Callable[..., dict[str, Any]],
    command_operations: Mapping[str, Any] | None = None,
    on_observation: Callable[[Mapping[str, Any]], None] | None = None,
    output_context: Mapping[str, Any] | None = None,
    cli_invocation_contract: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Execute one closed command envelope through declared reads and the carrier."""

    authority = command_operations if command_operations is not None else read_command_operations(data_access)
    contract = (cli_invocation_contract if cli_invocation_contract is not None
                else read_cli_invocation_contract(data_access))
    request = validate_database_command(envelope, authority, contract)
    spec = _resolved_operation(authority, envelope.get("operation"), request, contract)
    if not isinstance(spec, Mapping):
        raise DatabaseCommandRejected("DATABASE_OPERATION_NOT_OFFERED")
    # The operation's declared execution class selects the carrier mechanism: an
    # invocation executes the selected capability, a declared read serves the
    # operation's declared reader. No verb names a mechanism here.
    execution = spec.get("execution") if isinstance(spec.get("execution"), str) else "declared-read"
    if execution == "invocation":
        observed_plan: dict[str, Any] = {}
        captures_plan = spec.get("formats") is not None
        # The operation row may declare a stop: the carrier returns the running
        # state once it carries the declared member, and the invocation stops
        # there (the declared compile-only verb stops at the compiled plan
        # before any dispatch). The stop is declared data, never a request
        # member or a flag.
        declared_stop = spec.get("stopWhen")
        stop_when_state_member = (
            declared_stop.get("stateMember")
            if isinstance(declared_stop, Mapping) and isinstance(declared_stop.get("stateMember"), str)
            else None
        )

        def capture_plan(state: Mapping[str, Any]) -> None:
            if "plan" not in observed_plan:
                observed_plan["plan"] = copy.deepcopy(state)

        result = invoke_declared_capability_in_session(
            request=request,
            read_query=read_query,
            data_access=data_access,
            sda_root=sda_root,
            session_evidence=session_evidence,
            on_observation=on_observation,
            on_plan=capture_plan if captures_plan else None,
            stop_when_state_member=stop_when_state_member,
            output_context=output_context,
        )
        if captures_plan and request.get("format") is not None:
            return _apply_observation_presentation(
                request,
                authority,
                result,
                observed_plan.get("plan"),
                contract=contract,
                sda_root=sda_root,
                data_access=data_access,
                session_evidence=session_evidence,
                read_query=read_query,
            )
        return result
    return _serve_reader_operation(
        request,
        authority,
        contract=contract,
        sda_root=sda_root,
        data_access=data_access,
        session_evidence=session_evidence,
        read_query=read_query,
    )


def _apply_observation_presentation(
    request: Mapping[str, Any],
    authority: Mapping[str, Any],
    result: dict[str, Any],
    plan: Mapping[str, Any] | None,
    *,
    contract: Mapping[str, Any],
    sda_root: Path,
    data_access: DataAccess,
    session_evidence: ReadSessionEvidence,
    read_query: Callable[..., dict[str, Any]],
) -> dict[str, Any]:
    """Serve the declared presentation a named observation format selects.

    The format names a declared operation; that operation's declared reader is
    served over this observation's own captured plan and testimony without
    executing the subject again, and the declared display transformation emits
    the presentation document (the declared frames). The domain payload is never
    substituted for the declared presentation.
    """

    named = str(request.get("format"))
    operation = _named_presentation_operation(authority, named)
    if operation is None:
        if is_format_style(named, contract):
            return result
        raise DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED")
    spec = authority["operations"][named]
    if not isinstance(spec, Mapping):
        raise DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED")
    outcome = result.get("outcome") if isinstance(result.get("outcome"), Mapping) else None
    if not isinstance(outcome, dict):
        raise RuntimeError("OBSERVATION_OUTCOME_NOT_RESOLVED")
    observation_result = outcome.get("result") if isinstance(outcome.get("result"), Mapping) else None
    presentation_request: dict[str, Any] = {
        "object": spec.get("object") if isinstance(spec.get("object"), str) else "capability",
        "verb": spec.get("verb") if isinstance(spec.get("verb"), str) else named,
        "subject": copy.deepcopy(request.get("subject")),
    }
    if request.get("namespace") is not None:
        presentation_request["namespace"] = copy.deepcopy(request["namespace"])
    served = _serve_reader_operation(
        presentation_request,
        authority,
        contract=contract,
        sda_root=sda_root,
        data_access=data_access,
        session_evidence=session_evidence,
        read_query=read_query,
        testimony=observation_result if isinstance(observation_result, Mapping) else None,
        plan=plan,
    )
    served_outcome = served.get("outcome") if isinstance(served.get("outcome"), Mapping) else None
    if not isinstance(served_outcome, Mapping):
        raise RuntimeError("DECLARED_PRESENTATION_NOT_SERVED:" + named)
    if served_outcome.get("display") is not None:
        outcome["display"] = copy.deepcopy(served_outcome["display"])
    served_result = served_outcome.get("result")
    if isinstance(served_result, Mapping):
        nested = served_result.get("outcome")
        outcome["circuitView"] = copy.deepcopy(nested if isinstance(nested, Mapping) else served_result)
    return result


def _serve_reader_operation(
    request: Mapping[str, Any],
    authority: Mapping[str, Any],
    *,
    contract: Mapping[str, Any],
    sda_root: Path,
    data_access: DataAccess,
    session_evidence: ReadSessionEvidence,
    read_query: Callable[..., dict[str, Any]],
    testimony: Mapping[str, Any] | None = None,
    plan: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    authorities_from = len(data_access.assembled_authorities)
    spec = _declared_operation(authority, request, contract)
    if not isinstance(spec, Mapping):
        raise RuntimeError("DATABASE_OPERATION_NOT_OFFERED")
    verb = str(request.get("verb"))
    selected_scenario_id = request.get("scenario")
    if selected_scenario_id is None and isinstance(request.get("input"), Mapping):
        candidate = request["input"].get("scenarioId")
        selected_scenario_id = candidate if isinstance(candidate, str) else None
    selection: dict[str, Any] = {"capabilityId": request.get("subject")}
    if request.get("namespace") is not None:
        selection["namespaceId"] = request["namespace"]
    if selected_scenario_id is not None:
        selection["scenarioId"] = selected_scenario_id
    view = request.get("as") or authority.get("defaultView")
    reader_capability = _declared_reader(spec, view)
    if not isinstance(reader_capability, str):
        raise RuntimeError("CAPABILITY_READER_NOT_DECLARED:" + verb)
    bundle = read_authority(data_access, {"capabilityId": reader_capability}, retain_objects=False, documents=False)
    root_recordsets = bundle.authority.get("recordsets")
    if not isinstance(root_recordsets, list) or not root_recordsets or not root_recordsets[0]:
        raise RuntimeError("CAPABILITY_NOT_FOUND")
    selected = root_recordsets[0][0]
    # The declared request contract: a reader operation whose row declares a
    # request materializes that contract from its subject's execution (the
    # captured plan and testimony). An observation already executed its subject,
    # so the testimony it captured is served directly instead of executing
    # again. The carrier knows the declared builder, never the operation's verb.
    reader_request: dict[str, Any] | None = None
    declared_request = spec.get("request")
    if isinstance(declared_request, Mapping):
        if declared_request.get("build") != "executed-testimony":
            raise RuntimeError("CAPABILITY_READER_REQUEST_NOT_RESOLVED:" + reader_capability)
        contract_id = declared_request.get("contractId")
        if not isinstance(contract_id, str):
            raise RuntimeError("CAPABILITY_READER_REQUEST_CONTRACT_NOT_DECLARED:" + reader_capability)
        subject_plan: Mapping[str, Any] | None = plan
        subject_outcome: Mapping[str, Any] | None = testimony
        if subject_outcome is None:
            execution = declared_request.get("execution")
            if not isinstance(execution, Mapping):
                raise RuntimeError("CAPABILITY_READER_REQUEST_EXECUTION_NOT_DECLARED:" + reader_capability)
            subject_request: dict[str, Any] = {
                "object": execution.get("object"),
                "verb": execution.get("verb"),
                "subject": request.get("subject"),
            }
            if request.get("input") is not None:
                subject_request["input"] = request["input"]
            if request.get("inputType") is not None:
                subject_request["inputType"] = request["inputType"]
            if request.get("namespace") is not None:
                subject_request["namespace"] = request["namespace"]
            if selected_scenario_id is not None:
                subject_request["scenario"] = selected_scenario_id
            # The trusted context stays its own member: a reader operation that
            # executes its subject under a context-bearing request carries the
            # context into that invocation, where the boot's gate verifies it;
            # it is never merged into the reader input.
            if request.get("trustedContext") is not None:
                subject_request["trustedContext"] = copy.deepcopy(request["trustedContext"])
            plan_holder: dict[str, Any] = {}

            def capture_plan(state: Mapping[str, Any]) -> None:
                canonical = state.get("canonicalGraph") if isinstance(state, Mapping) else None
                if isinstance(canonical, Mapping) and "graph" not in plan_holder:
                    plan_holder["graph"] = canonical

            subject_result = invoke_declared_capability_in_session(
                request=subject_request,
                read_query=read_query,
                data_access=data_access,
                sda_root=sda_root,
                session_evidence=session_evidence,
                on_plan=capture_plan,
            )
            subject_outcome = subject_result.get("outcome", {}).get("result")
            subject_plan = plan_holder.get("graph")
        reader_request = _build_executed_testimony_request(
            contract_id, request.get("subject"), selected_scenario_id, subject_outcome, subject_plan
        )
    reader_input: dict[str, Any]
    if reader_request is not None:
        reader_input = reader_request
    else:
        reader_input = {}
        if request.get("subject") is not None:
            # The reader's declared request names the subject by its own entity,
            # declared on the operation row.
            subject_field = spec.get("subjectField")
            if not isinstance(subject_field, str) or not subject_field:
                raise RuntimeError("CAPABILITY_READER_SUBJECT_FIELD_NOT_DECLARED:" + verb)
            reader_input[subject_field] = request["subject"]
        if request.get("query") is not None:
            reader_input["query"] = request["query"]
        if selection.get("namespaceId") is not None:
            reader_input["namespaceId"] = selection["namespaceId"]
        if selected_scenario_id is not None:
            reader_input["scenarioId"] = selected_scenario_id
        # A declared reader operation may carry the canonical command input (for
        # example the authored change document of provider set).
        if request.get("input") is not None:
            reader_input["input"] = request["input"]
        declared_input = request.get("input")
        if isinstance(declared_input, Mapping) and isinstance(declared_input.get("viewId"), str):
            reader_input["viewId"] = declared_input["viewId"]
        # The operation's declared reader-input projection fixes the members the
        # declared read expects; a view entry may declare its own projection.
        _apply_input_projection(reader_input, spec.get("readerInputProjection"))
        view_projections = spec.get("viewInputProjection")
        if isinstance(view, str) and isinstance(view_projections, Mapping):
            _apply_input_projection(reader_input, view_projections.get(view))
    graph_source: dict[str, Any] = copy.deepcopy(dict(bundle.graph_source))
    graph_source["input"] = reader_input
    context = CarrierContext(sda_root=sda_root, data_access=data_access, host={"readQuery": read_query})
    outcome = execute_declared_capability(DECLARED_GRAPH_RUNNER, graph_source, context)
    if isinstance(outcome, Mapping) and (
        outcome.get("disposition") == "failed" or outcome.get("code") == "CELL_EXECUTION_FAILED"
    ):
        raise RuntimeError(_outcome_failure_message(outcome) or "DECLARED_READ_FAILED")
    # The declared display projection: the reader capability's own CLI interface
    # names a declared transformation, and the declared expression builds the
    # sfx-display-document.v1 document from the declared authority and the read's
    # outcome. A reader operation's declared display is its reading; the carrier
    # composes no document of its own.
    cli = read_cli_configuration(bundle)
    display: dict[str, Any] | None = None
    interfaces = graph_source.get("interfaceAuthority")
    if isinstance(interfaces, Mapping):
        for declared in interfaces.get("interfaces") or []:
            if isinstance(declared, Mapping) and declared.get("kind") == "cli":
                configuration = declared.get("configuration")
                if isinstance(configuration, Mapping) and isinstance(configuration.get("display"), Mapping):
                    display = copy.deepcopy(dict(configuration["display"]))
    if display is None and isinstance(cli.get("display"), Mapping):
        display = copy.deepcopy(dict(cli["display"]))
    display_projection: dict[str, Any] | None = None
    if isinstance(display, Mapping) and isinstance(display.get("transformationId"), str):
        for transformation in graph_source.get("semanticTransformations") or []:
            if isinstance(transformation, Mapping) and transformation.get("id") == display["transformationId"]:
                reading = derive_reading(cli.get("readings"), request.get("observationAltitudes"))
                document = evaluate(transformation.get("expression"), {
                    "selection": copy.deepcopy(selection),
                    "selected": copy.deepcopy(dict(selected)),
                    "scenarioInput": copy.deepcopy(reader_input),
                    "authority": copy.deepcopy(graph_source),
                    "plan": None,
                    "execution": copy.deepcopy(outcome),
                    "reading": reading,
                    "view": view,
                })
                display_projection = {"document": document, "as": display.get("as", "json")}
                break
    evidence: dict[str, Any] = {
        "authoritySource": "DATABASE",
        "bodyStorage": "NOT_REQUESTED",
        "managedAdmission": "NOT_REQUESTED",
        "snapshotId": bundle.authority.get("snapshotId"),
        "projectionDigest": bundle.authority.get("projectionDigest"),
        "viewDefinitionDigest": bundle.authority.get("viewDefinitionDigest"),
        "authorities": authorities_since(data_access, authorities_from),
        "readSession": session_evidence.as_dict(),
    }
    provider_object = spec.get("object") == "provider"
    return {
        "disposition": "terminated",
        "outcome": {
            "capabilityId": reader_capability if provider_object else (selection.get("capabilityId") or reader_capability),
            "scenarioId": selected.get("scenario_id"),
            "result": outcome,
            "executions": [],
            "observations": [],
            **({"providerId": request["subject"]} if provider_object and request.get("subject") is not None else {}),
            **({"view": view} if isinstance(spec.get("views"), list) else {}),
            **({"display": display_projection} if display_projection else ({"display": display} if display else {})),
            "evidence": evidence,
        },
    }


def _outcome_failure_message(outcome: Mapping[str, Any]) -> str | None:
    nested = outcome.get("error")
    candidates: tuple[Mapping[str, Any], ...] = (nested,) if isinstance(nested, Mapping) else (outcome,)
    for candidate in candidates:
        for key in ("message", "errorCode", "code"):
            value = candidate.get(key)
            if isinstance(value, str) and value:
                return value
    return None
