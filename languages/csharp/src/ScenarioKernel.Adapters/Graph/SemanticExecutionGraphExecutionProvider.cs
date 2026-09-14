using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Carrier-callable entry for sda-semantic-execution-graph-execution-port.v1.
/// The scheduler is a class bound to a loaded plan; this adapts the declared
/// graph plus the carrier-resolved providers into that class, so the estate
/// carrier can invoke a capability's graph by function rather than by
/// materialized plan file.
/// </summary>
public static class SemanticExecutionGraphExecutionProvider
{
    public static async ValueTask<JsonObject> ExecuteSemanticExecutionGraph(
        JsonObject configuration,
        JsonNode? input,
        IReadOnlyDictionary<string, GraphProvider> providers,
        GraphBindingProjector? projectBinding = null,
        string? rootExecutionId = null,
        CancellationToken cancellationToken = default)
    {
        var plan = PlanFrom(input);
        var caseInput = input is JsonObject carrier && carrier.ContainsKey("input") ? carrier["input"] : input;
        var scheduler = new SemanticExecutionGraphScheduler(plan, providers, projectBinding);
        return await scheduler.ExecuteAsync(caseInput, rootExecutionId, cancellationToken);
    }

    private static JsonObject PlanFrom(JsonNode? input)
    {
        if (input is JsonObject source && source["plan"] is JsonObject plan) return plan;
        if (input is JsonObject carrier
            && carrier["canonicalGraph"] is JsonObject graph
            && carrier["realizationOverlay"] is JsonObject overlay)
        {
            var digest = carrier["canonicalGraphDigest"]?.GetValue<string>() ?? GraphCanonical.CanonicalDigest(graph);
            var mergedOverlay = (JsonObject)overlay.DeepClone();
            mergedOverlay["canonicalGraphDigest"] = overlay["canonicalGraphDigest"]?.GetValue<string>() ?? digest;
            return new JsonObject
            {
                ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
                ["target"] = carrier["target"]?.GetValue<string>() ?? "node",
                ["canonicalGraph"] = graph.DeepClone(),
                ["canonicalGraphDigest"] = digest,
                ["realizationOverlay"] = mergedOverlay
            };
        }
        throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
    }
}
