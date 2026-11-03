using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The governed exchange's connect bound is wall-clock: its collection runs
/// alone, after the parallel collections, so the suite's own thread-pool load
/// cannot stretch the measured exchange past the bound.
/// </summary>
[CollectionDefinition(CollectionName, DisableParallelization = true)]
public sealed class GovernedEffectPortsCollection
{
    public const string CollectionName = "governed-effect-ports-wall-clock";
}

[Collection(GovernedEffectPortsCollection.CollectionName)]
public sealed class GovernedEffectPortsTests
{
    // The governed exchange must reach an accepting endpoint address without
    // waiting out every earlier resolved address's connect failure. A host that
    // resolves `localhost` to an unreachable family first used to delay the
    // exchange by the platform connect timeout (measured ~2.05s on a host whose
    // closed loopback ports do not refuse); the declared barrier exchange then
    // landed outside the concurrent leg's window even though the scheduler had
    // started it. The endpoint here accepts on 127.0.0.1 only and closes
    // immediately, so the exchange itself fails at TLS: the assertion is the
    // bound on how long it took to get there, not the exchange disposition.
    [Fact]
    public async Task Exchange_reaches_an_accepting_address_without_waiting_out_a_dead_family()
    {
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        using var acceptLoop = new CancellationTokenSource();
        var accepting = Task.Run(async () =>
        {
            while (!acceptLoop.IsCancellationRequested)
            {
                TcpClient client;
                try { client = await listener.AcceptTcpClientAsync(acceptLoop.Token); }
                catch { return; }
                client.Close();
            }
        });
        const string ruleId = "loopback-proof-rule.v1";
        const string digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        const string invocationIdentity = "loopback-proof.v1";
        const string bindingId = "opaque-credential-binding:loopback-proof";
        var configuration = new JsonObject
        {
            ["endpointAuthorities"] = new JsonArray(new JsonObject
            {
                ["endpointAuthorityDigest"] = digest,
                ["urlPrefixes"] = new JsonArray($"https://localhost:{port}/"),
                ["methods"] = new JsonArray("GET"),
                ["allowedRequestHeaders"] = new JsonArray(),
                ["allowedResponseHeaders"] = new JsonArray()
            }),
            ["credentialInjectionRules"] = new JsonArray(new JsonObject
            {
                ["id"] = ruleId,
                ["headerName"] = "X-Proof-Key"
            })
        };
        var input = new JsonObject
        {
            ["contractId"] = "observe-governed-http-exchange-input.v1",
            ["payload"] = new JsonObject
            {
                ["method"] = "GET",
                ["requestUrl"] = $"https://localhost:{port}/health",
                ["safeHeaders"] = new JsonObject(),
                ["allowedResponseHeaders"] = new JsonArray(),
                ["requestBodyText"] = "",
                ["timeoutMilliseconds"] = 5000,
                ["maxResponseBytes"] = 65536,
                ["endpointAuthorityDigest"] = digest,
                ["invocationIdentity"] = invocationIdentity,
                ["credentialInjectionRuleId"] = ruleId,
                ["opaqueCredentialBinding"] = new JsonObject
                {
                    ["bindingId"] = bindingId,
                    ["credentialInjectionRuleId"] = ruleId
                }
            }
        };
        var effects = new GovernedEffectContext();
        effects.CredentialBindings[bindingId] = new CredentialBinding(
            "proof-credential", invocationIdentity, "loopback-proof", digest,
            "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY", ruleId, "x-proof-key",
            DateTimeOffset.UtcNow.AddMinutes(5).ToUnixTimeMilliseconds());

        var started = Stopwatch.GetTimestamp();
        var evidence = await GovernedEffectPorts.ObserveGovernedHttpExchange(
            configuration, input,
            new GraphExecutionContext("graph", "cell:physical", "execution", "root-execution", "provider:http", null, null, null),
            effects,
            CancellationToken.None);
        var elapsed = Stopwatch.GetElapsedTime(started);

        Assert.Equal("transport-failed", evidence["disposition"]!.GetValue<string>());
        Assert.Equal(1, evidence["exchangeCount"]!.GetValue<int>());
        Assert.True(elapsed < TimeSpan.FromMilliseconds(1500),
            $"the exchange waited {elapsed.TotalMilliseconds:F0}ms to reach the accepting address");
        acceptLoop.Cancel();
        listener.Stop();
        await accepting;
    }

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
