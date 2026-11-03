import { SemanticExecutionGraphCompiler, canonicalGraphDigest } from "@sda/semantic-execution-graph-resolver";
import { compiledPlanCache } from "./compiled-plan-cache.mjs";

const compiler = new SemanticExecutionGraphCompiler();
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

// The compiler consumes a `sources` document. The estate declares authority in
// its semantic-definition shape (capability + authorityGraph); this adapter
// maps that shape to sources so the database stays the single source and no
// bespoke sources document has to be authored.
//
// The declared sources members are exactly the members the compiler reads. The
// invocation carrier threads the request input through the graph source as a
// sibling `input` member (command-carrier.mjs:558); it is execution input,
// never authority, so the duck-typed fast path normalizes to the declared
// member set instead of returning the object whole.
const SOURCES_MEMBERS = Object.freeze([
  "scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
  "semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
  "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
  "readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry", "authorityDigest"
]);
function declaredSources(input) {
  const sources = {
    capability: { capabilityId: input.capability.capabilityId, rootScenarioId: input.capability.rootScenarioId }
  };
  for (const member of SOURCES_MEMBERS) {
    if (input[member] !== undefined) sources[member] = input[member];
  }
  return sources;
}
export function compilationSources(input) {
  if (isObject(input?.capability) && typeof input.capability.capabilityId === "string" && Array.isArray(input.scenarios)) {
    return declaredSources(input);
  }
  const graph = isObject(input?.authorityGraph) ? input.authorityGraph : input;
  const capabilityId = isObject(input?.capability) ? input.capability.capabilityId : input?.capabilityId;
  const rootScenarioId = isObject(graph) ? graph.rootScenarioId : undefined;
  if (typeof capabilityId !== "string" || typeof rootScenarioId !== "string" || !Array.isArray(graph?.scenarios)) {
    throw new Error("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
  }
  return {
    capability: { capabilityId, rootScenarioId },
    scenarios: graph.scenarios,
    transitions: graph.transitions ?? [],
    executionAuthorities: graph.executionAuthorities ?? [],
    interfaceAuthority: graph.interfaceAuthority,
    ...(graph.semanticTransformations ?? input.semanticTransformations
      ? { semanticTransformations: graph.semanticTransformations ?? input.semanticTransformations } : {}),
    ...(graph.scenarioOutcomes ? { scenarioOutcomes: graph.scenarioOutcomes } : {}),
    ...(graph.edgeGroups ? { edgeGroups: graph.edgeGroups } : {}),
    ...(graph.recurrenceAuthorities ? { recurrenceAuthorities: graph.recurrenceAuthorities } : {}),
    // Graph-v2 dispatch declarations pass through the declared-authority shape
    // untouched, so the compiler's v2 output path can preserve them.
    ...(graph.graphType !== undefined ? { graphType: graph.graphType } : {}),
    ...(graph.dispatchAuthorities !== undefined ? { dispatchAuthorities: graph.dispatchAuthorities } : {}),
    ...(graph.executionBudget !== undefined ? { executionBudget: graph.executionBudget } : {}),
    ...(graph.requiredExecutionFeatures !== undefined ? { requiredExecutionFeatures: graph.requiredExecutionFeatures } : {}),
    ...(graph.readyArbitration !== undefined ? { readyArbitration: graph.readyArbitration } : {}),
    ...(graph.sourceRefs ?? input.sourceRefs ? { sourceRefs: graph.sourceRefs ?? input.sourceRefs } : {}),
    ...(input.authorityDigest !== undefined ? { authorityDigest: input.authorityDigest } : {})
  };
}

export async function compileSemanticExecutionGraph(_configuration, input) {
  return compileThrough(compiledPlanCache, input);
}

// One compile of the declared sources through `plans`: a held plan, or the
// compiler's (compiled-plan cache rules P1-P4).
export function compileThrough(plans, input) {
  const sources = compilationSources(input);
  const { compiled, digest } = plans.resolve(sources, () => {
    const fresh = compiler.compile(sources);
    return { compiled: fresh, digest: canonicalGraphDigest(fresh.graph) };
  });
  // The realization overlay must carry the canonical graph digest, so the
  // compile boundary returns the digest the data side binds into the overlay.
  // It also names the graph `canonicalGraph` and passes the invocation input
  // through, so a read -> compile -> execute chain threads one carrier value.
  return {
    ...compiled,
    canonicalGraph: compiled.graph,
    canonicalGraphDigest: digest,
    ...(isObject(input) && Object.hasOwn(input, "input") ? { input: input.input } : {})
  };
}
