using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

public sealed class ProviderProfileBoundaryTests
{
    private const string ProfileId = "fixture-provider-profile.v1";
    private const string ProfileDigest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    [Fact]
    public async Task Consumer_declared_profile_is_schema_admitted_and_invoked_without_a_host_authority_file()
    {
        using var profileSchema = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "kernel", "schemas", "provider-profile.v2.schema.json")));
        using var primitives = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "kernel", "schemas", "semantic-primitives.schema.json")));
        using var registry = new KernelSchemaRegistry(
            new Dictionary<string, JsonDocument>(StringComparer.Ordinal)
            {
                ["sda-provider-profile.v2"] = profileSchema,
                ["semantic-primitives.schema.json"] = primitives
            },
            new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["semantic-primitives.schema.json"] = "semantic-primitives.schema.json"
            });
        var validator = new JsonSchemaContractValidator(registry);
        var profile = new JsonObject
        {
            ["profileType"] = "sda-provider-profile.v2",
            ["profileId"] = ProfileId,
            ["profileDigest"] = ProfileDigest,
            ["providerId"] = "fixture-provider",
            ["mechanicIds"] = new JsonArray("sda-memory-scenario-loader.v1", "parity-compare"),
            ["implementationRef"] = "fixture:implementation/profile-bound",
            ["sourceAuthorityDigest"] = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            ["effectClassification"] = "pure",
            ["determinism"] = "deterministic",
            ["conformanceRefs"] = new JsonArray("fixture:conformance/provider-profile"),
            ["physicalPrimitiveProfiles"] = new JsonArray()
        };

        var admitted = await validator.AdmitAsync(
            new ContractReference("sda-provider-profile.v2"), profile, CancellationToken.None);
        Assert.Same(profile, admitted);

        var missingImplementation = (JsonObject)profile.DeepClone();
        missingImplementation.Remove("implementationRef");
        await Assert.ThrowsAsync<ContractAdmissionException>(async () => await validator.AdmitAsync(
            new ContractReference("sda-provider-profile.v2"), missingImplementation, CancellationToken.None));

        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "for-each-parity.plan.v3.json")))!.AsObject();
        var plan = (JsonObject)fixture["plan"]!.DeepClone();
        foreach (var binding in plan["realizationOverlay"]!["providerBindings"]!.AsArray().OfType<JsonObject>())
        {
            binding["providerProfileId"] = ProfileId;
            binding["providerProfileDigest"] = ProfileDigest;
        }
        var configuration = new JsonObject
        {
            ["rootExecutionId"] = fixture["rootExecutionId"]!.DeepClone(),
            ["providers"] = new JsonArray(new JsonObject
            {
                ["providerProfileId"] = ProfileId,
                ["type"] = typeof(ProfileBoundProvider).FullName!,
                ["method"] = nameof(ProfileBoundProvider.Invoke)
            })
        };
        var input = new JsonObject
        {
            ["plan"] = plan,
            ["input"] = fixture["input"]!.DeepClone()
        };

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            configuration, input, new JsonObject());

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"passed":true,"cases":["alpha","beta","gamma"]}"""),
            result["outcome"]));
        var providerCells = result["cellTestimony"]!.AsArray()
            .OfType<JsonObject>()
            .Where(cell => cell["providerProfileId"] is not null)
            .ToList();
        Assert.NotEmpty(providerCells);
        Assert.All(providerCells, cell => Assert.Equal(ProfileId, cell["providerProfileId"]!.GetValue<string>()));
    }
}

public static class ProfileBoundProvider
{
    public static ValueTask<GraphProviderOutcome> Invoke(
        JsonNode? input, GraphExecutionContext context, CancellationToken cancellationToken) =>
        ValueTask.FromResult(input is JsonArray results
            ? new GraphProviderOutcome(new JsonObject
            {
                ["passed"] = results.All(item => JsonNode.DeepEquals(item!["actual"], item["expected"])),
                ["cases"] = new JsonArray(results.Select(item => JsonValue.Create(item!["caseId"]!.GetValue<string>())).ToArray())
            })
            : new GraphProviderOutcome(new JsonObject
            {
                ["caseId"] = input!["caseId"]!.DeepClone(),
                ["actual"] = input["actual"]!.DeepClone(),
                ["expected"] = input["expected"]!.DeepClone()
            }));
}
