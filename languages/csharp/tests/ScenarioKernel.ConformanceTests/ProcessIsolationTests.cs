using System.Diagnostics;
using System.Security;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# process-isolation profiles: the Windows low-integrity launch token
/// and the AppContainer launch, the truthful write-denial evidence, and the
/// recorded fallback when the boot selects the profile off. The probe runs in
/// its own process because the launch token is process-lifetime state that
/// must never be installed in the test host.
/// </summary>
public sealed class ProcessIsolationTests
{
    [Fact]
    public void Evidence_before_installation_is_the_child_call_record_only()
    {
        var evidence = ProcessIsolation.Evidence();
        Assert.True(JsonNode.DeepEquals(evidence["childCalls"], new JsonArray()));
        Assert.Null(evidence["fsWriteAllowed"]);
        Assert.Null(evidence["childProcessAllowed"]);
        Assert.False(ProcessIsolation.ChildProcessBlocked);
    }

    [Trait("Cost", "High")]
    [Fact]
    public async Task Installed_profile_denies_writes_and_blocks_child_calls()
    {
        var run = await RunProbeAsync(profile: null);
        Assert.True(run.ExitCode == 0, $"probe failed: {run.Errors}");

        var installed = Line(run.Output, "INSTALLED ");
        var again = Line(run.Output, "AGAIN ");
        Assert.True(JsonNode.DeepEquals(installed, again), "the profile is not idempotent");
        Assert.True(JsonNode.DeepEquals(installed["childCalls"], new JsonArray()));
        if (OperatingSystem.IsWindows())
        {
            Assert.Equal("low-integrity", installed["profileSelection"]!.GetValue<string>());
            Assert.False(installed["fsWriteAllowed"]!.GetValue<bool>());
            Assert.Equal(ProcessIsolation.FsWriteMechanism, installed["fsWriteEnforcement"]!.GetValue<string>());
            Assert.False(string.IsNullOrEmpty(installed["fsWritePolicy"]!.GetValue<string>()));
            Assert.False(string.IsNullOrEmpty(installed["fsWriteResidual"]!.GetValue<string>()));
            Assert.Contains("WRITE_DENIED", run.Output);
            Assert.DoesNotContain("WRITE_ALLOWED", run.Output);
        }
        else
        {
            Assert.True(installed["fsWriteAllowed"]!.GetValue<bool>());
            Assert.Equal("NOT_ENFORCED_MANAGED_HOST", installed["fsWriteEnforcement"]!.GetValue<string>());
            Assert.False(string.IsNullOrEmpty(installed["fsWriteGap"]!.GetValue<string>()));
        }
        if (installed["childProcessAllowed"]!.GetValue<bool>())
        {
            Assert.False(string.IsNullOrEmpty(installed["childProcessGap"]!.GetValue<string>()));
            Assert.Contains("SPAWNED", run.Output);
        }
        else
        {
            Assert.Equal("windows-job-object-active-process-limit",
                installed["childProcessMechanism"]!.GetValue<string>());
            Assert.Contains("BLOCKED", run.Output);
            Assert.DoesNotContain("SPAWNED", run.Output);
        }
    }

    [Trait("Cost", "High")]
    [Fact]
    public async Task Selection_off_runs_unconfined_and_records_the_gap()
    {
        var run = await RunProbeAsync(ProcessIsolation.OffProfile);
        Assert.True(run.ExitCode == 0, $"probe failed: {run.Errors}");

        var installed = Line(run.Output, "INSTALLED ");
        Assert.Equal(ProcessIsolation.OffProfile, installed["profileSelection"]!.GetValue<string>());
        Assert.Equal("environment:" + ProcessIsolation.SelectionEnvironmentVariable,
            installed["profileSelectionSource"]!.GetValue<string>());
        Assert.True(installed["fsWriteAllowed"]!.GetValue<bool>());
        Assert.Equal("NOT_ENFORCED_MANAGED_HOST", installed["fsWriteEnforcement"]!.GetValue<string>());
        Assert.Equal("PROCESS_ISOLATION_PROFILE_OFF", installed["fsWriteGap"]!.GetValue<string>());
        Assert.Contains("WRITE_ALLOWED", run.Output);
    }

    [Trait("Cost", "High")]
    [Fact]
    public async Task Selection_of_an_unrealizable_profile_fails_closed()
    {
        var run = await RunProbeAsync("bubblewrap");
        Assert.Equal(4, run.ExitCode);
        var failure = Line(run.Output, "LAUNCH_FAILED ");
        Assert.StartsWith("PROCESS_ISOLATION_PROFILE_UNSUPPORTED:", failure["message"]!.GetValue<string>());
        Assert.DoesNotContain("INSTALLED ", run.Output);
    }

    [Fact]
    public async Task Installed_appcontainer_profile_denies_host_writes_and_carries_internet_client()
    {
        if (!OperatingSystem.IsWindows()) return;
        var run = await RunProbeAsync(ProcessIsolation.AppContainerProfile);
        Assert.True(run.ExitCode == 0, $"probe failed: {run.Errors}");

        var installed = Line(run.Output, "INSTALLED ");
        Assert.True(JsonNode.DeepEquals(installed, Line(run.Output, "AGAIN ")), "the profile is not idempotent");
        Assert.Equal(ProcessIsolation.AppContainerProfile, installed["profileSelection"]!.GetValue<string>());
        Assert.False(installed["fsWriteAllowed"]!.GetValue<bool>());
        Assert.Equal(ProcessIsolation.AppContainerFsWriteMechanism,
            installed["fsWriteEnforcement"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(installed["fsWritePolicy"]!.GetValue<string>()));
        Assert.False(string.IsNullOrEmpty(installed["fsWriteResidual"]!.GetValue<string>()));
        var capabilities = installed["fsWriteCapabilities"]!.AsArray()
            .Select(node => node!.GetValue<string>()).ToArray();
        Assert.Contains(ProcessIsolation.AppContainerCapability, capabilities);
        Assert.Contains("WRITE_DENIED", run.Output);
        Assert.DoesNotContain("WRITE_ALLOWED", run.Output);
        if (installed["childProcessAllowed"]!.GetValue<bool>())
        {
            Assert.False(string.IsNullOrEmpty(installed["childProcessGap"]!.GetValue<string>()));
        }
        else
        {
            Assert.Equal("windows-job-object-active-process-limit",
                installed["childProcessMechanism"]!.GetValue<string>());
            Assert.Contains("BLOCKED", run.Output);
            Assert.DoesNotContain("SPAWNED", run.Output);
        }
    }

    private sealed record ProbeRun(int ExitCode, string Output, string Errors);

    private static async Task<ProbeRun> RunProbeAsync(string? profile)
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-process-isolation", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            var kernel = typeof(KernelEntry).Assembly.Location;
            await File.WriteAllTextAsync(
                Path.Combine(root, "Probe.csproj"),
                ProjectTemplate.Replace("__KERNEL__", SecurityElement.Escape(kernel), StringComparison.Ordinal));
            await File.WriteAllTextAsync(Path.Combine(root, "Program.cs"), ProbeProgram);

            var host = Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet";
            var startInfo = new ProcessStartInfo(host)
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                WorkingDirectory = root
            };
            if (profile is not null)
                startInfo.Environment[ProcessIsolation.SelectionEnvironmentVariable] = profile;
            startInfo.ArgumentList.Add("run");
            startInfo.ArgumentList.Add("--project");
            startInfo.ArgumentList.Add(Path.Combine(root, "Probe.csproj"));
            startInfo.ArgumentList.Add("-v:q");
            startInfo.ArgumentList.Add("--nologo");
            startInfo.ArgumentList.Add("-p:UseSharedCompilation=false");

            using var process = Process.Start(startInfo)!;
            var stdout = process.StandardOutput.ReadToEndAsync();
            var stderr = process.StandardError.ReadToEndAsync();
            using var cancellation = new CancellationTokenSource(TimeSpan.FromMinutes(3));
            await process.WaitForExitAsync(cancellation.Token);
            return new ProbeRun(process.ExitCode, await stdout, await stderr);
        }
        finally
        {
            try
            {
                Directory.Delete(root, true);
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }

    private static JsonObject Line(string output, string prefix)
    {
        var line = output.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Single(candidate => candidate.StartsWith(prefix, StringComparison.Ordinal));
        return JsonNode.Parse(line[prefix.Length..])!.AsObject();
    }

    private const string ProjectTemplate = """
<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
  <ItemGroup>
    <Reference Include="ScenarioKernel">
      <HintPath>__KERNEL__</HintPath>
    </Reference>
  </ItemGroup>
</Project>
""";

    private const string ProbeProgram = """
using System;
using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

var launch = ProcessIsolation.PrepareLaunch(args);
if (launch.Failure is not null)
{
    Console.WriteLine("LAUNCH_FAILED " + new JsonObject { ["message"] = launch.Failure }.ToJsonString());
    return 4;
}
if (launch.ChildExitCode is int exitCode) return exitCode;
var installed = ProcessIsolation.Install();
Console.WriteLine("INSTALLED " + installed.ToJsonString());
try
{
    var probe = System.IO.Path.Combine(AppContext.BaseDirectory, "sda-write-probe-" + Guid.NewGuid().ToString("N"));
    System.IO.File.WriteAllText(probe, "x");
    System.IO.File.Delete(probe);
    Console.WriteLine("WRITE_ALLOWED");
}
catch (Exception error)
{
    Console.WriteLine("WRITE_DENIED " + error.GetType().Name);
}
try
{
    var command = OperatingSystem.IsWindows() ? "cmd.exe" : "/bin/sh";
    var arguments = OperatingSystem.IsWindows() ? "/c exit 0" : "-c 'exit 0'";
    using var child = Process.Start(new ProcessStartInfo(command, arguments) { UseShellExecute = false });
    Console.WriteLine("SPAWNED " + (child is null ? "null" : child.Id.ToString()));
    child!.WaitForExit();
}
catch (Exception error)
{
    Console.WriteLine("BLOCKED " + error.GetType().Name);
}
Console.WriteLine("AGAIN " + ProcessIsolation.Evidence().ToJsonString());
return 0;
""";
}
