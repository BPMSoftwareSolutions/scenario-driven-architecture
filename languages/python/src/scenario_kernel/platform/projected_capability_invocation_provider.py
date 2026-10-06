"""Native Python provider for the projected capability invocation port.

The composed capability seam of ``sda-projected-capability-invocation-port.v2``:
the port configuration either carries an inline ``declaredApplication`` (the row
is the authority; no repository path is read) or a digest-pinned
``applicationRef`` resolved through the host's ``resolveDeclaredApplication``
seam. A ``nestedApplications`` entry may itself be a reference. Resolution and
composition are keyed by digest for the invocation, so a chain referenced many
times is composed once. The reference form fails closed when no resolver is
bound, when the resolver returns no document, when the resolved document's
canonical digest diverges, or when a reference chain revisits a digest.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import inspect
import json
import re
from collections.abc import Awaitable, Callable, Mapping, Sequence
from typing import Any, cast

from ..adapters import SemanticTransformationEngine
from ..adapters.canonical_record import normalize
from ..adapters.core import _matches_schema

_REFERENCE_PATTERN = re.compile(r"^sha256:[a-f0-9]{64}$")

DeclaredApplication = dict[str, object]
ApplicationSession = dict[str, Any]
ConsumerHandler = Callable[..., object]

_REFERENCE_MISSING = "PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING"
_UNRESOLVED = "PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED"
_DIGEST_MISMATCH = "PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH"
_APPLICATION_CYCLE = "PROJECTED_CAPABILITY_APPLICATION_CYCLE"
_DECLARED_INVALID = "PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID"


def canonical_application_digest(value: object) -> str:
    """The declared canonical encoding digest (RFC 8785/JCS) of one document."""
    return "sha256:" + hashlib.sha256(normalize(json.dumps(value))).hexdigest()


def _parse_document(text: str, label: str) -> dict[str, object]:
    value = json.loads(text)
    if not isinstance(value, dict):
        raise RuntimeError(f"CONSUMER_APPLICATION_{label}_INVALID")
    return value


def _declared_document(declared: Mapping[str, object], name: str) -> str:
    text = declared.get(name)
    if not isinstance(text, str) or not text:
        raise RuntimeError(f"DECLARED_APPLICATION_DOCUMENT_MISSING: '{name}'")
    return text


def _admit_binding_type(binding: Mapping[str, object]) -> None:
    if binding.get("bindingType") not in ("projected-consumer-application-binding.v2", "projected-consumer-application-binding.v3"):
        raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_REQUIRED: '{binding.get('bindingType', 'unversioned')}'.")


def _admit_plan(binding: Mapping[str, object], plan: Mapping[str, object]) -> None:
    if binding.get("bindingType") == "projected-consumer-application-binding.v3":
        admitted = plan.get("executionEmbodimentPlanType") == "consumer-execution-embodiment-plan.v3"
    else:
        admitted = plan.get("executionEmbodimentPlanType") in ("consumer-execution-embodiment-plan.v1", "consumer-execution-embodiment-plan.v2")
    if not admitted or plan.get("target") != "node":
        raise RuntimeError("CONSUMER_EXECUTION_PLAN_NOT_ADMITTED")


def _declared_nested_applications(declared: Mapping[str, object]) -> dict[str, DeclaredApplication] | None:
    value = declared.get("nestedApplications")
    if value is None:
        return None
    if not isinstance(value, dict):
        raise RuntimeError("DECLARED_APPLICATION_NESTED_INVALID")
    applications: dict[str, DeclaredApplication] = {}
    for binding_ref, entry in value.items():
        if not isinstance(binding_ref, str) or not binding_ref or not isinstance(entry, dict):
            raise RuntimeError("DECLARED_APPLICATION_NESTED_INVALID")
        applications[binding_ref] = cast(DeclaredApplication, entry)
    return applications


def compose_declared_application(declared: Mapping[str, object]) -> dict[str, object]:
    """Compose a declared application from its declared documents."""
    binding = _parse_document(_declared_document(declared, "bindingDocument"), "BINDING")
    _admit_binding_type(binding)
    encoded_plan = _declared_document(declared, "executionPlanDocument")
    observed_digest = "sha256:" + hashlib.sha256(encoded_plan.encode("utf-8")).hexdigest()
    if observed_digest != binding.get("executionPlanDigest"):
        raise RuntimeError(
            f"CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH: expected '{binding.get('executionPlanDigest')}' observed '{observed_digest}'"
        )
    plan = _parse_document(encoded_plan, "PLAN")
    _admit_plan(binding, plan)
    fixtures = _parse_document(_declared_document(declared, "fixturesDocument"), "FIXTURES")
    sterility = _parse_document(_declared_document(declared, "mechanicalSterilityDocument"), "STERILITY")
    application: dict[str, object] = {
        "bindingUrl": "declared-application:composition",
        "binding": binding,
        "plan": plan,
        "fixtures": fixtures,
        "mechanicalSterility": sterility,
    }
    nested = _declared_nested_applications(declared)
    if nested is not None:
        application["nestedApplications"] = nested
    return application


def create_declared_application_session(host: Mapping[str, Any] | None = None) -> ApplicationSession:
    """One invocation's resolution session: resolver seam, digest memo, chain."""
    host = host or {}
    return {
        "resolveDeclaredApplication": host.get("resolveDeclaredApplication"),
        "composed": {},
        "stack": (),
    }


def _admit_application_reference(reference: object) -> tuple[str, str]:
    if not isinstance(reference, Mapping):
        raise RuntimeError(_DECLARED_INVALID)
    ref_value = reference.get("ref")
    digest = reference.get("digest")
    if not isinstance(ref_value, str) or not ref_value or not isinstance(digest, str) or not _REFERENCE_PATTERN.match(digest):
        raise RuntimeError(_DECLARED_INVALID)
    return ref_value, digest


async def _resolve_referenced_application(reference: object, session: ApplicationSession) -> dict[str, object]:
    ref_value, digest = _admit_application_reference(reference)
    stack: tuple[str, ...] = session.get("stack") or ()
    composed: dict[str, asyncio.Task[dict[str, object]]] = session.setdefault("composed", {})
    if digest in stack:
        raise RuntimeError(f"{_APPLICATION_CYCLE}: '{digest}'")
    if digest in composed:
        return await composed[digest]
    resolver = session.get("resolveDeclaredApplication")
    if resolver is None:
        raise RuntimeError(f"{_REFERENCE_MISSING}: '{ref_value}'")
    task = asyncio.ensure_future(_resolve_referenced_application_core(ref_value, digest, session))
    composed[digest] = task
    return await task


async def _resolve_referenced_application_core(
    ref_value: str, digest: str, session: ApplicationSession,
) -> dict[str, object]:
    resolver = session["resolveDeclaredApplication"]
    resolved = resolver(ref_value, digest)
    if inspect.isawaitable(resolved):
        resolved = await resolved
    if resolved is None:
        raise RuntimeError(f"{_UNRESOLVED}: '{ref_value}'")
    if not isinstance(resolved, Mapping):
        raise RuntimeError(f"{_UNRESOLVED}: '{ref_value}'")
    observed_digest = canonical_application_digest(dict(resolved))
    stack: tuple[str, ...] = session.get("stack") or ()
    if observed_digest in stack:
        raise RuntimeError(f"{_APPLICATION_CYCLE}: '{observed_digest}'")
    if observed_digest != digest:
        raise RuntimeError(f"{_DIGEST_MISMATCH}: expected '{digest}' observed '{observed_digest}'")
    next_session: ApplicationSession = {
        "resolveDeclaredApplication": resolver,
        "composed": session["composed"],
        "stack": (*stack, observed_digest),
    }
    return await compose_application_with_references(resolved, next_session)


async def compose_application_with_references(
    declared: Mapping[str, object], session: ApplicationSession,
) -> dict[str, object]:
    """Compose a declared application whose nested entries may be references."""
    application = compose_declared_application(declared)
    nested = declared.get("nestedApplications")
    if not isinstance(nested, dict):
        return {**application, "applicationSession": session}
    referenced: dict[str, dict[str, object]] = {}
    for binding_ref, entry in nested.items():
        if isinstance(entry, Mapping) and entry.get("applicationRef") is not None:
            referenced[str(binding_ref)] = await _resolve_referenced_application(entry["applicationRef"], session)
    return {
        **application,
        "referencedApplications": referenced,
        "applicationSession": session,
    }


async def compose_configured_application(
    declared: Mapping[str, object], session: ApplicationSession,
) -> dict[str, object] | None:
    """The port configuration's declared application form."""
    declared_application = declared.get("declaredApplication")
    reference = declared.get("applicationRef")
    binding_ref = declared.get("bindingRef")
    if reference is not None and (
        declared_application is not None or (isinstance(binding_ref, str) and binding_ref)
    ):
        raise RuntimeError(_DECLARED_INVALID)
    if reference is not None:
        return await _resolve_referenced_application(reference, session)
    if declared_application is None:
        return None
    if not isinstance(declared_application, Mapping):
        raise RuntimeError(_DECLARED_INVALID)
    return await compose_application_with_references(declared_application, session)


async def _nested_plan_application(application: Mapping[str, object], binding_ref: str) -> dict[str, object]:
    nested = application.get("nestedApplications")
    entry = nested.get(binding_ref) if isinstance(nested, Mapping) else None
    if isinstance(entry, Mapping) and entry.get("applicationRef") is not None:
        referenced = application.get("referencedApplications")
        if isinstance(referenced, Mapping) and binding_ref in referenced:
            return cast(dict[str, object], referenced[binding_ref])
        session = application.get("applicationSession") or {}
        return await _resolve_referenced_application(entry["applicationRef"], cast(ApplicationSession, session))
    if isinstance(entry, Mapping):
        session = application.get("applicationSession") or {}
        return await compose_application_with_references(entry, cast(ApplicationSession, session))
    referenced = application.get("referencedApplications")
    if isinstance(referenced, Mapping) and binding_ref in referenced:
        return cast(dict[str, object], referenced[binding_ref])
    raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_NESTED_APPLICATION_MISSING: '{binding_ref}'")


def authority_digest(plan: Mapping[str, object]) -> object:
    if plan.get("executionEmbodimentPlanType") == "consumer-execution-embodiment-plan.v3":
        graph = plan.get("canonicalGraph")
        authority = graph.get("authority") if isinstance(graph, Mapping) else None
        return authority.get("authorityDigest") if isinstance(authority, Mapping) else None
    source = plan.get("source")
    return source.get("capabilityAuthorityDigest") if isinstance(source, Mapping) else None


def _at_path(source: object, path: str) -> object:
    value = source
    for segment in (part for part in path.split(".") if part):
        if isinstance(value, Mapping):
            value = value.get(segment)
        elif isinstance(value, list) and segment.isdigit():
            value = value[int(segment)] if int(segment) < len(value) else None
        else:
            return None
    return value


def _bind_value_at(source: object, path: str, value: object) -> object:
    segments = [part for part in path.split(".") if part]
    if not segments:
        raise RuntimeError("PROJECTED_CAPABILITY_RESULT_PATH_MISSING")
    if any(segment in ("__proto__", "prototype", "constructor") for segment in segments):
        raise RuntimeError(f"PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '{path}'")
    result = copy.deepcopy(source) if isinstance(source, Mapping) else {}
    target = cast(dict[str, object], result)
    for segment in segments[:-1]:
        current = target.get(segment)
        if current is None:
            current = {}
            target[segment] = current
        if not isinstance(current, Mapping):
            raise RuntimeError(f"PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '{path}'")
        target = cast(dict[str, object], current)
    target[segments[-1]] = copy.deepcopy(value)
    return result


async def _invoke_binding_v2_with_application(
    declared: Mapping[str, object], application: Mapping[str, object], input_value: object, root_execution_id: str,
) -> object:
    required = ["bindingDigest", "capabilityAuthorityDigest", "requestPath", "lineageMode"]
    if declared.get("resultMode") != "replace-carrier":
        required.append("resultPath")
    missing = [name for name in required if not isinstance(declared.get(name), str) or not declared.get(name)]
    if missing:
        raise RuntimeError(f"PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '{','.join(missing)}'")
    if declared.get("lineageMode") != "retain-nested-execution":
        raise RuntimeError(f"PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '{declared.get('lineageMode')}'")
    if not isinstance(input_value, Mapping):
        raise RuntimeError("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED")
    condition = declared.get("invocationCondition")
    if condition is not None:
        if (
            not isinstance(condition, Mapping)
            or not isinstance(condition.get("path"), str)
            or not condition.get("path")
            or "equals" not in condition
            or condition.get("whenFalse") != "preserve-carrier"
        ):
            raise RuntimeError("PROJECTED_CAPABILITY_INVOCATION_CONDITION_INVALID")
        if _at_path(input_value, str(condition["path"])) != condition["equals"]:
            return copy.deepcopy(input_value)
    request = _at_path(input_value, str(declared["requestPath"]))
    if request is None:
        raise RuntimeError(f"PROJECTED_CAPABILITY_REQUEST_PATH_MISSING: '{declared['requestPath']}'")
    observed_binding_digest = canonical_application_digest(application["binding"])
    if observed_binding_digest != declared.get("bindingDigest"):
        raise RuntimeError(
            f"PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH: expected '{declared.get('bindingDigest')}' observed '{observed_binding_digest}'"
        )
    observed_authority_digest = authority_digest(cast(Mapping[str, object], application["plan"]))
    if observed_authority_digest != declared.get("capabilityAuthorityDigest"):
        raise RuntimeError(
            f"PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH: expected '{declared.get('capabilityAuthorityDigest')}' observed '{observed_authority_digest}'"
        )
    result = await _execute_plan(application, request, {"rootExecutionId": root_execution_id})
    if result.get("disposition") not in ("terminated", "completed"):
        raise RuntimeError(f"PROJECTED_CAPABILITY_INVOCATION_FAILED: {result.get('errorCode') or result.get('disposition')}")
    if declared.get("resultMode") == "replace-carrier":
        return result.get("outcome")
    return _bind_value_at(input_value, str(declared["resultPath"]), result.get("outcome"))


def _project_state(configuration: Mapping[str, object], input_value: object, root_input: object) -> object:
    capability = configuration.get("platformCapabilityId")
    if capability == "sda-declarative-state-projection.v1":
        return copy.deepcopy(configuration.get("output"))
    expression = configuration.get("expression")
    if isinstance(expression, Mapping):
        return SemanticTransformationEngine().transform(dict(expression), input_value, root_input)
    raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'")


async def _invoke_mechanic_binding(
    application: Mapping[str, object],
    binding: Mapping[str, object],
    input_value: object,
    root_input: object,
    root_execution_id: str,
) -> object:
    configuration = binding.get("configuration")
    configuration = configuration if isinstance(configuration, Mapping) else {}
    if binding.get("mechanicType") == "state-projection":
        return _project_state(configuration, input_value, root_input)
    capability = binding.get("providerCapabilityId")
    if capability == "sda-authority-transformation-port.v1":
        expression = configuration.get("expression")
        if not isinstance(expression, Mapping):
            raise RuntimeError("CONSUMER_EXECUTION_PLAN_MECHANIC_CONFIGURATION_INVALID")
        return SemanticTransformationEngine().transform(dict(expression), input_value, root_input)
    if capability == "sda-declarative-value-port.v1":
        return copy.deepcopy(configuration.get("outcome"))
    if capability == "sda-projected-capability-invocation-port.v2":
        nested = await _nested_projected_application(application, configuration)
        return await _invoke_binding_v2_with_application(configuration, nested, input_value, root_execution_id)
    raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'")


async def _nested_projected_application(
    application: Mapping[str, object], configuration: Mapping[str, object],
) -> dict[str, object]:
    declared_application = configuration.get("declaredApplication")
    reference = configuration.get("applicationRef")
    binding_ref = configuration.get("bindingRef")
    session = application.get("applicationSession")
    session = cast(ApplicationSession, session) if isinstance(session, Mapping) else create_declared_application_session()
    if reference is not None and (
        declared_application is not None or (isinstance(binding_ref, str) and binding_ref)
    ):
        raise RuntimeError(_DECLARED_INVALID)
    if reference is not None:
        return await _resolve_referenced_application(reference, session)
    if isinstance(declared_application, Mapping):
        return await compose_application_with_references(declared_application, session)
    if isinstance(binding_ref, str) and binding_ref:
        return await _nested_plan_application(application, binding_ref)
    raise RuntimeError("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING")


def _linear_contract_admission(contract_binding: Mapping[str, object]) -> Callable[[str, object], bool]:
    configuration = contract_binding.get("configuration")
    configuration = configuration if isinstance(configuration, Mapping) else {}
    authorities = configuration.get("contractAuthorities")
    contracts = authorities.get("contracts") if isinstance(authorities, Mapping) else None
    schemas: dict[str, Mapping[str, object]] = {}
    if isinstance(contracts, Mapping):
        for contract_id, entry in contracts.items():
            schema = entry.get("schema") if isinstance(entry, Mapping) else None
            if isinstance(schema, Mapping):
                schemas[str(contract_id)] = schema

    def admits(contract_id: str, value: object) -> bool:
        schema = schemas.get(contract_id)
        if schema is None:
            return True
        try:
            return _matches_schema(dict(schema), value)
        except NotImplementedError:
            return False

    return admits


def _execution_record(
    execution_id: str, root_execution_id: str, parent_execution_id: str | None, scenario_id: str, disposition: str,
) -> dict[str, object]:
    return {
        "executionId": execution_id,
        "rootExecutionId": root_execution_id,
        "parentExecutionId": parent_execution_id,
        "scenarioId": scenario_id,
        "disposition": disposition,
        "outcome": None,
    }


async def _execute_linear(
    application: Mapping[str, object], input_value: object, options: Mapping[str, Any],
) -> dict[str, object]:
    plan = cast(Mapping[str, object], application["plan"])
    bindings = {
        str(item["bindingId"]): item
        for item in cast(Sequence[Mapping[str, object]], plan.get("mechanicBindings") or [])
        if isinstance(item, Mapping)
    }
    nodes = {
        str(item["nodeId"]): item
        for item in cast(Sequence[Mapping[str, object]], plan.get("nodes") or [])
        if isinstance(item, Mapping)
    }
    contract_binding = bindings.get("contract-admission")
    if contract_binding is None:
        raise RuntimeError("CONSUMER_EXECUTION_PLAN_CONTRACT_BINDING_MISSING")
    admission = _linear_contract_admission(contract_binding)
    root_execution_id = str(options.get("rootExecutionId") or f"{plan.get('capabilityId')}.execution")
    root_input = copy.deepcopy(input_value)
    executions: list[dict[str, object]] = []
    visited: set[str] = set()
    node_id: str | None = str(options.get("startNodeId") or plan.get("rootNodeId"))
    admitted_input: object = copy.deepcopy(input_value) if input_value is not None else None
    parent_execution_id: str | None = options.get("parentExecutionId")

    while node_id is not None:
        if node_id in visited:
            raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_CYCLE: '{node_id}'.")
        visited.add(node_id)
        node = nodes.get(node_id)
        if node is None:
            raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_NODE_MISSING: '{node_id}'.")
        scenario = cast(Mapping[str, object], node.get("scenario") or {})
        execution_id = root_execution_id if parent_execution_id is None else f"{root_execution_id}.{node_id}"
        produced: object = admitted_input
        failure: str | None = None
        try:
            for operation in cast(Sequence[Mapping[str, object]], node.get("operations") or []):
                if not isinstance(operation, Mapping):
                    continue
                if operation.get("kind") == "invoke-scenario":
                    nested = await _execute_linear(application, produced, {
                        **options,
                        "startNodeId": operation.get("scenarioNodeId"),
                        "parentExecutionId": execution_id,
                        "rootExecutionId": root_execution_id,
                    })
                    if nested.get("disposition") in ("failed", "rejected"):
                        raise RuntimeError(str(nested.get("errorCode") or f"CONSUMER_EXECUTION_PLAN_NESTED_{str(nested.get('disposition')).upper()}"))
                    produced = nested.get("outcome")
                    executions.extend(cast(Sequence[dict[str, object]], nested.get("executions") or []))
                    continue
                binding_id = str(operation.get("mechanicBindingId"))
                binding = bindings.get(binding_id)
                if binding is None:
                    raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '{binding_id}'.")
                produced = await _invoke_mechanic_binding(application, binding, produced, root_input, root_execution_id)
        except Exception as error:  # noqa: BLE001 - refusal is a result at the plan altitude
            failure = str(error) or type(error).__name__
        scenario_id = str(scenario.get("scenarioId", ""))
        if failure is not None:
            executions.append(_execution_record(execution_id, root_execution_id, parent_execution_id, scenario_id, "failed"))
            return {"disposition": "failed", "outcome": None, "executions": executions, "observations": [], "errorCode": failure}
        input_contract = str(cast(Mapping[str, object], cast(Mapping[str, object], scenario["input"])["contract"])["contractId"])
        if not admission(input_contract, admitted_input):
            executions.append(_execution_record(execution_id, root_execution_id, parent_execution_id, scenario_id, "rejected"))
            return {"disposition": "rejected", "outcome": None, "executions": executions, "observations": []}
        outcome_contract = str(cast(Mapping[str, object], cast(Mapping[str, object], scenario["outcome"])["contract"])["contractId"])
        if not admission(outcome_contract, produced):
            executions.append(_execution_record(execution_id, root_execution_id, parent_execution_id, scenario_id, "rejected"))
            return {"disposition": "rejected", "outcome": copy.deepcopy(produced), "executions": executions, "observations": []}
        outcome = cast(Mapping[str, object], scenario.get("outcome") or {})
        disposition = "terminated" if outcome.get("terminal") is True else "completed"
        executions.append(_execution_record(execution_id, root_execution_id, parent_execution_id, scenario_id, disposition))
        transition = node.get("transition")
        if not isinstance(transition, Mapping):
            return {"disposition": disposition, "outcome": copy.deepcopy(produced), "executions": executions, "observations": []}
        transition_binding_id = transition.get("mechanicBindingId")
        if not isinstance(transition_binding_id, str) or not transition_binding_id:
            admitted_input = produced
        else:
            transition_binding = bindings.get(transition_binding_id)
            if transition_binding is None:
                raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '{transition_binding_id}'.")
            admitted_input = await _invoke_mechanic_binding(application, transition_binding, produced, root_input, root_execution_id)
        parent_execution_id = execution_id
        node_id = str(transition.get("nextNodeId")) if transition.get("nextNodeId") is not None else None
    raise RuntimeError("CONSUMER_EXECUTION_PLAN_TERMINATED_WITHOUT_RESULT")


async def _execute_plan(
    application: Mapping[str, object], input_value: object, options: Mapping[str, Any] | None = None,
) -> dict[str, object]:
    plan = cast(Mapping[str, object], application["plan"])
    if plan.get("executionEmbodimentPlanType") == "consumer-execution-embodiment-plan.v3":
        from .consumer import _execute_graph

        return _execute_graph(cast(Any, application), input_value)
    return await _execute_linear(application, input_value, options or {})


def create_projected_capability_invocation_provider(
    host: Mapping[str, Any] | None = None,
) -> Callable[[object, Mapping[str, Any] | None], Awaitable[dict[str, object]]]:
    """The provider callable for the graph scheduler: ``(input, context)``."""
    host = host or {}

    async def invoke(input_value: object, context: Mapping[str, Any] | None = None) -> dict[str, object]:
        context = context or {}
        configuration = context.get("configuration") or {}
        binding = configuration.get("binding") if isinstance(configuration, Mapping) else None
        declared = binding.get("configuration") if isinstance(binding, Mapping) and isinstance(binding.get("configuration"), Mapping) else configuration
        if not isinstance(declared, Mapping):
            declared = {}
        declared_application = declared.get("declaredApplication")
        application_reference = declared.get("applicationRef")
        required = ["bindingDigest", "capabilityAuthorityDigest", "requestPath", "lineageMode"]
        if declared.get("resultMode") != "replace-carrier":
            required.append("resultPath")
        if declared_application is None and application_reference is None:
            required.append("bindingRef")
        missing = [name for name in required if not isinstance(declared.get(name), str) or not declared.get(name)]
        if missing:
            raise RuntimeError(f"PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '{','.join(missing)}'")
        if declared_application is not None and not isinstance(declared_application, Mapping):
            raise RuntimeError(_DECLARED_INVALID)
        if application_reference is not None and (
            declared_application is not None or (isinstance(declared.get("bindingRef"), str) and declared.get("bindingRef"))
        ):
            raise RuntimeError(_DECLARED_INVALID)
        session = create_declared_application_session({
            "resolveDeclaredApplication": context.get("resolveDeclaredApplication", host.get("resolveDeclaredApplication"))
        })
        application = await compose_configured_application(declared, session)
        if application is None:
            raise RuntimeError("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING")
        result = await _invoke_binding_v2_with_application(
            declared, application, input_value,
            str(context.get("rootExecutionId") or "projected-capability-invocation"),
        )
        return {"outcomeValue": result}

    return invoke


def invoke_projected_capability(
    configuration: Mapping[str, object], state: object, context: Mapping[str, Any] | None = None,
) -> object:
    """Carrier-shaped synchronous export for the declared-mechanic registry."""
    context = context or {}
    provider = create_projected_capability_invocation_provider({
        "resolveDeclaredApplication": context.get("resolveDeclaredApplication")
    })
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(provider(state, {"configuration": configuration, **dict(context)}))["outcomeValue"]
    raise RuntimeError("PROJECTED_CAPABILITY_PROVIDER_REQUIRES_ASYNC_CONTEXT")
