import { resolveCredentialStoreRealization, resolveCredentialVaultLocators } from './credential-realization.mjs';
import { declaredAuthorityPortContext } from '../../../runtimes/node/declared-authority-reader.mjs';
import { readNodeMechanicRegistry, resolvePlatformMechanic, resolveSchedulerProviders } from './mechanic-registry.mjs';

// The capability that compiles and runs a delivered capability's graph source:
// every delivery runs through it, and so does a capability bound at the
// declared-read port (D13).
export const DECLARED_GRAPH_RUNNER = 'run-declared-graph';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function readRecords(bundle) {
  return [...(bundle?.authority?.recordsets?.[1] ?? []), ...(bundle?.authority?.recordsets?.[2] ?? [])];
}
function readJsonDocument(bundle, suffix) {
  for (const record of readRecords(bundle)) {
    if (typeof record.source_path !== 'string' || !record.source_path.endsWith(suffix)) continue;
    try { return JSON.parse(Buffer.from(record.content_bytes.base64, 'base64').toString('utf8')); } catch { /* not authority */ }
  }
  return null;
}
function readRootAuthority(bundle, scenarioId) {
  if (bundle.graphSource) return bundle.graphSource.executionAuthorities?.find(a => a.owningScenarioId === scenarioId) ?? null;
  const authorities = readJsonDocument(bundle, '/execution-authorities.authority.json');
  return authorities?.executionAuthorities?.find(a => a.owningScenarioId === scenarioId) ?? null;
}
function readEstatePortBinding(bundle, portId) {
  if (bundle.graphSource) return bundle.graphSource.interfaceAuthority?.portBindings?.find(b => b.portId === portId) ?? null;
  const interfaces = readJsonDocument(bundle, '/interfaces.authority.json');
  return interfaces?.portBindings?.find(b => b.portId === portId) ?? null;
}
function ownerOfScenario(bundle, scenarioId) {
  return bundle.closure.recordsets[0].find(r => r.downstream_scenario_id === scenarioId)?.owning_capability_id ?? null;
}

// The runner's execution configuration (provider requirements Q1): the first
// port binding, in its root authority's operation order, whose configuration
// declares overlayBindings, exactly as a delivery captures it while the runner
// executes. It is read, never invoked; null when no binding declares one.
export function readExecutionConfiguration(bundle) {
  const selected = bundle?.authority?.recordsets?.[0]?.[0]?.scenario_id;
  if (typeof selected !== 'string') return null;
  const authority = readRootAuthority(bundle, selected);
  for (const operation of authority?.operations ?? []) {
    if (operation?.kind !== 'invoke-port') continue;
    const binding = readEstatePortBinding(bundle, operation.portId);
    if (Array.isArray(binding?.configuration?.overlayBindings)) return binding.configuration;
  }
  return null;
}

// Execute a capability's declared execution authority as a sequence of declared
// operations: a platform mechanic transforms the running state, and a composed
// Scenario runs its own declared operations with that state. State is threaded
// exactly as the declared authority orders it. A Port binding that names an
// estate provider module is refused: the estate is not a resolver (G7), and the
// declared re-declaration to a platform mechanic or declared read is the fix.
// A Port binding may declare the host's credential-store realization through the
// ordinary provider-profile path (`overlayBindings` mechanicId -> profileId,
// `providers` profileId -> module/export). The resolved realization is placed on
// the effect-context override the kernel host consumes; it owns key custody, so
// no key material is copied onto the context, state, results or evidence. One
// resolution serves the whole invocation.
const credentialStoreRealizations = new WeakMap();
async function credentialVaultPortContext(binding, context) {
  if (!object(context)) return context;
  const configuration = binding?.configuration;
  let resolutions = credentialStoreRealizations.get(context);
  if (resolutions === undefined) { resolutions = new Map(); credentialStoreRealizations.set(context, resolutions); }
  const key = JSON.stringify([configuration?.overlayBindings ?? null, configuration?.providers ?? null]);
  if (!resolutions.has(key)) resolutions.set(key, resolveCredentialStoreRealization(configuration, context));
  const realization = await resolutions.get(key);
  if (realization === null) return context;
  return { ...context, effectContextOverrides: { credentialStoreRealization: realization,
    ...(object(context.effectContextOverrides) ? context.effectContextOverrides : {}) } };
}

// A capability whose authority the caller carries as data (declared-read port
// rule D13: a configured capability's runner): assembled from its graph source
// and never read. Its root is the source's rootScenarioId; it carries no
// closure, so it composes no other scenario.
export function carryAuthority(context, capabilityId, graphSource) {
  context.carriedAuthorities ??= new Map();
  context.carriedAuthorities.set(capabilityId, {
    selection: { capabilityId },
    authority: { recordsets: [[{ capability_id: capabilityId, scenario_id: graphSource.rootScenarioId }]] },
    closure: { recordsets: [[]] },
    mechanics: {},
    graphSource,
  });
}

export async function executeDeclaredCapability({ capabilityId, scenarioId, namespaceId }, state, context, ancestry = []) {
  const carried = scenarioId === undefined && namespaceId === undefined
    ? context.carriedAuthorities?.get(capabilityId) : undefined;
  const bundle = carried ?? await context.readAuthority(
    { capabilityId, ...(context.deliveryTarget === undefined ? {} : { target: context.deliveryTarget }),
      ...(namespaceId === undefined ? {} : { namespaceId }),
      ...(scenarioId === undefined ? {} : { scenarioId }) }, { retainObjects: false, documents: false });
  const selected = bundle.authority.recordsets[0][0].scenario_id;
  const authority = readRootAuthority(bundle, selected);
  if (!authority) throw new Error('ESTATE_AUTHORITY_NOT_RESOLVED:' + capabilityId);
  // The carrier resolves the registry's scheduler provider profiles once per
  // invocation, exactly as the C# carrier does: a graph overlay binding to a
  // profile (a consumer-runtime request-named invocation, a projected
  // application, argv reading) resolves its language-native implementation from
  // declared authority, not from repository code. A fixture carrier that
  // declares no repository root keeps its injected mechanic resolver.
  if (context.providers === undefined) {
    try {
      context.providers = await resolveSchedulerProviders(
        context.sdaRoot, context, context.providerAuthorityPath ?? null);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  let current = state;
  for (const operation of authority.operations ?? []) {
    if (operation.kind === 'invoke-port') {
      const binding = readEstatePortBinding(bundle, operation.portId);
      const estate = binding?.configuration?.estateProvider;
      // An estate-provider binding has no kernel realization: the declared
      // re-declaration to a platform mechanic or declared read is the fix. A
      // caller that owns a fixture mechanic resolver may inject one; the
      // default path never resolves an estate module.
      if (estate && typeof estate.module === 'string' && typeof estate.export === 'string'
        && typeof context.resolveMechanic !== 'function') {
        throw new Error('ESTATE_PROVIDER_NOT_PERMITTED:' + capabilityId + ':' + operation.portId);
      }
      const resolveMechanic = context.resolveMechanic ?? resolvePlatformMechanic;
      const invokePort = await resolveMechanic(binding, context);
      if (typeof invokePort !== 'function') throw new Error('PLATFORM_MECHANIC_NOT_DECLARED:' + capabilityId + ':' + operation.portId);
      // The registry's overlay rules and declared providers, the built-in
      // registry's and the host's provider authority's, reach every port; a
      // graph runner realizes its plan with them alongside its own
      // (declared-read port rule D15).
      // A fixture carrier that declares no repository root has no registry.
      let registry = {};
      if (typeof context.sdaRoot === 'string' && context.sdaRoot.length > 0) {
        try {
          registry = await readNodeMechanicRegistry(context.sdaRoot, context.providerAuthorityPath ?? null);
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
      }
      const portContext = { ...(await declaredAuthorityPortContext(binding, await credentialVaultPortContext(binding, context))),
        ...(Array.isArray(registry.overlayBindings) ? { declaredOverlayBindings: structuredClone(registry.overlayBindings) } : {}),
        ...(Array.isArray(registry.declaredProviders) ? { declaredProviders: structuredClone(registry.declaredProviders) } : {}) };
      current = await invokePort(resolveCredentialVaultLocators(binding.configuration, context.credentialVault), current, portContext);
      if (typeof context?.onState === 'function') { try { context.onState(current, operation, binding); } catch { /* State observation is not execution authority. */ } }
      // A stopping point: after a declared operation whose resulting state
      // satisfies it, the carrier returns that state and runs no later
      // operation. The stop is declared by the operation row
      // (`stopWhen.stateMember`, sda-kernel-command-operations.v1); the
      // compile-only verb stops at the compiled plan this way.
      if (context?.stopWhen?.(current) === true) return current;
    } else if (operation.kind === 'invoke-scenario') {
      const owner = ownerOfScenario(bundle, operation.scenarioId);
      if (!owner) throw new Error('ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:' + operation.scenarioId);
      const key = owner + ':' + operation.scenarioId;
      if (ancestry.includes(key)) throw new Error('ESTATE_COMPOSITION_CYCLE:' + key);
      current = await executeDeclaredCapability({ capabilityId: owner, scenarioId: operation.scenarioId }, current, context, [...ancestry, key]);
    } else {
      throw new Error('ESTATE_OPERATION_NOT_SUPPORTED:' + operation.kind);
    }
  }
  return current;
}
