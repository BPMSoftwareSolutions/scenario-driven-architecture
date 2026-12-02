import { DECLARED_GRAPH_RUNNER, executeDeclaredCapability, readExecutionConfiguration }
  from "../../src/kernel/bootstrap/declared-operation-carrier.mjs";
import { readNodeMechanicRegistry } from "../../src/kernel/bootstrap/mechanic-registry.mjs";
import { readExecutionDelivery } from "../../src/kernel/bootstrap/delivery-read.mjs";
import { PROVIDER_REQUIREMENTS_REQUEST_SCHEMA, admitBySchema } from "../../src/kernel/bootstrap/delivery-scope.mjs";
import { realizeOverlay } from "./semantic-execution-graph-execution-provider.mjs";

// The kernel's built-in sda-kernel-provider-requirements.v1 port (provider
// requirements Q1): what a capability's plan binds, answered before anything
// executes it. The capability compiles exactly as a delivery compiles it,
// through the declared graph runner on the invoking carrier's session,
// generation and pin, and stops at the compiled plan as the compile-only verb
// does, so no cell runs and no effect happens. Its overlay is realized with the
// rules a delivery realizes it with: the runner's execution configuration,
// read and never invoked, and the registry's rules (D15). The answer is
// provider-requirements.v1. Outside a delivery's carrier there is no session to
// compile on, and the port refuses.
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const ordinal = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

export function createProviderRequirementsProvider(host = {}) {
  return async input => {
    if (!object(host) || typeof host.readAuthority !== "function"
      || typeof host.sdaRoot !== "string" || host.sdaRoot.length === 0) {
      throw new Error("PROVIDER_REQUIREMENTS_NOT_BOUND");
    }
    const request = admitBySchema(host.sdaRoot, PROVIDER_REQUIREMENTS_REQUEST_SCHEMA, structuredClone(input),
      "PROVIDER_REQUIREMENTS_REQUEST_INVALID");
    // The delivery's target, as every kernel reads it: the carrier's, or its
    // execution delivery's default target when the carrier has read none.
    const deliveryTarget = host.deliveryTarget
      ?? (await readExecutionDelivery({ readQuery: host.readQuery, dataAccess: host.dataAccess })).defaultTarget;
    const target = { target: deliveryTarget };
    const bundle = await host.readAuthority({ capabilityId: request.capabilityId, ...target,
      ...(request.namespaceId === undefined ? {} : { namespaceId: request.namespaceId }) },
    { retainObjects: false, documents: false });
    if (!object(bundle?.graphSource)) throw new Error("DECLARED_GRAPH_SOURCE_MISSING:" + request.capabilityId);
    // The compile-only stop: the carrier returns once the running state carries
    // the compiled plan, so no later operation runs. The invoking delivery's own
    // plan capture never sees this plan.
    const compiled = await executeDeclaredCapability({ capabilityId: DECLARED_GRAPH_RUNNER },
      structuredClone(bundle.graphSource),
      { ...host, deliveryTarget, onState: undefined, stopWhen: state => object(state) && object(state.canonicalGraph) });
    if (!object(compiled) || !object(compiled.canonicalGraph)
      || typeof compiled.canonicalGraphDigest !== "string" || compiled.canonicalGraphDigest.length === 0) {
      throw new Error("CAPABILITY_PLAN_NOT_COMPILED");
    }
    const runner = await host.readAuthority({ capabilityId: DECLARED_GRAPH_RUNNER, ...target },
      { retainObjects: false, documents: false });
    const executionConfiguration = readExecutionConfiguration(runner) ?? {};
    const registry = await readNodeMechanicRegistry(host.sdaRoot, host.providerAuthorityPath ?? null);
    const overlay = object(compiled.realizationOverlay)
      ? compiled.realizationOverlay
      : realizeOverlay(compiled.canonicalGraph, compiled.canonicalGraphDigest, executionConfiguration,
        Array.isArray(registry.overlayBindings) ? { declaredOverlayBindings: registry.overlayBindings } : {});
    if (overlay === null) throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
    const bindings = (overlay.providerBindings ?? []).map(binding => ({ slotId: binding.slotId, cellId: binding.cellId,
      mechanicId: binding.mechanicId, providerProfileId: binding.providerProfileId }));
    const declared = [
      ...(Array.isArray(executionConfiguration.providers) ? executionConfiguration.providers : []),
      ...(Array.isArray(registry.declaredProviders) ? registry.declaredProviders : [])];
    const kernelProvided = new Set((registry.schedulerProviders ?? [])
      .map(entry => entry?.providerProfileId).filter(id => typeof id === "string"));
    const providers = [...new Set(bindings.map(binding => binding.providerProfileId))].sort(ordinal)
      .map(providerProfileId => ({
        providerProfileId,
        languages: [...new Set(declared
          .filter(entry => object(entry) && entry.providerProfileId === providerProfileId
            && typeof entry.language === "string" && entry.language.length > 0)
          .map(entry => entry.language))].sort(ordinal),
        kernelProvided: kernelProvided.has(providerProfileId)
      }));
    return { outcomeValue: { capabilityId: request.capabilityId, canonicalGraphDigest: compiled.canonicalGraphDigest,
      bindings, providers } };
  };
}
