using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class WindowsLauncherDeveloperTests
{
    private static readonly string LauncherRoot = Path.Combine(RepositoryPaths.RepositoryRoot,
        "languages", "csharp", "src", "ScenarioKernel", "Install", "WindowsLauncher");

    [Fact]
    public void Operator_surface_is_the_scenario_output_and_observations_never_print()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new LauncherFixture();
        fixture.WriteConfig(compactOutput: true);
        fixture.WriteChild(exitCode: 0, withDiagnostic: true);

        var run = fixture.Run(["--input", "AVGO", "--json"]);
        Assert.Equal(0, run.ExitCode);
        var output = JsonNode.Parse(run.Stdout.Trim());
        Assert.NotNull(output);
        Assert.Equal(["contractId", "disposition", "payload"], output!.AsObject().Select(field => field.Key));
        Assert.Equal("dispatch-pair-result.v1", output.AsObject()["contractId"]!.GetValue<string>());
        Assert.DoesNotContain("SFX_TIMING", run.Stderr);
        Assert.DoesNotContain("SFX_OBSERVATION", run.Stderr);
        Assert.DoesNotContain("TIMING", run.Stderr);
        Assert.DoesNotContain("observedPathDigest", run.Stdout);
        Assert.DoesNotContain("evidence", run.Stdout);
        Assert.Contains("native diagnostic", run.Stderr);
        Assert.Empty(fixture.TraceFiles());
        var bindings = JsonNode.Parse(File.ReadAllText(fixture.BindingsPath))!.AsObject();
        Assert.Equal("1", bindings["developerCompact"]!.GetValue<string>());
        Assert.Equal("", bindings["developerEvidence"]!.GetValue<string>());
    }

    [Fact]
    public void Declared_developer_compact_binding_reaches_the_child()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new LauncherFixture();
        fixture.WriteConfig(compactOutput: false);
        fixture.WriteChild(exitCode: 0, withDiagnostic: false);

        var run = fixture.Run(["--input", "AVGO", "--json"]);
        Assert.Equal(0, run.ExitCode);
        var bindings = JsonNode.Parse(File.ReadAllText(fixture.BindingsPath))!.AsObject();
        Assert.Equal("0", bindings["developerCompact"]!.GetValue<string>());
    }

    [Fact]
    public void Observation_and_timing_events_reach_the_declared_sink()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var sink = new ObservationSink();
        using var fixture = new LauncherFixture();
        fixture.WriteConfig(compactOutput: true, observabilityUrl: sink.Url);
        fixture.WriteChild(exitCode: 0, withDiagnostic: false);

        var run = fixture.Run(["--capability", "observe", "dispatch-pair-demo", "--input", "AVGO", "--json"], observe: true);
        Assert.True(run.ExitCode == 0, run.Stderr);
        var received = sink.WaitFor(events => events.Any(entry => entry["kind"]?.GetValue<string>() == "run-end"), TimeSpan.FromSeconds(10));
        var kinds = received.Select(entry => entry["kind"]?.GetValue<string>()).ToHashSet(StringComparer.Ordinal);
        Assert.Contains("run-start", kinds);
        Assert.Contains("run-end", kinds);
        var payloadTypes = received.Where(entry => entry["kind"]?.GetValue<string>() == "observation")
            .Select(entry => entry["payload"]?["observationType"]?.GetValue<string>()
                ?? entry["payload"]?["testimonyType"]?.GetValue<string>())
            .ToHashSet(StringComparer.Ordinal);
        Assert.Contains("command-timing.v1", payloadTypes);
        Assert.Contains("cell-execution-testimony.v1", payloadTypes);
        Assert.DoesNotContain("SFX_OBSERVATION", run.Stderr);
        Assert.DoesNotContain("SFX_TIMING", run.Stderr);
    }

    [Fact]
    public void Failure_and_model_observations_reach_the_sink_without_changing_the_cli_streams()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var sink = new ObservationSink();
        using var fixture = new LauncherFixture();
        fixture.WriteConfig(compactOutput: true, observabilityUrl: sink.Url);
        fixture.WriteChild(exitCode: 0, withDiagnostic: true, extraObservations:
        [
            """{"observationType":"execution-failure-testimony.v1","failureCode":"CELL_EXECUTION_FAILED","failureMessage":"PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING"}""",
            """{"observationType":"model-response-shape.v1","modelResponse":{"contractId":"model-response.v1","payload":{"content":"a proposal"}}}"""
        ]);

        var run = fixture.Run(["--capability", "observe", "dispatch-pair-demo", "--input", "AVGO", "--json"], observe: true);

        Assert.Equal(0, run.ExitCode);
        // The operator surface remains exactly the declared scenario output.
        var output = JsonNode.Parse(run.Stdout.Trim());
        Assert.NotNull(output);
        Assert.Equal(["contractId", "disposition", "payload"], output!.AsObject().Select(field => field.Key));
        Assert.Equal("dispatch-pair-result.v1", output.AsObject()["contractId"]!.GetValue<string>());
        // Only the native diagnostic reaches the error surface; failure and
        // model testimony travel the observation channel alone.
        Assert.Contains("native diagnostic", run.Stderr);
        Assert.DoesNotContain("CELL_EXECUTION_FAILED", run.Stdout + run.Stderr);
        Assert.DoesNotContain("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING", run.Stdout + run.Stderr);
        Assert.DoesNotContain("model-response-shape.v1", run.Stdout + run.Stderr);
        Assert.DoesNotContain("SFX_OBSERVATION", run.Stdout + run.Stderr);
        var received = sink.WaitFor(
            events => events.Any(entry => entry["payload"]?["observationType"]?.GetValue<string>() == "execution-failure-testimony.v1")
                && events.Any(entry => entry["payload"]?["observationType"]?.GetValue<string>() == "model-response-shape.v1"),
            TimeSpan.FromSeconds(10));
        var observationTypes = received.Where(entry => entry["kind"]?.GetValue<string>() == "observation")
            .Select(entry => entry["payload"]?["observationType"]?.GetValue<string>())
            .ToHashSet(StringComparer.Ordinal);
        Assert.Contains("execution-failure-testimony.v1", observationTypes);
        Assert.Contains("model-response-shape.v1", observationTypes);
    }

    [Fact]
    public void Trace_file_is_written_only_for_an_explicit_trace_flag()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new LauncherFixture();
        fixture.WriteConfig(compactOutput: true);
        fixture.WriteChild(exitCode: 0, withDiagnostic: false);

        var quiet = fixture.Run(["--input", "AVGO", "--json"]);
        Assert.Equal(0, quiet.ExitCode);
        Assert.Empty(fixture.TraceFiles());

        var observed = fixture.Run(["--capability", "observe", "dispatch-pair-demo", "--input", "AVGO", "--json"], observe: true);
        Assert.Equal(0, observed.ExitCode);
        Assert.Empty(fixture.TraceFiles());

        var traced = fixture.Run(["--input", "AVGO", "--json", "--trace"]);
        Assert.Equal(0, traced.ExitCode);
        Assert.Single(fixture.TraceFiles());
        Assert.DoesNotContain("SFX_TIMING", traced.Stderr);
        Assert.True(fixture.TraceRecords().Count > 0);
    }

    [Fact]
    public void Timing_capture_is_bound_for_a_trace_or_an_enabled_sink()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new LauncherFixture();
        fixture.WriteConfig(compactOutput: true);
        fixture.WriteChild(exitCode: 0, withDiagnostic: false);

        var quiet = fixture.Run(["--input", "AVGO", "--json"]);
        Assert.Equal(0, quiet.ExitCode);
        Assert.Equal("", Binding(fixture, "timingCapture"));

        var observedWithoutSink = fixture.Run(["--input", "AVGO", "--json"], observe: true);
        Assert.Equal(0, observedWithoutSink.ExitCode);
        Assert.Equal("", Binding(fixture, "timingCapture"));

        var measured = fixture.Run(["--input", "AVGO", "--json", "--trace"]);
        Assert.Equal(0, measured.ExitCode);
        Assert.Equal("1", Binding(fixture, "timingCapture"));

        using var sink = new ObservationSink();
        fixture.WriteConfig(compactOutput: true, observabilityUrl: sink.Url);
        var observedWithSink = fixture.Run(["--capability", "observe", "dispatch-pair-demo", "--input", "AVGO", "--json"], observe: true);
        Assert.Equal(0, observedWithSink.ExitCode);
        Assert.Equal("1", Binding(fixture, "timingCapture"));
    }

    private static string? Binding(LauncherFixture fixture, string name) =>
        JsonNode.Parse(File.ReadAllText(fixture.BindingsPath))!.AsObject()[name]!.GetValue<string>();

    private sealed class LauncherFixture : IDisposable
    {
        public string Directory { get; }
        public string BindingsPath => Path.Combine(Directory, "bindings.json");
        private string Traces => Path.Combine(Directory, "traces");

        public LauncherFixture()
        {
            Directory = Path.Combine(Path.GetTempPath(), "sfx-launcher-" + Guid.NewGuid().ToString("N"));
            System.IO.Directory.CreateDirectory(Directory);
            File.Copy(Path.Combine(LauncherRoot, "sfx.ps1"), Path.Combine(Directory, "sfx.ps1"));
            File.Copy(Path.Combine(LauncherRoot, "sfx.cmd"), Path.Combine(Directory, "sfx.cmd"));
        }

        public void WriteConfig(bool compactOutput, string? observabilityUrl = null)
        {
            var config = new JsonObject
            {
                ["developer"] = new JsonObject { ["compactOutput"] = compactOutput },
                ["deliveries"] = new JsonObject
                {
                    ["database-memory"] = new JsonObject
                    {
                        ["command"] = Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                        ["cwd"] = ".",
                        ["args"] = new JsonArray("/d", "/c", "child.cmd", "--stdin-envelope")
                    }
                }
            };
            if (observabilityUrl is not null)
                config["observability"] = new JsonObject { ["url"] = observabilityUrl, ["enabled"] = true };
            File.WriteAllText(Path.Combine(Directory, "sfx.config.json"), config.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        }

        public void WriteChild(int exitCode, bool withDiagnostic, string[]? extraObservations = null)
        {
            var script = new StringBuilder();
            script.AppendLine("@echo off");
            script.AppendLine("> \"%~dp0bindings.json\" echo {\"developerCompact\":\"%SFX_DEVELOPER_COMPACT%\",\"developerEvidence\":\"%SFX_DEVELOPER_EVIDENCE%\",\"timingCapture\":\"%SFX_TIMING_CAPTURE%\"}");
            script.AppendLine("echo {\"contractId\":\"dispatch-pair-result.v1\",\"disposition\":\"DISPATCH_PAIR_RESOLVED\",\"payload\":{\"price\":321.5,\"currency\":\"USD\",\"company\":{\"fixture\":\"delay\",\"ms\":400}}}");
            script.AppendLine(">&2 echo SFX_OBSERVATION {\"testimonyType\":\"cell-execution-testimony.v1\",\"cellId\":\"cell:scenario:dispatch-pair-demo\"}");
            script.AppendLine(">&2 echo SFX_TIMING {\"observationType\":\"command-timing.v1\",\"clockDomain\":\"kernel\",\"phase\":\"read\",\"status\":\"completed\"}");
            foreach (var observation in extraObservations ?? [])
                script.AppendLine(">&2 echo SFX_OBSERVATION " + observation);
            if (withDiagnostic) script.AppendLine(">&2 echo native diagnostic");
            script.AppendLine($"exit /b {exitCode}");
            File.WriteAllText(Path.Combine(Directory, "child.cmd"), script.ToString(), Encoding.ASCII);
        }

        public (int ExitCode, string Stdout, string Stderr) Run(string[] arguments, bool observe = false)
        {
            var start = new ProcessStartInfo("powershell")
            {
                WorkingDirectory = Directory,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false
            };
            foreach (var argument in new[] { "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", Path.Combine(Directory, "sfx.ps1") })
                start.ArgumentList.Add(argument);
            foreach (var argument in arguments) start.ArgumentList.Add(argument);
            start.Environment.Remove("SFX_TIMING_CAPTURE");
            start.Environment.Remove("SIDEFX_OBSERVE");
            // The delivery runs child.cmd by name from its declared cwd, which
            // needs cmd's default current-directory search.
            start.Environment.Remove("NoDefaultCurrentDirectoryInExePath");
            start.Environment["SFX_TIMING_DIRECTORY"] = Traces;
            if (observe) start.Environment["SIDEFX_OBSERVE"] = "1";
            using var process = Process.Start(start) ?? throw new InvalidOperationException("the launcher carrier did not start");
            var output = new MemoryStream();
            var error = new MemoryStream();
            var outputCopy = process.StandardOutput.BaseStream.CopyToAsync(output);
            var errorCopy = process.StandardError.BaseStream.CopyToAsync(error);
            Assert.True(process.WaitForExit(120000), "the launcher carrier timed out");
            outputCopy.GetAwaiter().GetResult();
            errorCopy.GetAwaiter().GetResult();
            return (process.ExitCode, Decode(output.ToArray()), Decode(error.ToArray()));
        }

        public string[] TraceFiles() => System.IO.Directory.Exists(Traces)
            ? System.IO.Directory.GetFiles(Traces, "*.ndjson") : [];

        public List<JsonNode?> TraceRecords() => TraceFiles()
            .SelectMany(path => File.ReadAllLines(path))
            .Where(line => line.Length > 0)
            .Select(line => JsonNode.Parse(line))
            .ToList();

        public void Dispose()
        {
            try { System.IO.Directory.Delete(Directory, recursive: true); } catch { }
        }
    }

    private static string Decode(byte[] bytes)
    {
        if (bytes.Length >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe)
            return Encoding.Unicode.GetString(bytes, 2, bytes.Length - 2);
        return Encoding.UTF8.GetString(bytes);
    }

    private sealed class ObservationSink : IDisposable
    {
        private readonly TcpListener listener;
        private readonly CancellationTokenSource cancellation = new();
        private readonly List<JsonNode> events = [];
        private readonly object gate = new();

        public string Url { get; }

        public ObservationSink()
        {
            listener = new TcpListener(IPAddress.Loopback, 0);
            listener.Start();
            var port = ((IPEndPoint)listener.LocalEndpoint).Port;
            Url = $"http://127.0.0.1:{port}/events";
            _ = Task.Run(AcceptAsync);
        }

        private async Task AcceptAsync()
        {
            while (!cancellation.IsCancellationRequested)
            {
                TcpClient client;
                try { client = await listener.AcceptTcpClientAsync(cancellation.Token); }
                catch { return; }
                _ = Task.Run(() => ReadRequestAsync(client));
            }
        }

        private async Task ReadRequestAsync(TcpClient client)
        {
            try
            {
                using (client)
                using (var stream = client.GetStream())
                {
                    var buffer = new byte[64 * 1024];
                    var text = new StringBuilder();
                    var read = await stream.ReadAsync(buffer, cancellation.Token);
                    text.Append(Encoding.UTF8.GetString(buffer, 0, read));
                    while (!text.ToString().Contains("\r\n\r\n", StringComparison.Ordinal))
                    {
                        read = await stream.ReadAsync(buffer, cancellation.Token);
                        if (read == 0) return;
                        text.Append(Encoding.UTF8.GetString(buffer, 0, read));
                    }
                    var request = text.ToString();
                    var contentLength = 0;
                    foreach (var line in request.Split("\r\n"))
                    {
                        if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            contentLength = int.Parse(line["Content-Length:".Length..].Trim());
                    }
                    var headerEnd = request.IndexOf("\r\n\r\n", StringComparison.Ordinal) + 4;
                    var body = request[headerEnd..];
                    while (Encoding.UTF8.GetByteCount(body) < contentLength)
                    {
                        read = await stream.ReadAsync(buffer, cancellation.Token);
                        if (read == 0) break;
                        body += Encoding.UTF8.GetString(buffer, 0, read);
                    }
                    if (body.Length > 0)
                    {
                        var parsed = JsonNode.Parse(body);
                        lock (gate)
                        {
                            if (parsed is JsonArray array) foreach (var item in array) events.Add(item!.DeepClone());
                            else if (parsed is not null) events.Add(parsed);
                        }
                    }
                    var response = "HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"u8.ToArray();
                    await stream.WriteAsync(response, cancellation.Token);
                }
            }
            catch { /* best effort sink */ }
        }

        public List<JsonNode> WaitFor(Func<List<JsonNode>, bool> predicate, TimeSpan timeout)
        {
            var deadline = DateTime.UtcNow + timeout;
            while (DateTime.UtcNow < deadline)
            {
                lock (gate)
                {
                    if (predicate(events)) return [.. events];
                }
                Thread.Sleep(50);
            }
            lock (gate) return [.. events];
        }

        public void Dispose()
        {
            cancellation.Cancel();
            try { listener.Stop(); } catch { }
        }
    }
}
