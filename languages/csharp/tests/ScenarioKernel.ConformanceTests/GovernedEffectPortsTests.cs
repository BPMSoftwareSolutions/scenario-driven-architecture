using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

public sealed class GovernedEffectPortsTests
{
    [Fact]
    public async Task Registry_dispatch_preserves_governed_context_and_cancellation()
    {
        var effects = Context();
        var dispatch = MechanicRegistry.CreateEffectDispatcher(RepositoryPaths.RepositoryRoot, effects);
        var execution = new GraphExecutionContext("g", "cell:effect", "e", "execution:registry", null, null, null, null);
        var identity = GovernedEffectPorts.ExternalCredentialReferenceBindingPort;
        Assert.Null(MechanicRegistry.ResolvePlatformMechanic(new JsonObject { ["platformCapabilityId"] = identity },
            RepositoryPaths.RepositoryRoot, new Dictionary<string, GraphProvider>()));
        var evidence = await dispatch(identity, CredentialConfiguration(), BindingRequest(), execution, null, CancellationToken.None);
        Assert.Equal("BOUND", evidence!["disposition"]!.GetValue<string>());
        Assert.True(effects.CredentialBindings.ContainsKey(evidence["opaqueBindingId"]!.GetValue<string>()));
        var denied = await dispatch(GovernedEffectPorts.GovernedHttpExchangePort, new JsonObject(), new JsonObject(), execution, null, CancellationToken.None);
        Assert.Equal("rejected-endpoint", denied!["disposition"]!.GetValue<string>());
        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await dispatch("sda-credential-vault-port.v1", new JsonObject(), new JsonObject(), execution, null, CancellationToken.None));
        Assert.StartsWith("CREDENTIAL_VAULT_OPERATION_UNSUPPORTED", error.Message);
        using var cancellation = new CancellationTokenSource();
        cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(async () =>
            await dispatch(identity, CredentialConfiguration(), BindingRequest(), execution, null, cancellation.Token));
    }

    [Theory]
    [InlineData("effects", "ObserveGovernedHttpExchange", true)]
    [InlineData("configuration", "ObserveGovernedHttpExchange", false)]
    [InlineData("effects", "MissingExport", false)]
    public async Task Registry_data_selects_the_export_and_absent_bindings_fail_closed(string invocation, string export, bool admitted)
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-effect-registry-" + Guid.NewGuid());
        try
        {
            var path = Path.Combine(root, MechanicRegistry.RegistryRef);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, new JsonObject
            {
                ["eventPorts"] = new JsonArray(new JsonObject
                {
                    ["platformCapabilityId"] = "fixture:new-effect", ["kind"] = "direct", ["invocation"] = invocation,
                    ["providerModule"] = "Graph/GovernedEffectPorts.cs", ["providerExport"] = export
                })
            }.ToJsonString());
            var dispatch = MechanicRegistry.CreateEffectDispatcher(root, Context());
            var execution = new GraphExecutionContext("g", "cell:effect", "e", "execution:registry", null, null, null, null);
            if (admitted)
            {
                var evidence = await dispatch("fixture:new-effect", new JsonObject(), new JsonObject(), execution, null, CancellationToken.None);
                Assert.Equal("rejected-endpoint", evidence!["disposition"]!.GetValue<string>());
            }
            else await Assert.ThrowsAsync<InvalidOperationException>(async () =>
                await dispatch("fixture:new-effect", new JsonObject(), new JsonObject(), execution, null, CancellationToken.None));
            await Assert.ThrowsAsync<InvalidOperationException>(async () =>
                await dispatch(GovernedEffectPorts.GovernedHttpExchangePort, new JsonObject(), new JsonObject(), execution, null, CancellationToken.None));
        }
        finally { if (Directory.Exists(root)) Directory.Delete(root, recursive: true); }
    }

    private static GovernedEffectContext Context(string credential = "secret") => new()
    {
        CredentialReader = _ => credential,
        Now = () => DateTimeOffset.UnixEpoch,
        RandomId = () => "fixed"
    };

    private static JsonObject BindingRequest() => new()
    {
        ["credentialReference"] = "RAPID_API_KEY",
        ["invocationIdentity"] = "equity-market-price-evidence.v1",
        ["requestingCapabilityId"] = "resolve-equity-market-price-evidence",
        ["endpointAuthorityDigest"] = "sha256:endpoint",
        ["effectScope"] = "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
        ["effectLineage"] = new JsonArray()
    };

    private static JsonObject CredentialConfiguration() => new()
    {
        ["credentialAuthorities"] = new JsonArray(new JsonObject
        {
            ["referenceName"] = "RAPID_API_KEY",
            ["source"] = "environment",
            ["requestingCapabilityIds"] = new JsonArray("resolve-equity-market-price-evidence"),
            ["endpointAuthorityDigests"] = new JsonArray("sha256:endpoint"),
            ["effectScopes"] = new JsonArray("ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY"),
            ["injectionRule"] = new JsonObject { ["id"] = "rapidapi-x-rapidapi-key.v1", ["headerName"] = "X-RapidAPI-Key" }
        })
    };

    [Fact]
    public void Credential_binding_port_mints_a_one_use_binding_from_the_effect_context()
    {
        var effectContext = Context();
        var evidence = GovernedEffectPorts.BindExternalCredentialReference(
            CredentialConfiguration(),
            BindingRequest(),
            new GraphExecutionContext("g", "cell:credential", "e", "execution:g", null, null, null, null),
            effectContext);

        Assert.Equal("BOUND", evidence["disposition"]!.GetValue<string>());
        Assert.Equal("rapidapi-x-rapidapi-key.v1", evidence["credentialInjectionRuleId"]!.GetValue<string>());
        var bindingId = evidence["opaqueBindingId"]!.GetValue<string>();
        Assert.StartsWith("opaque-credential-binding:", bindingId);
        Assert.True(effectContext.CredentialBindings.ContainsKey(bindingId));
        Assert.Equal("secret", effectContext.CredentialBindings[bindingId].Credential);
    }

    [Fact]
    public void Credential_binding_port_rejects_an_unauthorized_reference()
    {
        var payload = BindingRequest();
        payload["requestingCapabilityId"] = "some-other-capability";
        var evidence = GovernedEffectPorts.BindExternalCredentialReference(
            CredentialConfiguration(),
            payload,
            new GraphExecutionContext("g", "cell:credential", "e", "execution:g", null, null, null, null),
            Context());

        Assert.Equal("IDENTITY_MISMATCH", evidence["disposition"]!.GetValue<string>());
    }

    [Fact]
    public async Task Governed_exchange_port_rejects_an_unadmitted_endpoint_without_network()
    {
        var payload = new JsonObject
        {
            ["requestUrl"] = "https://example.invalid/api",
            ["method"] = "GET",
            ["endpointAuthorityDigest"] = "sha256:endpoint",
            ["requestBodyText"] = "",
            ["timeoutMilliseconds"] = 1000,
            ["maxResponseBytes"] = 1024,
            ["safeHeaders"] = new JsonObject(),
            ["allowedResponseHeaders"] = new JsonArray()
        };
        var evidence = await GovernedEffectPorts.ObserveGovernedHttpExchange(
            new JsonObject { ["endpointAuthorities"] = new JsonArray() },
            payload,
            new GraphExecutionContext("g", "cell:exchange", "e", "execution:g", null, null, null, null),
            Context(),
            CancellationToken.None);

        Assert.Equal("rejected-endpoint", evidence["disposition"]!.GetValue<string>());
        Assert.Equal("endpoint-admission", evidence["reachedStage"]!.GetValue<string>());
    }

    [Fact]
    public async Task Contract_catalog_admission_supplies_the_platform_semantic_value_contract()
    {
        var catalog = new JsonObject
        {
            ["contracts"] = new JsonObject
            {
                ["live-equity-price-request.v1"] = new JsonObject
                {
                    ["schema"] = new JsonObject
                    {
                        ["type"] = "object",
                        ["required"] = new JsonArray("contractId"),
                        ["properties"] = new JsonObject
                        {
                            ["contractId"] = new JsonObject { ["const"] = "live-equity-price-request.v1" }
                        }
                    }
                }
            }
        };
        using var admission = new SemanticContractCatalogAdmission(catalog);

        Assert.True(await admission.AdmitsAsync(
            "live-equity-price-request.v1",
            new JsonObject { ["contractId"] = "live-equity-price-request.v1" }));
        Assert.False(await admission.AdmitsAsync(
            "live-equity-price-request.v1",
            new JsonObject { ["contractId"] = "other.v1" }));
        Assert.True(await admission.AdmitsAsync("semantic-value.v1", new JsonObject { ["anything"] = 1 }));
    }

    [Fact]
    public async Task Async_effect_provider_seam_dispatches_the_declared_effect_port()
    {
        var provider = SemanticExecutionGraphEffectProvider.CreatePlatformEffectProvider(
            (mechanicId, configuration, input, context, host, token) =>
                ValueTask.FromResult<JsonNode?>(new JsonObject { ["mechanicId"] = mechanicId }));
        var configuration = new JsonObject
        {
            ["kind"] = "invoke-port",
            ["portId"] = "p",
            ["binding"] = new JsonObject
            {
                ["platformCapabilityId"] = GovernedEffectPorts.GovernedHttpExchangePort,
                ["configuration"] = new JsonObject()
            }
        };

        var outcome = await provider(
            new JsonObject(),
            new GraphExecutionContext("g", "cell:effect", "e", "re", null, configuration, null, null),
            CancellationToken.None);

        Assert.Equal(
            GovernedEffectPorts.GovernedHttpExchangePort,
            outcome.OutcomeValue!["mechanicId"]!.GetValue<string>());
    }
}
