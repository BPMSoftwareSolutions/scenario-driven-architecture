using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.ConformanceTests;

public sealed class GovernedEffectPortsTests
{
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
