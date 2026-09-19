using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# kernel host seams: the declared-read executor binds from
/// <c>kernel.readQuery</c> and the platform-effect dispatcher binds from the
/// host, so a graph cell reaches the declared mechanic instead of failing with
/// DECLARED_READ_EXECUTOR_MISSING or MISSING_SDA_PLATFORM_CAPABILITY.
/// </summary>
public sealed class MechanicHostBindingsTests
{
    private static GraphExecutionContext Cell(JsonObject configuration) =>
        new("graph:test", "cell:test", "execution:test:cell:test:1", "execution:test", null, configuration, null, null);

    [Fact]
    public async Task Declared_read_factory_binds_the_host_read_runner()
    {
        var statements = new List<string>();
        var host = new KernelHostBindings
        {
            ReadQuery = (statement, _) =>
            {
                statements.Add(statement);
                return new DeclaredReadResult(false,
                    [new List<JsonObject> { new() { ["graph_source"] = """{"answer":42}""" } }]);
            }
        };
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, host);
        var provider = providers["sda-declared-read-graph-provider.v1"];
        var configuration = new JsonObject
        {
            ["binding"] = new JsonObject
            {
                ["configuration"] = new JsonObject
                {
                    ["statement"] = "SELECT graph_source",
                    ["resultColumn"] = "graph_source"
                }
            }
        };

        var outcome = await provider(new JsonObject { ["payload"] = new JsonObject() }, Cell(configuration), CancellationToken.None);

        Assert.Equal("SELECT graph_source", Assert.Single(statements));
        Assert.Equal(42, outcome.OutcomeValue!["answer"]!.GetValue<int>());
    }

    [Fact]
    public async Task Platform_effect_factory_binds_the_host_dispatcher()
    {
        JsonObject? dispatched = null;
        var host = new KernelHostBindings
        {
            InvokePlatformEffect = (mechanicId, _, input, _, _, _) =>
            {
                dispatched = new JsonObject { ["mechanicId"] = mechanicId, ["observed"] = input?.DeepClone() };
                return ValueTask.FromResult<JsonNode?>(dispatched);
            }
        };
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, host);
        var provider = providers["sda-platform-effect-graph-provider.v1"];
        var configuration = new JsonObject
        {
            ["binding"] = new JsonObject
            {
                ["platformCapabilityId"] = GovernedEffectPorts.GovernedHttpExchangePort,
                ["configuration"] = new JsonObject()
            }
        };

        var outcome = await provider(new JsonObject { ["request"] = 1 }, Cell(configuration), CancellationToken.None);

        Assert.NotNull(dispatched);
        Assert.Equal(GovernedEffectPorts.GovernedHttpExchangePort, outcome.OutcomeValue!["mechanicId"]!.GetValue<string>());
        Assert.Equal(1, outcome.OutcomeValue["observed"]!["request"]!.GetValue<int>());
    }

    [Fact]
    public void Observation_filter_keeps_only_declared_telemetry_members()
    {
        var authority = new JsonObject
        {
            ["observationFields"] = new JsonArray("observationType", "cellId", "cellAltitude", "durationMilliseconds"),
            ["entryFields"] = new JsonArray("status", "text"),
            ["objectFields"] = new JsonObject
            {
                ["display"] = new JsonArray("entry"),
                ["providerEvidence"] = new JsonArray("reachedStage", "exchangeCount", "httpStatus")
            }
        };
        var filter = KernelObservation.CreateObservationFilter(authority);
        var filtered = filter(new JsonObject
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:test",
            ["cellAltitude"] = "provider",
            ["durationMilliseconds"] = 0.5,
            ["inputDigest"] = "sha256:secret",
            ["display"] = new JsonObject
            {
                ["entry"] = new JsonObject { ["status"] = "completed", ["text"] = "cell:test", ["admission"] = "admitted" }
            },
            ["providerEvidence"] = new JsonObject { ["reachedStage"] = "response-complete", ["httpStatus"] = 429, ["secret"] = "credential" }
        });

        Assert.Equal("cell:test", filtered["cellId"]!.GetValue<string>());
        Assert.NotNull(filtered["display"]!["entry"]);
        Assert.Null(filtered["display"]!["entry"]!["admission"]);
        Assert.Equal("response-complete", filtered["providerEvidence"]!["reachedStage"]!.GetValue<string>());
        Assert.Equal(429, filtered["providerEvidence"]!["httpStatus"]!.GetValue<int>());
        Assert.Null(filtered["providerEvidence"]!["secret"]);
        Assert.DoesNotContain("secret", filtered.ToJsonString(), StringComparison.OrdinalIgnoreCase);
    }
}
