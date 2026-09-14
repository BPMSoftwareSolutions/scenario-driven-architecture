using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Overlay builder for sda-semantic-execution-graph-overlay-port.v1. Materializes
/// a realization overlay from a compiled graph and a declared binding rule: one
/// provider binding per <c>requiredProviderSlots</c> entry, matched by
/// <c>mechanicId</c>. The rule is data; the builder is the kernel interpretation.
/// </summary>
public static class SemanticExecutionGraphOverlayProvider
{
    public static JsonObject BuildSemanticExecutionGraphOverlay(JsonObject configuration, JsonNode? input)
    {
        var carrier = input as JsonObject;
        var graph = carrier?["canonicalGraph"] as JsonObject
            ?? carrier?["graph"] as JsonObject
            ?? carrier?["plan"]?["canonicalGraph"] as JsonObject
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_GRAPH_MISSING");
        var digest = carrier?["canonicalGraphDigest"]?.GetValue<string>() ?? GraphCanonical.CanonicalDigest(graph);
        var targetId = configuration["targetId"]?.GetValue<string>() ?? carrier?["targetId"]?.GetValue<string>() ?? "node";
        if (configuration["bindings"] is not JsonArray bindings)
            throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDINGS_MISSING");
        var byMechanic = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        foreach (var entry in bindings) byMechanic[entry!["mechanicId"]!.GetValue<string>()] = entry.AsObject();
        var providerBindings = new JsonArray();
        foreach (var slot in (graph["requiredProviderSlots"] as JsonArray) ?? new JsonArray())
        {
            var mechanicId = slot!["mechanicId"]!.GetValue<string>();
            if (!byMechanic.TryGetValue(mechanicId, out var rule))
                throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: '{mechanicId}'");
            providerBindings.Add(new JsonObject
            {
                ["slotId"] = slot["slotId"]!.DeepClone(),
                ["cellId"] = slot["cellId"]!.DeepClone(),
                ["mechanicId"] = slot["mechanicId"]!.DeepClone(),
                ["providerProfileId"] = rule["providerProfileId"]!.DeepClone(),
                ["providerProfileDigest"] = rule["providerProfileDigest"]!.DeepClone(),
                ["implementationRef"] = rule["implementationRef"]!.DeepClone()
            });
        }
        var overlayId = configuration["overlayId"]?.GetValue<string>() ?? $"overlay:{graph["graphId"]!.GetValue<string>()}:{targetId}";
        return new JsonObject
        {
            ["overlayType"] = "execution-graph-realization-overlay.v1",
            ["overlayId"] = overlayId,
            ["graphId"] = graph["graphId"]!.DeepClone(),
            ["canonicalGraphDigest"] = digest,
            ["targetId"] = targetId,
            ["providerBindings"] = providerBindings,
            ["physicalCells"] = new JsonArray(),
            ["physicalEdges"] = new JsonArray()
        };
    }
}
