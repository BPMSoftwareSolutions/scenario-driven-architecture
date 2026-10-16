using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class GovernedFilesystemOutputProviderTests : IDisposable
{
    private const string Port = "sda-governed-filesystem-output-port.v1";
    private readonly string root;
    private readonly string allowedRoot;
    private readonly string outsideRoot;

    public GovernedFilesystemOutputProviderTests()
    {
        root = Path.Combine(Path.GetTempPath(), "sda-filesystem-output-" + Guid.NewGuid().ToString("N"));
        allowedRoot = Path.Combine(root, "allowed");
        outsideRoot = Path.Combine(root, "outside");
        Directory.CreateDirectory(allowedRoot);
        Directory.CreateDirectory(outsideRoot);
    }

    public void Dispose() => DeleteTree(root);

    private static void DeleteTree(string path)
    {
        if (Directory.Exists(path)) Directory.Delete(path, true);
    }

    [Fact]
    public void Delivered_write_is_read_back_byte_verbatim_from_disk()
    {
        var content = Enumerable.Range(0, 256).Select(value => (byte)value).ToArray();

        var evidence = Invoke(ConfigurationFor("nested/deeper/report.bin", overwrite: "replace"), InputFor(content));

        var destination = Path.GetFullPath(Path.Combine(allowedRoot, "nested", "deeper", "report.bin"));
        Assert.Equal("governed-filesystem-output-evidence.v1", evidence["contractId"]!.GetValue<string>());
        Assert.Equal("DELIVERED", evidence["disposition"]!.GetValue<string>());
        Assert.Equal("filesystem", evidence["surface"]!.GetValue<string>());
        Assert.Equal(destination, evidence["path"]!.GetValue<string>());
        Assert.Equal("text/markdown", evidence["mediaType"]!.GetValue<string>());
        Assert.Equal(content.Length, evidence["byteLength"]!.GetValue<int>());
        Assert.Equal(Sha256Of(content), evidence["contentDigest"]!.GetValue<string>());

        var readback = File.ReadAllBytes(destination);
        Assert.Equal(content, readback);
        Assert.Equal(Sha256Of(readback), evidence["contentDigest"]!.GetValue<string>());
        Assert.StartsWith(
            Path.GetFullPath(allowedRoot) + Path.DirectorySeparatorChar,
            evidence["path"]!.GetValue<string>(),
            StringComparison.OrdinalIgnoreCase);
        Assert.Empty(Directory.GetFiles(allowedRoot, "*.tmp", SearchOption.AllDirectories));
    }

    [Fact]
    public void Relative_paths_that_escape_or_are_malformed_are_unauthorized()
    {
        var content = Encoding.UTF8.GetBytes("# refused\n");
        var escaping = new[]
        {
            "../escape.md",
            "nested/../../escape.md",
            "nested\\..\\escape.md",
            "/absolute.md",
            "\\absolute.md",
            "C:\\absolute.md",
            Path.Combine(outsideRoot, "absolute.md"),
            Path.Combine(allowedRoot, "inside.md"),
            "nested//double.md",
            "./dot.md",
            "trailing/"
        };
        foreach (var relativePath in escaping)
        {
            var evidence = Invoke(ConfigurationFor(relativePath), InputFor(content));
            AssertRefused(evidence, "FILESYSTEM_ROOT_UNAUTHORIZED");
            Assert.False(string.IsNullOrEmpty(evidence["detail"]!.GetValue<string>()));
        }

        Assert.False(File.Exists(Path.Combine(outsideRoot, "escape.md")));
        Assert.False(File.Exists(Path.Combine(outsideRoot, "absolute.md")));
        Assert.False(File.Exists(Path.Combine(allowedRoot, "inside.md")));
        Assert.Empty(Directory.GetFiles(root, "*.tmp", SearchOption.AllDirectories));
    }

    [Fact]
    public void Missing_or_unauthorized_configuration_is_root_unauthorized()
    {
        var input = InputFor(Encoding.UTF8.GetBytes("content"));
        var obstacle = Path.Combine(root, "not-a-directory.txt");

        var configurations = new[]
        {
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["mediaType"] = "text/markdown" },
            new JsonObject { ["relativePath"] = "report.md", ["mediaType"] = "text/markdown" },
            new JsonObject { ["allowedRoots"] = new JsonArray(), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown" },
            new JsonObject { ["allowedRoots"] = new JsonArray(Path.Combine(root, "missing")), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown" },
            new JsonObject { ["allowedRoots"] = new JsonArray("relative-root"), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown" },
            new JsonObject { ["allowedRoots"] = new JsonArray(obstacle), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown" },
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["relativePath"] = "report.md" },
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown", ["overwrite"] = "clobber" },
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown", ["maximumBytes"] = 0 },
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown", ["maximumBytes"] = -1 },
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown", ["maximumBytes"] = "8388608" },
            new JsonObject { ["allowedRoots"] = new JsonArray(allowedRoot), ["relativePath"] = "report.md", ["mediaType"] = "text/markdown", ["maximumBytes"] = 1.5 }
        };

        File.WriteAllText(obstacle, "not a directory");
        foreach (var configuration in configurations)
        {
            var evidence = Invoke(configuration, input);
            AssertRefused(evidence, "FILESYSTEM_ROOT_UNAUTHORIZED");
            Assert.False(string.IsNullOrEmpty(evidence["detail"]!.GetValue<string>()));
        }

        Assert.False(File.Exists(Path.Combine(allowedRoot, "report.md")));
        Assert.Empty(Directory.GetFiles(root, "*.tmp", SearchOption.AllDirectories));
    }

    [Fact]
    public void Overwrite_refuse_is_the_default_and_replace_overwrites_with_readback()
    {
        var destination = Path.Combine(allowedRoot, "report.md");
        File.WriteAllBytes(destination, Encoding.UTF8.GetBytes("original"));
        var replacement = Encoding.UTF8.GetBytes("replacement bytes");

        var refused = Invoke(ConfigurationFor("report.md"), InputFor(replacement));
        AssertRefused(refused, "FILESYSTEM_OVERWRITE_REFUSED");
        Assert.Equal("original", File.ReadAllText(destination));

        var explicitRefuse = Invoke(ConfigurationFor("report.md", overwrite: "refuse"), InputFor(replacement));
        AssertRefused(explicitRefuse, "FILESYSTEM_OVERWRITE_REFUSED");
        Assert.Equal("original", File.ReadAllText(destination));

        var replaced = Invoke(ConfigurationFor("report.md", overwrite: "replace"), InputFor(replacement));
        Assert.Equal("DELIVERED", replaced["disposition"]!.GetValue<string>());
        Assert.Equal(replacement.Length, replaced["byteLength"]!.GetValue<int>());
        Assert.Equal(Sha256Of(replacement), replaced["contentDigest"]!.GetValue<string>());
        Assert.Equal(replacement, File.ReadAllBytes(destination));
        Assert.Empty(Directory.GetFiles(allowedRoot, "*.tmp", SearchOption.AllDirectories));
    }

    [Fact]
    public void Unresolved_artifacts_refuse_without_touching_the_destination()
    {
        var configuration = ConfigurationFor("report.md");
        var valid = InputFor(Encoding.UTF8.GetBytes("content"));

        var noContent = valid.DeepClone().AsObject();
        noContent["payload"]!.AsObject().Remove("contentBase64");
        AssertRefused(Invoke(configuration, noContent), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        var undecodable = valid.DeepClone().AsObject();
        undecodable["payload"]!["contentBase64"] = "not-valid-base64!!";
        AssertRefused(Invoke(configuration, undecodable), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        var noReference = valid.DeepClone().AsObject();
        noReference["payload"]!.AsObject().Remove("artifact");
        AssertRefused(Invoke(configuration, noReference), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        var malformedDigest = InputFor(Encoding.UTF8.GetBytes("content"), contentDigest: "sha256:0123");
        AssertRefused(Invoke(configuration, malformedDigest), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        var uppercaseDigest = InputFor(Encoding.UTF8.GetBytes("content"),
            contentDigest: "sha256:" + Sha256Of(Encoding.UTF8.GetBytes("content"))[7..].ToUpperInvariant());
        AssertRefused(Invoke(configuration, uppercaseDigest), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        var malformedLength = InputFor(Encoding.UTF8.GetBytes("content"), byteLength: -1);
        AssertRefused(Invoke(configuration, malformedLength), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        var nonCanonical = valid.DeepClone().AsObject();
        nonCanonical["payload"]!["contentBase64"] = "Y29udGVu dA==";
        AssertRefused(Invoke(configuration, nonCanonical), "FILESYSTEM_ARTIFACT_UNRESOLVED");

        Assert.False(File.Exists(Path.Combine(allowedRoot, "report.md")));
        Assert.Empty(Directory.GetFiles(allowedRoot, "*.tmp", SearchOption.AllDirectories));
    }

    [Fact]
    public void Artifact_digest_or_length_mismatch_refuses()
    {
        var configuration = ConfigurationFor("report.md");
        var content = Encoding.UTF8.GetBytes("real bytes");
        var other = Encoding.UTF8.GetBytes("different bytes");

        AssertRefused(Invoke(configuration, InputFor(content, contentDigest: Sha256Of(other))), "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH");
        AssertRefused(Invoke(configuration, InputFor(content, byteLength: content.Length + 1)), "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH");
        AssertRefused(Invoke(configuration, InputFor(content, byteLength: 2147483648L)), "FILESYSTEM_ARTIFACT_DIGEST_MISMATCH");
        Assert.False(File.Exists(Path.Combine(allowedRoot, "report.md")));
    }

    [Fact]
    public void Artifacts_over_the_declared_maximum_refuse_and_the_boundary_delivers()
    {
        var content = Encoding.UTF8.GetBytes("0123456789abcdef");

        var oversized = Invoke(ConfigurationFor("report.md", maximumBytes: content.Length - 1), InputFor(content));
        AssertRefused(oversized, "FILESYSTEM_ARTIFACT_OVERSIZED");
        Assert.False(File.Exists(Path.Combine(allowedRoot, "report.md")));

        var atBoundary = Invoke(ConfigurationFor("report.md", maximumBytes: content.Length), InputFor(content));
        Assert.Equal("DELIVERED", atBoundary["disposition"]!.GetValue<string>());
        Assert.Equal(content.Length, atBoundary["byteLength"]!.GetValue<int>());
        Assert.Equal(content, File.ReadAllBytes(Path.Combine(allowedRoot, "report.md")));
    }

    [Fact]
    public void Write_failure_names_the_os_cause_when_the_parent_collides_with_a_file()
    {
        var obstacle = Path.Combine(allowedRoot, "blocked");
        File.WriteAllText(obstacle, "not a directory");

        var evidence = Invoke(ConfigurationFor("blocked/report.md"), InputFor(Encoding.UTF8.GetBytes("content")));

        AssertRefused(evidence, "FILESYSTEM_WRITE_FAILED");
        Assert.Contains("IOException", evidence["detail"]!.GetValue<string>());
        Assert.Equal("not a directory", File.ReadAllText(obstacle));
        Assert.Empty(Directory.GetFiles(allowedRoot, "*.tmp", SearchOption.AllDirectories));
    }

    [SymlinkFact]
    public void Intermediate_and_destination_symlinks_are_unauthorized()
    {
        var content = Encoding.UTF8.GetBytes("content");

        var baseline = Invoke(ConfigurationFor("plain/inner/report.md"), InputFor(content));
        Assert.Equal("DELIVERED", baseline["disposition"]!.GetValue<string>());
        Assert.Equal(content, File.ReadAllBytes(Path.Combine(allowedRoot, "plain", "inner", "report.md")));

        var link = Path.Combine(allowedRoot, "link");
        Directory.CreateSymbolicLink(link, outsideRoot);

        var throughLink = Invoke(ConfigurationFor("link/escape.md"), InputFor(content));
        AssertRefused(throughLink, "FILESYSTEM_ROOT_UNAUTHORIZED");
        Assert.False(File.Exists(Path.Combine(outsideRoot, "escape.md")));

        var linkedRoot = Invoke(ConfigurationFor("escape.md", allowedRoots: new[] { link }), InputFor(content));
        AssertRefused(linkedRoot, "FILESYSTEM_ROOT_UNAUTHORIZED");
        Assert.False(File.Exists(Path.Combine(outsideRoot, "escape.md")));

        var destinationLink = Path.Combine(allowedRoot, "dest.md");
        File.CreateSymbolicLink(destinationLink, Path.Combine(outsideRoot, "target.md"));
        var linkedDestination = Invoke(ConfigurationFor("dest.md", overwrite: "replace"), InputFor(content));
        AssertRefused(linkedDestination, "FILESYSTEM_ROOT_UNAUTHORIZED");
        Assert.False(File.Exists(Path.Combine(outsideRoot, "target.md")));
    }

    [Fact]
    public void Multi_root_authority_accepts_a_destination_under_any_allowed_root()
    {
        var secondRoot = Path.Combine(root, "second-allowed");
        Directory.CreateDirectory(secondRoot);
        var content = Encoding.UTF8.GetBytes("multi-root artifact");

        var delivered = Invoke(
            ConfigurationFor("multi/plain.md", overwrite: "replace", allowedRoots: new[] { allowedRoot, secondRoot }),
            InputFor(content));
        var firstDestination = Path.GetFullPath(Path.Combine(allowedRoot, "multi", "plain.md"));
        Assert.Equal("DELIVERED", delivered["disposition"]!.GetValue<string>());
        Assert.Equal(firstDestination, delivered["path"]!.GetValue<string>());
        Assert.Equal(content, File.ReadAllBytes(firstDestination));

        var nestedRoot = Path.Combine(secondRoot, "nested");
        Directory.CreateDirectory(nestedRoot);
        var overlap = Invoke(
            ConfigurationFor("nested/overlap.md", overwrite: "replace", allowedRoots: new[] { secondRoot, nestedRoot }),
            InputFor(content));
        var overlapDestination = Path.GetFullPath(Path.Combine(nestedRoot, "overlap.md"));
        Assert.Equal("DELIVERED", overlap["disposition"]!.GetValue<string>());
        Assert.Equal(overlapDestination, overlap["path"]!.GetValue<string>());
        Assert.Equal(content, File.ReadAllBytes(overlapDestination));
    }

    [SymlinkFact]
    public void Multi_root_symlink_escapes_refuse_only_when_every_root_escapes()
    {
        var secondRoot = Path.Combine(root, "second-allowed");
        var outside = Path.Combine(root, "outside-multi");
        Directory.CreateDirectory(secondRoot);
        Directory.CreateDirectory(outside);
        var content = Encoding.UTF8.GetBytes("multi-root link discipline");

        Directory.CreateSymbolicLink(Path.Combine(allowedRoot, "link"), outside);
        var delivered = Invoke(
            ConfigurationFor("link/known.md", overwrite: "replace", allowedRoots: new[] { allowedRoot, secondRoot }),
            InputFor(content));
        var secondDestination = Path.GetFullPath(Path.Combine(secondRoot, "link", "known.md"));
        Assert.Equal("DELIVERED", delivered["disposition"]!.GetValue<string>());
        Assert.Equal(secondDestination, delivered["path"]!.GetValue<string>());
        Assert.Equal(content, File.ReadAllBytes(secondDestination));
        Assert.False(File.Exists(Path.Combine(outside, "known.md")));

        Directory.CreateSymbolicLink(Path.Combine(allowedRoot, "escape"), outside);
        Directory.CreateSymbolicLink(Path.Combine(secondRoot, "escape"), outside);
        var refused = Invoke(
            ConfigurationFor("escape/denied.md", allowedRoots: new[] { allowedRoot, secondRoot }),
            InputFor(content));
        AssertRefused(refused, "FILESYSTEM_ROOT_UNAUTHORIZED");
        Assert.False(File.Exists(Path.Combine(outside, "denied.md")));
    }

    [Fact]
    public async Task Port_is_dispatched_through_the_effect_port_switch()
    {
        Assert.True(GovernedEffectPorts.IsEffectPort(Port));
        var content = Encoding.UTF8.GetBytes("dispatch");

        var outcome = await GovernedEffectPorts.DispatchAsync(
            Port,
            ConfigurationFor("dispatched/report.md"),
            InputFor(content),
            new GraphExecutionContext("graph", "cell:filesystem", "execution", "root-execution", "provider:filesystem", null, null, null),
            null,
            CancellationToken.None,
            new GovernedEffectContext());

        Assert.Equal("DELIVERED", outcome!["disposition"]!.GetValue<string>());
        Assert.Equal(content, File.ReadAllBytes(Path.Combine(allowedRoot, "dispatched", "report.md")));
    }

    [Fact]
    public void No_temporary_residue_remains_and_cleanup_is_idempotent()
    {
        var content = Encoding.UTF8.GetBytes("residue");

        var delivered = Invoke(ConfigurationFor("nested/report.md", overwrite: "replace"), InputFor(content));
        Assert.Equal("DELIVERED", delivered["disposition"]!.GetValue<string>());
        Assert.Empty(Directory.GetFiles(root, "*.tmp", SearchOption.AllDirectories));

        DeleteTree(root);
        DeleteTree(root);
        Assert.False(Directory.Exists(root));
    }

    private sealed class SymlinkFactAttribute : FactAttribute
    {
        public SymlinkFactAttribute()
        {
            if (!CanCreateSymbolicLinks())
                Skip = "symbolic links cannot be created on this host; the intermediate and destination symlink refusals are reported unverified";
        }
    }

    private static bool CanCreateSymbolicLinks()
    {
        var probe = Path.Combine(Path.GetTempPath(), "sda-symlink-probe-" + Guid.NewGuid().ToString("N"));
        try
        {
            var target = Path.Combine(probe, "target");
            Directory.CreateDirectory(target);
            Directory.CreateSymbolicLink(Path.Combine(probe, "link"), target);
            return true;
        }
        catch (Exception error) when (error is UnauthorizedAccessException or IOException)
        {
            return false;
        }
        finally
        {
            try { DeleteTree(probe); } catch (Exception error) when (error is IOException or UnauthorizedAccessException) { }
        }
    }

    private JsonObject ConfigurationFor(
        string relativePath,
        string? overwrite = null,
        int? maximumBytes = null,
        string? mediaType = "text/markdown",
        string[]? allowedRoots = null)
    {
        var roots = new JsonArray();
        foreach (var allowed in allowedRoots ?? new[] { allowedRoot })
            roots.Add((JsonNode)allowed);
        var configuration = new JsonObject
        {
            ["allowedRoots"] = roots,
            ["relativePath"] = relativePath
        };
        if (mediaType is not null) configuration["mediaType"] = mediaType;
        if (overwrite is not null) configuration["overwrite"] = overwrite;
        if (maximumBytes is not null) configuration["maximumBytes"] = maximumBytes;
        return configuration;
    }

    private static JsonObject InputFor(byte[] content, string? contentDigest = null, long? byteLength = null) => new()
    {
        ["contractId"] = "governed-filesystem-output-input.v1",
        ["payload"] = new JsonObject
        {
            ["artifact"] = new JsonObject
            {
                ["contentDigest"] = contentDigest ?? Sha256Of(content),
                ["byteLength"] = byteLength ?? content.Length
            },
            ["contentBase64"] = Convert.ToBase64String(content)
        }
    };

    private static JsonObject Invoke(JsonObject configuration, JsonNode? input) =>
        GovernedEffectPorts.ObserveGovernedFilesystemOutput(configuration, input);

    private static void AssertRefused(JsonObject evidence, string reasonCode)
    {
        Assert.Equal("governed-filesystem-output-evidence.v1", evidence["contractId"]!.GetValue<string>());
        Assert.Equal("refused", evidence["disposition"]!.GetValue<string>());
        Assert.Equal(reasonCode, evidence["reasonCode"]!.GetValue<string>());
    }

    private static string Sha256Of(byte[] bytes) =>
        "sha256:" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
}
