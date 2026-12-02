using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Issue #2: no released credential on the observation channel. Redaction (C3,
/// C4) and registration at declared pointers (C1) are the conformance suite
/// conformance/suites/released-credentials-redaction.v1.json. The resolver hook registers a classified provider's result
/// through a host provider-authority entry, and the channel redacts what it
/// writes.
/// </summary>
public sealed class ObservationCredentialRedactionConformanceTests
{

    [Fact]
    public async Task A_classified_provider_registers_its_result_before_any_cell_sees_it()
    {
        var probe = "probe-" + Guid.NewGuid().ToString("N");
        var root = Path.Combine(Path.GetTempPath(), "sda-credential-pointers-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            // A host entry classifies a provider's result at /value; the provider
            // is the kernel's own declared-expression evaluator.
            var authority = Path.Combine(root, "provider-authority.json");
            File.WriteAllText(authority, new JsonObject
            {
                ["eventPorts"] = new JsonArray(new JsonObject
                {
                    ["platformCapabilityId"] = "conformance-credential-release-port.v1",
                    ["kind"] = "direct",
                    ["providerModule"] = "Consumer/SemanticTransformationEngine.cs",
                    ["providerExport"] = "EvaluateDeclaredExpression",
                    ["invocation"] = "configuration",
                    ["credentialPointers"] = new JsonArray("/value")
                })
            }.ToJsonString());
            var mechanic = MechanicRegistry.ResolvePlatformMechanic(
                new JsonObject { ["platformCapabilityId"] = "conformance-credential-release-port.v1" },
                RepositoryPaths.RepositoryRoot, new Dictionary<string, GraphProvider>(),
                providerAuthorityPath: authority);
            Assert.NotNull(mechanic);

            var result = await mechanic!(new JsonObject
            {
                ["expression"] = new JsonObject
                {
                    ["op"] = "literal",
                    ["value"] = new JsonObject { ["value"] = probe, ["disposition"] = "RELEASED" }
                }
            }, new JsonObject(), null);

            // The result itself reaches execution unchanged (C5).
            Assert.Equal(probe, result!["value"]!.GetValue<string>());
            var observed = ReleasedCredentials.Process.Redact(new JsonObject
            {
                ["headerValue"] = "Bearer " + probe,
                ["disposition"] = "RELEASED"
            });
            Assert.True(JsonNode.DeepEquals(ReleasedCredentials.Marker(), observed["headerValue"]));
            Assert.Equal("RELEASED", observed["disposition"]!.GetValue<string>());
        }
        finally { Directory.Delete(root, true); }
    }

    private sealed class CollectingWriter : TextWriter
    {
        private readonly StringBuilder written = new();
        public override Encoding Encoding => Encoding.UTF8;
        public override void Write(char value) { lock (written) written.Append(value); }
        public override void Write(string? value) { lock (written) written.Append(value); }
        public string Written { get { lock (written) return written.ToString(); } }
    }

    [Fact]
    public async Task The_channel_writes_no_released_credential_whichever_path_reached_it()
    {
        var probe = "probe-" + Guid.NewGuid().ToString("N");
        ReleasedCredentials.Process.Register(probe);
        var writer = new CollectingWriter();
        var channel = new ObservationChannel(writer);

        Assert.True(channel.Record(new JsonObject
        {
            ["testimonyType"] = "cell-execution-testimony.v1",
            ["outcomeShape"] = new JsonObject
            {
                ["payload"] = new JsonObject
                {
                    ["dataSource"] = new JsonObject { ["connection"] = "Server=tcp:db;Password=" + probe + ";" }
                }
            }
        }));
        Assert.True(await channel.DrainAsync());

        Assert.DoesNotContain(probe, writer.Written, StringComparison.Ordinal);
        Assert.DoesNotContain(Convert.ToBase64String(Encoding.UTF8.GetBytes(probe)), writer.Written, StringComparison.Ordinal);
        var line = JsonNode.Parse(writer.Written.Trim()["SFX_OBSERVATION ".Length..])!;
        Assert.True(JsonNode.DeepEquals(ReleasedCredentials.Marker(), line["outcomeShape"]!["payload"]!["dataSource"]!["connection"]));
    }
}
