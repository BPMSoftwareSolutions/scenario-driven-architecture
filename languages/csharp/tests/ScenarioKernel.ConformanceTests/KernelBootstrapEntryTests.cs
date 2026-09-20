using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# physical entry's carrier contract and live parity with the Node
/// outcome digests.
/// </summary>
public sealed class KernelBootstrapEntryTests
{
    [Theory]
    [InlineData("human", false, false)]
    [InlineData("evidence", false, true)]
    [InlineData("human", true, true)]
    public async Task Output_policy_defers_only_unused_projections_and_keeps_testimony(string profile, bool json, bool full)
    {
        if (!ConnectionAvailable) return;
        var timeline = new CommandTimeline(TextWriter.Null, false);
        using var root = timeline.Open("test-command");
        var envelope = JsonNode.Parse("""
            {"deliveryType":"sfx-command-delivery.v1","operation":"observe",
             "request":{"object":"capability","verb":"observe","subject":"say-hello-world","input":{},"display":true}}
            """)!.AsObject();
        var delivery = await KernelEntry.ExecuteKernelCommandAsync(envelope,
            RuntimeConfiguration.ReadKernelBootConfiguration(),
            outputContext: new JsonObject { ["profile"] = profile, ["json"] = json, ["trace"] = true });
        var outcome = delivery["outcome"]!;
        Assert.Contains("hello-world-greeting", outcome["display"]!["document"]!.ToJsonString());
        Assert.Equal("Hello, World!", outcome["result"]!["outcome"]!["payload"]!["message"]!.GetValue<string>());
        Assert.NotEmpty(outcome["result"]!["cellTestimony"]!.AsArray());
        Assert.Equal(ObservedPathDigest, outcome["result"]!["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(full, outcome["overlay"] is not null);
        Assert.Equal(full, outcome["story"] is not null);
        Assert.Equal(full, outcome["evidence"]!["outputExperience"]!["materialize"]!["observationProjection"]!.GetValue<bool>());
        var phases = timeline.Snapshot().Select(row => row!["phase"]!.GetValue<string>()).ToArray();
        Assert.Equal(full, phases.Contains("observation-projection"));
        Assert.Equal(!full, phases.Contains("observation-projection:deferred"));
        Assert.Contains("session-rollback-and-close", phases);
    }

    [Theory]
    [InlineData("observe", 0)]
    [InlineData("unknown-operation", 2)]
    public async Task Human_grammar_and_delivery_hold_one_pin_and_close_it_on_denial(string verb, int expectedExit)
    {
        if (!ConnectionAvailable) return;
        using var output = new StringWriter();
        using var errors = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(
            ["capability", verb, "say-hello-world", "--input", "{}", "--json", "--trace"], output, errors);
        Assert.Equal(expectedExit, code);
        var spans = errors.ToString().Split('\n').Where(line => line.StartsWith("SFX_TIMING "))
            .Select(line => JsonNode.Parse(line[11..])!.AsObject()).Where(row => row["status"]!.ToString() != "started").ToArray();
        Assert.Single(spans, row => row["phase"]!.ToString() == "database-connect");
        Assert.Single(spans, row => row["phase"]!.ToString() == "session-setup-pin-and-reader");
        Assert.Single(spans, row => row["phase"]!.ToString() == "session-rollback-and-close");
        var session = Assert.Single(spans, row => row["phase"]!.ToString() == "database-session");
        var grammar = Assert.Single(spans, row => row["phase"]!.ToString() == "command-vocabulary");
        Assert.Equal(session["spanId"]!.ToString(), grammar["parentSpanId"]!.ToString());
        if (expectedExit == 0)
        {
            var value = JsonNode.Parse(output.ToString())!;
            Assert.Equal("Hello, World!", value["result"]!["outcome"]!["payload"]!["message"]!.GetValue<string>());
            Assert.Equal(ObservedPathDigest, value["result"]!["observedPathDigest"]!.GetValue<string>());
        }
        else Assert.DoesNotContain(spans, row => row["phase"]!.ToString() == "executeDeclaredGraph");
    }

    private const string ObservedPathDigest =
        "sha256:20864ba25e20de3698d3affd2303f6064a7f50528ae79db9c33f24847a7f70ba";
    private const string CanonicalGraphDigest =
        "sha256:8b859397e5bf18f8d24580ecfb3859fedc09f4150a69b40f7447273cbb014931";
    private const string RealizedGraphDigest =
        "sha256:f7655bd9b1897fb19e823a226f0e9538f7ec9f6c85a0374c0f0f866b999a72de";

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

    [Fact]
    public async Task HelpWritesTheCarrierSurfaceOnStandardOutput()
    {
        if (!ConnectionAvailable) return;
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(["--help"], stdout, stderr, TextReader.Null);
        Assert.Equal(0, code);
        Assert.Contains("capability invoke <identity>", stdout.ToString());
        Assert.Contains("provider reveal <identity>", stdout.ToString());
        Assert.Equal(string.Empty, stderr.ToString());
    }

    [Fact]
    public async Task UsageFailuresExitTwo()
    {
        Assert.Equal(2, await KernelEntry.RunKernelEntryAsync(["--not-an-option"], new StringWriter(), new StringWriter()));
    }

    [Fact]
    public async Task ConfigRejectionReportsOnStandardErrorWithJson()
    {
        var config = Path.GetTempFileName();
        try
        {
            await File.WriteAllTextAsync(config, """{"configurationType":"not-the-runtime.v1"}""");
            var stderr = new StringWriter();
            var code = await KernelEntry.RunKernelEntryAsync(
                ["capability", "invoke", "say-hello-world", "--config", config, "--json"],
                new StringWriter(), stderr);
            Assert.Equal(4, code);
            Assert.Contains("RUNTIME_CONFIGURATION_REJECTED", stderr.ToString());
        }
        finally
        {
            File.Delete(config);
        }
    }

    [Fact]
    public async Task ClosedEnvelopeRejectsAnUnknownDeliveryProtocol()
    {
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var stdin = new StringReader("""{"deliveryType":"not-the-protocol.v1","operation":"invoke","request":{}}""");
        var code = await KernelEntry.RunKernelEntryAsync(["--stdin-envelope"], stdout, stderr, stdin);
        Assert.Equal(2, code);
        var failure = JsonNode.Parse(stdout.ToString())!.AsObject();
        Assert.Equal("failed", failure["disposition"]!.GetValue<string>());
        Assert.Equal("DELIVERY_PROTOCOL_REJECTED", failure["errorCode"]!.GetValue<string>());
    }

    [Fact]
    public async Task ProjectionIsRefusedByItsAbsenceFromTheDeclaredVocabulary()
    {
        if (!ConnectionAvailable) return;
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(
            ["capability", "project", "say-hello-world"], new StringWriter(), stderr, TextReader.Null);
        Assert.Equal(2, code);
        Assert.Contains("COMMAND_REJECTED", stderr.ToString());
    }

    [Fact]
    public async Task ClosedEnvelopeRefusesTheProjectionLifecycle()
    {
        if (!ConnectionAvailable) return;
        var envelope = """
            {"deliveryType":"sfx-command-delivery.v1","operation":"project",
             "request":{"object":"capability","verb":"project","subject":"say-hello-world","workspace":"out"}}
            """;
        var stdout = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(
            ["--stdin-envelope"], stdout, new StringWriter(), new StringReader(envelope));
        Assert.Equal(4, code);
        var failure = JsonNode.Parse(stdout.ToString())!.AsObject();
        Assert.Equal("failed", failure["disposition"]!.GetValue<string>());
        Assert.Equal("DATABASE_OPERATION_NOT_OFFERED", failure["errorCode"]!.GetValue<string>());
        Assert.Equal("DATABASE_OPERATION_NOT_OFFERED",
            failure["error"]!["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task PhysicalEntryProcessCarriesTheInstalledIsolationProfile()
    {
        if (!ConnectionAvailable) return;
        var host = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet";
        var startInfo = new ProcessStartInfo(host)
        {
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            WorkingDirectory = RepositoryPaths.RepositoryRoot
        };
        startInfo.ArgumentList.Add("exec");
        startInfo.ArgumentList.Add(typeof(KernelEntry).Assembly.Location);
        startInfo.ArgumentList.Add("capability");
        startInfo.ArgumentList.Add("invoke");
        startInfo.ArgumentList.Add("say-hello-world");
        startInfo.ArgumentList.Add("--input");
        startInfo.ArgumentList.Add("{}");
        startInfo.ArgumentList.Add("--json");
        using var process = Process.Start(startInfo)!;
        var stdout = process.StandardOutput.ReadToEndAsync();
        var stderr = process.StandardError.ReadToEndAsync();
        using var cancellation = new CancellationTokenSource(TimeSpan.FromMinutes(4));
        await process.WaitForExitAsync(cancellation.Token);
        var output = await stdout;
        var errors = await stderr;
        Assert.True(process.ExitCode == 0, errors);
        var outcome = JsonNode.Parse(output)!.AsObject();
        Assert.Equal("Hello, World!",
            outcome["result"]!["outcome"]!["payload"]!["message"]!.GetValue<string>());
        var evidence = outcome["evidence"]!.AsObject();
        Assert.Equal(ObservedPathDigest, outcome["result"]!["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(CanonicalGraphDigest, evidence["graph"]!["canonicalGraphDigest"]!.GetValue<string>());
        Assert.Equal(RealizedGraphDigest, evidence["graph"]!["realizedGraphDigest"]!.GetValue<string>());
        var profile = evidence["process"]!.AsObject();
        Assert.True(JsonNode.DeepEquals(profile["childCalls"], new JsonArray()));
        if (OperatingSystem.IsWindows())
        {
            Assert.Equal(ProcessIsolation.LowIntegrityProfile, profile["profileSelection"]!.GetValue<string>());
            Assert.False(profile["fsWriteAllowed"]!.GetValue<bool>());
            Assert.Equal(ProcessIsolation.FsWriteMechanism, profile["fsWriteEnforcement"]!.GetValue<string>());
            Assert.False(string.IsNullOrEmpty(profile["fsWriteResidual"]!.GetValue<string>()));
        }
        else
        {
            Assert.True(profile["fsWriteAllowed"]!.GetValue<bool>());
            Assert.Equal("NOT_ENFORCED_MANAGED_HOST", profile["fsWriteEnforcement"]!.GetValue<string>());
            Assert.False(string.IsNullOrEmpty(profile["fsWriteGap"]!.GetValue<string>()));
        }
        if (profile["childProcessAllowed"]!.GetValue<bool>())
            Assert.False(string.IsNullOrEmpty(profile["childProcessGap"]!.GetValue<string>()));
        else
            Assert.Equal("windows-job-object-active-process-limit",
                profile["childProcessMechanism"]!.GetValue<string>());
    }

    [Fact]
    public async Task PhysicalEntryInvokesSayHelloWorldWithNodeParity()
    {
        if (!ConnectionAvailable) return;
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(
            ["capability", "invoke", "say-hello-world", "--input", "{}", "--json"],
            stdout, stderr, TextReader.Null);
        Assert.Equal(0, code);
        var outcome = JsonNode.Parse(stdout.ToString())!.AsObject();
        var result = outcome["result"]!.AsObject();
        Assert.Equal(ObservedPathDigest, result["observedPathDigest"]!.GetValue<string>());
        Assert.Equal("Hello, World!",
            result["outcome"]!["payload"]!["message"]!.GetValue<string>());
        var evidence = outcome["evidence"]!.AsObject();
        Assert.Equal(CanonicalGraphDigest, evidence["graph"]!["canonicalGraphDigest"]!.GetValue<string>());
        Assert.Equal(RealizedGraphDigest, evidence["graph"]!["realizedGraphDigest"]!.GetValue<string>());
        Assert.Equal("DATABASE", evidence["authoritySource"]!.GetValue<string>());
        var session = evidence["readSession"]!.AsObject();
        Assert.Equal(1, session["connections"]!.GetValue<int>());
        Assert.Equal(1, session["pins"]!.GetValue<int>());
        Assert.Equal(1, session["readerSwitches"]!.GetValue<int>());
        // The vocabulary read now belongs to this same pinned session.
        Assert.Equal(8, session["queries"]!.GetValue<int>());
    }

    [Fact]
    public async Task ClosedEnvelopeDeliversTheSameSayHelloWorldDigests()
    {
        if (!ConnectionAvailable) return;
        var envelope = """
            {"deliveryType":"sfx-command-delivery.v1","operation":"invoke",
             "request":{"object":"capability","verb":"invoke","subject":"say-hello-world","input":{}}}
            """;
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(
            ["--stdin-envelope"], stdout, stderr, new StringReader(envelope));
        Assert.Equal(0, code);
        var delivery = JsonNode.Parse(stdout.ToString())!.AsObject();
        Assert.Equal("terminated", delivery["disposition"]!.GetValue<string>());
        var outcome = delivery["outcome"]!.AsObject();
        Assert.Equal(ObservedPathDigest, outcome["result"]!["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(CanonicalGraphDigest,
            outcome["evidence"]!["graph"]!["canonicalGraphDigest"]!.GetValue<string>());
        Assert.Equal(RealizedGraphDigest,
            outcome["evidence"]!["graph"]!["realizedGraphDigest"]!.GetValue<string>());
    }
}
