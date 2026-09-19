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

from .authority_read import read_authority
from .data_access import DataAccess, content_bytes
from .database_read_session import ReadSessionEvidence
from .declared_operation_carrier import CarrierContext, execute_declared_capability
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
COMMAND_OPERATIONS_AUTHORITY_ID = "sda-node-command-operations.v1"
COMMAND_OPERATIONS_READ_ID = "provider-authority"

_REQUEST_FIELDS = (
    "object", "verb", "subject", "namespace", "input", "inputType", "query",
    "as", "scenario", "format", "display", "observationAltitudes",
)

# The declared display document's rendering styles. A named format outside this
# set is a declared presentation the operation vocabulary must offer: an
# operation that declares a reader of its own (the observation's circuit view).
_DECLARED_FORMAT_STYLES = ("text", "markdown")


def _named_presentation_operation(command_operations: Mapping[str, Any], name: object) -> str | None:
    if not isinstance(name, str):
        return None
    operations = command_operations.get("operations") if isinstance(command_operations, Mapping) else None
    spec = operations.get(name) if isinstance(operations, Mapping) else None
    reader = spec.get("reader") if isinstance(spec, Mapping) else None
    return name if isinstance(reader, str) and reader else None


def _declared_operation(command_operations: Mapping[str, Any], request: object) -> Mapping[str, Any] | None:
    """The declared spec for a request, resolved by the pair (object, verb).

    A row may be keyed object-qualified while carrying the entity verb the
    request uses; a row without a verb member is its own verb.
    """

    operations = command_operations.get("operations") if isinstance(command_operations, Mapping) else None
    if not isinstance(operations, Mapping) or not isinstance(request, Mapping):
        return None
    for key, candidate in operations.items():
        if not isinstance(candidate, Mapping):
            continue
        if candidate.get("object") != request.get("object"):
            continue
        if (candidate.get("verb") or key) != request.get("verb"):
            continue
        return candidate
    return None


class DatabaseCommandRejected(RuntimeError):
    """A command envelope the declared vocabulary does not admit."""


def read_command_operations(data_access: DataAccess) -> dict[str, Any]:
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


def validate_database_command(envelope: object, command_operations: Mapping[str, Any]) -> dict[str, Any]:
    operations = command_operations.get("operations")
    if not isinstance(operations, Mapping):
        raise DatabaseCommandRejected("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED")
    if (
        not isinstance(envelope, Mapping)
        or envelope.get("deliveryType") != "sfx-command-delivery.v1"
        or not all(key in ("deliveryType", "operation", "request") for key in envelope)
    ):
        raise DatabaseCommandRejected("DELIVERY_PROTOCOL_REJECTED")
    request = envelope.get("request")
    operation = envelope.get("operation")
    spec = _declared_operation(command_operations, request)
    declared_verb = (spec.get("verb") or operation) if isinstance(spec, Mapping) else operation
    if (
        not isinstance(spec, Mapping)
        or not isinstance(request, Mapping)
        or request.get("object") != spec.get("object")
        or request.get("verb") != declared_verb
    ):
        raise DatabaseCommandRejected("DATABASE_OPERATION_NOT_OFFERED")
    if not all(key in _REQUEST_FIELDS for key in request):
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
        if (request.get("format") not in _DECLARED_FORMAT_STYLES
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
) -> dict[str, Any]:
    """Execute one closed command envelope through declared reads and the carrier."""

    authority = command_operations if command_operations is not None else read_command_operations(data_access)
    request = validate_database_command(envelope, authority)
    verb = str(request["verb"])
    if verb in ("invoke", "observe"):
        observed_plan: dict[str, Any] = {}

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
            on_plan=capture_plan if verb == "observe" else None,
        )
        if verb == "observe" and request.get("format") is not None:
            return _apply_observation_presentation(
                request,
                authority,
                result,
                observed_plan.get("plan"),
                sda_root=sda_root,
                data_access=data_access,
                read_query=read_query,
            )
        return result
    return _execute_reader_operation(
        request,
        authority,
        sda_root=sda_root,
        data_access=data_access,
        session_evidence=session_evidence,
        read_query=read_query,
    )


def _apply_observation_presentation(
    request: Mapping[str, Any],
    authority: Mapping[str, Any],
    result: dict[str, Any],
    plan: object,
    *,
    sda_root: Path,
    data_access: DataAccess,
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
        if named in _DECLARED_FORMAT_STYLES:
            return result
        raise DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED")
    reader_capability = authority["operations"][named]["reader"]
    bundle = read_authority(data_access, {"capabilityId": reader_capability}, retain_objects=False, documents=False)
    graph_source: dict[str, Any] = copy.deepcopy(dict(bundle.graph_source))
    outcome = result.get("outcome") if isinstance(result.get("outcome"), Mapping) else None
    if not isinstance(outcome, dict):
        raise RuntimeError("OBSERVATION_OUTCOME_NOT_RESOLVED")
    observation_result = outcome.get("result") if isinstance(outcome.get("result"), Mapping) else {}
    plan_graph = plan.get("canonicalGraph") if isinstance(plan, Mapping) else None
    planned_cells = [
        {"cellId": cell.get("cellId"), "parentCellId": cell.get("parentCellId"), "altitude": cell.get("altitude")}
        for cell in (plan_graph.get("cells") or [])
        if isinstance(cell, Mapping)
    ] if isinstance(plan_graph, Mapping) else []
    graph_source["input"] = {
        "contractId": "circuit-view-request.v1",
        "payload": {
            "capabilityId": request.get("subject"),
            "cellTestimony": observation_result.get("cellTestimony") or [],
            "edgeTestimony": observation_result.get("edgeTestimony") or [],
            "plannedCells": planned_cells,
        },
    }
    context = CarrierContext(sda_root=sda_root, data_access=data_access, host={"readQuery": read_query})
    presentation = execute_declared_capability("run-declared-graph", graph_source, context)
    if isinstance(presentation, Mapping) and (
        presentation.get("disposition") == "failed" or presentation.get("code") == "CELL_EXECUTION_FAILED"
    ):
        raise RuntimeError(_outcome_failure_message(presentation) or "DECLARED_PRESENTATION_FAILED")
    # The reader's declared display is its reading: the declared transformation
    # builds the presentation document from the read's own outcome.
    cli = read_cli_configuration(bundle)
    display: Mapping[str, Any] | None = None
    interface = graph_source.get("interfaceAuthority")
    if isinstance(interface, Mapping):
        for declared in interface.get("interfaces") or []:
            if isinstance(declared, Mapping) and declared.get("kind") == "cli":
                configuration = declared.get("configuration")
                if isinstance(configuration, Mapping) and isinstance(configuration.get("display"), Mapping):
                    display = configuration["display"]
    if display is None and isinstance(cli.get("display"), Mapping):
        display = cli["display"]
    if isinstance(display, Mapping) and isinstance(display.get("transformationId"), str):
        for transformation in graph_source.get("semanticTransformations") or []:
            if isinstance(transformation, Mapping) and transformation.get("id") == display["transformationId"]:
                document = evaluate(transformation.get("expression"), {
                    "selection": {"capabilityId": request.get("subject")},
                    "selected": {},
                    "scenarioInput": copy.deepcopy(graph_source.get("input")),
                    "authority": copy.deepcopy(graph_source),
                    "plan": None,
                    "execution": copy.deepcopy(presentation),
                    "reading": "default",
                    "view": named,
                })
                outcome["display"] = {"document": document, "as": display.get("as", "json")}
                break
    if isinstance(presentation, Mapping):
        nested = presentation.get("outcome")
        outcome["circuitView"] = copy.deepcopy(nested if isinstance(nested, Mapping) else presentation)
    return result


def _execute_reader_operation(
    request: Mapping[str, Any],
    authority: Mapping[str, Any],
    *,
    sda_root: Path,
    data_access: DataAccess,
    session_evidence: ReadSessionEvidence,
    read_query: Callable[..., dict[str, Any]],
) -> dict[str, Any]:
    operations = authority["operations"]
    verb = str(request["verb"])
    spec = _declared_operation(authority, request)
    if not isinstance(spec, Mapping):
        raise RuntimeError("DATABASE_OPERATION_NOT_OFFERED")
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
    readers = spec.get("readers")
    reader_capability = readers.get(view) if isinstance(readers, Mapping) else None
    if not isinstance(reader_capability, str):
        reader_capability = spec.get("reader")
    if not isinstance(reader_capability, str):
        raise RuntimeError("CAPABILITY_READER_NOT_DECLARED:" + verb)
    bundle = read_authority(data_access, {"capabilityId": reader_capability}, retain_objects=False, documents=False)
    root_recordsets = bundle.authority.get("recordsets")
    if not isinstance(root_recordsets, list) or not root_recordsets or not root_recordsets[0]:
        raise RuntimeError("CAPABILITY_NOT_FOUND")
    selected = root_recordsets[0][0]
    # The live ancestor-walk circuit is a reading of one execution: the command
    # executes its subject exactly as invoke does, captures the compiled plan
    # and the testimony, and serves the declared circuit read over them. The
    # declared reader names the request contract its own port requires
    # (circuit-view-request.v1: identity, testimony and plan).
    circuit_request: dict[str, Any] | None = None
    if verb == "circuit" and reader_capability == "read-capability-circuit":
        subject_request: dict[str, Any] = {
            "object": "capability",
            "verb": "invoke",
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
        plan_graph = plan_holder.get("graph")
        planned_cells = [
            {"cellId": cell.get("cellId"), "parentCellId": cell.get("parentCellId"), "altitude": cell.get("altitude")}
            for cell in ((plan_graph.get("cells") or []) if isinstance(plan_graph, Mapping) else [])
            if isinstance(cell, Mapping)
        ] if isinstance(plan_graph, Mapping) else []
        cell_testimony = subject_outcome.get("cellTestimony") if isinstance(subject_outcome, Mapping) else None
        edge_testimony = subject_outcome.get("edgeTestimony") if isinstance(subject_outcome, Mapping) else None
        payload: dict[str, Any] = {
            "capabilityId": request.get("subject"),
            "cellTestimony": cell_testimony if isinstance(cell_testimony, list) else [],
            "edgeTestimony": edge_testimony if isinstance(edge_testimony, list) else [],
            "plannedCells": planned_cells,
        }
        if selected_scenario_id is not None:
            payload["scenarioId"] = selected_scenario_id
        circuit_request = {"contractId": "circuit-view-request.v1", "payload": payload}
    reader_input: dict[str, Any]
    if circuit_request is not None:
        reader_input = circuit_request
    else:
        reader_input = {}
        if request.get("subject") is not None:
            # The reader's declared request names the subject by its own entity:
            # a provider read receives providerId, a capability read capabilityId.
            reader_input["providerId" if spec.get("object") == "provider" else "capabilityId"] = request["subject"]
        if request.get("query") is not None:
            reader_input["query"] = request["query"]
        if selection.get("namespaceId") is not None:
            reader_input["namespaceId"] = selection["namespaceId"]
        if selected_scenario_id is not None:
            reader_input["scenarioId"] = selected_scenario_id
        if verb == "circuit" or (verb == "reveal" and view == "circuit"):
            reader_input["operation"] = "circuit"
        if verb == "artifact":
            reader_input["operation"] = "artifact"
            reader_input["artifactDigest"] = request["subject"]
        # A declared reader operation may carry the canonical command input (for
        # example the authored change document of provider set).
        if request.get("input") is not None:
            reader_input["input"] = request["input"]
        declared_input = request.get("input")
        if isinstance(declared_input, Mapping) and isinstance(declared_input.get("viewId"), str):
            reader_input["viewId"] = declared_input["viewId"]
    graph_source: dict[str, Any] = copy.deepcopy(dict(bundle.graph_source))
    graph_source["input"] = reader_input
    context = CarrierContext(sda_root=sda_root, data_access=data_access, host={"readQuery": read_query})
    outcome = execute_declared_capability("run-declared-graph", graph_source, context)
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
            **({"view": view} if verb == "reveal" else {}),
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
