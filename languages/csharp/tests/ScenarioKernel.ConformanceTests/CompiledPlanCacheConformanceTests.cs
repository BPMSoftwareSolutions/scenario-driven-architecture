using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The compiled-plan cache (rules P1-P5 of
/// kernel/semantic-authority/execution/compiled-plan-cache.semantic-authority.json):
/// a plan served from the cache equals a fresh compile with the envelope's own
/// input, a change to the declared sources is another plan, and the plans held
/// stay within the byte budget, least recently used first out.
/// </summary>
public sealed class CompiledPlanCacheConformanceTests
{
    private static JsonObject Sources() => JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot,
        "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!["sources"]!.AsObject();

    private static JsonObject WithInput(JsonObject sources, JsonNode input)
    {
        var carried = (JsonObject)sources.DeepClone();
        carried["input"] = input.DeepClone();
        return carried;
    }

    private static JsonObject Changed(JsonObject sources)
    {
        var changed = (JsonObject)sources.DeepClone();
        changed["capability"]!["capabilityId"] = "graph-compilation-fixture-changed";
        return changed;
    }

    private static JsonObject Fresh(JsonObject input) =>
        SemanticExecutionGraphCompilationProvider.CompileThrough(new CompiledPlanCache(0), input);

    [Fact]
    public void A_compiled_plan_is_served_from_the_cache_for_the_same_declared_sources()
    {
        var plans = new CompiledPlanCache(long.MaxValue);
        var sources = Sources();

        SemanticExecutionGraphCompilationProvider.CompileThrough(plans, WithInput(sources, new JsonObject { ["envelope"] = 1 }));
        var served = SemanticExecutionGraphCompilationProvider.CompileThrough(plans, WithInput(sources, new JsonObject { ["envelope"] = 2 }));

        Assert.Equal(1, plans.Misses);
        Assert.Equal(1, plans.Hits);
        Assert.True(JsonNode.DeepEquals(Fresh(WithInput(sources, new JsonObject { ["envelope"] = 2 })), served));
        Assert.True(JsonNode.DeepEquals(new JsonObject { ["envelope"] = 2 }, served["input"]));
    }

    [Fact]
    public void A_change_to_the_declared_sources_is_another_plan()
    {
        var plans = new CompiledPlanCache(long.MaxValue);
        var sources = Sources();

        var first = SemanticExecutionGraphCompilationProvider.CompileThrough(plans, sources);
        var changed = SemanticExecutionGraphCompilationProvider.CompileThrough(plans, Changed(sources));

        Assert.Equal(2, plans.Misses);
        Assert.Equal(0, plans.Hits);
        Assert.True(JsonNode.DeepEquals(Fresh(Changed(sources)), changed));
        Assert.NotEqual(first["canonicalGraphDigest"]!.GetValue<string>(), changed["canonicalGraphDigest"]!.GetValue<string>());
    }

    [Fact]
    public void The_cache_holds_plans_within_its_budget_the_least_recently_used_out()
    {
        var sources = Sources();
        var measure = new CompiledPlanCache(long.MaxValue);
        SemanticExecutionGraphCompilationProvider.CompileThrough(measure, sources);
        var first = measure.HeldBytes;
        SemanticExecutionGraphCompilationProvider.CompileThrough(measure, Changed(sources));
        var second = measure.HeldBytes - first;

        var plans = new CompiledPlanCache(Math.Max(first, second) + 1);
        SemanticExecutionGraphCompilationProvider.CompileThrough(plans, sources);
        SemanticExecutionGraphCompilationProvider.CompileThrough(plans, Changed(sources));
        SemanticExecutionGraphCompilationProvider.CompileThrough(plans, Changed(sources));
        SemanticExecutionGraphCompilationProvider.CompileThrough(plans, sources);

        Assert.Equal(1, plans.Count);
        Assert.Equal(1, plans.Hits);
        Assert.Equal(3, plans.Misses);
        Assert.True(plans.HeldBytes <= Math.Max(first, second) + 1);
    }

    [Fact]
    public void A_plan_larger_than_the_budget_is_compiled_and_never_held()
    {
        var plans = new CompiledPlanCache(0);
        var sources = Sources();

        var once = SemanticExecutionGraphCompilationProvider.CompileThrough(plans, sources);
        var twice = SemanticExecutionGraphCompilationProvider.CompileThrough(plans, sources);

        Assert.Equal(0, plans.Count);
        Assert.Equal(2, plans.Misses);
        Assert.True(JsonNode.DeepEquals(once, twice));
    }
}
