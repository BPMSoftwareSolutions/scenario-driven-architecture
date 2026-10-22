using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class DataAccessSourceRegistryTests
{
    [Fact]
    public async Task A_declared_source_kind_resolves_without_a_kernel_branch()
    {
        var authority = new JsonObject
        {
            ["reads"] = new JsonArray
            {
                new JsonObject
                {
                    ["readId"] = "mysql-read",
                    ["sourceKind"] = "mysql",
                    ["statement"] = "SELECT 1"
                }
            }
        };
        var calls = 0;
        var registry = new DataAccessSourceRegistry().Register("mysql", (entry, input, options, sourceAuthority) =>
        {
            calls++;
            Assert.Equal("mysql", entry["sourceKind"]!.GetValue<string>());
            Assert.Equal("mysql-read", entry["readId"]!.GetValue<string>());
            return Task.FromResult<JsonNode?>(new JsonObject
            {
                ["recordsets"] = new JsonArray(new JsonArray(new JsonObject { ["value"] = 1 }))
            });
        });
        var access = await DataAccess.CreateAsync(
            (_, _, _) => throw new InvalidOperationException("the T-SQL resolver must not run"),
            authority,
            registry);

        var result = await access.ReadAsync("mysql-read", null);

        Assert.Equal(1, calls);
        Assert.Equal(1, result["recordsets"]!.AsArray()[0]!.AsArray()[0]!["value"]!.GetValue<int>());
    }

    [Fact]
    public async Task An_unregistered_source_kind_fails_closed()
    {
        var authority = new JsonObject
        {
            ["reads"] = new JsonArray
            {
                new JsonObject
                {
                    ["readId"] = "mysql-read",
                    ["sourceKind"] = "mysql",
                    ["statement"] = "SELECT 1"
                }
            }
        };
        var access = await DataAccess.CreateAsync(
            (_, _, _) => Task.FromResult<JsonNode?>(null),
            authority,
            new DataAccessSourceRegistry());

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() => access.ReadAsync("mysql-read", null));
        Assert.Contains("DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:mysql:mysql-read", error.Message);
    }

    [Fact]
    public async Task The_json_provider_reads_an_admitted_document()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-json-provider-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            await File.WriteAllTextAsync(Path.Combine(root, "fixture.json"), """{"answer":42}""");
            var authority = new JsonObject
            {
                ["reads"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["readId"] = "json-read",
                        ["sourceKind"] = "json",
                        ["document"] = new JsonObject { ["path"] = "fixture.json" }
                    }
                }
            };
            var registry = new DataAccessSourceRegistry()
                .Register("json", new JsonDataSourceProvider(root).CreateResolver());
            var access = await DataAccess.CreateAsync(
                (_, _, _) => throw new InvalidOperationException("the T-SQL resolver must not run"),
                authority,
                registry);

            var result = await access.ReadAsync("json-read", null);

            Assert.Equal(42, result["recordsets"]!.AsArray()[0]!.AsArray()[0]!["value"]!["answer"]!.GetValue<int>());
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task The_mysql_provider_binds_declared_input_and_pinned_session_parameters()
    {
        var executor = new RecordingMySqlExecutor();
        var resolver = new MySqlDataSourceProvider(executor).CreateResolver();
        var entry = new JsonObject
        {
            ["readId"] = "mysql-read",
            ["sourceKind"] = "mysql",
            ["statement"] = "SELECT @input, @estate_model_pk",
            ["parameters"] = new JsonArray
            {
                new JsonObject { ["parameter"] = "input", ["kind"] = "invocation-input-json" },
                new JsonObject { ["parameter"] = "estate_model_pk", ["kind"] = "pinned-session" }
            }
        };
        var options = new JsonObject
        {
            ["pinnedSession"] = new JsonObject { ["estate_model_pk"] = 42 }
        };

        var result = await resolver(entry, new JsonObject { ["seed"] = 7 }, options, new JsonObject());

        Assert.Equal("SELECT @input, @estate_model_pk", executor.Statement);
        Assert.NotNull(executor.Parameters);
        Assert.Contains("\"seed\":7", Assert.IsType<string>(executor.Parameters!["input"]));
        Assert.Equal(42, Convert.ToInt64(executor.Parameters["estate_model_pk"]));
        Assert.Equal(1, result!["recordsets"]!.AsArray()[0]!.AsArray()[0]!["value"]!.GetValue<int>());
    }

    [Fact]
    public async Task The_boot_register_accepts_a_json_provider_from_declared_authority()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-boot-provider-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            await File.WriteAllTextAsync(Path.Combine(root, "fixture.json"), """{"answer":42}""");
            var configuration = new KernelBootConfiguration(
                RepositoryPaths.RepositoryRoot,
                "DB_CONNECTION_STRING",
                new CredentialVaultConfiguration("unused", 8192, "unused"),
                1000,
                600000,
                JsonDataSourceRoot: root);
            var registry = PersistenceProviderBindings.Create(
                configuration,
                (_, _, _) => throw new InvalidOperationException("the T-SQL query runner must not run"));
            var authority = new JsonObject
            {
                ["reads"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["readId"] = "json-read",
                        ["sourceKind"] = "json",
                        ["document"] = new JsonObject { ["path"] = "fixture.json" }
                    }
                }
            };
            var access = await DataAccess.CreateAsync(
                (_, _, _) => throw new InvalidOperationException("the T-SQL query runner must not run"),
                authority,
                registry);

            var result = await access.ReadAsync("json-read", null);

            Assert.NotNull(registry.Resolve("tsql"));
            Assert.NotNull(registry.Resolve("json"));
            Assert.Equal(42, result["recordsets"]!.AsArray()[0]!.AsArray()[0]!["value"]!["answer"]!.GetValue<int>());
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task A_provider_read_session_serves_a_json_read_without_sql()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-provider-session-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            await File.WriteAllTextAsync(Path.Combine(root, "fixture.json"), """{"answer":42}""");
            var authority = new JsonObject
            {
                ["authorityId"] = "json-test",
                ["reads"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["readId"] = "json-read",
                        ["sourceKind"] = "json",
                        ["statement"] = "SELECT json",
                        ["document"] = new JsonObject { ["path"] = "fixture.json" }
                    }
                }
            };
            var registry = new DataAccessSourceRegistry()
                .Register("json", new JsonDataSourceProvider(root).CreateResolver());
            var access = await DataAccess.CreateAsync(
                (_, _, _) => throw new InvalidOperationException("the T-SQL query runner must not run"),
                authority,
                registry);
            var session = new ProviderReadSession(authority, access, new ReadSessionEvidence(), 10);

            var result = await session.QueryAsync("SELECT json", null);

            Assert.Equal(42, result["recordsets"]!.AsArray()[0]!.AsArray()[0]!["value"]!["answer"]!.GetValue<int>());
        }
        finally
        {
            Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void A_provider_neutral_read_session_can_feed_the_graph_read_binding()
    {
        var binding = InvocationBoot.CreateReadQueryBinding(
            new FakeReadSession(),
            new ReadSessionEvidence(),
            CancellationToken.None);

        var result = binding("SELECT 1", null);

        Assert.False(result.Truncated);
        var row = Assert.Single(Assert.Single(result.Recordsets));
        Assert.Equal("ok", row["value"]!.GetValue<string>());
    }

    private sealed class FakeReadSession : IReadSession
    {
        public JsonObject? Authority => new();

        public Task<JsonObject> QueryAsync(
            string statement,
            JsonObject? options,
            CancellationToken cancellationToken = default) =>
            Task.FromResult(new JsonObject
            {
                ["recordsets"] = new JsonArray(new JsonArray(new JsonObject { ["value"] = "ok" }))
            });
    }

    private sealed class RecordingMySqlExecutor : IMySqlQueryExecutor
    {
        public string? Statement { get; private set; }
        public IReadOnlyDictionary<string, object?>? Parameters { get; private set; }

        public Task<JsonNode?> QueryAsync(
            string statement,
            IReadOnlyDictionary<string, object?> parameters,
            IReadOnlyList<string> setupStatements,
            CancellationToken cancellationToken = default)
        {
            Statement = statement;
            Parameters = parameters;
            return Task.FromResult<JsonNode?>(new JsonObject
            {
                ["recordsets"] = new JsonArray(new JsonArray(new JsonObject { ["value"] = 1 }))
            });
        }
    }
}
