using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The shared request-named capability invocation corpus
/// (conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json)
/// is the specification for the native C# request-named provider: every declared
/// refusal vector raises the exact declared code before any authority read, and
/// every declared scenario-output vector resolves through
/// <see cref="KernelEntry.ScenarioOutput"/>. The vectors are language-neutral;
/// the Node and Python bindings run the same file.
/// </summary>
public sealed class RequestNamedCapabilityInvocationProviderTests
{
    private const string CorpusRelativePath =
        "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json";

    private static readonly Lazy<JsonObject> Corpus = new(() =>
    {
        var path = Path.Combine(RepositoryPaths.RepositoryRoot, CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static readonly Lazy<JsonObject> ObservationCorpus = new(() =>
    {
        var path = Path.Combine(RepositoryPaths.RepositoryRoot,
            "conformance", "corpus", "nested-capability-observation", "nested-invocation.v1.json");
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static readonly Lazy<JsonObject> RuntimeFactsNestedCall = new(() =>
    {
        var path = Path.Combine(RepositoryPaths.RepositoryRoot,
            "conformance", "corpus", "runtime-facts", "nested-call.v1.json");
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static JsonArray Vectors => Corpus.Value["vectors"]!.AsArray();

    private static JsonObject Vector(string vectorId) =>
        Vectors.First(item => item!["vectorId"]!.GetValue<string>() == vectorId)!.AsObject();

    [Fact]
    public async Task The_nested_session_invocation_forwards_the_declared_change_host_binding()
    {
        DeclaredChangeExecution executor = (_, _) => ValueTask.FromResult<JsonObject?>(
            new JsonObject { ["disposition"] = "COMMITTED" });
        DeclaredChangeExecution? forwarded = null;
        IReadOnlyList<string>? forwardedChain = null;
        var carrier = Carrier(["caller"], new KernelHostBindings { ExecuteDeclaredChange = executor }, withSession: true);
        var envelope = await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            Corpus.Value["configuration"]!.AsObject(),
            new JsonObject { ["capabilityId"] = "child", ["input"] = new JsonObject { ["greeting"] = "hello" } },
            null,
            carrier,
            CancellationToken.None,
            (request, passedCarrier, invocationChain, executeDeclaredChange, rootExecutionId, _) =>
            {
                Assert.Equal("child", request["subject"]!.GetValue<string>());
                Assert.Same(carrier, passedCarrier);
                Assert.Null(rootExecutionId);
                forwarded = executeDeclaredChange;
                forwardedChain = invocationChain;
                return Task.FromResult(new JsonObject
                {
                    ["outcome"] = new JsonObject { ["result"] = new JsonObject { ["greeting"] = "hello" } }
                });
            });
        Assert.Same(executor, forwarded);
        Assert.Equal(new[] { "caller", "child" }, forwardedChain!);
        Assert.True(JsonNode.DeepEquals(envelope, new JsonObject
        {
            ["capabilityId"] = "child",
            ["disposition"] = "terminated",
            ["result"] = new JsonObject { ["greeting"] = "hello" }
        }));
    }

    [Fact]
    public async Task The_nested_invocation_publishes_the_admitted_child_identity_and_mints_its_root()
    {
        var vector = ObservationCorpus.Value["vectors"]!.AsArray()
            .First(item => item!["vectorId"]!.GetValue<string>() == "admission-carries-child-identity-and-parent-cell-linkage")!
            .AsObject();
        var expected = vector["expected"]!.AsObject();
        var observed = new List<JsonObject>();
        string? receivedRoot = null;
        var envelope = await RunObservedNestedInvocationAsync(vector, observed, root => receivedRoot = root);
        var admission = Assert.Single(observed);
        foreach (var member in ObservationCorpus.Value["requiredAdmissionEventFields"]!.AsArray()
                     .Select(item => item!.GetValue<string>()))
            Assert.True(admission.ContainsKey(member), member);
        foreach (var member in new[]
                 {
                     "observationType", "capabilityId", "namespaceId", "scenarioId",
                     "rootExecutionId", "parentRootExecutionId", "invokingCellId", "invokingCellExecutionId"
                 })
            Assert.Equal(expected[member]!.GetValue<string>(), admission[member]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(admission["observedAt"]!.GetValue<string>()));
        Assert.Equal(expected["rootExecutionId"]!.GetValue<string>(), receivedRoot);
        Assert.Equal("child-capability", envelope!["capabilityId"]!.GetValue<string>());
        // The admission is an execution fact of the nested child: the declared
        // kind rides beside observationType, occurredAt is the admission's own
        // observed-at instant, and the nested root identity is distinct from
        // the parent root it links back to.
        Assert.Equal("admission", admission["kind"]!.GetValue<string>());
        Assert.Equal(admission["observedAt"]!.GetValue<string>(), admission["occurredAt"]!.GetValue<string>());
        Assert.Equal(expected["rootExecutionId"]!.GetValue<string>(), admission["rootExecutionId"]!.GetValue<string>());
        Assert.NotEqual(admission["parentRootExecutionId"]!.GetValue<string>(), admission["rootExecutionId"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_runtime_facts_nested_call_vector_pins_the_admission_event()
    {
        var vector = RuntimeFactsNestedCall.Value;
        var parent = vector["inputs"]!["parentRun"]!.AsObject();
        var invoking = vector["inputs"]!["invoking"]!.AsObject();
        var nested = vector["inputs"]!["nested"]!.AsObject();
        var observed = new List<JsonObject>();
        var carrier = Carrier(withSession: true);
        var observedCarrier = new CarrierContext
        {
            SdaRoot = carrier.SdaRoot,
            DataAccess = carrier.DataAccess,
            Host = carrier.Host,
            InvocationChain = carrier.InvocationChain,
            OnObservation = observed.Add
        };
        observedCarrier.ReadQuery = carrier.ReadQuery;
        observedCarrier.SessionEvidence = carrier.SessionEvidence;
        await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            Corpus.Value["configuration"]!.AsObject(),
            new JsonObject
            {
                ["capabilityId"] = nested["capabilityId"]!.GetValue<string>(),
                ["namespace"] = nested["namespaceId"]!.GetValue<string>(),
                ["scenario"] = nested["scenarioId"]!.GetValue<string>(),
                ["input"] = new JsonObject()
            },
            null,
            observedCarrier,
            CancellationToken.None,
            (_, _, _, _, _, _) => Task.FromResult(new JsonObject
            {
                ["outcome"] = new JsonObject { ["result"] = new JsonObject { ["status"] = "ok" } }
            }),
            new GraphExecutionContext(
                parent["graphId"]!.GetValue<string>(),
                invoking["cellId"]!.GetValue<string>(),
                invoking["cellExecutionId"]!.GetValue<string>(),
                parent["rootExecutionId"]!.GetValue<string>(),
                null, null, null, null));
        var admission = Assert.Single(observed);
        Assert.Equal("nested-capability-invocation.v1", admission["observationType"]!.GetValue<string>());
        Assert.Equal("admission", admission["kind"]!.GetValue<string>());
        Assert.Equal(nested["capabilityId"]!.GetValue<string>(), admission["capabilityId"]!.GetValue<string>());
        Assert.Equal(nested["namespaceId"]!.GetValue<string>(), admission["namespaceId"]!.GetValue<string>());
        Assert.Equal(nested["scenarioId"]!.GetValue<string>(), admission["scenarioId"]!.GetValue<string>());
        Assert.Equal(nested["childRootExecutionId"]!.GetValue<string>(), admission["rootExecutionId"]!.GetValue<string>());
        Assert.Equal(parent["rootExecutionId"]!.GetValue<string>(), admission["parentRootExecutionId"]!.GetValue<string>());
        Assert.Equal(invoking["cellId"]!.GetValue<string>(), admission["invokingCellId"]!.GetValue<string>());
        Assert.Equal(invoking["cellExecutionId"]!.GetValue<string>(), admission["invokingCellExecutionId"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(admission["occurredAt"]!.GetValue<string>()));
        Assert.Equal(admission["observedAt"]!.GetValue<string>(), admission["occurredAt"]!.GetValue<string>());
    }

    [Fact]
    public async Task Repeated_invocations_of_one_graph_mint_distinct_child_roots()
    {
        var vector = ObservationCorpus.Value["vectors"]!.AsArray()
            .First(item => item!["vectorId"]!.GetValue<string>() == "repeated-invocations-mint-distinct-child-roots")!
            .AsObject();
        var roots = new List<string?>();
        foreach (var invoking in vector["invoking"]!.AsArray())
        {
            var single = new JsonObject
            {
                ["vectorId"] = vector["vectorId"]!.DeepClone(),
                ["invoking"] = invoking!.DeepClone(),
                ["nested"] = vector["nested"]!.DeepClone()
            };
            await RunObservedNestedInvocationAsync(single, [], root => roots.Add(root));
        }
        Assert.Equal(
            vector["expectedRoots"]!.AsArray().Select(item => item!.GetValue<string>()).ToArray(),
            roots.ToArray());
    }

    private static async Task<JsonNode?> RunObservedNestedInvocationAsync(
        JsonObject vector, List<JsonObject> observed, Action<string?> captureRoot)
    {
        var invoking = vector["invoking"]!.AsObject();
        var nested = vector["nested"]!.AsObject();
        var carrier = Carrier(withSession: true);
        var observedCarrier = new CarrierContext
        {
            SdaRoot = carrier.SdaRoot,
            DataAccess = carrier.DataAccess,
            Host = carrier.Host,
            InvocationChain = carrier.InvocationChain,
            OnObservation = observed.Add
        };
        observedCarrier.ReadQuery = carrier.ReadQuery;
        observedCarrier.SessionEvidence = carrier.SessionEvidence;
        var input = new JsonObject { ["capabilityId"] = nested["capabilityId"]!.GetValue<string>() };
        if (nested["namespaceId"] is JsonNode namespaceId) input["namespace"] = namespaceId.GetValue<string>();
        if (nested["scenarioId"] is JsonNode scenarioId) input["scenario"] = scenarioId.GetValue<string>();
        input["input"] = new JsonObject();
        return await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            Corpus.Value["configuration"]!.AsObject(),
            input,
            null,
            observedCarrier,
            CancellationToken.None,
            (request, _, _, _, rootExecutionId, _) =>
            {
                captureRoot(rootExecutionId);
                return Task.FromResult(new JsonObject { ["outcome"] = new JsonObject { ["result"] = 7 } });
            },
            new GraphExecutionContext(
                "graph:parent-capability",
                invoking["cellId"]!.GetValue<string>(),
                invoking["cellExecutionId"]!.GetValue<string>(),
                invoking["rootExecutionId"]!.GetValue<string>(),
                null, null, null, null));
    }

    public static TheoryData<string> RefusalVectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Vectors)
            if (vector!["family"]!.GetValue<string>() == "refuse")
                ids.Add(vector["vectorId"]!.GetValue<string>());
        return ids;
    }

    public static TheoryData<string> ScenarioOutputVectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Vectors)
            if (vector!["family"]!.GetValue<string>() == "scenario-output")
                ids.Add(vector["vectorId"]!.GetValue<string>());
        return ids;
    }

    private static CarrierContext Carrier(
        IEnumerable<string>? invocationChain = null,
        KernelHostBindings? host = null,
        bool withSession = false)
    {
        var dataAccess = DataAccess.CreateAsync(
            (statement, input, options) => Task.FromResult<JsonNode?>(new JsonObject { ["recordsets"] = new JsonArray() }),
            new JsonObject { ["reads"] = new JsonArray() }).GetAwaiter().GetResult();
        var carrier = new CarrierContext
        {
            SdaRoot = RepositoryPaths.RepositoryRoot,
            DataAccess = dataAccess,
            InvocationChain = invocationChain is null ? [] : [.. invocationChain],
            Host = host ?? KernelHostBindings.Empty
        };
        if (withSession)
        {
            carrier.ReadQuery = new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000);
            carrier.SessionEvidence = new ReadSessionEvidence();
        }
        return carrier;
    }

    [Fact]
    public void Corpus_counts_match_the_declared_vectors()
    {
        var counts = Corpus.Value["counts"]!.AsObject();
        Assert.Equal(counts["total"]!.GetValue<int>(), Vectors.Count);
        var byFamily = Vectors
            .GroupBy(vector => vector!["family"]!.GetValue<string>())
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.Ordinal);
        foreach (var (family, count) in byFamily)
            Assert.Equal(counts[family]!.GetValue<int>(), count);
    }

    [Theory]
    [MemberData(nameof(RefusalVectorIds))]
    public async Task Refusal_vector_raises_the_declared_code(string vectorId)
    {
        var vector = Vector(vectorId);
        var invocationChain = (vector["invocationChain"] as JsonArray)?
            .Select(item => item!.GetValue<string>()) ?? null;
        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
                vector["configuration"]!.AsObject(), vector["input"]?.DeepClone(), null, Carrier(invocationChain),
                CancellationToken.None));
        Assert.Equal(vector["expectedCode"]!.GetValue<string>(), error.Message);
    }

    private static readonly Lazy<JsonObject> Identities = new(() =>
    {
        var path = Path.Combine(RepositoryPaths.RepositoryRoot,
            "conformance", "corpus", "request-named-capability-invocation", "identities.v1.json");
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static IEnumerable<string> IdentityMembers(string section, string member) =>
        Identities.Value[section]!.AsArray().Select(item => item![member]!.GetValue<string>());

    // A bound cell carries its port binding's configuration; a for-each body
    // carries only the fold cell's own configuration.
    private static GraphExecutionContext IdentityInvokingContext(string contextId, string profileId, JsonObject configuration) =>
        contextId == "fold-body"
            ? new GraphExecutionContext("graph:identity", "cell:identity", "cell:identity:1", "identity.execution",
                profileId, (JsonObject)configuration.DeepClone(), null, null, FoldIndex: 0)
            : new GraphExecutionContext("graph:identity", "cell:identity", "cell:identity:1", "identity.execution",
                profileId, new JsonObject { ["binding"] = new JsonObject { ["configuration"] = configuration.DeepClone() } },
                null, null);

    [Fact]
    public void Every_identity_of_the_request_named_body_is_the_same_registry_entry()
    {
        var registry = JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot,
            "kernel", "semantic-authority", "consumer", "csharp-mechanic-registry.authority.v1.json")))!.AsObject();
        string Shape(JsonArray entries, string key, string id, params string[] members)
        {
            var entry = entries.OfType<JsonObject>().FirstOrDefault(item => item[key]?.GetValue<string>() == id);
            Assert.True(entry is not null, $"missing {id}");
            return string.Join("|", members.Select(member => entry![member]?.ToJsonString() ?? "null"));
        }
        var profiles = IdentityMembers("schedulerProfiles", "providerProfileId")
            .Select(id => Shape(registry["schedulerProviders"]!.AsArray(), "providerProfileId", id,
                "providerModule", "providerExport", "factory", "effectClassification"))
            .ToList();
        Assert.All(profiles, profile => Assert.Equal(profiles[0], profile));
        var ports = IdentityMembers("directPorts", "platformCapabilityId")
            .Select(id => Shape(registry["eventPorts"]!.AsArray(), "platformCapabilityId", id,
                "kind", "providerModule", "providerExport", "invocation"))
            .ToList();
        Assert.All(ports, port => Assert.Equal(ports[0], port));
    }

    [Theory]
    [MemberData(nameof(RefusalVectorIds))]
    public async Task Every_scheduler_profile_raises_the_refusal_from_a_bound_cell_and_a_for_each_body(string vectorId)
    {
        var vector = Vector(vectorId);
        var invocationChain = (vector["invocationChain"] as JsonArray)?.Select(item => item!.GetValue<string>());
        var providers = MechanicRegistry.ResolveSchedulerProviders(
            RepositoryPaths.RepositoryRoot, KernelHostBindings.Empty, Carrier(invocationChain));
        foreach (var profileId in IdentityMembers("schedulerProfiles", "providerProfileId"))
            foreach (var contextId in IdentityMembers("invokingContexts", "contextId"))
            {
                var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
                    await providers[profileId](vector["input"]?.DeepClone(),
                        IdentityInvokingContext(contextId, profileId, vector["configuration"]!.AsObject()),
                        CancellationToken.None));
                Assert.True(vector["expectedCode"]!.GetValue<string>() == error.Message,
                    $"{profileId} {contextId}: {error.Message}");
            }
    }

    [Theory]
    [MemberData(nameof(RefusalVectorIds))]
    public async Task Every_direct_port_raises_the_refusal(string vectorId)
    {
        var vector = Vector(vectorId);
        var invocationChain = (vector["invocationChain"] as JsonArray)?.Select(item => item!.GetValue<string>());
        foreach (var platformCapabilityId in IdentityMembers("directPorts", "platformCapabilityId"))
        {
            var mechanic = MechanicRegistry.ResolvePlatformMechanic(
                new JsonObject { ["platformCapabilityId"] = platformCapabilityId },
                RepositoryPaths.RepositoryRoot,
                new Dictionary<string, GraphProvider>(StringComparer.Ordinal),
                carrier: Carrier(invocationChain));
            Assert.True(mechanic is not null, platformCapabilityId);
            var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
                await mechanic!((JsonObject)vector["configuration"]!.DeepClone(), vector["input"]?.DeepClone(), new JsonObject()));
            Assert.True(vector["expectedCode"]!.GetValue<string>() == error.Message, $"{platformCapabilityId}: {error.Message}");
        }
    }

    [Theory]
    [MemberData(nameof(ScenarioOutputVectorIds))]
    public void Scenario_output_vector_resolves_the_declared_output(string vectorId)
    {
        var vector = Vector(vectorId);
        var output = KernelEntry.ScenarioOutput(vector["outcome"]!.AsObject());
        Assert.True(JsonNode.DeepEquals(output, vector["expectedOutput"]),
            $"{vectorId}: expected {vector["expectedOutput"]?.ToJsonString() ?? "null"} observed {output?.ToJsonString() ?? "null"}");
    }
}
