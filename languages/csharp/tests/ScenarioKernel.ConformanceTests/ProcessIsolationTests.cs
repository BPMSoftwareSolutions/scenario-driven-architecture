using System.Diagnostics;
using System.Security;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# process-isolation profile: the honest subset of the Python audit hook
/// and the Node permission profile. The physical entry installs it; the probe
/// runs in its own process because joining a job object is process-lifetime
/// state that must never be installed in the test host.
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

    [Fact]
    public async Task Installed_profile_blocks_child_calls_and_records_the_write_gap()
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
            var output = await stdout;
            var errors = await stderr;
            Assert.True(process.ExitCode == 0, $"probe failed: {errors}");

            var installed = Line(output, "INSTALLED ");
            var again = Line(output, "AGAIN ");
            Assert.True(JsonNode.DeepEquals(installed, again), "the profile is not idempotent");
            Assert.True(JsonNode.DeepEquals(installed["childCalls"], new JsonArray()));
            Assert.True(installed["fsWriteAllowed"]!.GetValue<bool>());
            Assert.Equal("NOT_ENFORCED_MANAGED_HOST", installed["fsWriteEnforcement"]!.GetValue<string>());
            Assert.False(string.IsNullOrEmpty(installed["fsWriteGap"]!.GetValue<string>()));
            if (installed["childProcessAllowed"]!.GetValue<bool>())
            {
                Assert.False(string.IsNullOrEmpty(installed["childProcessGap"]!.GetValue<string>()));
                Assert.Contains("SPAWNED", output);
            }
            else
            {
                Assert.Equal("windows-job-object-active-process-limit",
                    installed["childProcessMechanism"]!.GetValue<string>());
                Assert.Contains("BLOCKED", output);
                Assert.DoesNotContain("SPAWNED", output);
            }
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
using ScenarioKernel.Bootstrap;

var installed = ProcessIsolation.Install();
Console.WriteLine("INSTALLED " + installed.ToJsonString());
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
""";
}
