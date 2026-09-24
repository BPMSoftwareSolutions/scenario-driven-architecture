using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Principal;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The AppContainer launch grants its package SID read/execute on the entry
/// directory for the child's lifetime only. A persistent grant poisons the
/// entry for every later default-profile (low-integrity) run: the apphost's own
/// path resolution is denied and the entry exits 0x80008085. This test drives
/// the admitted sequence against a real entry copy in a temp directory and
/// asserts both each run's success and the filesystem ACL end state.
/// </summary>
public sealed class ProcessIsolationAclLifecycleTests
{
    [Fact]
    public void Profile_sequence_passes_and_restores_the_admitted_acl()
    {
        if (!OperatingSystem.IsWindows()) return;
        using var fixture = new EntryFixture();
        var admittedDirectory = DirectoryAcl(fixture.EntryDirectory);
        var admittedExecutable = FileAcl(fixture.EntryExecutable);
        var admittedAssembly = FileAcl(Path.Combine(fixture.EntryDirectory, "ScenarioKernel.dll"));
        Assert.Empty(PackageAces(fixture.EntryDirectory));

        // default (low-integrity) → appcontainer → default → appcontainer → off
        foreach (var profile in new string?[] { null, "appcontainer", null, "appcontainer", "off" })
        {
            var run = fixture.Run(profile);
            var label = profile ?? "<default>";
            Assert.True(run.ExitCode == 0,
                $"the {label} profile exited {run.ExitCode}\nstderr:\n{run.Stderr}");
            Assert.Contains("SideFX kernel entry", run.Stdout);
            Assert.DoesNotContain("Failed to resolve full path", run.Stderr);
            Assert.DoesNotContain("0x80008085", run.Stderr);
            // The admitted ACL is in force again after every run: no residual
            // package-SID ACE and the exact pre-sequence DACL.
            Assert.Empty(PackageAces(fixture.EntryDirectory));
            Assert.Empty(PackageAces(fixture.EntryExecutable));
            Assert.Empty(PackageAces(Path.Combine(fixture.EntryDirectory, "ScenarioKernel.dll")));
            Assert.Equal(admittedDirectory, DirectoryAcl(fixture.EntryDirectory));
            Assert.Equal(admittedExecutable, FileAcl(fixture.EntryExecutable));
            Assert.Equal(admittedAssembly, FileAcl(Path.Combine(fixture.EntryDirectory, "ScenarioKernel.dll")));
        }
    }

    private sealed class EntryFixture : IDisposable
    {
        public string Root { get; }
        public string EntryDirectory { get; }
        public string EntryExecutable => Path.Combine(EntryDirectory, "ScenarioKernel.exe");

        public EntryFixture()
        {
            Root = Path.Combine(Path.GetTempPath(), "sfx-acl-lifecycle-" + Guid.NewGuid().ToString("N"));
            EntryDirectory = Path.Combine(Root, "entry");
            Directory.CreateDirectory(EntryDirectory);
            // The entry resolves its kernel root from its own base directory.
            // The AppContainer token can only see objects carrying the
            // package-SID grant, so the skeleton lives under the entry
            // directory, exactly as the installed root does.
            Directory.CreateDirectory(Path.Combine(EntryDirectory, "kernel"));
            Directory.CreateDirectory(Path.Combine(EntryDirectory, "languages"));
            CopyTree(EntrySourceDirectory(), EntryDirectory);
        }

        public (int ExitCode, string Stdout, string Stderr) Run(string? profile)
        {
            var start = new ProcessStartInfo(EntryExecutable)
            {
                WorkingDirectory = EntryDirectory,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false
            };
            start.ArgumentList.Add("--help");
            start.Environment.Remove("SIDEFX_PROCESS_ISOLATION");
            start.Environment.Remove("SIDEFX_PROCESS_ISOLATION_CHILD");
            if (profile is not null) start.Environment["SIDEFX_PROCESS_ISOLATION"] = profile;
            using var process = Process.Start(start)
                ?? throw new InvalidOperationException("the kernel entry did not start");
            var output = process.StandardOutput.ReadToEndAsync();
            var error = process.StandardError.ReadToEndAsync();
            if (!process.WaitForExit(180_000))
            {
                try { process.Kill(entireProcessTree: true); } catch { }
                throw new InvalidOperationException(
                    $"the {profile ?? "<default>"} profile run timed out");
            }
            Task.WaitAll(output, error);
            return (process.ExitCode, output.Result, error.Result);
        }

        public void Dispose()
        {
            try { Directory.Delete(Root, recursive: true); } catch { }
        }

        private static string EntrySourceDirectory()
        {
            var baseDirectory = new DirectoryInfo(AppContext.BaseDirectory);
            var configuration = baseDirectory.Parent!.Name;
            var framework = baseDirectory.Name;
            var source = Path.Combine(RepositoryPaths.RepositoryRoot, "languages", "csharp",
                "src", "ScenarioKernel", "bin", configuration, framework);
            Assert.True(File.Exists(Path.Combine(source, "ScenarioKernel.exe")),
                $"the built ScenarioKernel apphost is missing at {source}");
            return source;
        }

        private static void CopyTree(string source, string destination)
        {
            foreach (var directory in Directory.EnumerateDirectories(source, "*", SearchOption.AllDirectories))
                Directory.CreateDirectory(Path.Combine(destination, Path.GetRelativePath(source, directory)));
            foreach (var file in Directory.EnumerateFiles(source, "*", SearchOption.AllDirectories))
                File.Copy(file, Path.Combine(destination, Path.GetRelativePath(source, file)));
        }
    }

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static string DirectoryAcl(string path) =>
        new DirectoryInfo(path).GetAccessControl().GetSecurityDescriptorSddlForm(AccessControlSections.Access);

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static string FileAcl(string path) =>
        new FileInfo(path).GetAccessControl().GetSecurityDescriptorSddlForm(AccessControlSections.Access);

    [System.Runtime.Versioning.SupportedOSPlatform("windows")]
    private static string[] PackageAces(string path)
    {
        FileSystemSecurity security = Directory.Exists(path)
            ? new DirectoryInfo(path).GetAccessControl()
            : new FileInfo(path).GetAccessControl();
        return security.GetAccessRules(includeExplicit: true, includeInherited: true,
                targetType: typeof(SecurityIdentifier))
            .Cast<FileSystemAccessRule>()
            .Where(rule => rule.IdentityReference is SecurityIdentifier identifier
                && identifier.Value.StartsWith("S-1-15-2-", StringComparison.Ordinal))
            .Select(rule => rule.IdentityReference + " " + rule.AccessControlType + " " + rule.FileSystemRights)
            .ToArray();
    }
}
