using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The declared compile-only boot seam (U3) the remaining native delivery tests
/// share: stub declared reads that return a fixture's sources as graph_source,
/// the compile vocabulary and the declared contract. The seam itself, on every
/// host, is the conformance suite conformance/suites/command-delivery.v1.json.
/// </summary>
internal static class DeclaredCompileHarness
{
    private const string RunDeclaredGraphCapabilityId = "run-declared-graph";
    private const string CompilationPlatformCapabilityId = "sda-semantic-execution-graph-compilation-port.v1";
    private const string DeliveryRead = "execution-delivery";
    private const string AuthorityRead = "capability-authority";
    private const string ClosureRead = "capability-closure";
    private const string MechanicRead = "mechanic-definitions";
    private const string ProviderAuthorityRead = "provider-authority";
    internal const string SessionSnapshotId = "snapshot:canonical-graph-host-invariance";
    private const string SessionProjectionDigest =
        "sha256:0000000000000000000000000000000000000000000000000000000000000000";
    private const string SessionViewDefinitionDigest =
        "sha256:1111111111111111111111111111111111111111111111111111111111111111";

    internal static JsonObject CompileVocabulary() => new()
    {
        ["operations"] = new JsonObject
        {
            ["compile"] = new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "compile",
                ["subject"] = true,
                ["execution"] = "invocation",
                ["subjectField"] = "capabilityId",
                ["input"] = "optional",
                ["inputType"] = true,
                ["stopWhen"] = new JsonObject { ["stateMember"] = "canonicalGraph" }
            }
        },
        ["defaultView"] = "meaning",
        ["defaultFormat"] = "text"
    };

    // The estate declares a graph source in either shape: the flat shape
    // (top-level capabilityId/rootScenarioId) or the capability-shaped object
    // (`capability` object plus top-level scenarios) the compilation provider's
    // duck-typed fast path recognises. These read both.
    internal static string CapabilityId(JsonObject sources) =>
        sources["capability"]?["capabilityId"]?.GetValue<string>()
        ?? sources["capabilityId"]?.GetValue<string>()
        ?? throw new InvalidOperationException("CAPABILITY_ID_NOT_DECLARED");

    private static string RootScenarioId(JsonObject sources) =>
        sources["capability"]?["rootScenarioId"]?.GetValue<string>()
        ?? sources["rootScenarioId"]?.GetValue<string>()
        ?? throw new InvalidOperationException("ROOT_SCENARIO_ID_NOT_DECLARED");

    // The declared compile-only boot seam: the capability-authority read
    // returns the fixture's sources as graph_source, and the run-declared-graph
    // row binds the compile port to the real compilation provider. The reads
    // are stubs; the compiler and the mechanic resolution are the kernel's own.
    internal static Task<DeclaredReads> DeclaredReadsAsync(JsonObject fixtureSources, JsonObject runDeclaredGraphSource,
        Action? onRead = null, List<string>? authorityReads = null, JsonObject? executionDelivery = null)
    {
        var provider = new DeclaredReadProvider(request =>
        {
            onRead?.Invoke();
            var readId = request["readId"]!.GetValue<string>();
            var input = request["input"];
            if (readId == AuthorityRead) authorityReads?.Add(input?["capabilityId"]?.GetValue<string>() ?? string.Empty);
            return Task.FromResult<JsonNode?>(StubRead(readId, input, fixtureSources, runDeclaredGraphSource, executionDelivery));
        });
        return Task.FromResult(new DeclaredReads(provider));
    }

    private static JsonObject StubRead(
        string readId, JsonNode? input, JsonObject fixtureSources, JsonObject runDeclaredGraphSource,
        JsonObject? executionDelivery)
    {
        var result = new JsonObject
        {
            ["snapshotId"] = SessionSnapshotId,
            ["projectionDigest"] = SessionProjectionDigest,
            ["viewDefinitionDigest"] = SessionViewDefinitionDigest
        };
        switch (readId)
        {
            case DeliveryRead:
                result["recordsets"] = new JsonArray(
                    new JsonArray(new JsonObject
                    {
                        ["configuration"] = (executionDelivery ?? new JsonObject
                        {
                            ["capabilityId"] = RunDeclaredGraphCapabilityId,
                            ["requestExpression"] = "request",
                            ["resultExpression"] = "result"
                        }).ToJsonString(),
                        ["provider_id"] = "u3-conformance-provider"
                    }),
                    new JsonArray(new JsonObject { ["default_target"] = "u3-conformance-target" }));
                return result;
            case AuthorityRead:
                // A declared delivery wrapper is not a graph runner the estate
                // serves as one.
                if (executionDelivery?["capabilityId"]?.GetValue<string>() is { } wrapper
                    && wrapper != RunDeclaredGraphCapabilityId && input?["capabilityId"]?.GetValue<string>() == wrapper)
                    throw new InvalidOperationException("CAPABILITY_NOT_FOUND:" + wrapper);
                var graphSource = input?["capabilityId"]?.GetValue<string>() == RunDeclaredGraphCapabilityId
                    ? runDeclaredGraphSource : fixtureSources;
                result["recordsets"] = new JsonArray(new JsonArray(new JsonObject
                {
                    ["scenario_id"] = RootScenarioId(graphSource),
                    ["graph_source"] = graphSource.ToJsonString()
                }));
                return result;
            case ClosureRead:
            case MechanicRead:
                result["recordsets"] = new JsonArray(new JsonArray());
                return result;
            case ProviderAuthorityRead:
                // The command vocabulary and the CLI invocation contract, as the estate retains them.
                var retained = input?["authorityId"]?.GetValue<string>() switch
                {
                    "sda-kernel-command-operations.v1" => CompileVocabulary(),
                    "sda-kernel-cli-invocation-contract.v1" => CliInvocationContract(),
                    _ => throw new InvalidOperationException("PROVIDER_AUTHORITY_NOT_DECLARED")
                };
                result["recordsets"] = new JsonArray(new JsonArray(new JsonObject
                {
                    ["content_bytes"] = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(retained.ToJsonString()))
                }));
                return result;
            default:
                throw new InvalidOperationException("CANONICAL_GRAPH_HOST_INVARIANCE_READ_NOT_DECLARED:" + readId);
        }
    }

    // The declared CLI invocation contract, as the estate retains it.
    internal static JsonObject CliInvocationContract() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "kernel", "contracts", "cli", "cli-invocation-contract.v1.json")))!.AsObject();

    internal static JsonObject RunDeclaredGraphSource() => new()
    {
        ["capabilityId"] = RunDeclaredGraphCapabilityId,
        ["rootScenarioId"] = RunDeclaredGraphCapabilityId,
        ["executionAuthorities"] = new JsonArray(new JsonObject
        {
            ["owningScenarioId"] = RunDeclaredGraphCapabilityId,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["kind"] = "invoke-port",
                ["portId"] = "compile"
            })
        }),
        ["interfaceAuthority"] = new JsonObject
        {
            ["portBindings"] = new JsonArray(new JsonObject
            {
                ["portId"] = "compile",
                ["platformCapabilityId"] = CompilationPlatformCapabilityId,
                ["configuration"] = new JsonObject()
            })
        }
    };
}
