using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Provider boundary for sda-semantic-execution-graph-compilation-port.v1. The
/// compiler consumes a <c>sources</c> document; the estate declares authority
/// in its semantic-definition shape (capability + authorityGraph), so this
/// adapter maps that shape to sources and keeps the database the single source.
/// </summary>
public static class SemanticExecutionGraphCompilationProvider
{
    private static readonly SemanticExecutionGraphCompiler Compiler = new();

    // The declared sources members are exactly the members the compiler reads.
    // The invocation carrier threads the request input through the graph source
    // as a sibling `input` member (InvocationBoot.cs:130); it is execution
    // input, never authority, so the duck-typed fast path normalizes to the
    // declared member set instead of returning the object whole.
    private static readonly string[] DeclaredSourcesMembers = new[]
    {
        "scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
        "semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
        "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
        "readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry", "authorityDigest"
    };

    private static JsonObject DeclaredSources(JsonObject input, JsonObject capability)
    {
        var sources = new JsonObject
        {
            ["capability"] = new JsonObject
            {
                ["capabilityId"] = capability["capabilityId"]?.DeepClone(),
                ["rootScenarioId"] = capability["rootScenarioId"]?.DeepClone()
            }
        };
        foreach (var member in DeclaredSourcesMembers)
            if (input[member] is not null) sources[member] = input[member]!.DeepClone();
        return sources;
    }

    public static JsonObject CompilationSources(JsonObject input)
    {
        if (input["capability"] is JsonObject capability
            && capability["capabilityId"]?.GetValue<string>() is { Length: > 0 }
            && input["scenarios"] is JsonArray)
            return DeclaredSources(input, capability);
        var graph = input["authorityGraph"] as JsonObject ?? input;
        var capabilityId = (input["capability"] as JsonObject)?["capabilityId"]?.GetValue<string>()
            ?? input["capabilityId"]?.GetValue<string>();
        var rootScenarioId = graph["rootScenarioId"]?.GetValue<string>();
        if (capabilityId is null || rootScenarioId is null || graph["scenarios"] is not JsonArray scenarios)
            throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
        var sources = new JsonObject
        {
            ["capability"] = new JsonObject { ["capabilityId"] = capabilityId, ["rootScenarioId"] = rootScenarioId },
            ["scenarios"] = scenarios.DeepClone(),
            ["transitions"] = (graph["transitions"] as JsonArray)?.DeepClone() ?? new JsonArray(),
            ["executionAuthorities"] = (graph["executionAuthorities"] as JsonArray)?.DeepClone() ?? new JsonArray(),
            ["interfaceAuthority"] = graph["interfaceAuthority"]?.DeepClone()
        };
        foreach (var key in new[] { "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities" })
            if (graph[key] is not null) sources[key] = graph[key]!.DeepClone();
        foreach (var key in new[] { "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration" })
            if (graph[key] is not null) sources[key] = graph[key]!.DeepClone();
        var transformations = graph["semanticTransformations"] ?? input["semanticTransformations"];
        if (transformations is not null) sources["semanticTransformations"] = transformations.DeepClone();
        var sourceRefs = graph["sourceRefs"] ?? input["sourceRefs"];
        if (sourceRefs is not null) sources["sourceRefs"] = sourceRefs.DeepClone();
        if (input["authorityDigest"] is not null) sources["authorityDigest"] = input["authorityDigest"]!.DeepClone();
        return sources;
    }

    public static JsonObject CompileSemanticExecutionGraph(object? configuration, JsonObject input) =>
        CompileThrough(CompiledPlanCache.Process, input);

    /// <summary>
    /// One compile of the declared sources through <paramref name="plans"/>: a
    /// held plan, or the compiler's (compiled-plan cache rules P1-P4).
    /// </summary>
    public static JsonObject CompileThrough(CompiledPlanCache plans, JsonObject input)
    {
        var sources = CompilationSources(input);
        var (compiled, digest) = plans.Resolve(sources, () =>
        {
            var fresh = Compiler.Compile(sources);
            return (fresh, SemanticExecutionGraphCompiler.CanonicalGraphDigest(fresh["graph"]!.AsObject()));
        });
        // The realization overlay must carry the canonical graph digest, so the
        // compile boundary returns the digest the data side binds into the overlay.
        // It also names the graph `canonicalGraph` and passes the invocation input
        // through, so a read -> compile -> execute chain threads one carrier value.
        compiled["canonicalGraph"] = compiled["graph"]!.DeepClone();
        compiled["canonicalGraphDigest"] = digest;
        if (input["input"] is not null) compiled["input"] = input["input"]!.DeepClone();
        return compiled;
    }
}
