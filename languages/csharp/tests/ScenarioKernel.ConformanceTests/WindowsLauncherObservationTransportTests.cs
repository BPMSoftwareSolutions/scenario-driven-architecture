using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The asynchronous observation transport conformance (request
/// docs/request-asynchronous-launcher-observation-delivery.md): the launcher's
/// pipe-consumption loop only classifies and enqueues; an independent bounded
/// sender owns HTTP. These tests drive the real canonical launcher with a
/// deterministic child whose stderr exceeds pipe capacity and a controlled
/// collector in healthy, delayed, refused and accepts-but-never-responds modes.
/// The bounds are wall-clock: the collection runs alone, after the parallel
/// collections, so the suite's own load cannot stretch a measured bound.
/// </summary>
[CollectionDefinition(CollectionName, DisableParallelization = true)]
public sealed class WindowsLauncherWallClockCollection
{
    public const string CollectionName = "windows-launcher-wall-clock";
}

[Collection(WindowsLauncherWallClockCollection.CollectionName)]
public sealed class WindowsLauncherObservationTransportTests
{
    private static readonly string LauncherRoot = Path.Combine(RepositoryPaths.RepositoryRoot,
        "languages", "csharp", "src", "ScenarioKernel", "Install", "WindowsLauncher");

    private const string DeclaredOutput = "{\"contractId\":\"transport-fixture-result.v1\",\"payload\":{\"observations\":%OBSERVATIONS%}}";

    [Fact]
    public void Healthy_collector_receives_complete_ordered_run_boundaries()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.Healthy);
        using var fixture = new TransportFixture(collector.Url);
        fixture.WriteChild(observations: 250);

        var run = fixture.Run();

        Assert.Equal(0, run.ExitCode);
        Assert.Equal(DeclaredOutput.Replace("%OBSERVATIONS%", "250"), run.Stdout.Trim());
        Assert.DoesNotContain("SFX_OBSERVATION_DELIVERY_INCOMPLETE", run.Stderr);
        Assert.True(fixture.SentinelExists, "the child must have reached its own end");
        var events = collector.WaitFor(entries => entries.Any(entry => Kind(entry) == "run-end"), TimeSpan.FromSeconds(15));
        var kinds = events.Select(Kind).ToList();
        Assert.Contains("run-start", kinds);
        Assert.Equal("run-end", kinds[^1]);
        var runStart = events.First(entry => Kind(entry) == "run-start");
        Assert.True(runStart["processId"]!.GetValue<int>() > 0);
        Assert.True(runStart["nativeProcessId"]!.GetValue<int>() > 0);
        Assert.Equal(0, events.First(entry => Kind(entry) == "run-end")["exitCode"]!.GetValue<int>());
        var observations = events.Where(entry => Kind(entry) == "observation").ToList();
        var sequence = observations.Select(entry => TransportSeq(entry))
            .Where(value => value is not null).Select(value => value!.Value).ToList();
        Assert.Equal(Enumerable.Range(1, 250), sequence);
        Assert.True(kinds.IndexOf("run-start") < kinds.IndexOf("run-end"));
    }

    [Fact]
    public void Stalled_collector_does_not_block_child_execution_or_pipe_drain()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.NeverResponds);
        using var fixture = new TransportFixture(collector.Url, limits: new JsonObject
        {
            ["requestTimeoutMs"] = 10000,
            ["drainDeadlineMs"] = 1000,
            ["queueEvents"] = 4096,
            ["queueBytes"] = 8 * 1024 * 1024
        });
        fixture.WriteChild(observations: 300);

        var stopwatch = Stopwatch.StartNew();
        var run = fixture.Run();
        stopwatch.Stop();

        Assert.Equal(0, run.ExitCode);
        Assert.True(fixture.SentinelExists, "pipe backpressure must not stall the child");
        Assert.Equal(DeclaredOutput.Replace("%OBSERVATIONS%", "300"), run.Stdout.Trim());
        Assert.Contains("SFX_OBSERVATION_DELIVERY_INCOMPLETE", run.Stderr);
        Assert.True(stopwatch.ElapsedMilliseconds < 15000,
            $"a stalled collector must not hold the launcher for one request timeout per batch (waited {stopwatch.ElapsedMilliseconds}ms)");
        Assert.True(collector.RequestCount > 0, "the stalled request must have been attempted");
    }

    [Fact]
    public void Refused_collector_preserves_execution_and_reports_incomplete()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new TransportFixture($"http://127.0.0.1:{FreePort()}/events", limits: new JsonObject
        {
            ["requestTimeoutMs"] = 500,
            ["drainDeadlineMs"] = 2000
        });
        fixture.WriteChild(observations: 30);

        var run = fixture.Run();

        Assert.Equal(0, run.ExitCode);
        Assert.Equal(DeclaredOutput.Replace("%OBSERVATIONS%", "30"), run.Stdout.Trim());
        Assert.True(fixture.SentinelExists, "a refused collector must not stall the child");
        Assert.Contains("SFX_OBSERVATION_DELIVERY_INCOMPLETE", run.Stderr);
        Assert.Contains("\"failed\":", run.Stderr);
    }

    [Fact]
    public void Queue_saturation_reports_drops_and_preserves_execution()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.Delayed, delayMs: 20);
        using var fixture = new TransportFixture(collector.Url, limits: new JsonObject
        {
            ["batchSize"] = 1,
            ["queueEvents"] = 2,
            ["queueBytes"] = 512,
            ["requestTimeoutMs"] = 500,
            ["drainDeadlineMs"] = 5000
        });
        fixture.WriteChild(observations: 200);

        var run = fixture.Run();

        Assert.Equal(0, run.ExitCode);
        Assert.Equal(DeclaredOutput.Replace("%OBSERVATIONS%", "200"), run.Stdout.Trim());
        Assert.True(fixture.SentinelExists, "queue saturation must never wait on the collection loop");
        Assert.Contains("SFX_OBSERVATION_DELIVERY_INCOMPLETE", run.Stderr);
        Assert.Contains("\"dropped\":", run.Stderr);
        Assert.True(CollectReceipt(run.Stderr, "dropped") > 0, "the bounded queue must report the dropped count");
    }

    [Fact]
    public void Shutdown_is_bounded_by_the_declared_drain_deadline()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.NeverResponds);
        using var fixture = new TransportFixture(collector.Url, limits: new JsonObject
        {
            ["requestTimeoutMs"] = 30000,
            ["drainDeadlineMs"] = 1000
        });
        fixture.WriteChild(observations: 50);

        var stopwatch = Stopwatch.StartNew();
        var run = fixture.Run();
        stopwatch.Stop();

        Assert.Equal(0, run.ExitCode);
        Assert.True(fixture.SentinelExists);
        Assert.True(stopwatch.ElapsedMilliseconds < 15000,
            $"shutdown must terminate sender work at the declared deadline, not one request timeout per batch (waited {stopwatch.ElapsedMilliseconds}ms)");
        Assert.Contains("SFX_OBSERVATION_DELIVERY_INCOMPLETE", run.Stderr);
        Assert.Contains("\"drainTimedOut\":true", run.Stderr);
    }

    [Fact]
    public void Delayed_collector_delivers_every_record_without_collection_delay()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.Delayed, delayMs: 150);
        using var fixture = new TransportFixture(collector.Url, limits: new JsonObject
        {
            ["requestTimeoutMs"] = 2000,
            ["drainDeadlineMs"] = 6000
        });
        fixture.WriteChild(observations: 50);

        var run = fixture.Run();

        Assert.Equal(0, run.ExitCode);
        Assert.True(fixture.SentinelExists);
        Assert.DoesNotContain("SFX_OBSERVATION_DELIVERY_INCOMPLETE", run.Stderr);
        var events = collector.WaitFor(entries => entries.Any(entry => Kind(entry) == "run-end"), TimeSpan.FromSeconds(15));
        var sequence = events.Where(entry => Kind(entry) == "observation")
            .Select(entry => TransportSeq(entry)).Where(value => value is not null)
            .Select(value => value!.Value).ToList();
        Assert.Equal(Enumerable.Range(1, 50), sequence);
    }

    [Fact]
    public void Trace_file_separates_execution_from_transport_phases()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.Healthy);
        using var fixture = new TransportFixture(collector.Url);
        fixture.WriteChild(observations: 20);

        var run = fixture.Run(["--trace"]);

        Assert.Equal(0, run.ExitCode);
        var transport = fixture.TraceRecords()
            .FirstOrDefault(record => record["observationType"]?.GetValue<string>() == "observation-transport.v1");
        Assert.NotNull(transport);
        Assert.Equal("launcher-observation", transport!["clockDomain"]!.GetValue<string>());
        Assert.True(transport["delivered"]!.GetValue<long>() > 0);
        Assert.True(transport["deliveryMs"]!.GetValue<double>() > 0);
        Assert.True(transport["queueDelayMs"]!.GetValue<double>() >= 0);
        Assert.True(transport["drainMs"]!.GetValue<double>() >= 0);
        Assert.Equal(0, transport["dropped"]!.GetValue<long>());
        Assert.Equal(0, transport["failed"]!.GetValue<long>());
    }

    [Fact]
    public void Disabled_collector_is_never_contacted_and_keeps_the_surface_silent()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var collector = new Collector(Collector.Mode.Healthy);
        using var fixture = new TransportFixture(collector.Url, enabled: false);
        fixture.WriteChild(observations: 10);

        var run = fixture.Run();

        Assert.Equal(0, run.ExitCode);
        Assert.Equal(DeclaredOutput.Replace("%OBSERVATIONS%", "10"), run.Stdout.Trim());
        Assert.Equal("", run.Stderr);
        Assert.Equal(0, collector.RequestCount);
    }

    private static string? Kind(JsonNode entry) => entry["kind"]?.GetValue<string>();

    private static int? TransportSeq(JsonNode entry) =>
        entry["payload"]?["transportSeq"] is JsonValue value && value.TryGetValue<int>(out var sequence)
            ? sequence : null;

    private static long CollectReceipt(string stderr, string member)
    {
        var line = stderr.Split('\n').FirstOrDefault(candidate =>
            candidate.StartsWith("SFX_OBSERVATION_DELIVERY_INCOMPLETE: ", StringComparison.Ordinal));
        if (line is null) return -1;
        var receipt = JsonNode.Parse(line["SFX_OBSERVATION_DELIVERY_INCOMPLETE: ".Length..].Trim())!.AsObject();
        return receipt[member]?.GetValue<long>() ?? -1;
    }

    private static int FreePort()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        return port;
    }

    private sealed class TransportFixture : IDisposable
    {
        private readonly string observabilityUrl;
        private readonly bool enabled;
        private readonly JsonObject? limits;
        private readonly string traces;

        public string Directory { get; }
        public bool SentinelExists => File.Exists(Path.Combine(Directory, "child-done.txt"));

        public TransportFixture(string observabilityUrl, bool enabled = true, JsonObject? limits = null)
        {
            this.observabilityUrl = observabilityUrl;
            this.enabled = enabled;
            this.limits = limits;
            Directory = Path.Combine(Path.GetTempPath(), "sfx-transport-" + Guid.NewGuid().ToString("N"));
            System.IO.Directory.CreateDirectory(Directory);
            traces = Path.Combine(Directory, "traces");
            File.Copy(Path.Combine(LauncherRoot, "sfx.ps1"), Path.Combine(Directory, "sfx.ps1"));
            File.Copy(Path.Combine(LauncherRoot, "sfx.cmd"), Path.Combine(Directory, "sfx.cmd"));
        }

        public void WriteChild(int observations, int exitCode = 0)
        {
            var output = DeclaredOutput.Replace("%OBSERVATIONS%", observations.ToString());
            var script = new StringBuilder();
            script.AppendLine("@echo off");
            script.AppendLine($"for /L %%i in (1,1,{observations}) do (");
            script.AppendLine("  >&2 echo SFX_OBSERVATION {\"testimonyType\":\"cell-execution-testimony.v1\",\"transportSeq\":%%i}");
            script.AppendLine(")");
            script.AppendLine($"echo {output}");
            script.AppendLine("> \"%~dp0child-done.txt\" echo done");
            script.AppendLine($"exit /b {exitCode}");
            File.WriteAllText(Path.Combine(Directory, "child.cmd"), script.ToString(), Encoding.ASCII);
            WriteConfig();
        }

        private void WriteConfig()
        {
            var observability = new JsonObject { ["url"] = observabilityUrl, ["enabled"] = enabled };
            foreach (var member in limits ?? new JsonObject()) observability[member.Key] = member.Value?.DeepClone();
            var config = new JsonObject
            {
                ["developer"] = new JsonObject { ["compactOutput"] = true },
                ["deliveries"] = new JsonObject
                {
                    ["database-memory"] = new JsonObject
                    {
                        ["command"] = Path.Combine(Environment.SystemDirectory, "cmd.exe"),
                        ["cwd"] = ".",
                        ["args"] = new JsonArray("/d", "/c", "child.cmd", "--stdin-envelope")
                    }
                },
                ["observability"] = observability
            };
            File.WriteAllText(Path.Combine(Directory, "sfx.config.json"),
                config.ToJsonString(new JsonSerializerOptions { WriteIndented = true }));
        }

        public (int ExitCode, string Stdout, string Stderr) Run(string[]? arguments = null)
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
            foreach (var argument in arguments ?? ["--capability", "observe", "transport-fixture", "--json"])
                start.ArgumentList.Add(argument);
            start.Environment.Remove("SFX_TIMING_CAPTURE");
            start.Environment.Remove("SIDEFX_OBSERVE");
            // The delivery runs child.cmd by name from its declared cwd, which
            // needs cmd's default current-directory search.
            start.Environment.Remove("NoDefaultCurrentDirectoryInExePath");
            start.Environment["SFX_TIMING_DIRECTORY"] = traces;
            using var process = Process.Start(start) ?? throw new InvalidOperationException("the launcher carrier did not start");
            var output = new MemoryStream();
            var error = new MemoryStream();
            var outputCopy = process.StandardOutput.BaseStream.CopyToAsync(output);
            var errorCopy = process.StandardError.BaseStream.CopyToAsync(error);
            Assert.True(process.WaitForExit(120000), "the launcher carrier timed out");
            outputCopy.GetAwaiter().GetResult();
            errorCopy.GetAwaiter().GetResult();
            return (process.ExitCode, Encoding.UTF8.GetString(output.ToArray()), Encoding.UTF8.GetString(error.ToArray()));
        }

        public List<JsonNode> TraceRecords() => System.IO.Directory.Exists(traces)
            ? System.IO.Directory.GetFiles(traces, "*.ndjson")
                .SelectMany(File.ReadAllLines).Where(line => line.Length > 0)
                .Select(line => JsonNode.Parse(line)!).ToList()
            : [];

        public void Dispose()
        {
            try { System.IO.Directory.Delete(Directory, recursive: true); } catch { }
        }
    }

    private sealed class Collector : IDisposable
    {
        public enum Mode { Healthy, Delayed, NeverResponds }

        private readonly TcpListener listener;
        private readonly CancellationTokenSource cancellation = new();
        private readonly ManualResetEventSlim hold = new(false);
        private readonly List<JsonNode> events = [];
        private readonly object gate = new();
        private readonly Mode mode;
        private readonly int delayMs;

        public string Url { get; }
        public int RequestCount { get; private set; }

        public Collector(Mode mode, int delayMs = 0)
        {
            this.mode = mode;
            this.delayMs = delayMs;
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
                lock (gate) RequestCount += 1;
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
                        if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            contentLength = int.Parse(line["Content-Length:".Length..].Trim());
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
                    if (mode == Mode.Delayed) await Task.Delay(delayMs, cancellation.Token);
                    if (mode == Mode.NeverResponds) hold.Wait(cancellation.Token);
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
            hold.Set();
            cancellation.Cancel();
            try { listener.Stop(); } catch { }
        }
    }
}
