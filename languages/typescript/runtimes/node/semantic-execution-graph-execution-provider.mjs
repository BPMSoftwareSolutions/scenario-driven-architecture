import { pathToFileURL } from "node:url";
import { GraphTokenScheduler, canonicalGraphDigest } from "@sda/semantic-execution-graph-resolver";
import { buildSemanticExecutionGraphOverlay } from "./semantic-execution-graph-overlay-provider.mjs";
import { createSynchronousSchemaAdmission } from "./schema-contract-admission-provider.mjs";
import { createMechanicProvider } from "./semantic-execution-graph-mechanic-provider.mjs";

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
    // Contract admission is scheduler-native. Synthesize its binding so a compiled
    // graph that declares the mechanic does not fail for want of a provider row.
    const bindings = configuration.overlayBindings.some(entry => entry?.mechanicId === NATIVE_CONTRACT_ADMISSION_ID)
      ? configuration.overlayBindings
      : [...configuration.overlayBindings, {
        mechanicId: NATIVE_CONTRACT_ADMISSION_ID,
        providerProfileId: NATIVE_CONTRACT_ADMISSION_ID,
        providerProfileDigest: `sha256:${"0".repeat(64)}`,
        implementationRef: "kernel:native-contract-admission"
      }];
    overlay = buildSemanticExecutionGraphOverlay(
      { targetId: configuration.targetId, overlayId: configuration.overlayId, bindings },
      { canonicalGraph: graph, canonicalGraphDigest: digest });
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

function resolveFactoryHost(configuration, context) {
  const declaredOverrides = isObject(configuration?.effectContextOverrides) ? configuration.effectContextOverrides : undefined;
  const declaredEffectContext = isObject(configuration?.effectContext) ? configuration.effectContext : undefined;
  if (declaredOverrides === undefined && declaredEffectContext === undefined) return context;
  return {
    ...context,
    ...(declaredOverrides === undefined ? {} : {
      effectContextOverrides: {
        ...declaredOverrides,
        ...(isObject(context?.effectContextOverrides) ? context.effectContextOverrides : {})
      }
    }),
    ...(declaredEffectContext === undefined ? {} : {
      effectContext: { ...declaredEffectContext, ...(isObject(context?.effectContext) ? context.effectContext : {}) }
    })
  };
}

async function resolveBaseProviders(plan, configuration, context) {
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
      return [entry.providerProfileId, entry.factory === true ? providerExport(resolveFactoryHost(configuration, context)) : providerExport];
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

export async function executeSemanticExecutionGraph(configuration, input, context = {}) {
  const plan = resolvePlan(input, configuration);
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
