import { GraphTokenScheduler, canonicalGraphDigest } from "@sda/semantic-execution-graph-resolver";
import { buildSemanticExecutionGraphOverlay } from "./semantic-execution-graph-overlay-provider.mjs";
import { createSynchronousSchemaAdmission } from "./schema-contract-admission-provider.mjs";
import { createMechanicProvider } from "./semantic-execution-graph-mechanic-provider.mjs";
import { resolveDeclaredProviders as resolveDeclaredProviderEntries } from "./declared-provider-operation.mjs";

// Contract admission is kernel-native: the scheduler enforces it through
// `admitContract`, so the graph must not require a bindable provider for it.
const NATIVE_CONTRACT_ADMISSION_ID = "sda-schema-contract-admission.v1";

// Carrier-callable entry for DB-driven kernel invocation. The scheduler is a
// class bound to a file-loaded plan; this adapts the declared graph plus the
// declared or carrier-resolved providers into that class, so the estate carrier
// can invoke a capability's graph by function rather than by plan file. The
// carrier passes `configuration` through untouched; provider modules declared in
// `configuration.providers` are imported under `context.sdaRoot`.
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// The overlay a graph runner realizes for a plan that carries none, from its
// own overlayBindings and the registry's (declared-read port rule D15) in
// `context`, or null when neither declares a rule. Every realization of a
// delivery's plan uses this, so the plan that runs and the plan its evidence
// names are one.
export function realizeOverlay(graph, digest, configuration, context) {
  const registryRules = Array.isArray(context?.declaredOverlayBindings) ? context.declaredOverlayBindings : [];
  if (!Array.isArray(configuration?.overlayBindings) && registryRules.length === 0) return null;
  // The registry's rules join the runner's; a mechanic both bind is a
  // conflict, never a silent override (declared-read port rule D15).
  const declared = [...(configuration?.overlayBindings ?? [])];
  const ruled = new Set(declared.map(entry => entry?.mechanicId));
  for (const entry of registryRules) {
    if (typeof entry?.mechanicId !== "string") throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_INVALID");
    if (ruled.has(entry.mechanicId)) throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:" + entry.mechanicId);
    ruled.add(entry.mechanicId);
    declared.push(entry);
  }
  // Contract admission is scheduler-native. Synthesize its binding so a compiled
  // graph that declares the mechanic does not fail for want of a provider row.
  const bindings = declared.some(entry => entry?.mechanicId === NATIVE_CONTRACT_ADMISSION_ID)
    ? declared
    : [...declared, {
      mechanicId: NATIVE_CONTRACT_ADMISSION_ID,
      providerProfileId: NATIVE_CONTRACT_ADMISSION_ID,
      providerProfileDigest: `sha256:${"0".repeat(64)}`,
      implementationRef: "kernel:native-contract-admission"
    }];
  return buildSemanticExecutionGraphOverlay(
    { targetId: configuration?.targetId, overlayId: configuration?.overlayId, bindings },
    { canonicalGraph: graph, canonicalGraphDigest: digest });
}

// Resolve the plan from the carrier. When the overlay is absent it is built
// from the declared `configuration.overlayBindings` rule; a missing overlay
// digest is bound from the canonical graph bytes.
function resolvePlan(input, configuration, context) {
  const carrier = isObject(input?.plan) ? input.plan : input;
  const graph = isObject(carrier) ? (carrier.canonicalGraph ?? carrier.graph) : undefined;
  if (!isObject(graph)) throw new Error("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
  const digest = carrier.canonicalGraphDigest ?? canonicalGraphDigest(graph);
  let overlay = carrier.realizationOverlay;
  if (!isObject(overlay)) {
    overlay = realizeOverlay(graph, digest, configuration, context);
    if (overlay === null) throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
  }
  if (overlay.canonicalGraphDigest === undefined) overlay = { ...overlay, canonicalGraphDigest: digest };
  // The carrier stamps the plan pair: graph-v1 graph bytes ride plan v3,
  // graph-v2 declared dispatch rides plan v4, and the dispatch declaration is
  // preserved on the plan exactly as the other language hosts carry it.
  const graphV2 = graph.graphType === "sda-semantic-execution-graph.v2";
  return {
    executionEmbodimentPlanType: graphV2 ? "consumer-execution-embodiment-plan.v4" : "consumer-execution-embodiment-plan.v3",
    target: carrier.target ?? "node",
    canonicalGraph: graph,
    canonicalGraphDigest: digest,
    realizationOverlay: overlay,
    ...(graphV2 ? Object.fromEntries(["dispatchAuthorities", "executionBudget", "readyArbitration", "requiredExecutionFeatures"]
      .filter(key => graph[key] !== undefined)
      .map(key => [key, graph[key]])) : {}),
    ...(isObject(carrier.contractCatalog) ? { contractCatalog: carrier.contractCatalog } : {})
  };
}

async function resolveBaseProviders(plan, configuration, context) {
  const hasBase = isObject(context?.providers);
  const base = hasBase ? context.providers : {};
  const requiredProfiles = new Set(
    (plan.realizationOverlay?.providerBindings ?? []).map(binding => binding.providerProfileId)
  );
  if (hasBase || (Array.isArray(configuration?.providers) && configuration.providers.length > 0)) {
    const merged = await resolveDeclaredProviderEntries(configuration, context, base, requiredProfiles);
    if (Object.keys(merged).length > 0 || hasBase) return merged;
  }
  if (typeof context?.resolveProvider === "function") {
    const bindings = plan.realizationOverlay?.providerBindings ?? [];
    const resolved = await Promise.all(bindings.map(async (binding) =>
      [binding.providerProfileId, await context.resolveProvider(binding, configuration)]));
    return Object.fromEntries(resolved);
  }
  // A configuration that declares its providers declares them all: a profile the plan names and no entry
  // supplies is the scheduler's PROVIDER_BINDING_DIVERGENCE, as in every other kernel.
  if (Array.isArray(configuration?.providers)) return {};
  throw new Error("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
}
async function resolveDeclaredProviders(plan, configuration, context) {
  const bindings = plan.realizationOverlay?.providerBindings ?? [];
  const nativeRequired = bindings.some(binding => binding.providerProfileId === NATIVE_CONTRACT_ADMISSION_ID);
  let base;
  try {
    base = await resolveBaseProviders(plan, configuration, context);
  } catch (error) {
    // A graph whose only provider needs are kernel-native (contract admission)
    // resolves without a declared provider list.
    const nativeOnly = bindings.length > 0 && bindings.every(binding => binding.providerProfileId === NATIVE_CONTRACT_ADMISSION_ID);
    if (nativeOnly && /SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING/.test(error?.message ?? "")) base = {};
    else throw error;
  }
  const providers = { ...base };
  // A graph that declares the contract-admission mechanic resolves it to the
  // kernel-native provider; admission itself is enforced through admitContract.
  if (nativeRequired && providers[NATIVE_CONTRACT_ADMISSION_ID] === undefined) {
    providers[NATIVE_CONTRACT_ADMISSION_ID] = createMechanicProvider();
  }
  return providers;
}

// The scheduler enforces contract admission from the plan's catalog, so the
// carrier supplies it the same way the consumer-plan host does.
function resolveContractAdmission(plan, context) {
  if (typeof context?.admitContract === "function") return context.admitContract;
  const contracts = plan.contractCatalog?.contracts;
  return isObject(contracts) && Object.keys(contracts).length > 0
    ? createSynchronousSchemaAdmission(plan.contractCatalog).admits
    : undefined;
}

// What a host provider operation is told of the cell it serves: its identity,
// the executing scenario's root input and the entering decomposition input,
// null when absent.
const providerContext = context => ({
  cellId: context?.cellId ?? null,
  rootInput: context?.rootInput ?? null,
  decompositionInput: context?.decompositionInput ?? null
});

// The plan entry: executes a materialized plan whose every bound provider
// profile is invoked through one host-supplied generic provider operation,
// `invokeProvider(providerProfileId, input, context)`, answering a provider result
// envelope ({outcomeValue, outcomeVariant?, disposition?}) or a bare value. A
// refusal of the operation is the cell's failure, as any provider's is. The
// host may also bind edge projection, `projectBinding(bindingAuthorityId,
// input)`, and contract admission, `admitContract(contractId, value)`; a
// collaborator it does not bind is absent, as it is to the scheduler.
export async function executeSemanticExecutionGraphPlan(plan, input, rootExecutionId, invokeProvider, projectBinding, admitContract) {
  const providers = {};
  for (const binding of plan?.realizationOverlay?.providerBindings ?? []) {
    const profileId = binding.providerProfileId;
    providers[profileId] = (value, context) => invokeProvider(profileId, value, providerContext(context));
  }
  return new GraphTokenScheduler(plan, {
    providers,
    ...(typeof rootExecutionId === "string" ? { rootExecutionId } : {}),
    ...(typeof projectBinding === "function" ? { projectBinding: (bindingAuthorityId, value) => projectBinding(bindingAuthorityId, value) } : {}),
    ...(typeof admitContract === "function" ? { admitContract: (contractId, value) => admitContract(contractId, value) } : {})
  }).execute(input);
}

export async function executeSemanticExecutionGraph(configuration, input, context = {}) {
  // The registry's declared providers join the runner's own; a profile both
  // declare is refused as a duplicate by the declared-provider resolver.
  if (Array.isArray(context?.declaredProviders) && context.declaredProviders.length > 0)
    configuration = { ...configuration, providers: [...(configuration?.providers ?? []), ...context.declaredProviders] };
  const plan = resolvePlan(input, configuration, context);
  const providers = await resolveDeclaredProviders(plan, configuration, context);
  const caseInput = Object.hasOwn(input, "input") ? input.input
    : context.rootInput !== undefined ? context.rootInput
      : input;
  // The run identity may be declared by the database Port configuration, since
  // the estate carrier supplies only `configuration`.
  const rootExecutionId = context.rootExecutionId ?? configuration?.rootExecutionId;
  const admitContract = resolveContractAdmission(plan, context);
  const onTestimony = typeof context.onTestimony === "function" ? context.onTestimony
    : typeof configuration?.onTestimony === "function" ? configuration.onTestimony : undefined;
  return new GraphTokenScheduler(plan.canonicalGraph, plan.realizationOverlay, {
    providers,
    planType: plan.executionEmbodimentPlanType,
    ...(rootExecutionId !== undefined ? { rootExecutionId } : {}),
    ...(typeof context.cancelled === "function" ? { cancelled: context.cancelled } : {}),
    ...(admitContract ? { admitContract } : {}),
    ...(typeof context.projectBinding === "function" ? { projectBinding: context.projectBinding } : {}),
    ...(typeof context.now === "function" ? { now: context.now } : {}),
    ...(typeof context.monotonic === "function" ? { monotonic: context.monotonic } : {}),
    ...(onTestimony ? { onTestimony } : {})
  }).execute(caseInput);
}

// The carrier entry with its providers supplied by one host-supplied generic
// provider operation: every profile the realized plan binds, except the
// kernel-native contract admission, is invoked as
// `invokeProvider(providerProfileId, input, context)`, exactly as the plan entry's are.
export async function executeSemanticExecutionGraphThrough(configuration, input, context, invokeProvider) {
  const declaredContext = isObject(context) ? context : {};
  const plan = resolvePlan(input, configuration, declaredContext);
  const providers = {};
  for (const binding of plan.realizationOverlay?.providerBindings ?? []) {
    const profileId = binding.providerProfileId;
    if (profileId !== NATIVE_CONTRACT_ADMISSION_ID) providers[profileId] = (value, context) => invokeProvider(profileId, value, providerContext(context));
  }
  return executeSemanticExecutionGraph(configuration, input, { ...declaredContext, providers });
}
