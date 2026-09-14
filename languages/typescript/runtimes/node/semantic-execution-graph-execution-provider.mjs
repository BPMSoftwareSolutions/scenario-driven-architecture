import { GraphTokenScheduler } from "@sda/semantic-execution-graph-resolver";

// Carrier-callable entry for DB-driven kernel invocation. The scheduler is a
// class bound to a file-loaded plan; this adapts the declared graph plus the
// carrier-resolved providers into that class, so the estate carrier can invoke
// a capability's graph by function rather than by materialized plan file.
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

function planFrom(input) {
  if (isObject(input?.plan)) return input.plan;
  if (isObject(input?.canonicalGraph) && isObject(input?.realizationOverlay)) return input;
  throw new Error("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
}

async function resolveDeclaredProviders(plan, configuration, context) {
  if (context?.providers) return context.providers;
  const bindings = plan.realizationOverlay?.providerBindings ?? [];
  if (typeof context?.resolveProvider !== "function") {
    throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
  }
  const resolved = await Promise.all(bindings.map(async (binding) =>
    [binding.providerProfileId, await context.resolveProvider(binding, configuration)]));
  return Object.fromEntries(resolved);
}

export async function executeSemanticExecutionGraph(configuration, input, context = {}) {
  const plan = planFrom(input);
  const providers = await resolveDeclaredProviders(plan, configuration, context);
  const caseInput = Object.hasOwn(input, "input") ? input.input : input;
  return new GraphTokenScheduler(plan.canonicalGraph, plan.realizationOverlay, {
    providers,
    ...(context.rootExecutionId !== undefined ? { rootExecutionId: context.rootExecutionId } : {}),
    ...(typeof context.cancelled === "function" ? { cancelled: context.cancelled } : {}),
    ...(typeof context.admitContract === "function" ? { admitContract: context.admitContract } : {}),
    ...(typeof context.projectBinding === "function" ? { projectBinding: context.projectBinding } : {})
  }).execute(caseInput);
}
