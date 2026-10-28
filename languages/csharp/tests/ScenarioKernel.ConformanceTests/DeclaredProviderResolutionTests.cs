using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

public sealed class DeclaredProviderResolutionTests
{
    private const string ExecutionPort = "sda-semantic-execution-graph-execution-port.v1";

    [Fact]
    public async Task Carrier_shaped_execution_port_merges_configuration_providers()
    {
        var (configuration, input) = Fixture("sql-server-client");
        var binding = new JsonObject { ["platformCapabilityId"] = ExecutionPort };
        var mechanic = MechanicRegistry.ResolvePlatformMechanic(
            binding,
            RepositoryPaths.RepositoryRoot,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal));
        Assert.NotNull(mechanic);

        var result = await mechanic!(configuration, input, new JsonObject());

        Assert.Equal("completed", result!["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"passed":true,"cases":["alpha","beta","gamma"]}"""),
            result["outcome"]));
    }

    [Fact]
    public async Task Non_carrier_execution_entry_does_merge_the_same_configuration_providers()
    {
        var (configuration, input) = Fixture("sql-server-client");

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            configuration, input, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"passed":true,"cases":["alpha","beta","gamma"]}"""),
            result["outcome"]));
    }

    [Fact]
    public async Task Constructor_factory_runs_the_declared_operation_on_the_instance()
    {
        var (configuration, input) = Fixture("constructor-profile");
        configuration["providers"] = new JsonArray(new JsonObject
        {
            ["providerProfileId"] = "constructor-profile",
            ["type"] = typeof(ConstructorFactoryProvider).FullName!,
            ["method"] = ".ctor",
            ["factory"] = true,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["operationId"] = "read",
                ["parameters"] = new JsonArray(new JsonObject
                {
                    ["name"] = "input",
                    ["source"] = "input",
                    ["path"] = ""
                }),
                ["program"] = new JsonArray(
                    new JsonObject
                    {
                        ["bind"] = "client",
                        ["invocation"] = "new ConstructorFactoryProvider",
                        ["release"] = new JsonObject { ["invocation"] = "client.Close" }
                    },
                    new JsonObject
                    {
                        ["bind"] = "value",
                        ["invocation"] = "client.Invoke",
                        ["arguments"] = new JsonArray(new JsonObject
                        {
                            ["op"] = "path",
                            ["from"] = "scope",
                            ["path"] = "input"
                        })
                    }),
                ["result"] = new JsonObject { ["from"] = "value" }
            })
        });

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            configuration, input, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"passed":true,"cases":["alpha","beta","gamma"]}"""),
            result["outcome"]));
    }

    [Fact]
    public async Task Declared_provider_credential_parameter_resolves_from_the_input_data_source()
    {
        var entry = new JsonObject
        {
            ["providerProfileId"] = "credential-profile",
            ["language"] = "csharp",
            ["type"] = typeof(ConstructorFactoryProvider).FullName!,
            ["method"] = ".ctor",
            ["factory"] = true,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["operationId"] = "read",
                ["parameters"] = new JsonArray(new JsonObject
                {
                    ["name"] = "connectionString",
                    ["source"] = "credential",
                    ["dataSource"] = new JsonObject { ["idPath"] = "dataSource" },
                    ["connectionPath"] = "connection"
                }),
                ["program"] = new JsonArray(
                    new JsonObject
                    {
                        ["bind"] = "client",
                        ["invocation"] = "new ConstructorFactoryProvider",
                        ["arguments"] = new JsonArray(new JsonObject
                        {
                            ["op"] = "path",
                            ["from"] = "scope",
                            ["path"] = "connectionString"
                        })
                    },
                    new JsonObject { ["bind"] = "value", ["invocation"] = "client.ReadPrefix" }),
                ["result"] = new JsonObject { ["from"] = "value" }
            })
        };
        var provider = DeclaredProviderResolver.ResolveProvider(
            entry, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });

        var outcome = await provider(
            new JsonObject { ["dataSource"] = new JsonObject { ["connection"] = "secret-connection" } },
            null!,
            CancellationToken.None);

        Assert.Equal("secret-connection", outcome.OutcomeValue!.GetValue<string>());
    }
    [Fact]
    public async Task Declared_provider_selects_overloads_that_accept_the_evaluated_arguments()
    {
        var entry = new JsonObject
        {
            ["providerProfileId"] = "overload-profile",
            ["language"] = "csharp",
            ["type"] = typeof(DeclaredProviderOverloadFixture).FullName!,
            ["method"] = ".ctor",
            ["factory"] = true,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["operationId"] = "read",
                ["parameters"] = new JsonArray(new JsonObject
                {
                    ["name"] = "value",
                    ["source"] = "input",
                    ["path"] = "value"
                }),
                ["program"] = new JsonArray(
                    new JsonObject
                    {
                        ["bind"] = "client",
                        ["invocation"] = "new DeclaredProviderOverloadFixture",
                        ["arguments"] = new JsonArray(new JsonObject
                        {
                            ["op"] = "path",
                            ["from"] = "scope",
                            ["path"] = "value"
                        }),
                        ["release"] = new JsonObject { ["invocation"] = "client.Close" }
                    },
                    new JsonObject
                    {
                        ["bind"] = "decoded",
                        ["invocation"] = "client.Decode",
                        ["arguments"] = new JsonArray(new JsonObject
                        {
                            ["op"] = "path",
                            ["from"] = "scope",
                            ["path"] = "value"
                        })
                    }),
                ["result"] = new JsonObject { ["from"] = "decoded" }
            })
        };
        var provider = DeclaredProviderResolver.ResolveProvider(
            entry, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });

        var outcome = await provider(
            new JsonObject { ["value"] = Convert.ToBase64String(new byte[] { 1, 2, 3 }) },
            null!,
            CancellationToken.None);

        Assert.Equal("array", outcome.OutcomeValue!.GetValue<string>());
    }

    [Fact]
    public async Task Declared_provider_invokes_utf8_get_string_on_the_byte_array_overload()
    {
        var entry = new JsonObject
        {
            ["providerProfileId"] = "utf8-profile",
            ["language"] = "csharp",
            ["type"] = typeof(System.Text.UTF8Encoding).FullName!,
            ["method"] = ".ctor",
            ["factory"] = true,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["operationId"] = "read",
                ["parameters"] = new JsonArray(new JsonObject
                {
                    ["name"] = "bytes",
                    ["source"] = "input",
                    ["path"] = "bytes"
                }),
                ["program"] = new JsonArray(
                    new JsonObject
                    {
                        ["bind"] = "client",
                        ["invocation"] = "new UTF8Encoding"
                    },
                    new JsonObject
                    {
                        ["bind"] = "decoded",
                        ["invocation"] = "client.GetString",
                        ["arguments"] = new JsonArray(new JsonObject
                        {
                            ["op"] = "path",
                            ["from"] = "scope",
                            ["path"] = "bytes"
                        })
                    }),
                ["result"] = new JsonObject { ["from"] = "decoded" }
            })
        };
        var provider = DeclaredProviderResolver.ResolveProvider(
            entry, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });

        var outcome = await provider(
            new JsonObject { ["bytes"] = Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes("hello")) },
            null!,
            CancellationToken.None);

        Assert.Equal("hello", outcome.OutcomeValue!.GetValue<string>());
    }

    [Fact]
    public async Task Declared_provider_constructs_aes_gcm_and_releases_it()
    {
        var entry = new JsonObject
        {
            ["providerProfileId"] = "aes-profile",
            ["language"] = "csharp",
            ["type"] = typeof(System.Security.Cryptography.AesGcm).FullName!,
            ["method"] = ".ctor",
            ["factory"] = true,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["operationId"] = "read",
                ["parameters"] = new JsonArray(
                    new JsonObject { ["name"] = "key", ["source"] = "input", ["path"] = "key" },
                    new JsonObject { ["name"] = "tagSize", ["source"] = "input", ["path"] = "tagSize" }),
                ["program"] = new JsonArray(new JsonObject
                {
                    ["bind"] = "client",
                    ["invocation"] = "new AesGcm",
                    ["arguments"] = new JsonArray(
                        new JsonObject { ["op"] = "path", ["from"] = "scope", ["path"] = "key" },
                        new JsonObject { ["op"] = "path", ["from"] = "scope", ["path"] = "tagSize" }),
                    ["release"] = new JsonObject { ["invocation"] = "client.Dispose" }
                }),
                ["result"] = new JsonObject { ["from"] = "value" }
            })
        };
        var provider = DeclaredProviderResolver.ResolveProvider(
            entry, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });

        await provider(
            new JsonObject
            {
                ["key"] = Convert.ToBase64String(new byte[32]),
                ["tagSize"] = 16
            },
            null!,
            CancellationToken.None);
    }
    [Fact]
    public void Declared_provider_may_not_duplicate_a_registry_provider()
    {
        var baseProviders = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["constructor-profile"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(null))
        };
        var configuration = new JsonObject
        {
            ["providers"] = new JsonArray(new JsonObject
            {
                ["providerProfileId"] = "constructor-profile",
                ["type"] = typeof(ConstructorFactoryProvider).FullName!,
                ["method"] = nameof(ConstructorFactoryProvider.Invoke)
            })
        };

        var error = Assert.Throws<InvalidOperationException>(() =>
            DeclaredProviderResolver.ResolveDeclaredProviders(
                configuration, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot }, baseProviders));

        Assert.Equal("PROVIDER_AUTHORITY_DUPLICATE:constructor-profile", error.Message);
    }
    [Fact]
    public void Live_provider_merge_skips_other_language_entries_and_adds_the_declared_profile()
    {
        var baseProviders = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, null);
        var configuration = new JsonObject
        {
            ["providers"] = new JsonArray(
                new JsonObject
                {
                    ["providerProfileId"] = "sda-semantic-value-graph-provider.v1",
                    ["module"] = "languages/typescript/runtimes/node/semantic-execution-graph-mechanic-provider.mjs",
                    ["export"] = "createMechanicProvider",
                    ["factory"] = true
                },
                new JsonObject
                {
                    ["providerProfileId"] = "sql-server-client",
                    ["language"] = "csharp",
                    ["type"] = "Microsoft.Data.SqlClient.SqlConnection",
                    ["method"] = ".ctor",
                    ["assembly"] = "Microsoft.Data.SqlClient",
                    ["factory"] = true,
                    ["operations"] = new JsonArray(new JsonObject
                    {
                        ["operationId"] = "read",
                        ["parameters"] = new JsonArray(),
                        ["program"] = new JsonArray(),
                        ["result"] = new JsonObject { ["from"] = "value" }
                    })
                })
        };

        var merged = DeclaredProviderResolver.ResolveDeclaredProviders(
            configuration, new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot }, baseProviders);

        Assert.True(merged.ContainsKey("sql-server-client"));
        Assert.Equal(baseProviders.Count + 1, merged.Count);
    }
    [Fact]
    public async Task Carrier_refuses_an_estate_declared_provider_module()
    {
        var selection = new JsonObject { ["capabilityId"] = "fixture-carrier" };
        var context = new CarrierContext
        {
            SdaRoot = RepositoryPaths.RepositoryRoot,
            DataAccess = null!,
            Providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        };
        context.Declarations[selection.ToJsonString(new JsonSerializerOptions { WriteIndented = false })] =
            new AuthorityBundle(
                selection,
                new JsonObject
                {
                    ["recordsets"] = new JsonArray(new JsonArray(new JsonObject { ["scenario_id"] = "scenario:fixture" }))
                },
                new JsonObject(),
                null,
                new JsonObject(),
                new JsonObject
                {
                    ["executionAuthorities"] = new JsonArray(new JsonObject
                    {
                        ["owningScenarioId"] = "scenario:fixture",
                        ["operations"] = new JsonArray(new JsonObject { ["kind"] = "invoke-port", ["portId"] = "port:fixture" })
                    }),
                    ["interfaceAuthority"] = new JsonObject
                    {
                        ["portBindings"] = new JsonArray(new JsonObject
                        {
                            ["portId"] = "port:fixture",
                            ["configuration"] = new JsonObject
                            {
                                ["estateProvider"] = new JsonObject { ["module"] = "fixture.mjs", ["export"] = "fixture" }
                            }
                        })
                    }
                });

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
                "fixture-carrier", new JsonObject(), context));

        Assert.Contains("ESTATE_PROVIDER_NOT_PERMITTED:fixture-carrier:port:fixture", error.Message);
    }

    [Fact]
    public async Task Configuration_source_runs_each_port_bindings_own_value()
    {
        var expected = ConfigurationSourceCase("per-binding-value")["expected"]!;

        var result = await RunConfigurationSourceCase("per-binding-value", TrailOperation());

        Assert.Equal(expected["disposition"]!.GetValue<string>(), result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(expected["outcome"], result["outcome"]));
    }

    [Fact]
    public async Task Binding_without_the_declared_configuration_key_refuses()
    {
        Assert.Equal(
            ConfigurationSourceCase("missing-value")["expected"]!["refusal"]!.GetValue<string>(),
            await RefusalOf(() => RunConfigurationSourceCase("missing-value", TrailOperation())));
    }

    [Fact]
    public async Task Configuration_object_declared_json_text_arrives_as_text()
    {
        var expected = ConfigurationSourceCase("object-value")["expected"]!;

        var result = await RunConfigurationSourceCase("object-value", EncodedOperation());

        Assert.Equal(expected["disposition"]!.GetValue<string>(), result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(expected["outcome"], result["outcome"]));
    }

    [Fact]
    public async Task For_each_body_carries_no_binding_configuration_and_refuses()
    {
        Assert.Equal(
            ConfigurationSourceCase("fold-body")["expected"]!["refusal"]!.GetValue<string>(),
            await RefusalOf(() => RunConfigurationSourceCase("fold-body", TrailOperation())));
    }

    private static JsonObject ConfigurationSourceFixture() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
        "configuration-source.plan.v3.json")))!.AsObject();

    private static JsonObject ConfigurationSourceCase(string caseId) =>
        ConfigurationSourceFixture()["cases"]![caseId]!.AsObject();

    // Each cell appends its own binding's statement to the trail it receives.
    private static JsonObject TrailOperation() => JsonNode.Parse("""
        {
          "parameters": [
            { "name": "trail", "source": "input", "path": "" },
            { "name": "statement", "source": "configuration" }
          ],
          "program": [
            {
              "bind": "client",
              "invocation": "new ConstructorFactoryProvider",
              "arguments": [{
                "op": "join",
                "value": { "op": "array", "items": [
                  { "op": "path", "from": "scope", "path": "trail" },
                  { "op": "literal", "value": "/" },
                  { "op": "path", "from": "scope", "path": "statement" }
                ] }
              }]
            },
            { "bind": "value", "invocation": "client.ReadPrefix" }
          ],
          "result": { "from": "value" }
        }
        """)!.AsObject();

    private static JsonObject EncodedOperation() => JsonNode.Parse("""
        {
          "parameters": [{ "name": "statement", "source": "configuration", "encoding": "json-text" }],
          "program": [
            {
              "bind": "client",
              "invocation": "new ConstructorFactoryProvider",
              "arguments": [{ "op": "path", "from": "scope", "path": "statement" }]
            },
            { "bind": "value", "invocation": "client.ReadPrefix" }
          ],
          "result": { "from": "value", "encoding": "json-text" }
        }
        """)!.AsObject();

    private static async Task<JsonObject> RunConfigurationSourceCase(string caseId, JsonObject operation)
    {
        var fixture = ConfigurationSourceFixture();
        var declared = fixture["cases"]![caseId]!.AsObject();
        var source = declared["planFixture"] is JsonValue planFixture
            ? JsonNode.Parse(File.ReadAllText(Path.Combine(
                RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
                planFixture.GetValue<string>())))!.AsObject()
            : new JsonObject { ["plan"] = declared["plan"]!.DeepClone(), ["input"] = fixture["input"]!.DeepClone() };
        var profileId = fixture["providerProfileId"]!.GetValue<string>();
        var plan = (JsonObject)source["plan"]!.DeepClone();
        foreach (var binding in plan["realizationOverlay"]!["providerBindings"]!.AsArray().OfType<JsonObject>())
            binding["providerProfileId"] = profileId;
        operation["operationId"] = "read";
        var configuration = new JsonObject
        {
            ["rootExecutionId"] = fixture["rootExecutionId"]!.DeepClone(),
            ["providers"] = new JsonArray(new JsonObject
            {
                ["providerProfileId"] = profileId,
                ["type"] = typeof(ConstructorFactoryProvider).FullName!,
                ["method"] = ".ctor",
                ["factory"] = true,
                ["operations"] = new JsonArray(operation)
            })
        };
        return await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            configuration,
            new JsonObject { ["plan"] = plan, ["input"] = source["input"]!.DeepClone() },
            new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot });
    }

    // A refusal reaches the caller as the failed run's outcome or, from a fold body, as the thrown error.
    private static async Task<string> RefusalOf(Func<Task<JsonObject>> run)
    {
        JsonObject result;
        try
        {
            result = await run();
        }
        catch (InvalidOperationException error)
        {
            return error.Message;
        }
        Assert.Equal("failed", result["disposition"]!.GetValue<string>());
        return result["outcome"]!["message"]!.GetValue<string>();
    }

    private static (JsonObject Configuration, JsonObject Input) Fixture(string profileId)
    {
        var fixture = JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "for-each-parity.plan.v3.json")))!.AsObject();
        var plan = (JsonObject)fixture["plan"]!.DeepClone();
        foreach (var binding in plan["realizationOverlay"]!["providerBindings"]!.AsArray().OfType<JsonObject>())
            binding["providerProfileId"] = profileId;
        var configuration = new JsonObject
        {
            ["rootExecutionId"] = fixture["rootExecutionId"]!.DeepClone(),
            ["providers"] = new JsonArray(new JsonObject
            {
                ["providerProfileId"] = profileId,
                ["type"] = typeof(ProfileBoundProvider).FullName!,
                ["method"] = nameof(ProfileBoundProvider.Invoke)
            })
        };
        return (configuration, new JsonObject
        {
            ["plan"] = plan,
            ["input"] = fixture["input"]!.DeepClone()
        });
    }
}

public sealed class DeclaredProviderOverloadFixture
{
    private readonly string source;

    public DeclaredProviderOverloadFixture(ReadOnlySpan<byte> value) => source = "span:" + value.Length;

    public DeclaredProviderOverloadFixture(byte[] value) => source = "array:" + value.Length;

    public string Decode(ReadOnlySpan<byte> value) => "span";

    public string Decode(byte[] value) => "array";

    public string ReadSource() => source;

    public void Close() { }
}
public sealed class ConstructorFactoryProvider
{
    public ConstructorFactoryProvider() { }

    public ConstructorFactoryProvider(string prefix) => Prefix = prefix;

    public string Prefix { get; } = string.Empty;

    public string ReadPrefix() => Prefix;

    public JsonNode? Invoke(JsonNode? input) => input is JsonArray results
        ? new JsonObject
        {
            ["passed"] = results.All(item => JsonNode.DeepEquals(item!["actual"], item["expected"])),
            ["cases"] = new JsonArray(results.Select(item => JsonValue.Create(item!["caseId"]!.GetValue<string>())).ToArray())
        }
        : new JsonObject
        {
            ["caseId"] = input!["caseId"]!.DeepClone(),
            ["actual"] = input["actual"]!.DeepClone(),
            ["expected"] = input["expected"]!.DeepClone()
        };

    public void Close() { }
}
