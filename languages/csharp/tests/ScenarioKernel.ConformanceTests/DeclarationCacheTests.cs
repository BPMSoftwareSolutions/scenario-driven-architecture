using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The resolver's declaration cache (docs/request-declaration-generation-cache.md,
/// section 5): the shared corpus replayed against a counting source double,
/// the evidence shape every language reports, mutation isolation, the
/// resident session's generation source, and cached-versus-uncached
/// equivalence through the declared boot seam.
/// </summary>
public sealed class DeclarationCacheTests
{
    private const string AuthorityStatement = "SELECT declaration-cache-capability-authority";
    private const string ClosureStatement = "SELECT declaration-cache-capability-closure";
    private const string MechanicStatement = "SELECT declaration-cache-mechanic-definitions";
    private const string DeliveryStatement = "SELECT declaration-cache-execution-delivery";

    private static readonly Lazy<JsonObject> Corpus = new(() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "corpus", "declaration-cache", "vectors.v1.json")))!.AsObject());

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray())
            ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    // The counting source double: it answers the declared reads and counts the
    // capability-authority and execution-delivery reads it actually serves.
    private sealed class CountingSource
    {
        public int SourceReads { get; set; }

        public async Task<DataAccess> DataAccessAsync()
        {
            var authority = new JsonObject
            {
                ["reads"] = new JsonArray(
                    Read("capability-authority", AuthorityStatement),
                    Read("capability-closure", ClosureStatement),
                    Read("mechanic-definitions", MechanicStatement),
                    Read("execution-delivery", DeliveryStatement))
            };
            return await DataAccess.CreateAsync((statement, input, _) => Task.FromResult<JsonNode?>(Answer(statement, input)), authority);
        }

        private static JsonObject Read(string readId, string statement) => new()
        {
            ["readId"] = readId,
            ["sourceKind"] = "tsql",
            ["statement"] = statement
        };

        private JsonObject Answer(string statement, JsonNode? input)
        {
            var result = new JsonObject
            {
                ["snapshotId"] = "snapshot:declaration-cache",
                ["projectionDigest"] = "sha256:" + new string('0', 64),
                ["viewDefinitionDigest"] = "sha256:" + new string('1', 64)
            };
            switch (statement)
            {
                case AuthorityStatement:
                    SourceReads++;
                    var capabilityId = input?["capabilityId"]?.GetValue<string>();
                    result["recordsets"] = new JsonArray(new JsonArray(new JsonObject
                    {
                        ["scenario_id"] = capabilityId + ":root",
                        ["graph_source"] = new JsonObject { ["capabilityId"] = capabilityId }.ToJsonString()
                    }));
                    return result;
                case DeliveryStatement:
                    SourceReads++;
                    result["recordsets"] = new JsonArray(
                        new JsonArray(new JsonObject
                        {
                            ["configuration"] = new JsonObject
                            {
                                ["capabilityId"] = "run-declared-graph",
                                ["requestExpression"] = "request",
                                ["resultExpression"] = "result"
                            }.ToJsonString(),
                            ["provider_id"] = "declaration-cache-provider"
                        }),
                        new JsonArray(new JsonObject { ["default_target"] = "declaration-cache-target" }));
                    return result;
                case ClosureStatement:
                case MechanicStatement:
                    result["recordsets"] = new JsonArray(new JsonArray());
                    return result;
                default:
                    throw new InvalidOperationException("DECLARATION_CACHE_READ_NOT_DECLARED:" + statement);
            }
        }
    }

    private static async Task ResolveAsync(DataAccess dataAccess, JsonObject step)
    {
        if (step["read"]!.GetValue<string>() == "execution-delivery")
        {
            await DeliveryRead.ReadExecutionDeliveryAsync(dataAccess);
            return;
        }
        var options = step["options"] as JsonObject;
        await AuthorityRead.ReadAuthorityAsync(
            dataAccess,
            (JsonObject)step["selection"]!.DeepClone(),
            retainObjects: options?["retainObjects"]?.GetValue<bool>() ?? false,
            resolution: options?["resolution"]?.GetValue<string>() ?? "closure",
            documents: options?["documents"]?.GetValue<bool>() ?? false);
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Corpus_vector_reports_the_declared_evidence(string vectorId)
    {
        var vector = Corpus.Value["vectors"]!.AsArray()
            .Single(item => item!["vectorId"]!.GetValue<string>() == vectorId)!;
        var cache = new DeclarationCache();
        var source = new CountingSource();
        var index = 0;
        foreach (var envelope in vector["envelopes"]!.AsArray())
        {
            var dataAccess = await source.DataAccessAsync();
            dataAccess.Declarations = cache.Begin(envelope!["generation"]?.DeepClone() as JsonObject);
            source.SourceReads = 0;
            foreach (var step in envelope["resolve"]!.AsArray()) await ResolveAsync(dataAccess, step!.AsObject());
            var evidence = dataAccess.Declarations.ToJson();
            var expect = envelope["expect"]!.AsObject();
            var label = $"{vectorId}[{index++}]";
            Assert.True(JsonNode.DeepEquals(expect["generationReused"], evidence["generationReused"]), label + " generationReused");
            Assert.Equal(expect["resolved"]!.GetValue<int>(), evidence["resolved"]!.GetValue<int>());
            Assert.Equal(expect["reused"]!.GetValue<int>(), evidence["reused"]!.GetValue<int>());
            Assert.Equal(expect["read"]!.GetValue<int>(), evidence["read"]!.GetValue<int>());
            Assert.Equal(expect["sourceReads"]!.GetValue<int>(), source.SourceReads);
            Assert.Equal(envelope["generation"] is null, evidence["generationDigest"] is null);
        }
    }

    [Fact]
    public void Corpus_counts_match_the_declared_vectors() =>
        Assert.Equal(Corpus.Value["counts"]!["total"]!.GetValue<int>(), Corpus.Value["vectors"]!.AsArray().Count);

    [Fact]
    public async Task Evidence_block_has_the_declared_shape_and_balances()
    {
        var cache = new DeclarationCache();
        var source = new CountingSource();
        var generation = new JsonObject { ["declarationGeneration"] = "g1", ["snapshotId"] = "s1" };
        foreach (var declared in new JsonObject?[] { generation, (JsonObject)generation.DeepClone(), null })
        {
            var dataAccess = await source.DataAccessAsync();
            dataAccess.Declarations = cache.Begin(declared);
            await AuthorityRead.ReadAuthorityAsync(dataAccess, new JsonObject { ["capabilityId"] = "alpha" },
                retainObjects: false, documents: false);
            var evidence = dataAccess.Declarations.ToJson();
            var shape = Corpus.Value["evidenceShape"]!.AsObject();
            Assert.Equal(shape.Select(member => member.Key).Order(StringComparer.Ordinal),
                evidence.Select(member => member.Key).Order(StringComparer.Ordinal));
            foreach (var (member, types) in shape)
                Assert.True(Conforms(evidence[member], types!.AsArray().Select(type => type!.GetValue<string>())),
                    member + " has an undeclared type");
            Assert.Equal(evidence["resolved"]!.GetValue<int>(),
                evidence["reused"]!.GetValue<int>() + evidence["read"]!.GetValue<int>());
        }
    }

    private static bool Conforms(JsonNode? value, IEnumerable<string> types) => types.Any(type => type switch
    {
        "null" => value is null,
        "boolean" => value?.GetValueKind() is JsonValueKind.True or JsonValueKind.False,
        "string" => value?.GetValueKind() == JsonValueKind.String,
        "integer" => value?.GetValueKind() == JsonValueKind.Number && Regex.IsMatch(value.ToJsonString(), "^-?[0-9]+$"),
        "number" => value?.GetValueKind() == JsonValueKind.Number,
        _ => false
    });

    [Fact]
    public async Task Mutating_a_served_bundle_leaves_the_cached_entry_unchanged()
    {
        var cache = new DeclarationCache();
        var source = new CountingSource();
        var generation = new JsonObject { ["declarationGeneration"] = "g1" };
        var selection = new JsonObject { ["capabilityId"] = "alpha" };

        var first = await source.DataAccessAsync();
        first.Declarations = cache.Begin((JsonObject)generation.DeepClone());
        var read = await AuthorityRead.ReadAuthorityAsync(first, (JsonObject)selection.DeepClone(), retainObjects: false, documents: false);
        read.GraphSource["mutated"] = "by the first caller";

        var second = await source.DataAccessAsync();
        second.Declarations = cache.Begin((JsonObject)generation.DeepClone());
        var served = await AuthorityRead.ReadAuthorityAsync(second, (JsonObject)selection.DeepClone(), retainObjects: false, documents: false);
        Assert.Null(served.GraphSource["mutated"]);
        served.GraphSource["mutated"] = "by the second caller";

        var third = await source.DataAccessAsync();
        third.Declarations = cache.Begin((JsonObject)generation.DeepClone());
        var again = await AuthorityRead.ReadAuthorityAsync(third, (JsonObject)selection.DeepClone(), retainObjects: false, documents: false);
        Assert.Null(again.GraphSource["mutated"]);
        Assert.Equal(0, third.Declarations.ToJson()["read"]!.GetValue<int>());
    }

    [Fact]
    public async Task Supplied_mechanics_are_returned_as_supplied_on_a_hit()
    {
        var cache = new DeclarationCache();
        var source = new CountingSource();
        var generation = new JsonObject { ["declarationGeneration"] = "g1" };
        var mechanics = new JsonObject { ["recordsets"] = new JsonArray(), ["snapshotId"] = "snapshot:declaration-cache",
            ["projectionDigest"] = "sha256:" + new string('0', 64), ["viewDefinitionDigest"] = "sha256:" + new string('1', 64) };

        foreach (var _ in new[] { 1, 2 })
        {
            var dataAccess = await source.DataAccessAsync();
            dataAccess.Declarations = cache.Begin((JsonObject)generation.DeepClone());
            var bundle = await AuthorityRead.ReadAuthorityAsync(dataAccess, new JsonObject { ["capabilityId"] = "alpha" },
                retainObjects: false, documents: false, mechanics: mechanics);
            Assert.Same(mechanics, bundle.Mechanics);
        }
    }

    // ---- The resident session reports the generation from its reuse row. ----

    private const string ReuseStatement = "SELECT declaration-cache-reuse-generation";

    private sealed class GenerationGround(JsonObject authority) : IResidentSessionGround
    {
        public JsonNode? DeclarationGeneration { get; set; } = "declaration-generation-1";
        public string SnapshotId { get; set; } = "sha256:" + new string('0', 64);

        public Task ConnectAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<ResidentPinnedEnvelope> BeginEnvelopeAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ResidentPinnedEnvelope
            {
                Pinned = new JsonObject
                {
                    ["estate_model_pk"] = 1L,
                    ["snapshot_id"] = SnapshotId,
                    ["projection_id"] = "sha256:" + new string('0', 64)
                },
                QuerySession = new ReadQuerySession(null!, null!, new JsonObject(), 1000)
            });

        public Task<JsonObject> ReadGroundAuthorityAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken) =>
            Task.FromResult((JsonObject)authority.DeepClone());

        public Task<JsonNode?> QueryAsync(
            ResidentPinnedEnvelope envelope, string statement, JsonNode? input, JsonObject? options,
            CancellationToken cancellationToken)
        {
            var row = new JsonObject { ["reuse_key"] = "reuse-1" };
            if (DeclarationGeneration is not null)
                row[DatabaseResidentSession.DeclarationGenerationColumn] = DeclarationGeneration.DeepClone();
            return Task.FromResult<JsonNode?>(new JsonObject { ["recordsets"] = new JsonArray(new JsonArray(row)) });
        }

        public Task<JsonArray> ReadModelDefinitionsAsync(
            ResidentPinnedEnvelope envelope, string statement, CancellationToken cancellationToken) =>
            Task.FromResult(new JsonArray());

        public Task<byte[]?> ImpersonateAsync(
            ResidentPinnedEnvelope envelope, string statement, CancellationToken cancellationToken) =>
            Task.FromResult<byte[]?>([1, 2, 3]);

        public Task RevertAsync(ResidentPinnedEnvelope envelope, byte[] cookie, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public Task EndEnvelopeAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static JsonObject ResidentAuthority() => new()
    {
        ["reads"] = new JsonArray(new JsonObject
        {
            ["readId"] = "reuse-generation",
            ["sourceKind"] = "tsql",
            ["statement"] = ReuseStatement
        }),
        ["sessionPolicy"] = new JsonObject
        {
            ["modelDefinitions"] = new JsonObject { ["statement"] = "SELECT declaration-cache-definitions" },
            ["impersonation"] = new JsonObject { ["statement"] = "SELECT declaration-cache-impersonation" }
        }
    };

    private static async Task<JsonObject> EnvelopeEvidenceAsync(DatabaseResidentSession session)
    {
        var lease = await session.BeginEnvelopeAsync(CancellationToken.None);
        await lease.CompleteAsync(CancellationToken.None);
        return lease.DataAccess.Declarations.ToJson();
    }

    [Fact]
    public async Task Resident_session_reports_the_declared_generation_joined_with_the_pin()
    {
        var ground = new GenerationGround(ResidentAuthority());
        await using var session = new DatabaseResidentSession(ground, 1000, 600000, new DeclarationCache());

        var first = await EnvelopeEvidenceAsync(session);
        var second = await EnvelopeEvidenceAsync(session);
        ground.SnapshotId = "sha256:" + new string('2', 64);
        var repinned = await EnvelopeEvidenceAsync(session);
        ground.DeclarationGeneration = "declaration-generation-2";
        var regenerated = await EnvelopeEvidenceAsync(session);

        Assert.StartsWith("sha256:", first["generationDigest"]!.GetValue<string>());
        Assert.False(first["generationReused"]!.GetValue<bool>());
        Assert.True(second["generationReused"]!.GetValue<bool>());
        Assert.Equal(first["generationDigest"]!.GetValue<string>(), second["generationDigest"]!.GetValue<string>());
        Assert.False(repinned["generationReused"]!.GetValue<bool>());
        Assert.False(regenerated["generationReused"]!.GetValue<bool>());
        Assert.NotEqual(repinned["generationDigest"]!.GetValue<string>(), regenerated["generationDigest"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_reuse_row_without_the_declared_column_reports_no_generation()
    {
        var ground = new GenerationGround(ResidentAuthority()) { DeclarationGeneration = null };
        await using var session = new DatabaseResidentSession(ground, 1000, 600000, new DeclarationCache());

        foreach (var _ in new[] { 1, 2 })
        {
            var evidence = await EnvelopeEvidenceAsync(session);
            Assert.Null(evidence["generationDigest"]);
            Assert.Null(evidence["generationReused"]);
        }
    }

    // ---- Cached and uncached boots are equal (SLO-5). ----

    private static readonly Lazy<JsonObject> CompileFixture = new(() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
            "graph-compilation-capability-shaped.sources.json")))!.AsObject());

    // The declared full invocation seam (as ExecutionFactEnvelopeConformanceTests
    // declares it): the subject compiles through the real compilation port and
    // the declared assemble port resolves the outcome record the boot returns.
    private static JsonObject FullRunDeclaredGraphSource() => new()
    {
        ["capabilityId"] = "run-declared-graph",
        ["rootScenarioId"] = "run-declared-graph",
        ["executionAuthorities"] = new JsonArray(new JsonObject
        {
            ["owningScenarioId"] = "run-declared-graph",
            ["operations"] = new JsonArray(
                new JsonObject { ["kind"] = "invoke-port", ["portId"] = "compile" },
                new JsonObject { ["kind"] = "invoke-port", ["portId"] = "assemble" })
        }),
        ["interfaceAuthority"] = new JsonObject
        {
            ["portBindings"] = new JsonArray(
                new JsonObject
                {
                    ["portId"] = "compile",
                    ["platformCapabilityId"] = "sda-semantic-execution-graph-compilation-port.v1",
                    ["configuration"] = new JsonObject()
                },
                new JsonObject
                {
                    ["portId"] = "assemble",
                    ["platformCapabilityId"] = "sda-authority-transformation-port.v1",
                    ["configuration"] = new JsonObject
                    {
                        ["expression"] = new JsonObject
                        {
                            ["op"] = "literal",
                            ["value"] = new JsonObject
                            {
                                ["disposition"] = "completed",
                                ["outcome"] = new JsonObject
                                {
                                    ["contractId"] = "hello-world-greeting.v1",
                                    ["payload"] = new JsonObject { ["message"] = "Hello, World!" }
                                },
                                ["outcomeVariant"] = "TERMINAL",
                                ["cellTestimony"] = new JsonArray(),
                                ["edgeTestimony"] = new JsonArray()
                            }
                        }
                    }
                })
        }
    };

    private static async Task<(JsonObject Result, JsonObject Declarations)> BootAsync(
        string verb, JsonObject runDeclaredGraph, DeclarationEnvelope declarations)
    {
        var sources = CompileFixture.Value["sources"]!.AsObject();
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(sources, runDeclaredGraph);
        dataAccess.Declarations = declarations;
        var result = await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = verb,
                ["subject"] = DeclaredCompileHarness.CapabilityId(sources)
            },
            new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            new ReadSessionEvidence(),
            dataAccess,
            RepositoryPaths.RepositoryRoot,
            new JsonObject(),
            stopWhenStateMember: verb == "compile" ? "canonicalGraph" : null);
        return (result, declarations.ToJson());
    }

    // Everything the caller receives except the evidence, which differs by design.
    private static JsonNode? Semantic(JsonObject result)
    {
        var copy = (JsonObject)result.DeepClone();
        (copy["outcome"] as JsonObject)?.Remove("evidence");
        return copy;
    }

    [Theory]
    [InlineData("compile")]
    [InlineData("invoke")]
    public async Task Cached_and_uncached_boots_are_equal(string verb)
    {
        var runDeclaredGraph = verb == "compile" ? DeclaredCompileHarness.RunDeclaredGraphSource() : FullRunDeclaredGraphSource();
        var cache = new DeclarationCache();
        var generation = new JsonObject { ["declarationGeneration"] = "g1", ["snapshotId"] = "snapshot:canonical-graph-host-invariance" };

        var uncached = await BootAsync(verb, runDeclaredGraph, DeclarationEnvelope.Uncached());
        var first = await BootAsync(verb, runDeclaredGraph, cache.Begin((JsonObject)generation.DeepClone()));
        var cached = await BootAsync(verb, runDeclaredGraph, cache.Begin((JsonObject)generation.DeepClone()));

        Assert.True(cached.Declarations["generationReused"]!.GetValue<bool>());
        Assert.Equal(0, cached.Declarations["read"]!.GetValue<int>());
        Assert.True(cached.Declarations["reused"]!.GetValue<int>() > 0);
        Assert.Equal(first.Declarations["read"]!.GetValue<int>(), uncached.Declarations["read"]!.GetValue<int>());
        Assert.True(JsonNode.DeepEquals(Semantic(uncached.Result), Semantic(first.Result)));
        Assert.True(JsonNode.DeepEquals(Semantic(uncached.Result), Semantic(cached.Result)));
    }
}
