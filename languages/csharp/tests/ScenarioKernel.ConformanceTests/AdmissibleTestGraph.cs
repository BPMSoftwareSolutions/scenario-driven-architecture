using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The scheduler admits a plan through the structural validator, as every
/// kernel's does (graph-scheduler-structural-admission.v1). A graph a test
/// builds by hand declares only what the test reads; this completes what the
/// graph contract requires of it and the test does not vary (edge ports and
/// lineage, a physical cell's primitive profile, a binding authority between
/// different contracts when asked) and commits it in canonical order, so its
/// digest is the canonical digest the overlay is bound to.
/// </summary>
internal static class AdmissibleTestGraph
{
    public static JsonObject Complete(JsonObject graph, bool bindDifferentContracts = false)
    {
        var cells = graph["cells"]!.AsArray().OfType<JsonObject>()
            .ToDictionary(cell => cell["cellId"]!.GetValue<string>(), StringComparer.Ordinal);
        foreach (var cell in cells.Values)
            if (cell["altitude"]?.GetValue<string>() == "physical" && cell["execution"] is JsonObject execution
                && execution["primitiveProfileId"] is null && cell["primitiveProfileId"] is null)
                execution["primitiveProfileId"] = $"primitive:{cell["cellId"]!.GetValue<string>()}";
        foreach (var edge in graph["edges"]!.AsArray().OfType<JsonObject>())
        {
            var edgeId = edge["edgeId"]!.GetValue<string>();
            var kind = edge["kind"]!.GetValue<string>();
            var source = cells[edge["from"]!["cellId"]!.GetValue<string>()];
            var target = cells[edge["to"]!["cellId"]!.GetValue<string>()];
            if (edge["from"]!["portId"] is null) edge["from"]!["portId"] = source["outcome"]!["portId"]!.DeepClone();
            if (edge["to"]!["portId"] is null)
                edge["to"]!["portId"] = (kind == "return" ? target["outcome"] : target["input"])!["portId"]!.DeepClone();
            edge["sourcePointers"] ??= new JsonArray($"fixture.json#/{edgeId}");
            edge["authorityDigest"] ??= source["execution"]?["authorityDigest"]?.DeepClone();
            if (bindDifferentContracts && kind != "return" && edge["bindingAuthorityId"] is null
                && source["outcome"]?["contractId"]?.GetValue<string>() != target["input"]?["contractId"]?.GetValue<string>())
                edge["bindingAuthorityId"] = $"binding:{edgeId}";
        }
        return GraphCanonical.Normalize(graph);
    }
}
