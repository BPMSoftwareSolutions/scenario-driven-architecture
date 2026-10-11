using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The governed write execution class: a declared change resolves through the
/// host runner, the provider returns the mutation receipt, and every refusal is
/// the declared code. The live executor path (authority, transaction, guards,
/// installer procedure) is exercised end-to-end by the estate acceptance.
/// </summary>
public sealed class DeclaredChangeProviderTests
{
    private static GraphExecutionContext Context(JsonObject configuration) =>
        new("g", "cell:change", "e", "re", null,
            new JsonObject { ["binding"] = new JsonObject { ["configuration"] = configuration } }, null, null);

    [Fact]
    public async Task Declared_change_provider_executes_through_the_host_runner_and_returns_the_receipt()
    {
        JsonObject? observed = null;
        var receipt = new JsonObject
        {
            ["contractId"] = "declared-change-receipt.v1",
            ["changeId"] = "install-scenario-registration-change",
            ["changeKind"] = "scenario-registration",
            ["disposition"] = "ROLLED_BACK",
            ["guardsRestored"] = 0,
            ["before"] = new JsonObject { ["disposition"] = "ADMITTED" },
            ["result"] = new JsonArray(new JsonArray(new JsonObject { ["result_set"] = "installed" }))
        };
        var provider = SemanticExecutionGraphDeclaredChangeProvider.CreateDeclaredChangeProvider(
            (change, _) => { observed = change; return ValueTask.FromResult<JsonObject?>(receipt); });
        var input = new JsonObject
        {
            ["change"] = new JsonObject { ["contractId"] = "scenario-registration-change.v1", ["capabilityId"] = "say-hello-world" }
        };

        var outcome = await provider(input, Context(new JsonObject
        {
            ["changeKind"] = "scenario-registration",
            ["payloadPath"] = "change"
        }), CancellationToken.None);

        Assert.Equal("declared-change.v1", observed!["contractId"]!.GetValue<string>());
        Assert.Equal("scenario-registration", observed["changeKind"]!.GetValue<string>());
        Assert.Equal("say-hello-world", observed["payload"]!["capabilityId"]!.GetValue<string>());
        Assert.Equal(receipt, outcome.OutcomeValue!.AsObject());
    }

    [Fact]
    public async Task Declared_change_provider_reads_kind_and_payload_from_declared_paths()
    {
        JsonObject? observed = null;
        var provider = SemanticExecutionGraphDeclaredChangeProvider.CreateDeclaredChangeProvider(
            (change, _) => { observed = change; return ValueTask.FromResult<JsonObject?>(new JsonObject { ["disposition"] = "COMMITTED" }); });
        var input = new JsonObject
        {
            ["selection"] = new JsonObject { ["kind"] = "provider-binding" },
            ["proposal"] = new JsonObject { ["payload"] = new JsonObject { ["providerId"] = "example" } }
        };

        var outcome = await provider(input, Context(new JsonObject
        {
            ["changeKindPath"] = "selection.kind",
            ["payloadPath"] = "proposal.payload"
        }), CancellationToken.None);

        Assert.Equal("provider-binding", observed!["changeKind"]!.GetValue<string>());
        Assert.Equal("example", observed["payload"]!["providerId"]!.GetValue<string>());
        Assert.Equal("COMMITTED", outcome.OutcomeValue!["disposition"]!.GetValue<string>());
    }

    [Fact]
    public async Task Declared_change_provider_refusals_are_deterministic()
    {
        var configured = SemanticExecutionGraphDeclaredChangeProvider.CreateDeclaredChangeProvider(
            (_, _) => ValueTask.FromResult<JsonObject?>(new JsonObject { ["disposition"] = "COMMITTED" }));
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await configured(new JsonObject(), Context(new JsonObject { ["payloadPath"] = "change" }), CancellationToken.None));
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await configured(new JsonObject(), Context(new JsonObject
            {
                ["changeKind"] = "scenario-registration",
                ["payloadPath"] = "change"
            }), CancellationToken.None));
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await configured(new JsonObject(), Context(new JsonObject
            {
                ["changeKind"] = "scenario-registration",
                ["payload"] = "not-an-object"
            }), CancellationToken.None));
        var withoutExecutor = SemanticExecutionGraphDeclaredChangeProvider.CreateDeclaredChangeProvider();
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await withoutExecutor(new JsonObject { ["change"] = new JsonObject() }, Context(new JsonObject
            {
                ["changeKind"] = "scenario-registration",
                ["payloadPath"] = "change"
            }), CancellationToken.None));
        var withoutReceipt = SemanticExecutionGraphDeclaredChangeProvider.CreateDeclaredChangeProvider(
            (_, _) => ValueTask.FromResult<JsonObject?>(null));
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await withoutReceipt(new JsonObject { ["change"] = new JsonObject() }, Context(new JsonObject
            {
                ["changeKind"] = "scenario-registration",
                ["payloadPath"] = "change"
            }), CancellationToken.None));
    }

    [Fact]
    public async Task Declared_change_engine_refuses_a_malformed_envelope_and_an_unknown_kind()
    {
        var authority = new JsonObject
        {
            ["changeKinds"] = new JsonArray(),
            ["changeAdmissions"] = new JsonArray(),
            ["changeContracts"] = new JsonObject()
        };
        await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await DeclaredChange.PrepareAsync(authority, new JsonObject { ["changeKind"] = "provider-binding" }));
        var unknown = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await DeclaredChange.PrepareAsync(authority, new JsonObject
            {
                ["contractId"] = "declared-change.v1",
                ["changeKind"] = "provider-binding",
                ["payload"] = new JsonObject()
            }));
        Assert.Contains("DECLARED_CHANGE_KIND_NOT_ADMITTED", unknown.Message, StringComparison.Ordinal);
    }

    [Fact]
    public void Registry_resolves_the_declared_change_provider_factory_with_the_host_binding()
    {
        var host = new KernelHostBindings
        {
            Metadata = new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot },
            ExecuteDeclaredChange = (_, _) => ValueTask.FromResult<JsonObject?>(new JsonObject { ["disposition"] = "ROLLED_BACK" })
        };
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, host);
        Assert.True(providers.ContainsKey("sda-declared-change-graph-provider.v1"),
            "the installed registry must declare the declared-change scheduler profile");
    }
}
