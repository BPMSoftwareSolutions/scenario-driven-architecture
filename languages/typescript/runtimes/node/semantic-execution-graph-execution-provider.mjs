import { pathToFileURL } from "node:url";
import { GraphTokenScheduler, canonicalGraphDigest } from "@sda/semantic-execution-graph-resolver";

// Carrier-callable entry for DB-driven kernel invocation. The scheduler is a
// class bound to a file-loaded plan; this adapts the declared graph plus the
// declared or carrier-resolved providers into that class, so the estate carrier
// can invoke a capability's graph by function rather than by plan file. The
// carrier passes `configuration` through untouched; provider modules declared in
// `configuration.providers` are imported under `context.sdaRoot`.
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Bind the canonical graph digest into the realization overlay when the
// data side did not supply it. The scheduler requires the overlay to name the
// exact canonical graph bytes, and only the digest computation can name them.
function bindOverlayDigest(carrier) {
  const graph = carrier.canonicalGraph;
  const overlay = carrier.realizationOverlay;
  if (!isObject(graph) || !isObject(overlay) || overlay.canonicalGraphDigest !== undefined) return carrier;
  const digest = carrier.canonicalGraphDigest ?? canonicalGraphDigest(graph);
  return { ...carrier, canonicalGraphDigest: digest, realizationOverlay: { ...overlay, canonicalGraphDigest: digest } };
}

function planFrom(input) {
  if (isObject(input?.plan)) return bindOverlayDigest(input.plan);
  if (isObject(input?.canonicalGraph) && isObject(input?.realizationOverlay)) return bindOverlayDigest(input);
  throw new Error("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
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
      // collection-recurrence occurrence state from leaking between runs.
      return [entry.providerProfileId, entry.factory === true ? providerExport() : providerExport];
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
  const plan = planFrom(input);
  const providers = await resolveDeclaredProviders(plan, configuration, context);
  const caseInput = Object.hasOwn(input, "input") ? input.input : input;
  // The run identity may be declared by the database Port configuration, since
  // the estate carrier supplies only `configuration`.
  const rootExecutionId = context.rootExecutionId ?? configuration?.rootExecutionId;
  return new GraphTokenScheduler(plan.canonicalGraph, plan.realizationOverlay, {
    providers,
    ...(rootExecutionId !== undefined ? { rootExecutionId } : {}),
    ...(typeof context.cancelled === "function" ? { cancelled: context.cancelled } : {}),
    ...(typeof context.admitContract === "function" ? { admitContract: context.admitContract } : {}),
    ...(typeof context.projectBinding === "function" ? { projectBinding: context.projectBinding } : {})
  }).execute(caseInput);
}
