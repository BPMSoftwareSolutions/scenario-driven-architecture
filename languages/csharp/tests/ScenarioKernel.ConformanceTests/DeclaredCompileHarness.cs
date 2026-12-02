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
    private const string DeliveryStatement = "SELECT u3-conformance-execution-delivery";
    private const string AuthorityStatement = "SELECT u3-conformance-capability-authority";
    private const string ClosureStatement = "SELECT u3-conformance-capability-closure";
    private const string MechanicStatement = "SELECT u3-conformance-mechanic-definitions";
    private const string ProviderAuthorityStatement = "SELECT u3-conformance-provider-authority";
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
    internal static async Task<DataAccess> DeclaredDataAccessAsync(JsonObject fixtureSources, JsonObject runDeclaredGraphSource,
        DeclaredReadProvider? declaredRead = null, Action? onBuiltInRead = null, List<string>? authorityReads = null,
        JsonObject? executionDelivery = null)
    {
        var authority = new JsonObject
        {
            ["reads"] = new JsonArray(
                ReadDeclaration("execution-delivery", DeliveryStatement),
                ReadDeclaration("capability-authority", AuthorityStatement),
                ReadDeclaration("capability-closure", ClosureStatement),
                ReadDeclaration("mechanic-definitions", MechanicStatement),
                ReadDeclaration("provider-authority", ProviderAuthorityStatement))
        };
        var query = new DataAccessQuery((statement, input, _) =>
        {
            onBuiltInRead?.Invoke();
            if (statement == AuthorityStatement) authorityReads?.Add(input?["capabilityId"]?.GetValue<string>() ?? string.Empty);
            return Task.FromResult<JsonNode?>(StubRead(statement, input, fixtureSources, runDeclaredGraphSource, executionDelivery));
        });
        return await DataAccess.CreateAsync(query, authority, declaredRead: declaredRead);
    }

    private static JsonObject ReadDeclaration(string readId, string statement) => new()
    {
        ["readId"] = readId,
        ["sourceKind"] = "tsql",
        ["statement"] = statement
    };

    private static JsonObject StubRead(
        string statement, JsonNode? input, JsonObject fixtureSources, JsonObject runDeclaredGraphSource,
        JsonObject? executionDelivery)
    {
        var result = new JsonObject
        {
            ["snapshotId"] = SessionSnapshotId,
            ["projectionDigest"] = SessionProjectionDigest,
            ["viewDefinitionDigest"] = SessionViewDefinitionDigest
        };
        switch (statement)
        {
            case DeliveryStatement:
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
            case AuthorityStatement:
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
            case ClosureStatement:
            case MechanicStatement:
                result["recordsets"] = new JsonArray(new JsonArray());
                return result;
            case ProviderAuthorityStatement:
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
                throw new InvalidOperationException("CANONICAL_GRAPH_HOST_INVARIANCE_READ_NOT_DECLARED:" + statement);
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
