import { canonicalGraphDigest } from "@sda/semantic-execution-graph-resolver";

// Materializes a realization overlay from a compiled graph and a declared
// binding rule: one provider binding per `requiredProviderSlots` entry, matched
// by `mechanicId`. The rule is data; the builder is the kernel interpretation.
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

export function buildSemanticExecutionGraphOverlay(configuration, input) {
  const graph = input?.canonicalGraph ?? input?.graph ?? input?.plan?.canonicalGraph;
  if (!isObject(graph)) throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_GRAPH_MISSING");
  const digest = input?.canonicalGraphDigest ?? canonicalGraphDigest(graph);
  const targetId = configuration?.targetId ?? input?.targetId ?? "node";
  const bindings = configuration?.bindings;
  if (!Array.isArray(bindings)) throw new Error("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDINGS_MISSING");
  const byMechanic = new Map(bindings.map((entry) => [entry.mechanicId, entry]));
  const providerBindings = (graph.requiredProviderSlots ?? []).map((slot) => {
    const rule = byMechanic.get(slot.mechanicId);
    if (!rule) throw new Error(`SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: '${slot.mechanicId}'`);
    return {
      slotId: slot.slotId,
      cellId: slot.cellId,
      mechanicId: slot.mechanicId,
      providerProfileId: rule.providerProfileId,
      providerProfileDigest: rule.providerProfileDigest,
      implementationRef: rule.implementationRef
    };
  });
  return {
    overlayType: "execution-graph-realization-overlay.v1",
    overlayId: configuration?.overlayId ?? `overlay:${graph.graphId}:${targetId}`,
    graphId: graph.graphId,
    canonicalGraphDigest: digest,
    targetId,
    providerBindings,
    physicalCells: [],
    physicalEdges: []
  };
}
