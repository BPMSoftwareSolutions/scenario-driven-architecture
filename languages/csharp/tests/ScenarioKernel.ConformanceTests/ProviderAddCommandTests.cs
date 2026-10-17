using System.Text.Json.Nodes;
using ScenarioKernel.Install;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Shared change documents and lifecycle doubles for the provider command
/// tests. The documents are the same language-neutral fixtures the Node and
/// Python homes run (conformance/corpus/sej/provider-add-lifecycle.v1.json).
/// </summary>
internal static class ProviderCommandHarness
{
    public static JsonObject ChangeDocument() => new()
    {
        ["contractId"] = "provider-binding-change.v1", ["providerId"] = "fixture/provider",
        ["capabilityId"] = "fixture-capability",
        ["route"] = new JsonObject { ["resolvedDisposition"] = "RESOLVED" },
        ["preflight"] = new JsonObject { ["input"] = new JsonObject { ["value"] = "O'Brien'; COMMIT; -- 雪" } }
    };

    public static JsonObject UpdateDocument() => new()
    {
        ["contractId"] = "provider-binding-change.v1", ["providerId"] = "fixture/provider",
        ["capabilityId"] = "fixture-capability", ["bindingId"] = "fixture-binding.v2",
        ["route"] = new JsonObject { ["routeId"] = "fixture-route-v2", ["resolvedDisposition"] = "RESOLVED" },
        ["credential"] = new JsonObject
        {
            ["referenceName"] = "FIXTURE_API_KEY", ["injectionRuleId"] = "fixture-api-key.v1",
            ["headerName"] = "x-fixture-key", ["source"] = "vault",
            ["storeLocator"] = "%LOCALAPPDATA%\\sfx\\vault", ["lifetimeMilliseconds"] = 15000
        },
        ["supersedes"] = new JsonObject { ["bindingId"] = "fixture-binding.v1", ["routeId"] = "fixture-route-v1" },
        // W1's declared successor parameter: the request body expression is a
        // top-level change member, one JSON expression object with an op member.
        ["requestBodyExpression"] = new JsonObject
        {
            ["op"] = "object",
            ["fields"] = new JsonObject { ["contents"] = new JsonObject { ["op"] = "path", ["from"] = "root", ["path"] = "payload.prompt" } }
        },
        ["preflight"] = new JsonObject { ["input"] = new JsonObject { ["value"] = "O'Brien'; COMMIT; -- 雪" } }
    };

    public static string? ConfigArgument(IReadOnlyList<string> arguments)
    {
        for (var index = 0; index < arguments.Count - 1; index++)
            if (arguments[index] == "--config") return arguments[index + 1];
        return null;
    }

    public static ProviderAddCommand.NodeRun Receipt(string mode, string? fail = null, bool badReceipt = false)
    {
        var result = new JsonObject
        {
            ["disposition"] = mode switch { "prepare" => "PREPARED", "install" => "COMMITTED", _ => "ROLLED_BACK" },
            ["authorityDigest"] = "sha256:fixture", ["parametersDigest"] = "sha256:parameters", ["modelId"] = "1"
        };
        if (mode == "preflight") result["outcome"] = new JsonObject
        {
            ["outcome"] = new JsonObject { ["disposition"] = fail == "outcome" ? "HELD" : "RESOLVED" }
        };
        return new ProviderAddCommand.NodeRun(0,
            mode == fail && badReceipt ? "" : "DECLARED_CHANGE " + result.ToJsonString(), "");
    }
}

public sealed class ProviderAddCommandTests
{
    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public void ChangeRequestPreservesJsonAsData()
    {
        var change = ProviderCommandHarness.ChangeDocument();
        var request = ProviderAddCommand.CreateChangeRequest(change);
        Assert.Equal("declared-change-request.v2", request["requestType"]!.GetValue<string>());
        Assert.Equal("provider-binding", request["change"]!["changeKind"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(change, request["change"]!["payload"]));
        change["providerId"] = "changed";
        Assert.Equal("fixture/provider", request["change"]!["payload"]!["providerId"]!.GetValue<string>());
        Assert.Null(request["operation"]);
        Assert.Null(request["statement"]);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public void EnvelopeAndLegacyProviderDocumentProduceTheSameRequest()
    {
        var legacy = ProviderAddCommand.CreateChangeRequest(ProviderCommandHarness.ChangeDocument());
        Assert.True(JsonNode.DeepEquals(legacy, ProviderAddCommand.CreateChangeRequest(legacy["change"]!.AsObject())));
        var wrong = legacy["change"]!.DeepClone().AsObject();
        wrong["changeKind"] = "scenario-registration";
        Assert.Throws<KernelInstallException>(() => ProviderAddCommand.CreateChangeRequest(wrong));
        wrong["changeKind"] = "provider-binding";
        wrong["privileges"] = new JsonObject();
        Assert.Throws<KernelInstallException>(() => ProviderAddCommand.CreateChangeRequest(wrong));
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public void RequestBodyExpressionPassesThroughAsData()
    {
        // W1's successor installer reads the declared top-level body expression
        // and installs it as requestBodyText; the command forwards the document
        // verbatim, so the expression reaches the prepared request unchanged.
        var change = ProviderCommandHarness.UpdateDocument();
        var request = ProviderAddCommand.CreateChangeRequest(change);
        Assert.True(JsonNode.DeepEquals(change, request["change"]!["payload"]));
        var body = request["change"]!["payload"]!["requestBodyExpression"]!.AsObject();
        Assert.Equal("object", body["op"]!.GetValue<string>());
        Assert.Equal("payload.prompt",
            body["fields"]!["contents"]!["path"]!.GetValue<string>());
    }

    private static async Task<(JsonObject Report, List<string> Calls)> Run(
        string? fail = null, bool dryRun = false, bool held = false, bool badReceipt = false)
    {
        var workspace = Path.Combine(Path.GetTempPath(), "sfx-provider-add-tests", Guid.NewGuid().ToString("N"));
        var calls = new List<string>();
        string? preparedFile = null;
        var dependencies = new ProviderAddCommand.Dependencies(
            (spec, _, _) => Task.FromResult(new JsonObject
            {
                ["outcome"] = new JsonObject { ["result"] = new JsonObject { ["outcome"] = new JsonObject
                {
                    ["disposition"] = held ? "PROVIDER_CHANGE_HELD" : "PROVIDER_CHANGE_AUTHORED",
                    ["change"] = spec.DeepClone()
                } } }
            }),
            (_, _, _) =>
            {
                calls.Add("verify");
                return Task.FromResult(new JsonObject { ["stage"] = "verify", ["disposition"] = "RESOLVED",
                    ["outcome"] = new JsonObject { ["disposition"] = fail == "verify" ? "HELD" : "RESOLVED" } });
            },
            (script, _, args) =>
            {
                Assert.EndsWith("run-declared-change.mjs", script);
                var mode = args[0];
                calls.Add(mode);
                Assert.EndsWith(".change.json", args[1]);
                preparedFile ??= args[1];
                Assert.Equal(preparedFile, args[1]);
                var request = JsonNode.Parse(File.ReadAllText(args[1]))!;
                Assert.Equal("O'Brien'; COMMIT; -- 雪", request["change"]!["payload"]!["preflight"]!["input"]!["value"]!.GetValue<string>());
                if (mode != "prepare") Assert.Equal("sha256:fixture", request["authorityDigest"]!.GetValue<string>());
                if (mode == fail && !badReceipt) return new ProviderAddCommand.NodeRun(1, "", "fixture failure");
                return ProviderCommandHarness.Receipt(mode, fail, badReceipt);
            });
        try
        {
            var report = await ProviderAddCommand.ExecuteAsync(new JsonObject
            {
                ["input"] = ProviderCommandHarness.ChangeDocument().ToJsonString(), ["workspace"] = workspace,
                ["sdaRoot"] = RepositoryPaths.RepositoryRoot, ["dryRun"] = dryRun
            }, TextWriter.Null, dependencies);
            if (held) Assert.False(Directory.Exists(workspace));
            else Assert.Empty(Directory.GetFiles(workspace, "*.sql", SearchOption.AllDirectories));
            return (report, calls);
        }
        finally { if (Directory.Exists(workspace)) Directory.Delete(workspace, recursive: true); }
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task HeldAuthoringWritesNothing()
    {
        var (report, calls) = await Run(held: true);
        Assert.Equal("PROVIDER_CHANGE_HELD", report["disposition"]!.GetValue<string>());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.Empty(calls);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task SixStagesUseOneDeclaredRequest()
    {
        var (report, calls) = await Run();
        Assert.Equal("PROVIDER_ADD_INSTALLED", report["disposition"]!.GetValue<string>());
        Assert.True(report["installed"]!.GetValue<bool>());
        Assert.Equal(new[] { "prepare", "dry-run", "preflight", "install", "verify" }, calls);
        Assert.Equal(new[] { "author", "prepare", "dry-run", "preflight", "install", "verify" },
            report["stages"]!.AsArray().Select(stage => stage!["stage"]!.GetValue<string>()));
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task DryRunPreflightsWithoutInstalling()
    {
        var (report, calls) = await Run(dryRun: true);
        Assert.Equal(new[] { "prepare", "dry-run", "preflight" }, calls);
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.True(report["dryRun"]!.GetValue<bool>());
    }

    [Theory(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    [InlineData("prepare", false)]
    [InlineData("dry-run", false)]
    [InlineData("dry-run", true)]
    [InlineData("preflight", false)]
    [InlineData("outcome", false)]
    public async Task FailedAdmissionOrPreflightNeverInstalls(string stage, bool badReceipt)
    {
        var (report, calls) = await Run(fail: stage, badReceipt: badReceipt);
        Assert.Equal("PROVIDER_ADD_FAILED", report["disposition"]!.GetValue<string>());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.DoesNotContain("install", calls);
        Assert.DoesNotContain("verify", calls);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task FailedInstallDoesNotVerify()
    {
        var (report, calls) = await Run(fail: "install");
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.DoesNotContain("verify", calls);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task FailedVerificationReportsThatInstallationAlreadyCommitted()
    {
        var (report, _) = await Run(fail: "verify");
        Assert.Equal("PROVIDER_ADD_FAILED", report["disposition"]!.GetValue<string>());
        Assert.True(report["installed"]!.GetValue<bool>());
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task PrepareForwardsTheResolvedSdaRootToTheChildContext()
    {
        // Regression for VAULT_SEALED from the C# child context: the command's
        // own invocation ground is the resolved checkout, and the child must
        // resolve the boot credential against that ground -- not against a
        // boot file whose relative sdaRoot names an install directory with no
        // runtime tree.
        var root = Path.Combine(Path.GetTempPath(), "sfx-provider-forward-tests", Guid.NewGuid().ToString("N"));
        var decoy = Path.Combine(root, "install-dir");
        var resolved = Path.Combine(root, "sda");
        var runnerDirectory = Path.Combine(resolved, "languages", "typescript", "src", "kernel", "bootstrap");
        Directory.CreateDirectory(decoy);
        Directory.CreateDirectory(runnerDirectory);
        await File.WriteAllTextAsync(Path.Combine(runnerDirectory, "run-declared-change.mjs"), "");
        var config = Path.Combine(decoy, "kernel-host.json");
        await File.WriteAllTextAsync(config,
            """{"configurationType":"sfx-database-memory-runtime.v1","sdaRoot":".","connectionCredentialReference":"DB_CONNECTION_STRING"}""");
        try
        {
            string? forwarded = null;
            var calls = new List<string>();
            var dependencies = new ProviderAddCommand.Dependencies(
                (spec, _, _) => Task.FromResult(new JsonObject
                {
                    ["outcome"] = new JsonObject { ["result"] = new JsonObject { ["outcome"] = new JsonObject
                    {
                        ["disposition"] = "PROVIDER_CHANGE_AUTHORED", ["change"] = spec.DeepClone()
                    } } }
                }),
                (_, _, _) => Task.FromResult(new JsonObject { ["stage"] = "verify", ["disposition"] = "RESOLVED",
                    ["outcome"] = new JsonObject { ["disposition"] = "RESOLVED" } }),
                (_, _, args) =>
                {
                    calls.Add(args[0]);
                    forwarded ??= ProviderCommandHarness.ConfigArgument(args);
                    Assert.NotNull(forwarded);
                    Assert.True(File.Exists(forwarded), $"the child boot file must exist at {forwarded}");
                    return ProviderCommandHarness.Receipt(args[0]);
                });
            var report = await ProviderAddCommand.ExecuteAsync(new JsonObject
            {
                ["input"] = ProviderCommandHarness.ChangeDocument().ToJsonString(),
                ["config"] = config, ["sdaRoot"] = resolved,
                ["workspace"] = Path.Combine(root, "workspace")
            }, TextWriter.Null, dependencies);
            Assert.Equal("PROVIDER_ADD_INSTALLED", report["disposition"]!.GetValue<string>());
            Assert.NotNull(forwarded);
            var forwardedConfig = JsonNode.Parse(await File.ReadAllTextAsync(forwarded!))!.AsObject();
            Assert.Equal(Path.GetFullPath(resolved), forwardedConfig["sdaRoot"]!.GetValue<string>());
            Assert.Equal("DB_CONNECTION_STRING", forwardedConfig["connectionCredentialReference"]!.GetValue<string>());
            Assert.Equal("sfx-database-memory-runtime.v1", forwardedConfig["configurationType"]!.GetValue<string>());
            Assert.Equal(Path.GetFullPath(resolved), Path.GetFullPath(forwardedConfig["sdaRoot"]!.GetValue<string>()));
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider add command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task LivePrepareThroughTheForwardedChildContextReachesTheVault()
    {
        // Opt-in live regression: SIDEFX_PROVIDER_ADD_INPUT names a real
        // provider-binding-change.v1 document for the estate reachable through
        // the boot vault. The decoy boot file's relative sdaRoot cannot realize
        // the vault, so the prepare stage succeeds only when the command
        // forwards the resolved checkout to the child.
        var input = Environment.GetEnvironmentVariable("SIDEFX_PROVIDER_ADD_INPUT");
        if (string.IsNullOrEmpty(input)) return;
        var sdaRoot = Environment.GetEnvironmentVariable("SIDEFX_PROVIDER_ADD_SDA_ROOT") ?? RepositoryPaths.RepositoryRoot;
        if (!File.Exists(Path.Combine(sdaRoot, "languages", "typescript", "src", "kernel", "bootstrap", "run-declared-change.mjs"))) return;
        var root = Path.Combine(Path.GetTempPath(), "sfx-provider-live-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        // The failing shape: a boot root that carries the kernel authority (the
        // C# invocation resolves its declared reads) but no languages runtime
        // tree (the child's host realization cannot be imported there).
        CopyDirectory(Path.Combine(RepositoryPaths.RepositoryRoot, "kernel"),
            Path.Combine(root, "kernel"));
        var config = Path.Combine(root, "kernel-host.json");
        await File.WriteAllTextAsync(config, """{"configurationType":"sfx-database-memory-runtime.v1","sdaRoot":"."}""");
        try
        {
            var report = await ProviderAddCommand.ExecuteAsync(new JsonObject
            {
                ["input"] = "@" + Path.GetFullPath(input),
                ["config"] = config, ["sdaRoot"] = Path.GetFullPath(sdaRoot),
                ["workspace"] = Path.Combine(root, "workspace"), ["dryRun"] = true
            }, TextWriter.Null);
            var prepare = report["stages"]!.AsArray()
                .Single(stage => stage!["stage"]!.GetValue<string>() == "prepare");
            Assert.Equal("PREPARED", prepare!["disposition"]!.GetValue<string>());
            Assert.DoesNotContain("VAULT_SEALED", report.ToJsonString());
        }
        finally { Directory.Delete(root, recursive: true); }
    }

    private static void CopyDirectory(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (var directory in Directory.GetDirectories(source, "*", SearchOption.AllDirectories))
            Directory.CreateDirectory(Path.Combine(destination, Path.GetRelativePath(source, directory)));
        foreach (var file in Directory.GetFiles(source, "*", SearchOption.AllDirectories))
            File.Copy(file, Path.Combine(destination, Path.GetRelativePath(source, file)), overwrite: true);
    }
}
