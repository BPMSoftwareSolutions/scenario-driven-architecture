"""The Python bootstrap entry: one end-to-end invocation of a declared capability.

It owns the boot's irreducible mechanics -- runtime configuration read, database
connection, one pinned read session, the declared authority reads, and the
carrier that resolves the declared operations to platform mechanics. The
declared meaning lives in rows; this function chooses none of it.
"""

from __future__ import annotations

from .command_output import resolve_output

from .command_timeline import span

import copy
import json
import time
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from scenario_kernel.adapters.semantic_transformation_evaluator import evaluate
from scenario_kernel.platform.execution_graph import realized_graph_digest
from scenario_kernel.platform.execution_graph_captured import execution_graph_captured_record
from scenario_kernel.platform.governed_effect_ports import create_governed_effect_context
from scenario_kernel.adapters.semantic_execution_graph_execution_provider import realize_overlay
from .mechanic_registry import read_python_mechanic_registry, resolve_effect_ports

from .authority_read import AuthorityBundle, authorities_since, read_authority
from .credential_realization import create_platform_credential_store_realization
from .data_access import DataAccess, content_bytes, create_data_access
from .database_connect_boundary import connection_string, create_database_connect_boundary
from .database_read_session import ReadQuerySession, ReadSessionEvidence, with_database_read_session
from .declared_operation_carrier import DECLARED_GRAPH_RUNNER, CarrierContext, execute_declared_capability
from .delivery_read import read_execution_delivery
from .observation import (
    create_testimony_sink,
    failure_testimony_record,
    observation_timestamp,
    stamp_execution_fact,
)
from .runtime_configuration import KernelBootConfiguration
from .trusted_invocation_authority import (
    TRUSTED_CONTEXT_INVALID,
    trusted_invocation_request_digest,
    verification_from_environment,
    verify_trusted_invocation,
)


# The declared read that resolves a projected application reference
# (`{ref, digest}`) to the selected AUTHORITY's document bytes. The ref stays
# opaque; the boot names the declared read seam, never an estate namespace.
PROJECTED_APPLICATION_DOCUMENT_READ_ID = "projected-application-document"


def create_declared_application_resolver(
    data_access: DataAccess,
) -> Callable[[str, str], dict[str, object] | None]:
    """The host seam the projected capability invocation port resolves through."""

    def resolve(reference: str, digest: str) -> dict[str, object] | None:
        result = data_access.read(
            PROJECTED_APPLICATION_DOCUMENT_READ_ID,
            {"ref": reference, "digest": digest},
            {"rowLimit": 1},
        )
        recordsets = result.get("recordsets") if isinstance(result, Mapping) else None
        if not isinstance(recordsets, list) or not recordsets:
            return None
        first = recordsets[0]
        if not isinstance(first, list) or not first or not isinstance(first[0], Mapping):
            return None
        document = json.loads(content_bytes(first[0].get("content_bytes")).decode("utf-8"))
        if not isinstance(document, dict):
            raise RuntimeError("PROJECTED_APPLICATION_DOCUMENT_NOT_OBJECT")
        return {str(key): value for key, value in document.items()}

    return resolve


class CapabilityInputError(RuntimeError):
    pass


def _object(value: object) -> bool:
    return isinstance(value, dict)


def read_cli_configuration(bundle: AuthorityBundle) -> dict[str, Any]:
    """The capability's own CLI interface configuration: input mapping, display."""

    interface = bundle.graph_source.get("interfaceAuthority")
    if isinstance(interface, Mapping):
        for declared in interface.get("interfaces") or []:
            if isinstance(declared, Mapping) and declared.get("kind") == "cli":
                configuration = declared.get("configuration")
                if isinstance(configuration, Mapping):
                    return dict(configuration)
    records = _interface_records(bundle)
    for record in records:
        source_path = record.get("source_path")
        if not isinstance(source_path, str) or not source_path.endswith("interfaces.authority.json"):
            continue
        content = record.get("content_bytes")
        if not isinstance(content, Mapping) or not isinstance(content.get("base64"), str):
            continue
        try:
            document = json.loads(_decode_base64(str(content["base64"])))
        except (ValueError, TypeError):
            continue
        interfaces = document.get("interfaces") if isinstance(document, dict) else None
        if isinstance(interfaces, list):
            for declared in interfaces:
                if isinstance(declared, Mapping) and declared.get("kind") == "cli":
                    configuration = declared.get("configuration")
                    if isinstance(configuration, Mapping):
                        return dict(configuration)
    return {}


def _interface_records(bundle: AuthorityBundle) -> list[Mapping[str, Any]]:
    records: list[Mapping[str, Any]] = []
    recordsets = bundle.authority.get("recordsets")
    if isinstance(recordsets, list):
        for index in (1, 2):
            if len(recordsets) > index and isinstance(recordsets[index], list):
                records.extend(record for record in recordsets[index] if isinstance(record, Mapping))
    return records


def _decode_base64(value: str) -> str:
    import base64

    return base64.b64decode(value).decode("utf-8")


def derive_reading(readings: object, observation_altitudes: object) -> str:
    selected = observation_altitudes if isinstance(observation_altitudes, list) else []
    for entry in readings if isinstance(readings, list) else []:
        if not isinstance(entry, Mapping):
            continue
        reading = entry.get("reading")
        altitudes = entry.get("altitudes")
        if isinstance(reading, str) and isinstance(altitudes, list) and all(item in altitudes for item in selected):
            return reading
    return "default"


def _set_input_path(target: dict[str, Any], path: str, value: object) -> dict[str, Any]:
    segments = path.split(".")
    current = target
    for segment in segments[:-1]:
        if not _object(current.get(segment)):
            current[segment] = {}
        current = current[segment]
    current[segments[-1]] = value
    return target


def _build_canonical_input(declared: object, input_type: str, raw: object) -> dict[str, Any]:
    if not isinstance(declared, Mapping) or not isinstance(declared.get("contract"), str) or not isinstance(declared.get("path"), str):
        raise CapabilityInputError("CAPABILITY_INPUT_NOT_DECLARED")
    # The declared input types are the contract's, admitted with the request; a
    # typed scalar is coerced by its native primitive, and a type no primitive
    # coerces is refused.
    coerce = {"number": float, "boolean": lambda text: text is True or text == "true", "text": str}.get(input_type)
    if coerce is None:
        raise CapabilityInputError("CAPABILITY_INPUT_TYPE_NOT_OFFERED")
    value: object = coerce(raw)
    canonical = _set_input_path({"contractId": declared["contract"]}, declared["path"], value)
    fields = declared.get("fields")
    if isinstance(fields, Mapping):
        for path, default in fields.items():
            if isinstance(path, str):
                _set_input_path(canonical, path, default)
    return canonical


def _declared_input_mapping(declared: object) -> bool:
    return (
        isinstance(declared, Mapping)
        and isinstance(declared.get("contract"), str)
        and bool(declared["contract"])
        and isinstance(declared.get("path"), str)
        and bool(declared["path"])
    )


def _contract_catalog(graph_source: object) -> Mapping[str, Any] | None:
    """The declared contract catalog: the estate graph source carries its
    contract authorities; a compiled plan carrier carries the same shape as a
    catalog."""

    if not isinstance(graph_source, Mapping):
        return None
    for key in ("contractCatalog", "contractAuthorities"):
        catalog = graph_source.get(key)
        if isinstance(catalog, Mapping) and isinstance(catalog.get("contracts"), Mapping):
            return catalog
    return None


def _admit_canonical_input(graph_source: object, contract_id: str, value: object) -> None:
    """Admit the bound document through the same schema-contract capability the
    graph execution path enforces; a value the declared contract refuses never
    reaches a cell."""

    from scenario_kernel.platform.consumer import _plan_contract_admission

    catalog = _contract_catalog(graph_source)
    admits = _plan_contract_admission(
        {"contractCatalog": catalog if isinstance(catalog, Mapping) else {}}
    )
    if admits is None or not admits(contract_id, value):
        raise CapabilityInputError("CAPABILITY_INPUT_JSON_REJECTED: '" + contract_id + "'")


def _bind_json_input(declared: object, value: object, graph_source: object) -> dict[str, Any]:
    """Compose the canonical document from a parsed JSON value through the
    declared input mapping (contract, path, declared fields) and admit it."""

    contract = str(declared["contract"])
    path = str(declared["path"])
    if isinstance(value, Mapping) and value.get("contractId") == contract:
        canonical = copy.deepcopy(dict(value))
        _admit_canonical_input(graph_source, contract, canonical)
        return canonical
    if isinstance(value, Mapping):
        canonical: dict[str, Any] = {"contractId": contract}
        container = canonical
        for segment in path.split(".")[:-1]:
            if not _object(container.get(segment)):
                container[segment] = {}
            container = container[segment]
        for key, member in value.items():
            container[str(key)] = copy.deepcopy(member)
        canonical["contractId"] = contract
    else:
        canonical = _set_input_path({"contractId": contract}, path, copy.deepcopy(value))
    fields = declared.get("fields")
    if isinstance(fields, Mapping):
        for field_path, default in fields.items():
            if isinstance(field_path, str):
                _set_input_path(canonical, field_path, copy.deepcopy(default))
    _admit_canonical_input(graph_source, contract, canonical)
    return canonical


def _canonical_input(
    request: Mapping[str, Any],
    cli: Mapping[str, Any],
    graph_source: object = None,
    *,
    bind_declared_input: bool = True,
) -> object:
    if "input" not in request:
        return None
    return canonical_input_value(
        graph_source, cli.get("input"), request.get("inputType"), request["input"],
        {"bindDeclaredInput": bind_declared_input},
    )


def canonical_input_value(
    graph_source: object,
    declared: object,
    input_type: object,
    raw: object,
    options: Mapping[str, Any] | None = None,
) -> object:
    """One canonical input for the invocation, the entry every kernel carries
    (node ``canonicalInputValue``, C# ``CanonicalInputValue``, java
    ``canonicalInputValue``). A request that names JSON is bound through the
    capability's declared input mapping and admitted by its declared contract; a
    declared scalar type is placed at its declared path; without a declared
    mapping the parsed JSON value (or the typed scalar) passes verbatim. The
    binding and admission gate execution only: with ``bindDeclaredInput`` false
    (a compile-only stop) the parsed value is kept verbatim."""

    bind_declared_input = not (isinstance(options, Mapping) and options.get("bindDeclaredInput") is False)
    declared_input = declared
    input_type = input_type or (declared_input.get("type") if isinstance(declared_input, Mapping) else None) or "json"
    if input_type == "json":
        if isinstance(raw, str):
            try:
                value = json.loads(raw)
            except ValueError as error:
                if not bind_declared_input or not _declared_input_mapping(declared_input):
                    raise CapabilityInputError("CAPABILITY_INPUT_JSON_REJECTED") from error
                # An already-parsed JSON string is the scalar value itself, not raw text.
                value = raw
        else:
            value = copy.deepcopy(raw)
        if not bind_declared_input or not _declared_input_mapping(declared_input):
            return value
        return _bind_json_input(declared_input, value, graph_source)
    if not isinstance(raw, str):
        return copy.deepcopy(raw)
    if not isinstance(input_type, str):
        raise CapabilityInputError("CAPABILITY_INPUT_TYPE_NOT_OFFERED")
    return _build_canonical_input(declared_input, input_type, raw)


_PROCESS_INGRESS_SURFACE = "cli:process-delivery"
_PROCESS_INGRESS_CLASSIFICATION_BASIS = (
    "direct process delivery: no authenticated client and no caller-supplied label "
    "are captured at this surface"
)


def execution_ingress_capture_record(root_execution_id: str) -> dict[str, Any]:
    """The direct process-delivery ingress capture (R3).

    The admitting host captures the API surface at its authorized ingress; this
    is the process surface's own capture, emitted as a flat admission fact for
    root invocations at plan capture. No client is authenticated at this
    surface and no caller-supplied label travels with a direct process
    delivery, so the honest classification is ``UNKNOWN`` with its basis.
    Every ``execution-ingress.v1`` member is present, nulls explicitly.
    """

    return {
        "observationType": "execution-ingress-capture.v1",
        "rootExecutionId": root_execution_id,
        "surface": _PROCESS_INGRESS_SURFACE,
        "receiptRef": None,
        "authenticatedClientRef": None,
        "classification": "UNKNOWN",
        "classificationBasis": _PROCESS_INGRESS_CLASSIFICATION_BASIS,
        "callerSuppliedLabel": None,
    }


def execution_correlation_capture_record(
    root_execution_id: str, trusted_decision: Mapping[str, Any] | None
) -> dict[str, Any] | None:
    """The carried session's correlation capture (R4).

    An invocation that verified a trusted context holds the bounded allow
    decision and the session it validated; the session reference is captured
    as a first-class fact with the invocation's own root identity. Grouping
    only, never a causal edge. An invocation without a verified context, or a
    decision without a validated session, emits nothing.
    """

    if not isinstance(trusted_decision, Mapping):
        return None
    session = trusted_decision.get("session")
    if not isinstance(session, str) or not session:
        return None
    return {
        "observationType": "execution-correlation-capture.v1",
        "rootExecutionId": root_execution_id,
        "correlationRef": session,
    }


def root_admission_facts(
    canonical_graph: object, root_execution_id: str | None = None, trusted_decision: object = None
) -> list[dict[str, Any]]:
    """The root invocation's admission facts, unstamped and in emission order.

    The process-ingress capture, then the correlation capture where the trusted
    decision carries a validated session. None for a nested child (a carried
    root execution identity) or a graph with no identity to root the invocation
    under: a root is never synthesized.
    """

    if root_execution_id:
        return []
    graph_id = canonical_graph.get("graphId") if isinstance(canonical_graph, Mapping) else None
    if not isinstance(graph_id, str) or not graph_id:
        return []
    root_identity = f"execution:{graph_id}"
    facts = [execution_ingress_capture_record(root_identity)]
    correlation = execution_correlation_capture_record(
        root_identity, trusted_decision if isinstance(trusted_decision, Mapping) else None
    )
    if correlation is not None:
        facts.append(correlation)
    return facts


def _resolved_outcome(result: object) -> object:
    """The invocation's resolved outcome.

    The graph scheduler's record carries its terminal outcome as the
    ``outcome`` member; any other carrier result is itself the declared
    outcome (the ScenarioOutput law the request-named provider and the C#
    KernelEntry apply). This is the outcome document whose own declared
    contract the return fact carries where held.
    """

    if not isinstance(result, Mapping):
        return result
    return (
        result.get("outcome")
        if "cellTestimony" in result or "edgeTestimony" in result
        else result
    )


def execution_outcome_returned_record(
    result: object, root_execution_id: object
) -> dict[str, Any] | None:
    """The invocation's declared outcome resolved and captured (R8).

    The instance's own root rides flat - the carried root of a request-named
    nested child or the captured canonical graph's run default - and an
    execution whose root the runtime does not hold emits nothing rather than a
    synthesized root. The outcome contract identity is the resolved outcome's
    own declared contract where it holds one; the carrier disposition and
    outcome variant ride where the carrier holds them. A member genuinely not
    held stays absent, never synthesized. Process completion, exit zero, an
    idle stream and disconnection never produce this fact: it exists only
    where the invocation's declared result was captured, and its absence means
    no captured outcome and establishes nothing.
    """

    if not isinstance(root_execution_id, str) or not root_execution_id:
        return None
    fact: dict[str, Any] = {
        "observationType": "execution-outcome-returned.v1",
        "rootExecutionId": root_execution_id,
    }
    if isinstance(result, Mapping):
        outcome = _resolved_outcome(result)
        if isinstance(outcome, Mapping):
            contract_id = outcome.get("contractId")
            if isinstance(contract_id, str) and contract_id:
                fact["outcomeContractId"] = contract_id
        disposition = result.get("disposition")
        if isinstance(disposition, str) and disposition:
            fact["disposition"] = disposition
        variant = result.get("outcomeVariant")
        if isinstance(variant, str) and variant:
            fact["outcomeVariant"] = variant
    return fact


def invoke_declared_capability_in_session(
    *,
    request: Mapping[str, Any],
    read_query: Callable[..., dict[str, Any]],
    data_access: DataAccess,
    sda_root: Path,
    session_evidence: ReadSessionEvidence,
    on_observation: Callable[[Mapping[str, Any]], None] | None = None,
    on_testimony: Callable[[Mapping[str, Any]], None] | None = None,
    on_plan: Callable[[Mapping[str, Any]], None] | None = None,
    stop_when_state_member: str | None = None,
    output_context: Mapping[str, Any] | None = None,
    invocation_chain: tuple[str, ...] | None = None,
    execute_declared_change: Callable[..., Mapping[str, Any]] | None = None,
    root_execution_id: str | None = None,
    vault_locator_bindings: Mapping[str, str] | None = None,
    provider_authority_path: object = None,
    clock: Callable[[], str] | None = None,
) -> dict[str, Any]:
    """One invocation after the ground has opened its pinned read session."""

    stamp_fact: Callable[[Mapping[str, Any]], dict[str, Any]] = lambda fact: stamp_execution_fact(fact, clock)
    authorities_from = len(data_access.assembled_authorities)
    timings: dict[str, Any] = {"unit": "milliseconds", "queries": {}}

    def observe(value: Mapping[str, Any]) -> None:
        if on_observation is not None:
            try:
                on_observation(value)
            except Exception:  # noqa: BLE001 - observation is not execution authority
                pass

    def measure(name: str, work: Callable[[], Any]) -> Any:
        with span(name):
            started = time.perf_counter()
            observe(stamp_fact({"observationType": "delivery-phase", "phase": name, "status": "started",
                                          "observedAt": observation_timestamp(clock)}))
            try:
                value = work()
            except BaseException as error:
                observe(stamp_fact({"observationType": "delivery-phase", "phase": name, "status": "failed",
                                              "observedAt": observation_timestamp(clock)}))
                # The failure is attributable on the lane, not only on stderr:
                # the phase, the code and the bounded message travel as their
                # own declared failure testimony.
                observe(stamp_fact(failure_testimony_record(name, str(error), clock)))
                raise
            observe(stamp_fact({"observationType": "delivery-phase", "phase": name, "status": "completed",
                                          "observedAt": observation_timestamp(clock)}))
            timings[name] = (time.perf_counter() - started) * 1000.0
            return value

    delivery = measure("readExecutionDelivery", lambda: read_execution_delivery(data_access))
    selection: dict[str, Any] = {"capabilityId": request.get("subject"), "target": delivery["defaultTarget"]}
    request_scenario_id = request.get("scenarioId") or request.get("scenario")
    if request_scenario_id is not None:
        selection["scenarioId"] = request_scenario_id
    if request.get("namespace") is not None:
        selection["namespaceId"] = request["namespace"]
    bundle = measure(
        "readAuthority",
        lambda: read_authority(data_access, selection, retain_objects=False, documents=False,
                               timings=timings["queries"]),
    )
    cli = read_cli_configuration(bundle)
    root_recordsets = bundle.authority.get("recordsets")
    if not isinstance(root_recordsets, list) or not root_recordsets or not root_recordsets[0]:
        raise RuntimeError("CAPABILITY_NOT_FOUND")
    selected = root_recordsets[0][0]
    # The invocation's trusted context, when the request carries one, is
    # verified against the resolved framing before any operation runs: an
    # invalid context is a non-execution outcome. The verified context and its
    # decision travel on the carrier so a request-named nested invocation
    # inherits a narrowed reference; a request that carries none is unchanged.
    trusted_context: Mapping[str, Any] | None = None
    trusted_decision: Mapping[str, Any] | None = None
    if request.get("trustedContext") is not None:
        framing: dict[str, Any] = {"capabilityId": request.get("subject")}
        if selected.get("namespace_id") is not None:
            framing["namespace"] = selected.get("namespace_id")
        if selected.get("scenario_id") is not None:
            framing["scenarioId"] = selected.get("scenario_id")
        if request.get("verb") is not None:
            framing["operation"] = request.get("verb")
        decision = verify_trusted_invocation(
            trusted_context=request.get("trustedContext"),
            framing=framing,
            authority={
                "generation": bundle.authority.get("snapshotId"),
                "requestDigest": trusted_invocation_request_digest(request),
            },
            verification=verification_from_environment(),
        )
        if decision.get("disposition") != "allow":
            raise RuntimeError(decision.get("reason") or TRUSTED_CONTEXT_INVALID)
        trusted_context = request["trustedContext"]
        trusted_decision = decision
    # The binding and admission gate execution only: a declared compile-only stop
    # returns the compiled plan before any cell runs, and the compiled graph and
    # its digest are a function of the declared sources, never the invocation
    # input (U12), so the compile-only path keeps the parsed input verbatim.
    case_input = _canonical_input(
        request, cli, bundle.graph_source, bind_declared_input=stop_when_state_member is None
    )
    # The observed testimony is admitted by its declared altitude. The altitude
    # vocabulary is the interface's declared readings' altitude union; the
    # requested altitudes are admitted against it where the interface declares
    # one. The sink forwards the testimony whose altitude is selected and adds
    # the emission time; every published field is a declared field.
    observing = str(request.get("verb")) == "observe"
    selected_altitudes: set[str] | None = None
    plan_altitudes: dict[str, str | None] = {}
    coverage = {"all": False}
    if observing:
        declared_readings = cli.get("readings")
        vocabulary = {
            str(altitude)
            for entry in declared_readings
            if isinstance(entry, Mapping)
            for altitude in (entry.get("altitudes") if isinstance(entry.get("altitudes"), list) else [])
        } if isinstance(declared_readings, list) else set()
        requested = request.get("observationAltitudes") if isinstance(request.get("observationAltitudes"), list) else None
        if vocabulary and requested is not None and not set(requested) <= vocabulary:
            raise RuntimeError("CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED")
        selected_altitudes = set(requested) if requested is not None else set(vocabulary)

        def capture_altitudes(state: Mapping[str, Any]) -> None:
            graph = state.get("canonicalGraph")
            cells = graph.get("cells") if isinstance(graph, Mapping) else None
            if not isinstance(cells, list):
                return
            plan_altitudes.clear()
            for cell in cells:
                if isinstance(cell, Mapping) and isinstance(cell.get("cellId"), str):
                    altitude = cell.get("altitude")
                    plan_altitudes[str(cell["cellId"])] = altitude if isinstance(altitude, str) else None
            coverage["all"] = bool(plan_altitudes) and all(
                altitude in selected_altitudes for altitude in plan_altitudes.values()
            )
    else:
        def capture_altitudes(state: Mapping[str, Any]) -> None:
            return None
    graph_source: dict[str, Any] = copy.deepcopy(dict(bundle.graph_source))
    graph_source["input"] = case_input
    interface = graph_source.get("interfaceAuthority")
    display: Mapping[str, Any] | None = None
    if isinstance(interface, Mapping):
        for declared in interface.get("interfaces") or []:
            if isinstance(declared, Mapping) and declared.get("kind") == "cli":
                candidate = declared.get("configuration")
                if isinstance(candidate, Mapping) and isinstance(candidate.get("display"), Mapping):
                    display = candidate["display"]
    if display is None and isinstance(cli.get("display"), Mapping):
        display = cli["display"]
    output_experience = resolve_output({**(output_context if output_context is not None else {"envelope": True}),
        "displayRequested": request.get("display") is True,
        "displayAvailable": isinstance(display, Mapping) and bool(display.get("transformationId")) and any(
            isinstance(item, Mapping) and item.get("id") == display["transformationId"]
            for item in graph_source.get("semanticTransformations") or []),
        "formatRequested": request.get("format") is not None})
    captured: dict[str, Any] = {}
    record_failure: dict[str, Exception] = {}
    # The instance's own root as the invocation will stamp it on its facts: the
    # carried root of a request-named nested child, otherwise the captured
    # canonical graph's run default root. It stays unheld while the runtime
    # holds no root; a root is never synthesized from declared sources.
    instance_root: dict[str, str] = (
        {"value": root_execution_id}
        if isinstance(root_execution_id, str) and root_execution_id
        else {}
    )

    def capture(state: object, operation: Mapping[str, Any], binding: Mapping[str, Any] | None) -> None:
        if "plan" not in captured and isinstance(state, Mapping) and isinstance(state.get("canonicalGraph"), Mapping):
            captured["plan"] = state
            # The declared public circuit record travels the observation channel
            # once, at plan capture: after compile and before execution. A
            # canonical graph the record cannot be built from is kept and fails
            # the invocation once the carrier returns (the carrier's state seam
            # does not propagate), so it is never dropped silently.
            try:
                state_graph = state["canonicalGraph"]
                root_identity = root_execution_id or f"execution:{state_graph.get('graphId')}"
                record = execution_graph_captured_record(
                    state_graph,
                    state.get("canonicalGraphDigest"),
                    root_identity,
                )
            except Exception as error:  # noqa: BLE001 - kept and raised after the carrier returns
                record_failure["error"] = error
            else:
                instance_root.setdefault("value", root_identity)
                # The root's own admission evidence rides the observation channel
                # immediately before the graph-capture observation: the process
                # ingress capture, and the carried session's correlation capture
                # when this invocation verified a trusted context. A nested
                # child's admission is its own nested-capability-invocation fact
                # at the provider seam, so it emits neither here.
                for admission in root_admission_facts(state_graph, root_execution_id, trusted_decision):
                    observe(stamp_fact(admission))
                observe(stamp_fact(record))
            try:
                capture_altitudes(state)
            except Exception:  # noqa: BLE001 - state observation is not execution authority
                pass
            if on_plan is not None:
                try:
                    on_plan(state)
                except Exception:  # noqa: BLE001 - state observation is not execution authority
                    pass
        if "execution_configuration" not in captured and isinstance(binding, Mapping):
            configuration = binding.get("configuration")
            if isinstance(configuration, Mapping) and isinstance(configuration.get("overlayBindings"), list):
                captured["execution_configuration"] = configuration

    # One governed effect context per invocation: the credential binding port
    # mints a one-use binding the exchange port consumes on a later cell. The
    # host realization owns key custody; no key material is copied onto the
    # context, state, results or evidence.
    effect_context = create_governed_effect_context({"vaultLocatorBindings": vault_locator_bindings or {}})
    effect_context.credential_store_realization = create_platform_credential_store_realization()
    if execute_declared_change is None:
        from .declared_change_runner import create_declared_change_runner

        execute_declared_change = create_declared_change_runner()
    host = {
        "readQuery": read_query,
        "effects": resolve_effect_ports(sda_root, provider_authority_path),
        "effectContext": effect_context,
        "resolveDeclaredApplication": create_declared_application_resolver(data_access),
        "sessionEvidence": session_evidence,
        "dataAccess": data_access,
        "providerAuthorityPath": provider_authority_path,
        "executeDeclaredChange": execute_declared_change,
    }
    testimony_sink = on_testimony
    if observing and selected_altitudes is not None:
        testimony_sink = create_testimony_sink(
            selected_altitudes, plan_altitudes, lambda: coverage["all"], observe, clock
        )
    # The declared stop (`stopWhen.stateMember` on the operation row): the
    # carrier returns the running state once it carries the declared member, so
    # a compile-only verb stops at the compiled plan and no later operation
    # runs, so no provider executes and no effect happens. The stop is declared
    # data on the operation row, never a request member.
    stop_when: Callable[[object], bool] | None = None
    if stop_when_state_member is not None:
        stop_member = stop_when_state_member
        stop_when = lambda state: isinstance(state, Mapping) and isinstance(state.get(stop_member), Mapping)
    context = CarrierContext(
        sda_root=sda_root,
        data_access=data_access,
        delivery_target=delivery["defaultTarget"],
        on_state=capture,
        on_testimony=testimony_sink,
        on_observation=on_observation,
        root_execution_id=root_execution_id,
        host=host,
        mechanics=bundle.mechanics,
        stop_when=stop_when,
        invocation_chain=invocation_chain or (str(request.get("subject")),),
        trusted_context=trusted_context,
        trusted_decision=trusted_decision,
        provider_authority_path=provider_authority_path,
    )
    outcome = measure(
        "executeDeclaredGraph",
        lambda: execute_declared_capability(DECLARED_GRAPH_RUNNER, graph_source, context),
    )
    if stop_when_state_member is not None:
        # The output is the compiled circuit itself. A plan that did not compile
        # is a failure, never an empty or substitute circuit.
        compiled = outcome if isinstance(outcome, Mapping) else None
        plan_graph = compiled.get(stop_when_state_member) if compiled is not None else None
        plan_digest = compiled.get("canonicalGraphDigest") if compiled is not None else None
        if not isinstance(plan_graph, Mapping) or not isinstance(plan_digest, str) or not plan_digest:
            raise RuntimeError("CAPABILITY_PLAN_NOT_COMPILED")
        return {
            "disposition": "terminated",
            "outcome": {
                "capabilityId": selection.get("capabilityId"),
                "scenarioId": selected.get("scenario_id"),
                "result": execution_graph_captured_record(plan_graph, plan_digest),
                "evidence": {},
            },
        }
    if "error" in record_failure:
        raise record_failure["error"]
    # The declared observation projection: the planned-versus-observed overlay and
    # the observed story are declared authority (read-observation-projection). It
    # consumes the compiled plan, the declared execution authority rows and the
    # kernel testimony, and joins them on the declared semantic address; the boot
    # parses no id, composes no address and holds no ordering rule.
    observation_projection: Mapping[str, Any] | None = None
    if observing and output_experience["materialize"]["observationProjection"]:
        with span("observation-projection"):
            projection_bundle = read_authority(
                data_access, {"capabilityId": "read-observation-projection"}, retain_objects=False, documents=False
            )
            projection_source: dict[str, Any] = copy.deepcopy(dict(projection_bundle.graph_source))
            projection_plan = captured.get("plan") if isinstance(captured.get("plan"), Mapping) else {}
            projection_canonical = projection_plan.get("canonicalGraph") if isinstance(projection_plan, Mapping) else None
            outcome_mapping = outcome if isinstance(outcome, Mapping) else {}
            projection_source["input"] = {
                "contractId": "observation-projection-request.v1",
                "payload": {
                    "capabilityId": selection.get("capabilityId"),
                    "scenarioId": selected.get("scenario_id"),
                    "graphId": projection_canonical.get("graphId") if isinstance(projection_canonical, Mapping) else None,
                    "canonicalGraphDigest": (
                        projection_plan.get("canonicalGraphDigest")
                        if isinstance(projection_plan, Mapping)
                        else None
                    ) or outcome_mapping.get("canonicalGraphDigest"),
                    "observedPathDigest": outcome_mapping.get("observedPathDigest"),
                    "plan": {"canonicalGraph": projection_canonical},
                    "scenarios": graph_source.get("scenarios") or [],
                    "executionAuthorities": graph_source.get("executionAuthorities") or [],
                    "cellTestimony": outcome_mapping.get("cellTestimony") or [],
                    "edgeTestimony": outcome_mapping.get("edgeTestimony") or [],
                },
            }
            projection_context = CarrierContext(
                sda_root=sda_root,
                data_access=data_access,
                host={
                "readQuery": read_query,
        "effects": resolve_effect_ports(sda_root, provider_authority_path),
                "resolveDeclaredApplication": create_declared_application_resolver(data_access),
            },
                mechanics=projection_bundle.mechanics,
                provider_authority_path=provider_authority_path,
            )
            projection = execute_declared_capability(DECLARED_GRAPH_RUNNER, projection_source, projection_context)
            if isinstance(projection, Mapping) and (
                projection.get("disposition") == "failed" or projection.get("code") == "CELL_EXECUTION_FAILED"
            ):
                raise RuntimeError(_outcome_failure_message(projection) or "OBSERVATION_PROJECTION_FAILED")
            if isinstance(projection, Mapping):
                nested_projection = projection.get("outcome")
                observation_projection = (
                    nested_projection if isinstance(nested_projection, Mapping) else projection
                )
            else:
                observation_projection = None
    elif observing:
        with span("observation-projection:deferred"):
            pass
    display_projection: dict[str, Any] | None = None
    plan = captured.get("plan")
    if isinstance(display, Mapping) and isinstance(display.get("transformationId"), str) and request.get("display") is True:
        with span("display-projection"):
            for transformation in graph_source.get("semanticTransformations") or []:
                if isinstance(transformation, Mapping) and transformation.get("id") == display["transformationId"]:
                    reading = derive_reading(cli.get("readings"), request.get("observationAltitudes"))
                    document = evaluate(transformation.get("expression"), {
                        "selection": selection,
                        "selected": selected,
                        "scenarioInput": case_input,
                        "authority": graph_source,
                        "plan": plan,
                        "execution": outcome,
                        "reading": reading,
                    })
                    display_projection = {"document": document, "as": display.get("as", "json")}
                    break
    # The invocation's result is assembled under its own lifecycle phase, as in
    # every kernel's boot: started before the evidence, completed before the
    # return fact.
    observe(stamp_fact({"observationType": "delivery-phase", "phase": "delivery-finalization",
                                  "status": "started", "observedAt": observation_timestamp(clock)}))
    evidence: dict[str, Any] = {
        "outputExperience": output_experience,
        "timings": timings,
        "authoritySource": "DATABASE",
        "bodyStorage": "NOT_REQUESTED",
        "managedAdmission": "NOT_REQUESTED",
        "snapshotId": bundle.authority.get("snapshotId"),
        "projectionDigest": bundle.authority.get("projectionDigest"),
        "viewDefinitionDigest": bundle.authority.get("viewDefinitionDigest"),
        "authorities": authorities_since(data_access, authorities_from),
        "readSession": session_evidence.as_dict(),
    }
    graph_identity = _graph_identity(plan, captured.get("execution_configuration"),
                                     read_python_mechanic_registry(sda_root, provider_authority_path))
    if graph_identity is not None:
        evidence["graph"] = graph_identity
    observed_path_digest = (
        outcome.get("observedPathDigest")
        if observing and isinstance(outcome, Mapping) and isinstance(outcome.get("observedPathDigest"), str)
        else None
    )
    if observed_path_digest is not None:
        evidence["observedPathDigest"] = observed_path_digest
    result: dict[str, Any] = {
        "disposition": "terminated",
        "outcome": {
            "capabilityId": selection["capabilityId"],
            "scenarioId": selected.get("scenario_id"),
            "result": outcome,
            "executions": [],
            "observations": [],
            **({"display": display_projection} if display_projection else {}),
            **({} if display_projection else ({"display": display} if display else {})),
            **(
                {"overlay": observation_projection.get("overlay"), "story": observation_projection.get("story")}
                if observation_projection
                else {}
            ),
            **({"observedPathDigest": observed_path_digest} if observed_path_digest is not None else {}),
            "evidence": evidence,
        },
    }
    # The invocation's declared outcome is resolved and assembled: the delivery
    # result above is what the caller receives. The return fact rides the
    # observation channel once, at this resolution and nowhere else. Every
    # failure path above threw, so an invocation that never resolved its
    # outcome emits none; process exit, idle time and disconnection have no
    # path to this fact, and a missing fact establishes nothing about
    # completion, failure or inactivity. The fact carries only the members
    # this instance genuinely holds; its absent members stay absent.
    observe(stamp_fact({"observationType": "delivery-phase", "phase": "delivery-finalization",
                                  "status": "completed", "observedAt": observation_timestamp(clock)}))
    return_fact = execution_outcome_returned_record(outcome, instance_root.get("value"))
    if return_fact is not None:
        observe(stamp_fact(return_fact))
    return result


def _outcome_failure_message(outcome: Mapping[str, Any]) -> str | None:
    nested = outcome.get("error")
    candidates: tuple[Mapping[str, Any], ...] = (nested,) if isinstance(nested, Mapping) else (outcome,)
    for candidate in candidates:
        for key in ("message", "errorCode", "code"):
            value = candidate.get(key)
            if isinstance(value, str) and value:
                return value
    return None


def _graph_identity(plan: object, execution_configuration: object, registry: Mapping[str, Any]) -> dict[str, Any] | None:
    """The evidence names the plan the graph runner realized: the same rules,
    the runner's and the registry's, through the same realization."""

    if not isinstance(plan, Mapping) or not isinstance(plan.get("canonicalGraph"), Mapping):
        return None
    canonical = plan.get("canonicalGraphDigest")
    if not isinstance(canonical, str):
        return None
    graph = plan["canonicalGraph"]
    graph_id = graph.get("graphId")
    identity: dict[str, Any] = {"graphId": graph_id, "canonicalGraphDigest": canonical}
    overlay = plan.get("realizationOverlay")
    if not isinstance(overlay, Mapping) and isinstance(execution_configuration, Mapping):
        rules = registry.get("overlayBindings")
        overlay = realize_overlay(graph, canonical, execution_configuration,
                                  {"declaredOverlayBindings": rules} if isinstance(rules, list) else {})
    if isinstance(overlay, Mapping):
        identity["realizedGraphDigest"] = realized_graph_digest(canonical, overlay)
    return identity


def invoke_declared_capability(
    request: Mapping[str, Any],
    *,
    boot_configuration: KernelBootConfiguration,
    connect: Callable[[], Any] | None = None,
) -> dict[str, Any]:
    """One end-to-end invocation of a declared capability on the kernel ground."""

    if connect is None:
        connect = create_database_connect_boundary(
            connection_string_value=connection_string(boot_configuration),
            connection_name=boot_configuration.connection_credential_reference,
            request_timeout_ms=boot_configuration.request_timeout_ms,
        )
    setup_time = time.perf_counter() * 1000.0
    with with_database_read_session(
        connect=connect,
        query_row_limit=boot_configuration.query_row_limit,
        request_timeout_ms=boot_configuration.request_timeout_ms,
    ) as (session, session_evidence):
        read_query = counting_query(session, session_evidence)
        # The provider the host binds to the declared-read port serves the
        # invocation's declared reads (D1).
        from .declared_read_port import resolve_declared_read_port

        data_access = create_data_access(
            query=read_query, authority=session.authority,
            declared_read=resolve_declared_read_port(boot_configuration),
        )
        from .declared_change_runner import create_declared_change_runner

        try:
            result = invoke_declared_capability_in_session(
                request=request,
                read_query=read_query,
                data_access=data_access,
                sda_root=boot_configuration.sda_root,
                session_evidence=session_evidence,
                execute_declared_change=create_declared_change_runner(boot_configuration=boot_configuration),
                vault_locator_bindings=boot_configuration.credential_vault.locator_bindings,
                provider_authority_path=boot_configuration.provider_authority_path,
            )
        finally:
            # The invocation ends after its last read, whatever its disposition (D18).
            data_access.end()
    outcome = result.get("outcome")
    if isinstance(outcome, dict):
        evidence = outcome.get("evidence")
        if isinstance(evidence, dict):
            evidence["readSession"] = session_evidence.as_dict()
            evidence["declarations"] = data_access.declarations.as_dict()
            timings = evidence.get("timings")
            if isinstance(timings, dict):
                timings["processSetup"] = setup_time
                timings["processTotal"] = time.perf_counter() * 1000.0
            evidence["process"] = {"childCalls": []}
    return result


def counting_query(session: ReadQuerySession, evidence: ReadSessionEvidence) -> Callable[..., dict[str, Any]]:
    def read(statement: str, options: Mapping[str, object] | None = None) -> dict[str, Any]:
        evidence.queries += 1
        return session(statement, options)

    return read
