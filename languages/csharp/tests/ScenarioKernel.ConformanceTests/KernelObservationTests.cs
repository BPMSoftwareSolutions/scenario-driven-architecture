using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class KernelObservationTests
{
    private static JsonObject Authority(int payloadByteBound = 64, int eventByteBudget = 64 * 1024, int invocationByteBudget = 512 * 1024) => new()
    {
        ["authorityType"] = "observation-telemetry-authority.v1",
        ["observationFields"] = new JsonArray("observationType", "cellId", "durationMilliseconds"),
        ["entryFields"] = new JsonArray("status", "text"),
        ["objectFields"] = new JsonObject
        {
            ["display"] = new JsonArray("entry"),
            ["providerEvidence"] = new JsonArray("reachedStage", "exchangeCount"),
            ["deniedMembers"] = new JsonArray("authorization", "credential", "credentialReference", "password", "secret", "token"),
            ["shapes"] = new JsonObject
            {
                ["inputShape"] = new JsonArray("contractId", "payload", "payloadRef"),
                ["outcomeShape"] = new JsonArray("contractId", "payload", "payloadRef"),
                ["requestShape"] = new JsonArray("method", "host", "path", "query", "headers")
            },
            ["payloadByteBound"] = payloadByteBound,
            ["eventByteBudget"] = eventByteBudget,
            ["invocationByteBudget"] = invocationByteBudget
        }
    };

    [Fact]
    public void Declared_shapes_forward_only_declared_members()
    {
        var filter = KernelObservation.CreateObservationFilter(Authority());
        var safe = filter(new JsonObject
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:scenario:root",
            ["durationMilliseconds"] = 1.5,
            ["inputShape"] = new JsonObject
            {
                ["contractId"] = "request.v1",
                ["payload"] = new JsonObject { ["objective"] = "a question" },
                ["credential"] = "secret-credential"
            },
            ["outcomeShape"] = new JsonObject
            {
                ["contractId"] = "outcome.v1",
                ["payload"] = "answer"
            },
            ["notDeclared"] = "noise"
        });

        Assert.Equal("cell:scenario:root", safe["cellId"]!.GetValue<string>());
        Assert.Null(safe["notDeclared"]);
        var input = safe["inputShape"]!.AsObject();
        Assert.Equal("request.v1", input["contractId"]!.GetValue<string>());
        Assert.Equal("a question", input["payload"]!["objective"]!.GetValue<string>());
        Assert.Null(input["credential"]);
        Assert.Equal("answer", safe["outcomeShape"]!["payload"]!.GetValue<string>());
        Assert.DoesNotContain("secret-credential", safe.ToJsonString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Payload_over_the_declared_bound_becomes_a_ref()
    {
        var filter = KernelObservation.CreateObservationFilter(Authority(payloadByteBound: 32));
        var safe = filter(new JsonObject
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:provider:model",
            ["outcomeShape"] = new JsonObject
            {
                ["contractId"] = "model-response.v1",
                ["payload"] = new JsonObject { ["body"] = new string('x', 256) }
            }
        });

        var shape = safe["outcomeShape"]!.AsObject();
        Assert.Null(shape["payload"]);
        var reference = shape["payloadRef"]!.AsObject();
        Assert.StartsWith("sha256:", reference["digest"]!.GetValue<string>());
        Assert.True(reference["byteLength"]!.GetValue<int>() > 32);
    }

    [Fact]
    public void Undeclared_shape_names_never_travel_even_when_present()
    {
        var filter = KernelObservation.CreateObservationFilter(Authority());
        var safe = filter(new JsonObject
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:physical:model",
            ["modelResponse"] = new JsonObject { ["payload"] = "a normalized model response" },
            ["responseShape"] = new JsonObject { ["status"] = 200 }
        });

        Assert.Null(safe["modelResponse"]);
        Assert.Null(safe["responseShape"]);
    }

    [Fact]
    public void Per_event_budget_drops_shapes_and_provider_evidence_before_scalars()
    {
        var filter = KernelObservation.CreateObservationFilter(Authority(eventByteBudget: 64));
        var safe = filter(new JsonObject
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:scenario:root",
            ["inputShape"] = new JsonObject
            {
                ["contractId"] = "request.v1",
                ["payload"] = new JsonObject { ["blob"] = new string('y', 200) }
            },
            ["providerEvidence"] = new JsonObject { ["reachedStage"] = "response-complete", ["exchangeCount"] = 1 }
        });

        Assert.Null(safe["inputShape"]);
        Assert.Null(safe["providerEvidence"]);
        Assert.Equal("cell:scenario:root", safe["cellId"]!.GetValue<string>());
    }

    [Fact]
    public void Per_invocation_budget_suppresses_shapes_after_it_is_exhausted()
    {
        var filter = KernelObservation.CreateObservationFilter(Authority(invocationByteBudget: 1));
        JsonObject Observation(string cellId) => new()
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = cellId,
            ["inputShape"] = new JsonObject { ["contractId"] = "request.v1", ["payload"] = new JsonObject { ["n"] = 1 } }
        };

        var first = filter(Observation("cell:scenario:one"));
        var second = filter(Observation("cell:scenario:two"));
        Assert.NotNull(first["inputShape"]);
        Assert.Null(second["inputShape"]);
        Assert.Equal("cell:scenario:two", second["cellId"]!.GetValue<string>());
    }

    [Fact]
    public void Provider_evidence_remains_a_scalar_allowlist()
    {
        var filter = KernelObservation.CreateObservationFilter(Authority());
        var safe = filter(new JsonObject
        {
            ["observationType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:physical:exchange",
            ["providerEvidence"] = new JsonObject
            {
                ["reachedStage"] = "response-complete",
                ["authorization"] = "Bearer secret-credential",
                ["headers"] = new JsonObject { ["authorization"] = "Bearer secret-credential" },
                ["exchangeCount"] = 1
            }
        });

        var evidence = safe["providerEvidence"]!.AsObject();
        Assert.Equal(2, evidence.Count);
        Assert.Equal("response-complete", evidence["reachedStage"]!.GetValue<string>());
        Assert.Equal(1, evidence["exchangeCount"]!.GetValue<int>());
        Assert.DoesNotContain("authorization", evidence.ToJsonString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Testimony_sink_admits_only_the_selected_altitudes_and_stamps_the_emission_time()
    {
        var observed = new List<JsonObject>();
        var sink = KernelObservation.CreateTestimonySink(
            new HashSet<string>(StringComparer.Ordinal) { "scenario" },
            new Dictionary<string, string?>(StringComparer.Ordinal),
            () => false,
            entry => observed.Add(entry));

        sink(new JsonObject { ["testimonyType"] = "cell-execution-testimony.v1", ["cellAltitude"] = "provider", ["cellId"] = "dropped" });
        sink(new JsonObject { ["testimonyType"] = "cell-execution-testimony.v1", ["cellAltitude"] = "scenario", ["cellId"] = "kept" });
        sink(new JsonObject { ["testimonyType"] = "edge-execution-testimony.v1", ["destinationCellId"] = "unknown" });

        Assert.Single(observed);
        Assert.Equal("kept", observed[0]["cellId"]!.GetValue<string>());
        Assert.NotNull(observed[0]["observedAt"]);
    }
}
