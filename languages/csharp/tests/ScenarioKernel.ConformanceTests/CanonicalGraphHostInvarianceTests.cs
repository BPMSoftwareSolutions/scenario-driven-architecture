using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// G2 closure (strategy §1 R7, unit U3): one declaration compiles to one
/// canonicalGraphDigest on every host. The canonical graph carries declared
/// configuration exactly as declared; host facts (profile and data roots,
/// environment variables, boot locator bindings, OS locale) are realization
/// inputs and never canonical bytes. The installed vector is the specification:
/// conformance/execution-graph/canonical-graph-host-invariance.v1.json.
/// </summary>
[CollectionDefinition(CanonicalGraphHostInvarianceTests.CollectionName, DisableParallelization = true)]
public sealed class CanonicalGraphHostInvarianceCollection
{
}

/// <summary>
/// Drives the language boot (not only the compiler) through the declared
/// compile-only stop, so the pre-compile expansion this unit deletes is on the
/// path. Tests mutate process environment, so the collection is non-parallel.
/// </summary>
[Collection(CanonicalGraphHostInvarianceTests.CollectionName)]
public sealed class CanonicalGraphHostInvarianceTests
{
    public const string CollectionName = "canonical-graph-host-invariance";

    private const string VectorRef = "conformance/execution-graph/canonical-graph-host-invariance.v1.json";
    private const string RunDeclaredGraphCapabilityId = "run-declared-graph";
    private const string CompilationPlatformCapabilityId = "sda-semantic-execution-graph-compilation-port.v1";
    private const string DeliveryStatement = "SELECT u3-conformance-execution-delivery";
    private const string AuthorityStatement = "SELECT u3-conformance-capability-authority";
    private const string ClosureStatement = "SELECT u3-conformance-capability-closure";
    private const string MechanicStatement = "SELECT u3-conformance-mechanic-definitions";
    private const string SessionSnapshotId = "snapshot:canonical-graph-host-invariance";
    private const string SessionProjectionDigest =
        "sha256:0000000000000000000000000000000000000000000000000000000000000000";
    private const string SessionViewDefinitionDigest =
        "sha256:1111111111111111111111111111111111111111111111111111111111111111";

    private static readonly string[] HostEnvironmentMembers =
        ["USERPROFILE", "HOME", "LOCALAPPDATA", "APPDATA", "XDG_DATA_HOME", "LANG", "LC_ALL"];

    [Fact]
    public async Task Host_locator_declarations_compile_to_one_canonical_digest_on_every_host()
    {
        var vector = LoadJson(VectorRef);
        var digestVector = VectorDefinition(vector, "declared-locator-one-digest");
        var entityVector = VectorDefinition(vector, "entity-order-is-host-independent");
        var fixture = LoadJson(FixtureRef(vector, "hostLocator"));
        var hosts = HostIds(vector);
        var expectedDigest = Outcome(digestVector, "canonicalGraphDigest").GetValue<string>();

        var observations = await CompileOnHostsAsync(fixture["sources"]!.AsObject(), hosts);

        Assert.All(observations, observation => Assert.Equal(expectedDigest, observation.Digest));
        Assert.All(observations, observation =>
        {
            Assert.Equal(Outcome(digestVector, "cellCount").GetValue<int>(), observation.Graph["cells"]!.AsArray().Count);
            Assert.Equal(Outcome(digestVector, "edgeCount").GetValue<int>(), observation.Graph["edges"]!.AsArray().Count);
            Assert.Equal(Outcome(digestVector, "authorityDigest").GetValue<string>(),
                observation.Graph["authority"]!["authorityDigest"]!.GetValue<string>());
        });

        // The compiled entity order is the declared ICU root order, not the
        // host's ICU default (vector entity-order-is-host-independent).
        var expectedCellOrder = Strings(Outcome(entityVector, "cellOrder"));
        var expectedEdgeOrder = Strings(Outcome(entityVector, "edgeOrder"));
        Assert.All(observations, observation =>
        {
            Assert.Equal(expectedCellOrder, observation.Graph["cells"]!.AsArray()
                .Select(cell => cell!["cellId"]!.GetValue<string>()));
            Assert.Equal(expectedEdgeOrder, observation.Graph["edges"]!.AsArray()
                .Select(edge => edge!["edgeId"]!.GetValue<string>()));
        });

        // The declared locators ride the canonical graph verbatim.
        var preserved = Outcome(digestVector, "declaredLocatorsPreserved").AsObject();
        var declaredStoreLocator = preserved["storeLocator"]!.GetValue<string>();
        var declaredAuthorityLocators = Strings(preserved["credentialAuthorities[].storeLocator"]!);
        Assert.All(observations, observation =>
        {
            foreach (var cellId in Strings(preserved["cellIds"]!))
            {
                var configuration = observation.Graph["cells"]!.AsArray().OfType<JsonObject>()
                    .Single(cell => cell["cellId"]!.GetValue<string>() == cellId)
                    ["execution"]!["configuration"]!["binding"]!["configuration"]!;
                Assert.Equal(declaredStoreLocator, configuration["storeLocator"]!.GetValue<string>());
                Assert.Equal(declaredAuthorityLocators, configuration["credentialAuthorities"]!.AsArray()
                    .Select(authority => authority!["storeLocator"]!.GetValue<string>()));
            }
            AssertCanonicalBytesExcludeHostFacts(observation.Graph, HostEnvironment(vector, observation.HostId));
        });
    }

    [Fact]
    public async Task String_array_members_compile_ordinal_on_every_host()
    {
        var vector = LoadJson(VectorRef);
        var stringVector = VectorDefinition(vector, "string-arrays-are-ordinal");
        var fixture = LoadJson(FixtureRef(vector, "stringOrder"));
        var expectedDigest = Outcome(stringVector, "canonicalGraphDigest").GetValue<string>();

        var observations = await CompileOnHostsAsync(fixture["sources"]!.AsObject(), HostIds(vector));

        Assert.All(observations, observation => Assert.Equal(expectedDigest, observation.Digest));
        Assert.All(observations, observation =>
        {
            Assert.Equal(Outcome(stringVector, "cellCount").GetValue<int>(), observation.Graph["cells"]!.AsArray().Count);
            Assert.Equal(Outcome(stringVector, "edgeCount").GetValue<int>(), observation.Graph["edges"]!.AsArray().Count);
            var exchange = observation.Graph["cells"]!.AsArray().OfType<JsonObject>()
                .Single(cell => cell["cellId"]!.GetValue<string>() == "cell:mechanic:root.exchange");
            Assert.Equal(Strings(Outcome(stringVector, "variantOrder")),
                exchange["outcome"]!["variants"]!.AsArray().Select(variant => variant!.GetValue<string>()));
        });
    }

    // U12 (authorityDigest hardening): the capability-shaped graph source is
    // the compilation provider's duck-typed fast path, and the invocation boot
    // threads the request input through it as a sibling `input` member. The
    // invocation input is execution input, never authority: both inputs must
    // compile to one authorityDigest and one canonicalGraphDigest through the
    // declared compile-only stop.
    [Fact]
    public async Task Capability_shaped_sources_forget_the_invocation_input()
    {
        var vector = LoadJson(VectorRef);
        var vectorCase = VectorDefinition(vector, "capability-shaped-source-forgets-the-invocation-input");
        var fixture = LoadJson(FixtureRef(vector, "capabilityShaped"));
        var fixtureSources = fixture["sources"]!.AsObject();
        var hostId = Strings(vectorCase["hosts"]!).First();
        var host = vector["hostEnvironments"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["hostId"]!.GetValue<string>() == hostId);
        var outcome = vectorCase["outcome"]!.AsObject();
        var expectedAuthority = outcome["authorityDigest"]!.GetValue<string>();
        var expectedCanonical = outcome["canonicalGraphDigest"]!.GetValue<string>();

        var observations = new List<(string AuthorityDigest, string CanonicalGraphDigest)>();
        foreach (var input in vectorCase["invocationInputs"]!.AsArray().OfType<JsonObject>())
        {
            var graph = await CompileOnHostAsync(fixtureSources, host, input);
            observations.Add((
                graph["authority"]!["authorityDigest"]!.GetValue<string>(),
                SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph)));

            // The compile boundary still threads the invocation input through
            // its result (execution consumes it); only authority identity drops it.
            var state = (JsonObject)fixtureSources.DeepClone();
            state["input"] = input.DeepClone();
            var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, state);
            Assert.Equal(input.ToJsonString(), compiled["input"]!.ToJsonString());
        }

        Assert.Equal(2, observations.Count);
        Assert.All(observations, observation =>
        {
            Assert.Equal(expectedAuthority, observation.AuthorityDigest);
            Assert.Equal(expectedCanonical, observation.CanonicalGraphDigest);
        });
        Assert.Single(observations.Select(observation => observation.CanonicalGraphDigest).Distinct());
    }

    // U13b (compile-only must not admit invocation input): the U13 binding and
    // admission gate execution, never compilation. A declared input contract
    // that refuses an empty or wrong-shaped document still compiles the same
    // circuit through the declared compile-only stop, because the compiled graph
    // and its digest are a function of the declared sources, never the
    // invocation input (U12). The execution path still binds or refuses the same
    // documents (CanonicalInputBindingTests).
    [Fact]
    public async Task Compile_only_command_does_not_admit_the_invocation_input()
    {
        var vector = LoadJson(VectorRef);
        var fixture = LoadJson(FixtureRef(vector, "capabilityShaped"));
        var host = HostEnvironment(vector, "alpha");
        var sources = InputContractSources((JsonObject)fixture["sources"]!.DeepClone());
        var vocabulary = CompileVocabulary();

        var reference = await RunCompileCommandAsync(sources, host, input: null, vocabulary);
        var referenceDigest = reference["outcome"]!["result"]!["canonicalGraphDigest"]!.GetValue<string>();

        foreach (var input in new JsonNode?[] { new JsonObject(), new JsonObject { ["nome"] = "Sidney" } })
        {
            var result = await RunCompileCommandAsync(sources, host, input, vocabulary);
            var projection = (JsonObject)result["outcome"]!["result"]!;
            Assert.Equal("execution-graph-captured.v1", projection["observationType"]!.GetValue<string>());
            Assert.Equal(referenceDigest, projection["canonicalGraphDigest"]!.GetValue<string>());
        }
    }

    private static async Task<JsonObject> RunCompileCommandAsync(
        JsonObject sources, JsonObject host, JsonNode? input, JsonObject vocabulary)
    {
        var dataAccess = await DeclaredDataAccessAsync(sources, RunDeclaredGraphSource());
        return await InHostEnvironmentAsync(host, () => CommandCarrier.ExecuteDatabaseCommandAsync(
            CompileEnvelope(CapabilityId(sources), input),
            RepositoryPaths.RepositoryRoot,
            dataAccess,
            new ReadSessionEvidence(),
            new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            vocabulary));
    }

    private static JsonObject CompileEnvelope(string capabilityId, JsonNode? input)
    {
        var request = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "compile",
            ["subject"] = capabilityId
        };
        if (input is not null)
        {
            request["input"] = input.DeepClone();
            request["inputType"] = "json";
        }
        return new JsonObject
        {
            ["deliveryType"] = "sfx-command-delivery.v1",
            ["operation"] = "capability compile",
            ["request"] = request
        };
    }

    private static JsonObject CompileVocabulary() => new()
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

    // A declared CLI input mapping and contract catalog on the fixture source: a
    // wrong-shaped document is refused on the execution path (U13), so the
    // compile-only stop must not reach the admission at all.
    private static JsonObject InputContractSources(JsonObject sources)
    {
        const string contract = "hello-world-request.v1";
        var schema = new JsonObject
        {
            ["$id"] = "https://schemas.example/hello-world-request.v1.schema.json",
            ["type"] = "object",
            ["required"] = new JsonArray("contractId", "payload"),
            ["additionalProperties"] = false,
            ["properties"] = new JsonObject
            {
                ["contractId"] = new JsonObject { ["const"] = contract },
                ["payload"] = new JsonObject
                {
                    ["type"] = "object",
                    ["required"] = new JsonArray("name"),
                    ["additionalProperties"] = false,
                    ["properties"] = new JsonObject
                    {
                        ["name"] = new JsonObject { ["type"] = "string", ["minLength"] = 1 }
                    }
                }
            }
        };
        ((JsonObject)sources["interfaceAuthority"]!)["interfaces"] = new JsonArray(new JsonObject
        {
            ["interfaceId"] = "hello-cli",
            ["kind"] = "cli",
            ["configuration"] = new JsonObject
            {
                ["input"] = new JsonObject
                {
                    ["type"] = "text",
                    ["contract"] = contract,
                    ["path"] = "payload.name"
                }
            }
        });
        sources["contractAuthorities"] = new JsonObject
        {
            ["contracts"] = new JsonObject
            {
                [contract] = new JsonObject
                {
                    ["schemaRef"] = schema["$id"]!.DeepClone(),
                    ["schemaId"] = schema["$id"]!.DeepClone(),
                    ["schema"] = schema
                }
            }
        };
        return sources;
    }

    private static IReadOnlyList<string> HostIds(JsonObject vector) =>
        vector["hostEnvironments"]!.AsArray()
            .Select(host => host!["hostId"]!.GetValue<string>())
            .ToList();

    private static JsonObject HostEnvironment(JsonObject vector, string hostId) =>
        vector["hostEnvironments"]!.AsArray().OfType<JsonObject>()
            .Single(host => host["hostId"]!.GetValue<string>() == hostId);

    private static string FixtureRef(JsonObject vector, string member) =>
        vector["fixtureRefs"]![member]!.GetValue<string>();

    // The estate declares a graph source in either shape: the flat shape
    // (top-level capabilityId/rootScenarioId) or the capability-shaped object
    // (`capability` object plus top-level scenarios) the compilation provider's
    // duck-typed fast path recognises. These read both.
    private static string CapabilityId(JsonObject sources) =>
        sources["capability"]?["capabilityId"]?.GetValue<string>()
        ?? sources["capabilityId"]?.GetValue<string>()
        ?? throw new InvalidOperationException("CAPABILITY_ID_NOT_DECLARED");

    private static string RootScenarioId(JsonObject sources) =>
        sources["capability"]?["rootScenarioId"]?.GetValue<string>()
        ?? sources["rootScenarioId"]?.GetValue<string>()
        ?? throw new InvalidOperationException("ROOT_SCENARIO_ID_NOT_DECLARED");

    private static JsonObject VectorDefinition(JsonObject vector, string vectorId) =>
        vector["vectors"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["vectorId"]!.GetValue<string>() == vectorId);

    private static JsonNode Outcome(JsonObject vector, string member) =>
        vector["outcome"]![member]!;

    private static IEnumerable<string> Strings(JsonNode node) =>
        node.AsArray().Select(item => item!.GetValue<string>());

    private static async Task<IReadOnlyList<(string HostId, string Digest, JsonObject Graph)>> CompileOnHostsAsync(
        JsonObject fixtureSources, IReadOnlyList<string> hostIds)
    {
        var vector = LoadJson(VectorRef);
        var observations = new List<(string HostId, string Digest, JsonObject Graph)>();
        foreach (var hostId in hostIds)
        {
            var graph = await CompileOnHostAsync(fixtureSources, HostEnvironment(vector, hostId));
            observations.Add((hostId, SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph), graph));
        }
        return observations;
    }

    private static async Task<JsonObject> CompileOnHostAsync(
        JsonObject fixtureSources, JsonObject host, JsonObject? invocationInput = null)
    {
        var dataAccess = await DeclaredDataAccessAsync(fixtureSources, RunDeclaredGraphSource());
        return await InHostEnvironmentAsync(host, async () =>
        {
            var request = new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "compile",
                ["subject"] = CapabilityId(fixtureSources)
            };
            if (invocationInput is not null) request["input"] = invocationInput.DeepClone();
            JsonObject? canonicalGraph = null;
            await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
                request,
                new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
                new ReadSessionEvidence(),
                dataAccess,
                RepositoryPaths.RepositoryRoot,
                new JsonObject(),
                onPlan: graph => canonicalGraph = graph,
                stopWhenStateMember: "canonicalGraph");
            return canonicalGraph ?? throw new InvalidOperationException("CANONICAL_GRAPH_NOT_CAPTURED");
        });
    }

    // The vector's hostSwitch: set the host's environment before the run and
    // restore it after, so no host fact crosses between runs.
    private static async Task<T> InHostEnvironmentAsync<T>(JsonObject host, Func<Task<T>> body)
    {
        var saved = HostEnvironmentMembers.ToDictionary(name => name, Environment.GetEnvironmentVariable);
        try
        {
            foreach (var name in HostEnvironmentMembers) Environment.SetEnvironmentVariable(name, null);
            if (host["environment"] is JsonObject environment)
                foreach (var member in environment)
                    Environment.SetEnvironmentVariable(member.Key, member.Value?.GetValue<string>());
            return await body();
        }
        finally
        {
            foreach (var (name, value) in saved) Environment.SetEnvironmentVariable(name, value);
        }
    }

    private static void AssertCanonicalBytesExcludeHostFacts(JsonObject graph, JsonObject host)
    {
        var hostFacts = new List<string>();
        if (host["environment"] is JsonObject environment)
            hostFacts.AddRange(environment.Select(member => member.Value?.GetValue<string>())
                .Where(value => !string.IsNullOrEmpty(value))!);
        if (host["bootConfiguration"] is JsonObject boot
            && boot["credentialVaultLocatorBindings"] is JsonObject bindings)
            hostFacts.AddRange(bindings.Select(binding => binding.Value?.GetValue<string>())
                .Where(value => !string.IsNullOrEmpty(value))!);
        var leaves = StringLeaves(graph).ToList();
        foreach (var fact in hostFacts)
            Assert.False(leaves.Any(leaf => leaf.Contains(fact, StringComparison.Ordinal)),
                $"Host fact '{fact}' from host '{host["hostId"]}' leaked into the canonical graph.");
    }

    private static IEnumerable<string> StringLeaves(JsonNode? node)
    {
        if (node is JsonObject record)
            foreach (var member in record)
                foreach (var leaf in StringLeaves(member.Value))
                    yield return leaf;
        else if (node is JsonArray array)
            foreach (var item in array)
                foreach (var leaf in StringLeaves(item))
                    yield return leaf;
        else if (node is JsonValue value && value.TryGetValue<string>(out var text))
            yield return text;
    }

    // The declared compile-only boot seam: the capability-authority read
    // returns the fixture's sources as graph_source, and the run-declared-graph
    // row binds the compile port to the real compilation provider. The reads
    // are stubs; the compiler and the mechanic resolution are the kernel's own.
    private static async Task<DataAccess> DeclaredDataAccessAsync(JsonObject fixtureSources, JsonObject runDeclaredGraphSource)
    {
        var authority = new JsonObject
        {
            ["reads"] = new JsonArray(
                ReadDeclaration("execution-delivery", DeliveryStatement),
                ReadDeclaration("capability-authority", AuthorityStatement),
                ReadDeclaration("capability-closure", ClosureStatement),
                ReadDeclaration("mechanic-definitions", MechanicStatement))
        };
        var query = new DataAccessQuery((statement, input, _) =>
            Task.FromResult<JsonNode?>(StubRead(statement, input, fixtureSources, runDeclaredGraphSource)));
        return await DataAccess.CreateAsync(query, authority);
    }

    private static JsonObject ReadDeclaration(string readId, string statement) => new()
    {
        ["readId"] = readId,
        ["sourceKind"] = "tsql",
        ["statement"] = statement
    };

    private static JsonObject StubRead(
        string statement, JsonNode? input, JsonObject fixtureSources, JsonObject runDeclaredGraphSource)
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
                        ["configuration"] = new JsonObject
                        {
                            ["capabilityId"] = RunDeclaredGraphCapabilityId,
                            ["requestExpression"] = "request",
                            ["resultExpression"] = "result"
                        }.ToJsonString(),
                        ["provider_id"] = "u3-conformance-provider"
                    }),
                    new JsonArray(new JsonObject { ["default_target"] = "u3-conformance-target" }));
                return result;
            case AuthorityStatement:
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
            default:
                throw new InvalidOperationException("CANONICAL_GRAPH_HOST_INVARIANCE_READ_NOT_DECLARED:" + statement);
        }
    }

    private static JsonObject RunDeclaredGraphSource() => new()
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

    private static JsonObject LoadJson(string relativePath) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, relativePath.Replace('/', Path.DirectorySeparatorChar))))!.AsObject();
}
