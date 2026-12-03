using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The resolver's declaration cache (docs/request-declaration-generation-cache.md,
/// section 5). The corpus and the cache's own rules are
/// conformance/suites/declaration-cache.v1.json; what stays here is the
/// resident session's generation source (KV-001) and cached-versus-uncached
/// equivalence through the declared boot seam.
/// </summary>
public sealed class DeclarationCacheTests
{
    // ---- The resident session reports the generation from its reuse row. ----

    private sealed class GenerationProvider
    {
        public JsonNode? DeclarationGeneration { get; set; } = "declaration-generation-1";
        public string SnapshotId { get; set; } = "sha256:" + new string('0', 64);

        public DeclaredReadProvider Provider => new(request =>
        {
            Assert.Equal(DeclaredReadsSession.ReuseGenerationReadId, request["readId"]!.GetValue<string>());
            var row = new JsonObject { ["reuse_key"] = "reuse-1" };
            if (DeclarationGeneration is not null)
                row[DeclaredReadsSession.DeclarationGenerationColumn] = DeclarationGeneration.DeepClone();
            return Task.FromResult<JsonNode?>(new JsonObject
            {
                ["snapshotId"] = SnapshotId,
                ["projectionDigest"] = "sha256:" + new string('0', 64),
                ["viewDefinitionDigest"] = "sha256:" + new string('1', 64),
                ["recordsets"] = new JsonArray(new JsonArray(row))
            });
        });
    }

    private static async Task<JsonObject> EnvelopeEvidenceAsync(DeclaredReadsSession session)
    {
        var lease = await session.BeginEnvelopeAsync(CancellationToken.None);
        await lease.CompleteAsync(CancellationToken.None);
        return lease.Reads!.Declarations.ToJson();
    }

    [Fact]
    public async Task Resident_session_reports_the_declared_generation_joined_with_the_pin()
    {
        var source = new GenerationProvider();
        await using var session = new DeclaredReadsSession(() => source.Provider, new DeclarationCache());

        var first = await EnvelopeEvidenceAsync(session);
        var second = await EnvelopeEvidenceAsync(session);
        source.SnapshotId = "sha256:" + new string('2', 64);
        var repinned = await EnvelopeEvidenceAsync(session);
        source.DeclarationGeneration = "declaration-generation-2";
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
        var source = new GenerationProvider { DeclarationGeneration = null };
        await using var session = new DeclaredReadsSession(() => source.Provider, new DeclarationCache());

        foreach (var _ in new[] { 1, 2 })
        {
            var evidence = await EnvelopeEvidenceAsync(session);
            Assert.Null(evidence["generationDigest"]);
            Assert.Null(evidence["generationReused"]);
        }
    }

    [Fact]
    public async Task With_nothing_bound_an_envelope_resolves_fresh_and_its_first_read_refuses()
    {
        await using var session = new DeclaredReadsSession(() => null, new DeclarationCache());

        var lease = await session.BeginEnvelopeAsync(CancellationToken.None);
        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(() => lease.Reads!.ReadAsync("execution-delivery", null));

        Assert.Equal("DECLARED_READ_PORT_NOT_BOUND:execution-delivery", refusal.Message);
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
        var reads = await DeclaredCompileHarness.DeclaredReadsAsync(sources, runDeclaredGraph);
        reads.Declarations = declarations;
        var result = await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = verb,
                ["subject"] = DeclaredCompileHarness.CapabilityId(sources)
            },
            reads,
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
