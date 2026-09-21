using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class GovernedEffectPortsTests
{
    [Fact]
    public void Request_shape_carries_host_path_and_query_names_never_values()
    {
        var shape = GovernedEffectPorts.RequestShapeFor(
            new JsonObject { ["method"] = "POST" },
            new Uri("https://models.example.test/v1/responses?api_key=secret-credential&symbol=AVGO"),
            new JsonObject { ["x-rapidapi-host"] = "models.example.test" });

        Assert.Equal("POST", shape["method"]!.GetValue<string>());
        Assert.Equal("models.example.test", shape["host"]!.GetValue<string>());
        Assert.Equal("/v1/responses", shape["path"]!.GetValue<string>());
        Assert.Equal(
            new[] { "api_key", "symbol" },
            shape["query"]!.AsArray().Select(item => item!.GetValue<string>()));
        Assert.DoesNotContain("secret-credential", shape.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("AVGO", shape.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.Equal("models.example.test", shape["headers"]!["x-rapidapi-host"]!.GetValue<string>());
    }

    [Fact]
    public void Response_shape_bounds_the_body_and_carries_lineage_and_identity()
    {
        var context = new GraphExecutionContext(
            "graph", "cell:physical", "execution", "root-execution", "provider:http", null, null, null);
        var payload = new JsonObject { ["lineageId"] = "lineage:model" };
        var headers = new JsonObject { ["content-type"] = "application/json" };

        var small = GovernedEffectPorts.ResponseShapeFor(200, headers, "{\"ok\":true}"u8.ToArray(), 11, payload, context);
        Assert.Equal(200, small["status"]!.GetValue<int>());
        Assert.NotNull(small["body"]);
        Assert.StartsWith("sha256:", small["bodyHash"]!.GetValue<string>());
        Assert.Equal("lineage:model", small["lineageId"]!.GetValue<string>());
        Assert.Equal("provider:http", small["providerProfileId"]!.GetValue<string>());
        Assert.Contains("root-execution", small["effectLineage"]!.AsArray().Select(item => item!.GetValue<string>()));

        var oversized = GovernedEffectPorts.ResponseShapeFor(
            200, headers, new byte[SemanticExecutionGraphScheduler.ObservedPayloadByteBound + 1], 4097, payload, context);
        Assert.Null(oversized["body"]);
        Assert.True(oversized["bodyRef"]!["byteLength"]!.GetValue<int>() > SemanticExecutionGraphScheduler.ObservedPayloadByteBound);
        Assert.StartsWith("sha256:", oversized["bodyRef"]!["digest"]!.GetValue<string>());
    }

    [Fact]
    public async Task Rejected_endpoint_emits_the_request_shape_as_its_own_event_without_credential_material()
    {
        var configuration = new JsonObject { ["endpointAuthorities"] = new JsonArray() };
        var input = new JsonObject
        {
            ["contractId"] = "observe-governed-http-exchange-input.v1",
            ["payload"] = new JsonObject
            {
                ["method"] = "GET",
                ["requestUrl"] = "https://models.example.test/v1/responses?api_key=secret-credential",
                ["safeHeaders"] = new JsonObject { ["authorization"] = "Bearer secret-credential" }
            }
        };
        var observed = new List<JsonObject>();
        var effects = new GovernedEffectContext { ObservationSink = entry => observed.Add(entry) };

        var evidence = await GovernedEffectPorts.ObserveGovernedHttpExchange(
            configuration, input,
            new GraphExecutionContext("graph", "cell:physical", "execution", "root-execution", "provider:http", null, null, null),
            effects,
            CancellationToken.None);

        // The admitted evidence contract is unchanged by the shape work.
        Assert.Equal("rejected-endpoint", evidence["disposition"]!.GetValue<string>());
        Assert.Null(evidence["requestShape"]);

        var exchange = Assert.Single(observed);
        Assert.Equal("provider-exchange-shape.v1", exchange["observationType"]!.GetValue<string>());
        Assert.Equal("cell:physical", exchange["cellId"]!.GetValue<string>());
        Assert.Equal("rejected-endpoint", exchange["disposition"]!.GetValue<string>());
        Assert.Equal("models.example.test", exchange["requestShape"]!["host"]!.GetValue<string>());
        Assert.Equal("/v1/responses", exchange["requestShape"]!["path"]!.GetValue<string>());
        Assert.Equal("api_key", exchange["requestShape"]!["query"]!.AsArray()[0]!.GetValue<string>());
        Assert.Null(exchange["requestShape"]!["headers"]);
        Assert.Null(exchange["responseShape"]);
        Assert.DoesNotContain("secret-credential", exchange.ToJsonString(), StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Bearer", exchange.ToJsonString(), StringComparison.OrdinalIgnoreCase);
    }
}
