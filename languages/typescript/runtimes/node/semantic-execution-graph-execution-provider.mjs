import { pathToFileURL } from "node:url";
import { GraphTokenScheduler, canonicalGraphDigest } from "@sda/semantic-execution-graph-resolver";
import { buildSemanticExecutionGraphOverlay } from "./semantic-execution-graph-overlay-provider.mjs";

// Carrier-callable entry for DB-driven kernel invocation. The scheduler is a
// class bound to a file-loaded plan; this adapts the declared graph plus the
// declared or carrier-resolved providers into that class, so the estate carrier
// can invoke a capability's graph by function rather than by plan file. The
// carrier passes `configuration` through untouched; provider modules declared in
// `configuration.providers` are imported under `context.sdaRoot`.
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Resolve the plan from the carrier. When the overlay is absent it is built
// from the declared `configuration.overlayBindings` rule; a missing overlay
// digest is bound from the canonical graph bytes.
function resolvePlan(input, configuration) {
  const carrier = isObject(input?.plan) ? input.plan : input;
  const graph = isObject(carrier) ? (carrier.canonicalGraph ?? carrier.graph) : undefined;
  if (!isObject(graph)) throw new Error("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
  const digest = carrier.canonicalGraphDigest ?? canonicalGraphDigest(graph);
  let overlay = carrier.realizationOverlay;
  if (!isObject(overlay)) {
    if (!Array.isArray(configuration?.overlayBindings)) throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
    overlay = buildSemanticExecutionGraphOverlay(
      { targetId: configuration.targetId, overlayId: configuration.overlayId, bindings: configuration.overlayBindings },
      { canonicalGraph: graph, canonicalGraphDigest: digest });
  }
  if (overlay.canonicalGraphDigest === undefined) overlay = { ...overlay, canonicalGraphDigest: digest };
  return { canonicalGraph: graph, canonicalGraphDigest: digest, realizationOverlay: overlay };
}

async function resolveDeclaredProviders(plan, configuration, context) {
  if (context?.providers) return context.providers;
  if (Array.isArray(configuration?.providers)) {
    const sdaRoot = context?.sdaRoot;
    if (typeof sdaRoot !== "string" || sdaRoot.length === 0) {
      throw new Error("SEMANTIC_EXECUTION_GRAPH_SDA_ROOT_MISSING");
    }
    const base = pathToFileURL(sdaRoot.replaceAll("\\", "/").replace(/\/?$/, "/")).href;
    const resolved = await Promise.all(configuration.providers.map(async (entry) => {
      if (!isObject(entry) || typeof entry.module !== "string" || typeof entry.export !== "string") {
        throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
      }
      const providerModule = await import(new URL(entry.module, base).href);
      const providerExport = providerModule[entry.export];
      if (typeof providerExport !== "function") {
        throw new Error(`SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '${entry.export}'`);
      }
      // A factory export builds one provider per invocation, which keeps
      // collection-recurrence occurrence state from leaking between runs. The
      // host context (query runner, roots) is passed so a generic declared-read
      // provider can execute its statement without importing a domain resolver.
      return [entry.providerProfileId, entry.factory === true ? providerExport(context) : providerExport];
    }));
    return Object.fromEntries(resolved);
  }
  if (typeof context?.resolveProvider === "function") {
    const bindings = plan.realizationOverlay?.providerBindings ?? [];
    const resolved = await Promise.all(bindings.map(async (binding) =>
      [binding.providerProfileId, await context.resolveProvider(binding, configuration)]));
    return Object.fromEntries(resolved);
  }
  throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
}

export async function executeSemanticExecutionGraph(configuration, input, context = {}) {
  const plan = resolvePlan(input, configuration);
  const providers = await resolveDeclaredProviders(plan, configuration, context);
  const caseInput = Object.hasOwn(input, "input") ? input.input
    : context.rootInput !== undefined ? context.rootInput
      : input;
  // The run identity may be declared by the database Port configuration, since
  // the estate carrier supplies only `configuration`.
  const rootExecutionId = context.rootExecutionId ?? configuration?.rootExecutionId;
  const onTestimony = typeof context.onTestimony === "function" ? context.onTestimony
    : typeof configuration?.onTestimony === "function" ? configuration.onTestimony : undefined;
  return new GraphTokenScheduler(plan.canonicalGraph, plan.realizationOverlay, {
    providers,
    ...(rootExecutionId !== undefined ? { rootExecutionId } : {}),
    ...(typeof context.cancelled === "function" ? { cancelled: context.cancelled } : {}),
    ...(typeof context.admitContract === "function" ? { admitContract: context.admitContract } : {}),
    ...(typeof context.projectBinding === "function" ? { projectBinding: context.projectBinding } : {}),
    ...(typeof context.now === "function" ? { now: context.now } : {}),
    ...(typeof context.monotonic === "function" ? { monotonic: context.monotonic } : {}),
    ...(onTestimony ? { onTestimony } : {})
  }).execute(caseInput);
}
