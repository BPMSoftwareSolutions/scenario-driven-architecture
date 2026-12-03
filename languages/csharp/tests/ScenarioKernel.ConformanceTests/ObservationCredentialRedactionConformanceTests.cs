using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Issue #2: no released credential on the observation channel. Redaction (C3,
/// C4) and registration at declared pointers (C1) are the conformance suite
/// conformance/suites/released-credentials-redaction.v1.json and registration by a
/// classified provider (C1, C5) are released-credentials-classified-provider.v1.json.
/// What stays here is the channel, which redacts what it writes: a leak is silent and severe.
/// </summary>
public sealed class ObservationCredentialRedactionConformanceTests
{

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
