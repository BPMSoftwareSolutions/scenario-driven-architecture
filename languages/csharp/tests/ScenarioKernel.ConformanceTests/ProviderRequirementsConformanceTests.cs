using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Provider requirements Q1, as every kernel replays them
/// (conformance/corpus/provider-requirements/provider-requirements.v1.json): the
/// kernel compiles a capability as a delivery does, stops at the compiled plan,
/// realizes its overlay with the runner's execution configuration and the
/// registry's rules, and answers each binding and each bound profile's declared
/// languages, or fails exactly as the delivery would.
/// </summary>
public sealed class ProviderRequirementsConformanceTests
{
    private static readonly Lazy<JsonObject> Corpus = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "provider-requirements", "provider-requirements.v1.json")))!.AsObject());

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray()) ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    // The declared graph runner: compile, then run with the vector's execution configuration.
    private static JsonObject Runner(JsonObject vector)
    {
        var runner = DeclaredCompileHarness.RunDeclaredGraphSource();
        runner["executionAuthorities"]![0]!["operations"]!.AsArray().Add(new JsonObject { ["kind"] = "invoke-port", ["portId"] = "run" });
        runner["interfaceAuthority"]!["portBindings"]!.AsArray().Add(new JsonObject
        {
            ["portId"] = "run",
            ["platformCapabilityId"] = "sda-semantic-execution-graph-execution-port.v1",
            ["configuration"] = new JsonObject
            {
                ["overlayBindings"] = vector["runOverlayBindings"]!.DeepClone(),
                ["providers"] = vector["runProviders"]!.DeepClone()
            }
        });
        return runner;
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Vector_answers_as_declared(string vectorId)
    {
        var vector = Corpus.Value["vectors"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["vectorId"]!.GetValue<string>() == vectorId);
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(fixture["sources"]!.AsObject(), Runner(vector));
        var authority = Path.Combine(Path.GetTempPath(), "sda-provider-requirements-" + Guid.NewGuid().ToString("N") + ".json");
        await File.WriteAllTextAsync(authority, new JsonObject
        {
            ["declaredProviders"] = vector["hostDeclaredProviders"]!.DeepClone()
        }.ToJsonString());
        try
        {
            var carrier = new CarrierContext
            {
                SdaRoot = RepositoryPaths.RepositoryRoot,
                DataAccess = dataAccess,
                ProviderAuthorityPath = authority
            };
            var provider = ProviderRequirementsProvider.CreateProviderRequirementsProvider(carrier);
            var expect = vector["expect"]!.AsObject();
            if (expect["answer"] is JsonObject answer)
            {
                var outcome = await provider(vector["request"]!.DeepClone(), null!, CancellationToken.None);
                Assert.True(JsonNode.DeepEquals(answer, outcome.OutcomeValue),
                    $"expected {answer.ToJsonString()}\nobserved {outcome.OutcomeValue?.ToJsonString()}");
            }
            else
            {
                var refusal = await Assert.ThrowsAnyAsync<Exception>(async () =>
                    await provider(vector["request"]!.DeepClone(), null!, CancellationToken.None));
                Assert.StartsWith(expect["errorCode"]!.GetValue<string>(), refusal.Message);
            }
        }
        finally { File.Delete(authority); }
    }

    [Fact]
    public async Task The_port_refuses_outside_a_deliverys_carrier()
    {
        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await ProviderRequirementsProvider.CreateProviderRequirementsProvider(null)(
                new JsonObject { ["capabilityId"] = "graph-compilation-fixture" }, null!, CancellationToken.None));
        Assert.Equal("PROVIDER_REQUIREMENTS_NOT_BOUND", refusal.Message);
    }
}
