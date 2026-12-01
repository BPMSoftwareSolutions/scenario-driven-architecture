"""The kernel carrier's declared-operation resolver.

Execute a capability's declared execution authority as a sequence of declared
operations: a platform mechanic transforms the running state, and a composed
Scenario runs its own declared operations with that state. State is threaded
exactly as the declared authority orders it. A Port binding that names an
estate provider module is refused: the estate is not a resolver (G7), and the
declared re-declaration to a platform mechanic or declared read is the fix.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from typing import Any

from .authority_read import AuthorityBundle, read_authority
from .data_access import DataAccess
from .delivery_lifetime import DELIVERY_LIFETIME_MEMBER
from .mechanic_registry import read_python_mechanic_registry, resolve_platform_mechanic, resolve_scheduler_providers

# The capability that compiles and runs a delivered capability's graph source:
# every delivery runs through it, and so does a capability bound at the
# declared-read port (D13).
DECLARED_GRAPH_RUNNER = "run-declared-graph"

State = object
PortContext = dict[str, Any]


@dataclass
class CarrierContext:
    """The invocation context the carrier threads through declared operations."""

    sda_root: Any
    data_access: DataAccess
    delivery_target: str | None = None
    on_state: Callable[[State, Mapping[str, Any], Mapping[str, Any] | None], None] | None = None
    on_testimony: Callable[[Mapping[str, Any]], None] | None = None
    # The parent invocation's raw observation callback. A request-named nested
    # invocation publishes its admitted child identity through it and forwards
    # it into the child boot, so the child's graph, testimony and provider
    # shapes ride the same run. A carrier that declares none publishes nothing.
    on_observation: Callable[[Mapping[str, Any]], None] | None = None
    # The invocation identity this carrier's graph execution uses instead of
    # the scheduler default execution:<graphId>. A nested admission mints it as
    # nested:<invokingCellExecutionId>; a direct invocation leaves it None.
    root_execution_id: str | None = None
    host: dict[str, Any] = field(default_factory=dict)
    providers: dict[str, Callable[..., object]] = field(default_factory=dict)
    provider_authority_path: Any = None
    mechanics: Mapping[str, Any] | None = None
    declarations: dict[str, AuthorityBundle] = field(default_factory=dict)
    # The capabilities already being invoked through the declared request-named
    # seam in this invocation's ancestry. A target that names a capability
    # already on the chain is a composition cycle and is refused, exactly as the
    # composed-scenario ancestry refuses one.
    invocation_chain: tuple[str, ...] = ()
    # A stopping point: after a declared operation whose resulting state
    # satisfies it, the carrier returns that state and runs no later operation.
    # The stop is declared by the operation row (`stopWhen.stateMember`,
    # sda-kernel-command-operations.v1); the compile-only verb stops at the
    # compiled plan this way.
    stop_when: Callable[[State], bool] | None = None
    # The verified trusted invocation context this invocation ran under, when
    # its request carried one. A request-named nested invocation narrows it
    # into the child's inherited context reference; a carrier that verified
    # nothing (a reader or fixture carrier) carries none.
    trusted_context: Mapping[str, Any] | None = None
    # The bounded allow decision the trusted context produced, bound to the
    # framing the invocation boot resolved. The nested invocation narrows only
    # from an allow decision; a carrier that carries no context carries none.
    trusted_decision: Mapping[str, Any] | None = None


def read_root_authority(bundle: AuthorityBundle, scenario_id: str) -> Mapping[str, Any] | None:
    for authority in bundle.graph_source.get("executionAuthorities") or []:
        if isinstance(authority, Mapping) and authority.get("owningScenarioId") == scenario_id:
            return authority
    return None


def read_estate_port_binding(bundle: AuthorityBundle, port_id: str) -> Mapping[str, Any] | None:
    interface = bundle.graph_source.get("interfaceAuthority")
    if not isinstance(interface, Mapping):
        return None
    for binding in interface.get("portBindings") or []:
        if isinstance(binding, Mapping) and binding.get("portId") == port_id:
            return binding
    return None


def owner_of_scenario(bundle: AuthorityBundle, scenario_id: str) -> str | None:
    recordsets = bundle.closure.get("recordsets")
    if not isinstance(recordsets, list) or not recordsets:
        return None
    for record in recordsets[0]:
        if isinstance(record, Mapping) and record.get("downstream_scenario_id") == scenario_id:
            owner = record.get("owning_capability_id")
            return owner if isinstance(owner, str) else None
    return None


def _declaration_key(selection: Mapping[str, Any]) -> str:
    return json.dumps(selection, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def carry_authority(context: CarrierContext, capability_id: str, graph_source: Mapping[str, Any]) -> None:
    """A capability whose authority the caller carries as data (declared-read
    port rule D13: a configured capability's runner): assembled from its graph
    source under the selection a read of it would use, and never read. Its root
    is the source's rootScenarioId; it carries no closure, so it composes no
    other scenario."""

    selection: dict[str, Any] = {"capabilityId": capability_id}
    if context.delivery_target is not None:
        selection["target"] = context.delivery_target
    context.declarations[_declaration_key(selection)] = AuthorityBundle(
        selection=selection,
        authority={"recordsets": [[{"capability_id": capability_id, "scenario_id": graph_source.get("rootScenarioId")}]]},
        closure={"recordsets": [[]]},
        resolutions=None,
        mechanics={},
        graph_source=graph_source,
    )


def _selected_authority(context: CarrierContext, selection: Mapping[str, Any]) -> AuthorityBundle:
    key = _declaration_key(selection)
    if key not in context.declarations:
        bundle = read_authority(
            context.data_access,
            selection,
            retain_objects=False,
            documents=False,
            mechanics=context.mechanics,
        )
        context.mechanics = bundle.mechanics
        context.declarations[key] = bundle
    return context.declarations[key]


def read_execution_configuration(capability_id: str, context: CarrierContext) -> Mapping[str, Any] | None:
    """A graph runner's execution configuration, read and never invoked: the
    configuration of the first port binding its root authority's operations
    invoke that declares overlayBindings, as a delivery captures it (provider
    requirements Q1). None when no binding declares one."""

    selection: dict[str, Any] = {"capabilityId": capability_id}
    if context.delivery_target is not None:
        selection["target"] = context.delivery_target
    bundle = _selected_authority(context, selection)
    root_recordsets = bundle.authority.get("recordsets")
    selected = root_recordsets[0][0]["scenario_id"]
    authority = read_root_authority(bundle, str(selected))
    if authority is None:
        raise RuntimeError("ESTATE_AUTHORITY_NOT_RESOLVED:" + capability_id)
    for operation in authority.get("operations") or []:
        if not isinstance(operation, Mapping) or operation.get("kind") != "invoke-port":
            continue
        binding = read_estate_port_binding(bundle, str(operation.get("portId")))
        configuration = binding.get("configuration") if isinstance(binding, Mapping) else None
        if isinstance(configuration, Mapping) and isinstance(configuration.get("overlayBindings"), list):
            return configuration
    return None


def execute_declared_capability(
    capability_id: str,
    state: State,
    context: CarrierContext,
    *,
    namespace_id: str | None = None,
    scenario_id: str | None = None,
    ancestry: tuple[str, ...] = (),
) -> State:
    selection: dict[str, Any] = {"capabilityId": capability_id}
    if context.delivery_target is not None:
        selection["target"] = context.delivery_target
    if namespace_id is not None:
        selection["namespaceId"] = namespace_id
    if scenario_id is not None:
        selection["scenarioId"] = scenario_id
    bundle = _selected_authority(context, selection)
    root_recordsets = bundle.authority.get("recordsets")
    selected = root_recordsets[0][0]["scenario_id"]
    authority = read_root_authority(bundle, str(selected))
    if authority is None:
        raise RuntimeError("ESTATE_AUTHORITY_NOT_RESOLVED:" + capability_id)
    scheduler_host = {
        "sdaRoot": str(context.sda_root),
        **context.host,
        "invocationChain": context.invocation_chain,
        "sessionEvidence": context.host.get("sessionEvidence"),
        "dataAccess": context.data_access,
        **({"onObservation": context.on_observation} if context.on_observation is not None else {}),
        **({"onTestimony": context.on_testimony} if context.on_testimony is not None else {}),
        **({"trustedContext": context.trusted_context} if context.trusted_context is not None else {}),
        **({"trustedDecision": context.trusted_decision} if context.trusted_decision is not None else {}),
    }
    scheduler_providers = context.providers or (
        resolve_scheduler_providers(context.sda_root, scheduler_host, context.provider_authority_path)
        if context.provider_authority_path is not None
        else resolve_scheduler_providers(context.sda_root, scheduler_host)
    )
    context.providers = scheduler_providers
    current = state
    for operation in authority.get("operations") or []:
        if not isinstance(operation, Mapping):
            continue
        kind = operation.get("kind")
        if kind == "invoke-port":
            binding = read_estate_port_binding(bundle, str(operation.get("portId")))
            if binding is None:
                raise RuntimeError("ESTATE_PORT_BINDING_NOT_RESOLVED:" + str(operation.get("portId")))
            configuration = binding.get("configuration")
            estate = configuration.get("estateProvider") if isinstance(configuration, Mapping) else None
            if isinstance(estate, Mapping) and isinstance(estate.get("module"), str) and isinstance(estate.get("export"), str):
                raise RuntimeError(
                    "ESTATE_PROVIDER_NOT_PERMITTED:" + capability_id + ":" + str(operation.get("portId"))
                )
            mechanic = (
                resolve_platform_mechanic(
                    binding, context.sda_root,
                    provider_authority_path=context.provider_authority_path)
                if context.provider_authority_path is not None
                else resolve_platform_mechanic(binding, context.sda_root)
            )
            if mechanic is None:
                raise RuntimeError(
                    "PLATFORM_MECHANIC_NOT_DECLARED:" + capability_id + ":" + str(operation.get("portId"))
                )
            # The registry's overlay rules and declared providers, the built-in
            # registry's and the host's provider authority's, reach every port; a
            # graph runner realizes its plan with them alongside its own
            # (declared-read port rule D15).
            registry = read_python_mechanic_registry(context.sda_root, context.provider_authority_path)
            port_context: PortContext = {
                **({"declaredOverlayBindings": json.loads(json.dumps(registry["overlayBindings"]))}
                   if isinstance(registry.get("overlayBindings"), list) else {}),
                **({"declaredProviders": json.loads(json.dumps(registry["declaredProviders"]))}
                   if isinstance(registry.get("declaredProviders"), list) else {}),
                "sdaRoot": str(context.sda_root),
                "providers": scheduler_providers,
                "invocationChain": context.invocation_chain,
                "sessionEvidence": context.host.get("sessionEvidence"),
                "dataAccess": context.data_access,
                "readQuery": context.host.get("readQuery"),
                "effectContext": context.host.get("effectContext"),
            }
            if context.root_execution_id is not None:
                port_context["rootExecutionId"] = context.root_execution_id
            # The delivery's lifetime the configured form's carrier declares
            # reaches every port, and through it every provider its graph
            # realizes (D18); the scheduler host carries it with the rest of the
            # carrier's host. Other carriers declare none.
            if context.host.get(DELIVERY_LIFETIME_MEMBER) is not None:
                port_context[DELIVERY_LIFETIME_MEMBER] = context.host[DELIVERY_LIFETIME_MEMBER]
            if context.on_testimony is not None:
                port_context["on_testimony"] = context.on_testimony
            # The boot's declared-application resolver travels to the mechanic
            # generically; a port that declares a reference form consumes it,
            # others ignore it. The carrier names no read and no port identity.
            resolver = context.host.get("resolveDeclaredApplication") if isinstance(context.host, Mapping) else None
            if resolver is not None:
                port_context["resolveDeclaredApplication"] = resolver
            # The verified trusted context and its decision travel to a
            # request-named mechanic so a nested invocation inherits a narrowed
            # wrapper; a request that carried no context carries none.
            if context.trusted_context is not None and context.trusted_decision is not None:
                port_context["trustedContext"] = context.trusted_context
                port_context["trustedDecision"] = context.trusted_decision
            current = mechanic(configuration, current, port_context)
            if context.on_state is not None:
                try:
                    context.on_state(current, operation, binding)
                except Exception:  # noqa: BLE001 - state observation is not execution authority
                    pass
            if context.stop_when is not None and context.stop_when(current):
                return current
        elif kind == "invoke-scenario":
            nested_id = str(operation.get("scenarioId"))
            owner = owner_of_scenario(bundle, nested_id)
            if owner is None:
                raise RuntimeError("ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:" + nested_id)
            key = owner + ":" + nested_id
            if key in ancestry:
                raise RuntimeError("ESTATE_COMPOSITION_CYCLE:" + key)
            current = execute_declared_capability(
                owner, current, context, scenario_id=nested_id, ancestry=(*ancestry, key)
            )
        else:
            raise RuntimeError("ESTATE_OPERATION_NOT_SUPPORTED:" + str(kind))
    return current
