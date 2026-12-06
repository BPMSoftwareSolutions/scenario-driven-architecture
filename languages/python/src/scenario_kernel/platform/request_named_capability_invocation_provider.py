"""The Python body for the request-named capability invocation mechanic.

The target is named by the carrier at the declared ``capabilityIdPath``; the
target's request at the declared ``requestPath`` executes through the same entry
path a direct invocation uses: its declared input mapping, its authority read,
its compiled graph and its scheduled cells, under the caller's pinned read
session and governed effect seams. A carrier that owns no such session keeps the
declared-operations route. The returned value is the declared invocation
envelope: the named identity at the declared path, the canonical kernel
disposition, and the nested outcome at the declared ``resultPath``. No
capability, scenario, contract or target is named here; every choice is declared
configuration.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping
from typing import Any

from scenario_kernel.adapters.semantic_transformation_evaluator import value_at
from scenario_kernel.kernel.bootstrap.delivery_scope import DELIVERY_SCOPE, KERNEL_LANGUAGE, declared_crossing
from scenario_kernel.kernel.bootstrap.observation import observation_timestamp, stamp_execution_fact
from scenario_kernel.kernel.bootstrap.trusted_invocation_authority import (
    narrow_trusted_invocation_context,
    trusted_invocation_request_digest,
)

_DATABASE_AUTHORITY_SOURCE = "DATABASE"
_RETAIN_NESTED_EXECUTION = "retain-nested-execution"
_TERMINATED_DISPOSITION = "terminated"
_PROTOTYPE_SEGMENTS = frozenset({"__proto__", "prototype", "constructor"})


def _declared_configuration(configuration: object) -> Mapping[str, Any]:
    if isinstance(configuration, Mapping):
        binding = configuration.get("binding")
        if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping):
            return binding["configuration"]
        return configuration
    return {}


def _declared_path(configuration: Mapping[str, Any], member: str) -> str:
    path = configuration.get(member)
    if not isinstance(path, str) or not path:
        raise RuntimeError("REQUEST_NAMED_INVOCATION_PATH_NOT_DECLARED:" + member)
    return path


def _optional_path(configuration: Mapping[str, Any], member: str) -> str | None:
    path = configuration.get(member)
    return path if isinstance(path, str) and path else None


def _declared_string(source: object, dotted_path: str | None) -> str | None:
    if not isinstance(dotted_path, str):
        return None
    value = value_at(source, dotted_path)
    return value if isinstance(value, str) and value else None


def scenario_output(outcome: object) -> object:
    """The C# ``KernelEntry.ScenarioOutput`` law.

    The delivery envelope carries the declared scenario output as
    ``outcome.result``; when that result is the graph scheduler's record the
    declared output is its terminal ``outcome`` member, and otherwise the
    carrier result itself is the declared output.
    """

    if not isinstance(outcome, Mapping):
        return outcome
    result = outcome.get("result")
    if not isinstance(result, Mapping):
        return result
    if "cellTestimony" in result or "edgeTestimony" in result:
        return result.get("outcome")
    return result


def _bind_envelope(envelope: dict[str, Any], dotted_path: str, value: object) -> dict[str, Any]:
    segments = [segment for segment in dotted_path.split(".") if segment]
    if not segments or any(segment in _PROTOTYPE_SEGMENTS for segment in segments):
        raise RuntimeError("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dotted_path)
    current = envelope
    for segment in segments[:-1]:
        following = current.get(segment)
        if following is None:
            following = {}
            current[segment] = following
        elif not isinstance(following, dict):
            raise RuntimeError("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dotted_path)
        current = following
    current[segments[-1]] = copy.deepcopy(value)
    return envelope


def _invoke(
    configuration: Mapping[str, Any],
    input_value: object,
    host: Mapping[str, Any],
    invoking_cell: Mapping[str, Any] | None = None,
) -> object:
    capability_id_path = _declared_path(configuration, "capabilityIdPath")
    request_path = _declared_path(configuration, "requestPath")
    result_path = _declared_path(configuration, "resultPath")
    authority_source = configuration.get("authoritySource")
    if not isinstance(authority_source, str):
        raise RuntimeError("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_DECLARED")
    if authority_source != _DATABASE_AUTHORITY_SOURCE:
        raise RuntimeError("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_SUPPORTED:" + authority_source)
    lineage_mode = configuration.get("lineageMode")
    if not isinstance(lineage_mode, str):
        raise RuntimeError("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_NOT_DECLARED")
    if lineage_mode != _RETAIN_NESTED_EXECUTION:
        raise RuntimeError("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_UNSUPPORTED:" + lineage_mode)
    capability_id = _declared_string(input_value, capability_id_path)
    if capability_id is None:
        raise RuntimeError("REQUEST_NAMED_INVOCATION_CAPABILITY_ID_MISSING:" + capability_id_path)
    declared_chain = host.get("invocationChain")
    invocation_chain: tuple[str, ...] = tuple(declared_chain) if isinstance(declared_chain, (list, tuple)) else ()
    if capability_id in invocation_chain:
        raise RuntimeError("ESTATE_COMPOSITION_CYCLE:" + capability_id)
    namespace_id = _declared_string(input_value, _optional_path(configuration, "namespacePath"))
    scenario_id = _declared_string(input_value, _optional_path(configuration, "scenarioPath"))
    supplied_request = value_at(input_value, request_path)
    # A capability the current delivery declares a crossing for, in a language
    # other than this kernel's, is executed by the host on a kernel of that
    # language (resident delivery R6), never in-process.
    crossing = declared_crossing(capability_id)
    if crossing is not None and crossing != KERNEL_LANGUAGE:
        crossed: dict[str, Any] = {"object": "capability", "verb": "invoke", "subject": capability_id}
        if supplied_request is not None:
            crossed["input"] = copy.deepcopy(supplied_request)
        if isinstance(input_value, Mapping) and input_value.get("inputType") is not None:
            crossed["inputType"] = copy.deepcopy(input_value.get("inputType"))
        if namespace_id is not None:
            crossed["namespace"] = namespace_id
        if scenario_id is not None:
            crossed["scenario"] = scenario_id
        scope = DELIVERY_SCOPE.get()
        if scope is None:
            raise RuntimeError("HOST_INVOCATION_NOT_BOUND")
        crossed["crossings"] = copy.deepcopy([dict(item) for item in scope.crossings])
        revision = getattr(host.get("dataAccess"), "authority_revision", None)
        if revision is not None:
            crossed["authorityRevision"] = revision
        # Under a verified trusted context the crossed request carries it narrowed
        # to the crossed framing, exactly as an in-process nested request inherits
        # it, over every other member of the crossed request; the executing
        # kernel verifies it again.
        crossed_context = host.get("trustedContext")
        crossed_decision = host.get("trustedDecision")
        if crossed_context is not None and crossed_decision is not None:
            crossed["trustedContext"] = narrow_trusted_invocation_context(
                {"decision": crossed_decision, "context": crossed_context},
                {
                    "scope": {
                        "namespace": namespace_id,
                        "capabilityId": capability_id,
                        "scenarioId": scenario_id,
                        "operation": "invoke",
                    },
                    "requestDigest": trusted_invocation_request_digest(crossed),
                },
            )
        outcome = scope.invoke({"language": crossing,
                                "envelope": {"operation": "capability invoke", "request": crossed}})
        envelope = _bind_envelope({}, capability_id_path, capability_id)
        envelope["disposition"] = _TERMINATED_DISPOSITION
        return _bind_envelope(envelope, result_path, outcome)
    # The admission observation: the child invocation identity is minted from
    # the invoking parent cell execution identity, and the parent linkage rides
    # the same event. The child boot then executes under this root, so the child
    # graph, its testimony and its provider shapes join back to the parent cell
    # on the same lane.
    nested_root_execution_id: str | None = None
    if invoking_cell is not None:
        cell_execution_id = invoking_cell.get("cellExecutionId")
        nested_root_execution_id = "nested:" + str(cell_execution_id)
        admission: dict[str, Any] = {
            "observationType": "nested-capability-invocation.v1",
            "capabilityId": capability_id,
            "rootExecutionId": nested_root_execution_id,
            "parentRootExecutionId": invoking_cell.get("rootExecutionId"),
            "invokingCellId": invoking_cell.get("cellId"),
            "invokingCellExecutionId": cell_execution_id,
            "observedAt": observation_timestamp(),
        }
        if namespace_id is not None:
            admission["namespaceId"] = namespace_id
        if scenario_id is not None:
            admission["scenarioId"] = scenario_id
        observer = host.get("onObservation")
        if callable(observer):
            try:
                observer(stamp_execution_fact(admission))
            except Exception:  # noqa: BLE001 - observation is not execution authority
                pass
    nested_chain = (*invocation_chain, capability_id)
    read_query = host.get("readQuery")
    data_access = host.get("dataAccess")
    session_evidence = host.get("sessionEvidence")
    if callable(read_query) and data_access is not None and session_evidence is not None:
        # The declared request is the target's own CLI input: the direct entry
        # path binds it through the target's declared input mapping and reads,
        # compiles and executes the target's graph, so every mechanic resolves
        # exactly as a direct invocation resolves it -- effect ports included.
        from scenario_kernel.kernel.bootstrap.invocation_boot import invoke_declared_capability_in_session

        request: dict[str, Any] = {"subject": capability_id}
        if supplied_request is not None:
            request["input"] = copy.deepcopy(supplied_request)
        if isinstance(input_value, Mapping) and input_value.get("inputType") is not None:
            request["inputType"] = copy.deepcopy(input_value.get("inputType"))
        if namespace_id is not None:
            request["namespace"] = namespace_id
        if scenario_id is not None:
            request["scenario"] = scenario_id
            request["scenarioId"] = scenario_id
        # A nested invocation under a verified trusted context inherits a
        # narrowed reference: the parent's scope reduced to this child's exact
        # framing and the parent's remaining budgets, never a broadened or
        # re-minted authority. The child boot re-verifies the inherited
        # context, so a child outside the parent scope is refused here with the
        # declared scope code.
        trusted_context = host.get("trustedContext")
        trusted_decision = host.get("trustedDecision")
        if trusted_context is not None and trusted_decision is not None:
            request["verb"] = "invoke"
            request["trustedContext"] = narrow_trusted_invocation_context(
                {"decision": trusted_decision, "context": trusted_context},
                {
                    "scope": {
                        "namespace": namespace_id,
                        "capabilityId": capability_id,
                        "scenarioId": scenario_id,
                        "operation": "invoke",
                    },
                    "requestDigest": trusted_invocation_request_digest(request),
                },
            )
        delivery = invoke_declared_capability_in_session(
            request=request,
            read_query=read_query,
            data_access=data_access,
            sda_root=host.get("sdaRoot"),
            session_evidence=session_evidence,
            invocation_chain=nested_chain,
            output_context={"json": True},
            on_observation=host.get("onObservation") if callable(host.get("onObservation")) else None,
            on_testimony=host.get("onTestimony") if callable(host.get("onTestimony")) else None,
            root_execution_id=nested_root_execution_id,
            vault_locator_bindings=getattr(host.get("effectContext"), "vault_locator_bindings", None),
            provider_authority_path=host.get("providerAuthorityPath"),
        )
        outcome = scenario_output(delivery.get("outcome") if isinstance(delivery, Mapping) else None)
    else:
        # The declared-operations route: a carrier that owns no pinned read
        # session re-enters the declared-operations carrier with the extended
        # chain, exactly as the direct entry path would.
        from scenario_kernel.kernel.bootstrap.declared_operation_carrier import CarrierContext, execute_declared_capability

        request_value = supplied_request if supplied_request is not None else input_value
        # A child on the parent's reads shares the parent's delivery lifetime,
        # so every port its operations invoke carries it (D18).
        nested_host = {
            key: host[key]
            for key in ("readQuery", "effects", "effectContext", "resolveDeclaredApplication", "deliveryLifetime")
            if key in host
        }
        nested = CarrierContext(
            sda_root=host.get("sdaRoot"),
            data_access=data_access,
            delivery_target=host.get("deliveryTarget"),
            host=nested_host,
            invocation_chain=nested_chain,
            on_observation=host.get("onObservation") if callable(host.get("onObservation")) else None,
            on_testimony=host.get("onTestimony") if callable(host.get("onTestimony")) else None,
            root_execution_id=nested_root_execution_id,
            # The child resolves its ports through the host's provider
            # authority, as the session route's child does.
            provider_authority_path=host.get("providerAuthorityPath"),
        )
        outcome = execute_declared_capability(
            capability_id,
            copy.deepcopy(request_value),
            nested,
            namespace_id=namespace_id,
            scenario_id=scenario_id,
        )
    envelope = _bind_envelope({}, capability_id_path, capability_id)
    envelope["disposition"] = _TERMINATED_DISPOSITION
    return _bind_envelope(envelope, result_path, outcome)


def _invoking_cell(context: object) -> Mapping[str, Any] | None:
    """The invoking graph cell identity, from either the carrier mapping or the
    scheduler's execution-context record. A caller with no graph cell (the
    direct event-port entry) admits no child invocation identity."""

    def member(camel: str, snake: str) -> object:
        if isinstance(context, Mapping):
            if context.get(camel) is not None:
                return context.get(camel)
            return context.get(snake)
        return getattr(context, snake, None)

    cell_execution_id = member("cellExecutionId", "cell_execution_id")
    if not isinstance(cell_execution_id, str) or not cell_execution_id:
        return None
    return {
        "cellId": member("cellId", "cell_id"),
        "cellExecutionId": cell_execution_id,
        "rootExecutionId": member("rootExecutionId", "root_execution_id"),
    }


def create_request_named_capability_invocation_provider(host: Mapping[str, Any]) -> Callable[..., object]:
    """The scheduler-shaped factory: the graph overlay binds this profile."""

    def invoke(input_value: object, context: Mapping[str, Any]) -> dict[str, object]:
        configuration_source = context.get("configuration") if isinstance(context, Mapping) else getattr(context, "configuration", None)
        configuration = _declared_configuration(configuration_source)
        return {"outcomeValue": _invoke(configuration, input_value, host, _invoking_cell(context))}

    return invoke


def invoke_request_named_capability(
    configuration: Mapping[str, Any], input_value: object, context: Mapping[str, Any]
) -> object:
    """The direct event-port entry a declared ``invoke-port`` operation resolves."""

    return _invoke(_declared_configuration(configuration), input_value, context or {})


def invoke_configured_capability(
    configuration: Mapping[str, Any], input_value: object, context: Mapping[str, Any]
) -> object:
    """The configured-target form (declared-read port rule D13).

    The binding's configuration carries the target capability's graph source as
    data, and the target runs with the input as its own through the declared
    graph runner every delivery runs through, read on the context's data access. Bound at the
    declared-read port, that data access is the delivery's without the port, so
    none of the target's own reads reach the port. A configuration that also
    carries the runner's graph source (``runnerGraphSource``) runs through that
    runner, which is never read, and reads no execution delivery: the
    configured form then makes no read of its own. The value is the target's
    scenario output.
    """

    configured = _declared_configuration(configuration)
    declared = configured.get("graphSource")
    if not isinstance(declared, Mapping):
        raise RuntimeError("CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED")
    runner = configured.get("runnerGraphSource")
    if runner is not None and not isinstance(runner, Mapping):
        raise RuntimeError("CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID")
    from scenario_kernel.kernel.bootstrap.declared_operation_carrier import (
        DECLARED_GRAPH_RUNNER,
        CarrierContext,
        carry_authority,
        execute_declared_capability,
    )
    from scenario_kernel.kernel.bootstrap.delivery_lifetime import DELIVERY_LIFETIME_MEMBER
    from scenario_kernel.kernel.bootstrap.delivery_read import read_execution_delivery

    data_access = context["dataAccess"]
    carrier = CarrierContext(
        sda_root=context.get("sdaRoot"),
        data_access=data_access,
        host={"builtInRead": context.get("builtInRead"), "sdaRoot": context.get("sdaRoot")},
        provider_authority_path=context.get("providerAuthorityPath"),
    )
    # The delivery's lifetime reaches every port and provider the graphs realize (D18).
    lifetime = context.get(DELIVERY_LIFETIME_MEMBER)
    if lifetime is not None:
        carrier.host[DELIVERY_LIFETIME_MEMBER] = lifetime
    if runner is None:
        carrier.delivery_target = read_execution_delivery(data_access)["defaultTarget"]
    else:
        carry_authority(carrier, DECLARED_GRAPH_RUNNER, copy.deepcopy(dict(runner)))
    graph_source = {**copy.deepcopy(dict(declared)), "input": copy.deepcopy(input_value)}
    outcome = execute_declared_capability(DECLARED_GRAPH_RUNNER, graph_source, carrier)
    return scenario_output({"result": outcome})
