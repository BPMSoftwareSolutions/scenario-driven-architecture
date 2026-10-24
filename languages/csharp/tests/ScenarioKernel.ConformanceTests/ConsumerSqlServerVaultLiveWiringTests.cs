using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

public sealed class SqlServerFactAttribute : FactAttribute
{
    public SqlServerFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("SDA_SQLSERVER_TEST_CONNECTION")))
            Skip = "Set SDA_SQLSERVER_TEST_CONNECTION to run the live SQL Server consumer wiring test.";
    }
}

public sealed class ConsumerSqlServerVaultLiveWiringTests
{
    [SqlServerFact]
    public async Task Consumer_reads_from_sql_server_with_the_vault_connection_string()
    {
        var sqlConnectionString = Environment.GetEnvironmentVariable("SDA_SQLSERVER_TEST_CONNECTION")!;
        var root = Path.Combine(Path.GetTempPath(), "sda-consumer-sql-live-" + Guid.NewGuid().ToString("N"));
        try
        {
            var authority = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
                RepositoryPaths.RepositoryRoot,
                "conformance",
                "corpus",
                "declared-provider-credential",
                "host-credential-authority.v1.json")))!.AsObject();
            var declared = authority["credentials"]![0]!.AsObject();
            var credentialReference = declared["credentialReference"]!.GetValue<string>();
            var declaredConnection = (JsonObject)declared["connection"]!.DeepClone();
            var declaredLocator = declaredConnection["storeLocator"]!.GetValue<string>();
            var hostLocator = Path.Combine(root, "host", "sfx", "vault");
            var effectContext = new GovernedEffectContext
            {
                VaultLocatorBindings = new Dictionary<string, string> { [declaredLocator] = hostLocator },
                SecretVaultKeyHandle = new JsonObject
                {
                    ["vaultId"] = "consumer-sql-live-vault",
                    ["keyVersion"] = 1,
                    ["keyBytes"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(CredentialStore.MasterKeyBytes))
                }
            };
            var stored = CredentialStore.InvokeSecretVault(new JsonObject
            {
                ["operation"] = "store",
                ["storeLocator"] = declaredLocator,
                ["allowedReferenceNames"] = new JsonArray(credentialReference),
                ["maximumSecretBytes"] = 2048
            }, new JsonObject
            {
                ["referenceName"] = credentialReference,
                ["secret"] = sqlConnectionString
            }, effectContext);
            Assert.Equal("CREDENTIAL_STORED", stored["disposition"]!.GetValue<string>());
            var applied = CredentialStore.InvokeSecretVault(new JsonObject
            {
                ["operation"] = "apply",
                ["storeLocator"] = declaredLocator,
                ["allowedReferenceNames"] = new JsonArray(credentialReference),
                ["referencePolicy"] = new JsonArray(new JsonObject
                {
                    ["referenceName"] = credentialReference,
                    ["requestingCapabilityIds"] = new JsonArray("consumer-sql-live"),
                    ["endpointAuthorityDigests"] = new JsonArray("consumer-sql-live-endpoint"),
                    ["effectScopes"] = new JsonArray("consumer-sql-live-effect"),
                    ["injectionRule"] = new JsonObject { ["id"] = "consumer-sql-live-rule", ["headerName"] = "X-Consumer-Sql-Live" }
                })
            }, new JsonObject
            {
                ["credentialReference"] = credentialReference,
                ["invocationIdentity"] = "consumer-sql-live-invocation",
                ["requestingCapabilityId"] = "consumer-sql-live",
                ["endpointAuthorityDigest"] = "consumer-sql-live-endpoint",
                ["effectScope"] = "consumer-sql-live-effect"
            }, effectContext);
            Assert.Equal("CREDENTIAL_BOUND", applied["disposition"]!.GetValue<string>());
            var bindingId = applied["opaqueBindingId"]!.GetValue<string>();
            var vaultValue = effectContext.CredentialBindings[bindingId].Credential;
            Assert.Equal(sqlConnectionString, vaultValue);

            var host = new KernelHostBindings
            {
                ResolveProviderCredential = (parameter, input) =>
                {
                    var connection = (input as JsonObject)?["dataSource"]?["connection"] as JsonObject;
                    var reference = connection?["credentialReference"]?.GetValue<string>();
                    var selected = (authority["credentials"] as JsonArray)?.OfType<JsonObject>()
                        .FirstOrDefault(entry => entry["credentialReference"]?.GetValue<string>() == reference);
                    Assert.NotNull(selected);
                    Assert.Equal(selected["connection"]!["storeLocator"]!.GetValue<string>(),
                        connection!["storeLocator"]!.GetValue<string>());
                    return vaultValue;
                }
            };
            var providerEntry = new JsonObject
            {
                ["providerProfileId"] = "sql-server-client",
                ["language"] = "csharp",
                ["type"] = typeof(SqlConnection).FullName!,
                ["method"] = ".ctor",
                ["assembly"] = "Microsoft.Data.SqlClient",
                ["factory"] = true,
                ["operations"] = new JsonArray(new JsonObject
                {
                    ["operationId"] = "read",
                    ["parameters"] = new JsonArray(
                        new JsonObject
                        {
                            ["name"] = "connectionString",
                            ["source"] = "credential",
                            ["dataSource"] = new JsonObject
                            {
                                ["objectKind"] = "DATA_SOURCE",
                                ["namespace"] = "sidefx:data-sources",
                                ["idPath"] = "dataSource"
                            },
                            ["connectionPath"] = "connection"
                        },
                        new JsonObject { ["name"] = "statement", ["source"] = "input", ["path"] = "statement" },
                        new JsonObject { ["name"] = "input", ["source"] = "input", ["path"] = "input", ["encoding"] = "json-text" },
                        new JsonObject { ["name"] = "resultColumn", ["source"] = "input", ["path"] = "resultColumn" }),
                    ["program"] = new JsonArray(
                        new JsonObject
                        {
                            ["bind"] = "connection",
                            ["invocation"] = "new SqlConnection",
                            ["arguments"] = new JsonArray(new JsonObject
                            {
                                ["op"] = "path",
                                ["from"] = "scope",
                                ["path"] = "connectionString"
                            }),
                            ["release"] = new JsonObject { ["invocation"] = "connection.DisposeAsync", ["await"] = true }
                        },
                        new JsonObject { ["invocation"] = "connection.OpenAsync", ["await"] = true },
                        new JsonObject
                        {
                            ["bind"] = "command",
                            ["invocation"] = "connection.CreateCommand",
                            ["release"] = new JsonObject { ["invocation"] = "command.DisposeAsync", ["await"] = true }
                        },
                        new JsonObject
                        {
                            ["invocation"] = "command.CommandText.$write",
                            ["arguments"] = new JsonArray(new JsonObject
                            {
                                ["op"] = "path",
                                ["from"] = "scope",
                                ["path"] = "statement"
                            })
                        },
                        new JsonObject
                        {
                            ["invocation"] = "command.Parameters.AddWithValue",
                            ["arguments"] = new JsonArray(
                                new JsonObject { ["op"] = "literal", ["value"] = "@input" },
                                new JsonObject { ["op"] = "path", ["from"] = "scope", ["path"] = "input" })
                        },
                        new JsonObject
                        {
                            ["bind"] = "reader",
                            ["invocation"] = "command.ExecuteReaderAsync",
                            ["await"] = true,
                            ["release"] = new JsonObject { ["invocation"] = "reader.DisposeAsync", ["await"] = true }
                        },
                        new JsonObject { ["invocation"] = "reader.ReadAsync", ["await"] = true },
                        new JsonObject
                        {
                            ["bind"] = "value",
                            ["invocation"] = "reader.$computed.$read",
                            ["selector"] = new JsonObject
                            {
                                ["op"] = "path",
                                ["from"] = "scope",
                                ["path"] = "resultColumn"
                            }
                        }),
                    ["result"] = new JsonObject { ["from"] = "value", ["encoding"] = "json-text" }
                })
            };
            var configuration = new JsonObject
            {
                ["rootExecutionId"] = "consumer-sql-live.execution",
                ["providers"] = new JsonArray(providerEntry)
            };
            var (plan, input) = SingleProviderFixture();
            var sqlInput = JsonSerializer.Serialize(new { principalId = "565de6d4-ebcd-408b-9359-04d21dc62183" });
            input["input"] = new JsonObject
            {
                ["statement"] = "SELECT @input AS value",
                ["input"] = sqlInput,
                ["resultColumn"] = "value",
                ["dataSource"] = new JsonObject { ["connection"] = declaredConnection.DeepClone() }
            };
            var portBinding = new JsonObject
            {
                ["platformCapabilityId"] = "sda-semantic-execution-graph-execution-port.v1"
            };
            var mechanic = MechanicRegistry.ResolvePlatformMechanic(
                portBinding,
                RepositoryPaths.RepositoryRoot,
                new Dictionary<string, GraphProvider>(StringComparer.Ordinal),
                host);

            Assert.NotNull(mechanic);
            var result = await mechanic!(configuration, input, new JsonObject
            {
                ["sdaRoot"] = RepositoryPaths.RepositoryRoot
            });

            Assert.True(result!["disposition"]!.GetValue<string>() == "completed", result.ToJsonString());
            Assert.Equal("565de6d4-ebcd-408b-9359-04d21dc62183",
                result["outcome"]!["principalId"]!.GetValue<string>());
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    private static (JsonObject Plan, JsonObject Input) SingleProviderFixture()
    {
        var digest = "sha256:" + new string('a', 64);
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:consumer-sql-live",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:provider",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "consumer-sql-live",
                ["authorityDigest"] = digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(new JsonObject
            {
                ["cellId"] = "cell:provider",
                ["semanticAddress"] = "fixture/cell:provider",
                ["altitude"] = "provider",
                ["parentCellId"] = null,
                ["input"] = new JsonObject
                {
                    ["portId"] = "cell:provider:input",
                    ["contractId"] = "fixture-input.v1"
                },
                ["execution"] = new JsonObject
                {
                    ["kind"] = "invoke-port",
                    ["authorityId"] = "authority:cell:provider",
                    ["authorityDigest"] = digest,
                    ["protocolRef"] = "cell-execution-protocol.v1",
                    ["providerSlotId"] = "slot:cell:provider",
                    ["configuration"] = new JsonObject
                    {
                        ["kind"] = "invoke-port",
                        ["portId"] = "provider",
                        ["binding"] = new JsonObject
                        {
                            ["platformCapabilityId"] = "fixture-provider.v1",
                            ["configuration"] = new JsonObject()
                        }
                    }
                },
                ["outcome"] = new JsonObject
                {
                    ["portId"] = "cell:provider:outcome",
                    ["contractId"] = "fixture-outcome.v1",
                    ["variants"] = new JsonArray("SUCCESS")
                },
                ["sourcePointers"] = new JsonArray("fixture.json#/cell:provider"),
                ["sourceAuthorityDigests"] = new JsonArray(digest),
                ["terminal"] = true
            }),
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(new JsonObject
            {
                ["slotId"] = "slot:cell:provider",
                ["cellId"] = "cell:provider",
                ["mechanicId"] = "fixture-provider.v1",
                ["profileConstraints"] = new JsonArray("profile-bound")
            })
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["target"] = "csharp",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:consumer-sql-live",
                ["graphId"] = "graph:consumer-sql-live",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(new JsonObject
                {
                    ["slotId"] = "slot:cell:provider",
                    ["cellId"] = "cell:provider",
                    ["mechanicId"] = "fixture-provider.v1",
                    ["providerProfileId"] = "sql-server-client",
                    ["providerProfileDigest"] = "sha256:" + new string('b', 64),
                    ["implementationRef"] = "fixture"
                }),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        return (plan, new JsonObject { ["plan"] = plan, ["input"] = new JsonObject() });
    }
}
