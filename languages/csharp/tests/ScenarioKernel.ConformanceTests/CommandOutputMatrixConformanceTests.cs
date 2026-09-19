using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The estate's mapped command surface in human mode: every command form the
/// mapping declares either renders its declared reading (a
/// sfx-display-document.v1 document, a declared selection, or the declared
/// frames) or fails with its own declared code. A raw envelope dump, a raw
/// payload dump standing in for a declared document, or a silently substituted
/// route is a failure. One route per operation: an observation's named format is
/// the declared presentation of that name served over the invocation's own
/// testimony.
/// </summary>
public sealed class CommandOutputMatrixConformanceTests
{
    private sealed record Case(string Id, string[] Argv, string? RefusalCode, string? StartsWith = null, string? Contains = null);

    private static readonly Case[] Mapped =
    [
        new("capability-list", ["capability", "list"], null, "Capabilities ("),
        new("capability-list-namespace", ["capability", "list", "--namespace", "sidefx:capabilities"], null, "Capabilities ("),
        new("capability-find", ["capability", "find", "hello"], null),
        new("capability-catalogue", ["capability", "catalogue"], null, "Capabilities ("),
        new("capability-reveal", ["capability", "reveal", "say-hello-world"], null, "Capability  say-hello-world"),
        new("capability-reveal-markdown", ["capability", "reveal", "say-hello-world", "--format", "markdown"], null,
            "Capability  say-hello-world", "## "),
        new("capability-reveal-circuit", ["capability", "reveal", "say-hello-world", "--as", "circuit"],
            "CIRCUIT_PUBLICATION_UNAVAILABLE"),
        new("capability-reveal-circuit-markdown",
            ["capability", "reveal", "say-hello-world", "--as", "circuit", "--format", "markdown"],
            "CAPABILITY_FORMAT_NOT_OFFERED"),
        new("capability-reveal-view", ["capability", "reveal", "say-hello-world", "--as", "nonsense"],
            "CAPABILITY_VIEW_NOT_OFFERED"),
        new("capability-reveal-format", ["capability", "reveal", "say-hello-world", "--format", "pdf"],
            "CAPABILITY_FORMAT_NOT_OFFERED"),
        new("capability-invoke", ["capability", "invoke", "say-hello-world", "--input", "{}"], null,
            "Scenario say-hello-world"),
        new("capability-invoke-display", ["capability", "invoke", "say-hello-world", "--input", "{}", "--display"],
            null, "Scenario say-hello-world"),
        new("capability-invoke-bad-json", ["capability", "invoke", "say-hello-world", "--input", "not-json"],
            "CAPABILITY_INPUT_JSON_REJECTED"),
        new("capability-invoke-trace", ["capability", "invoke", "say-hello-world", "--input", "{}", "--trace"],
            "OPTION_NOT_APPLICABLE"),
        new("capability-observe", ["capability", "observe", "say-hello-world", "--input", "{}"], null,
            "Scenario say-hello-world"),
        new("capability-observe-trace", ["capability", "observe", "say-hello-world", "--input", "{}", "--trace"],
            null, "Scenario say-hello-world"),
        new("capability-observe-text", ["capability", "observe", "say-hello-world", "--input", "{}", "--format", "text"],
            null, "Scenario say-hello-world"),
        new("capability-observe-markdown",
            ["capability", "observe", "say-hello-world", "--input", "{}", "--format", "markdown"], null, "## "),
        new("capability-observe-circuit",
            ["capability", "observe", "say-hello-world", "--input", "{}", "--format", "circuit"], null, "Circuit "),
        new("capability-observe-format",
            ["capability", "observe", "say-hello-world", "--input", "{}", "--format", "nonsense"],
            "CAPABILITY_FORMAT_NOT_OFFERED"),
        new("capability-observe-display", ["capability", "observe", "say-hello-world", "--input", "{}", "--display"],
            null, "Scenario say-hello-world"),
        new("capability-observe-altitude",
            ["capability", "observe", "say-hello-world", "--input", "{}", "--observation-altitude", "mechanic"],
            null, "Scenario say-hello-world"),
        new("capability-observe-altitude-nonsense",
            ["capability", "observe", "say-hello-world", "--input", "{}", "--observation-altitude", "nonsense"],
            "OPTION_NOT_APPLICABLE"),
        new("capability-circuit", ["capability", "circuit", "say-hello-world", "--input", "{}"], null, "Circuit "),
        new("capability-circuit-format", ["capability", "circuit", "say-hello-world", "--format", "markdown"],
            "OPTION_NOT_APPLICABLE"),
        new("media-artifact", ["media", "artifact", new string('a', 64)], "CIRCUIT_PUBLICATION_UNAVAILABLE"),
        new("media-artifact-identity", ["media", "artifact", "not-a-digest"], "USAGE_ERROR"),
        new("capability-project",
            ["capability", "project", "say-hello-world", "--workspace", Path.Combine(Path.GetTempPath(), "sfx-output-matrix-projection")],
            "PROJECTION_LIFECYCLE_NOT_OFFERED_BY_CARRIER"),
        new("capability-list-format", ["capability", "list", "--format", "markdown"], "OPTION_NOT_APPLICABLE"),
    ];

    private static bool ConnectionAvailable
    {
        get
        {
            try
            {
                var boot = RuntimeConfiguration.ReadKernelBootConfiguration();
                BootCredential.Release(boot.ConnectionCredentialReference, boot.CredentialVault);
                return true;
            }
            catch
            {
                return false;
            }
        }
    }

    private static async Task<(int Code, string Stdout, string Stderr)> RunTextAsync(params string[] argv)
    {
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(argv, stdout, stderr, TextReader.Null);
        return (code, stdout.ToString(), stderr.ToString());
    }

    public static TheoryData<string> MappedIds()
    {
        var data = new TheoryData<string>();
        foreach (var mapped in Mapped) data.Add(mapped.Id);
        return data;
    }

    [Theory]
    [MemberData(nameof(MappedIds))]
    public async Task MappedCommandHumanModeRendersItsDeclaredReadingOrFailsSpecifically(string id)
    {
        if (!ConnectionAvailable) return;
        var mapped = Mapped.Single(item => item.Id == id);
        var (code, stdout, stderr) = await RunTextAsync(mapped.Argv);
        var trimmed = stdout.Trim();
        if (mapped.RefusalCode is null)
        {
            Assert.True(code == 0, $"{id}: {stderr}");
            // Human mode is the declared reading. The canonical envelope and the
            // raw testimony are --json's; a human command never dumps them.
            Assert.False(trimmed.StartsWith('{'), $"{id}: human output is a raw JSON dump");
            Assert.DoesNotContain("\"observedPathDigest\"", stdout);
            Assert.DoesNotContain("\"authoritySource\"", stdout);
            Assert.DoesNotContain("\"cellTestimony\"", stdout);
            Assert.DoesNotContain("\"edgeTestimony\"", stdout);
            Assert.False(string.IsNullOrWhiteSpace(trimmed), $"{id}: human output is empty");
            if (mapped.StartsWith is not null)
                Assert.StartsWith(mapped.StartsWith, stdout);
            if (mapped.Contains is not null)
                Assert.Contains(mapped.Contains, stdout);
        }
        else
        {
            Assert.NotEqual(0, code);
            Assert.Contains(mapped.RefusalCode, stderr);
            Assert.DoesNotContain("\"observedPathDigest\"", stdout);
        }
    }

    [Fact]
    public async Task ObserveCircuitFormatRoutesToTheDeclaredFramesNotThePayload()
    {
        if (!ConnectionAvailable) return;
        // The named format is the declared circuit presentation: the same
        // declared frames capability circuit serves, over this observation's own
        // executed testimony. The domain payload is never the reading.
        var (code, stdout, stderr) = await RunTextAsync("capability", "observe", "say-hello-world",
            "--input", "{}", "--format", "circuit");
        Assert.True(code == 0, stderr);
        Assert.StartsWith("Circuit say-hello-world", stdout);
        Assert.Contains("ATTESTATION", stdout);
        Assert.DoesNotContain("\"message\"", stdout);
    }

    [Fact]
    public async Task ObserveCircuitFormatJsonCarriesTheDeclaredReadingBesideTheObservation()
    {
        if (!ConnectionAvailable) return;
        var (code, stdout, stderr) = await RunTextAsync("capability", "observe", "say-hello-world",
            "--input", "{}", "--format", "circuit", "--json");
        Assert.True(code == 0, stderr);
        var outcome = JsonNode.Parse(stdout)!.AsObject();
        Assert.Equal("sfx-display-document.v1", outcome["display"]!["document"]!["documentType"]!.GetValue<string>());
        Assert.StartsWith("Circuit ", outcome["display"]!["document"]!["blocks"]![0]!["text"]!.GetValue<string>());
        Assert.Equal("circuit-view.v1", outcome["circuitView"]!["contractId"]!.GetValue<string>());
        Assert.True(outcome["circuitView"]!["attestation"]!["structured"]!.GetValue<bool>());
        Assert.Equal("Hello, World!", outcome["result"]!["outcome"]!["payload"]!["message"]!.GetValue<string>());
    }
}
