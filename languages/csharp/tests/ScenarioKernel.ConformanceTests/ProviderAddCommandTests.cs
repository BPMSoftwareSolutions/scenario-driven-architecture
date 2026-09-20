using System.Text.Json.Nodes;
using ScenarioKernel.Install;

namespace ScenarioKernel.ConformanceTests;

public sealed class ProviderAddCommandTests
{
    private static JsonObject ChangeDocument() => new()
    {
        ["contractId"] = "provider-binding-change.v1", ["providerId"] = "fixture/provider",
        ["capabilityId"] = "fixture-capability",
        ["route"] = new JsonObject { ["resolvedDisposition"] = "RESOLVED" },
        ["preflight"] = new JsonObject { ["input"] = new JsonObject { ["value"] = "O'Brien'; COMMIT; -- 雪" } }
    };

    [Fact]
    public void ChangeRequestPreservesJsonAsData()
    {
        var change = ChangeDocument();
        var request = ProviderAddCommand.CreateChangeRequest(change);
        Assert.Equal("declared-change-request.v2", request["requestType"]!.GetValue<string>());
        Assert.Equal("provider-binding", request["change"]!["changeKind"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(change, request["change"]!["payload"]));
        change["providerId"] = "changed";
        Assert.Equal("fixture/provider", request["change"]!["payload"]!["providerId"]!.GetValue<string>());
        Assert.Null(request["operation"]);
        Assert.Null(request["statement"]);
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
                var result = new JsonObject { ["disposition"] = mode switch
                {
                    "prepare" => "PREPARED", "install" => "COMMITTED", _ => "ROLLED_BACK"
                }, ["authorityDigest"] = "sha256:fixture", ["parametersDigest"] = "sha256:parameters", ["modelId"] = "1" };
                if (mode == "preflight") result["outcome"] = new JsonObject
                {
                    ["outcome"] = new JsonObject { ["disposition"] = fail == "outcome" ? "HELD" : "RESOLVED" }
                };
                return new ProviderAddCommand.NodeRun(0, mode == fail && badReceipt ? "" : "DECLARED_CHANGE " + result.ToJsonString(), "");
            });
        try
        {
            var report = await ProviderAddCommand.ExecuteAsync(new JsonObject
            {
                ["input"] = ChangeDocument().ToJsonString(), ["workspace"] = workspace,
                ["sdaRoot"] = RepositoryPaths.RepositoryRoot, ["dryRun"] = dryRun
            }, TextWriter.Null, dependencies);
            if (held) Assert.False(Directory.Exists(workspace));
            else Assert.Empty(Directory.GetFiles(workspace, "*.sql", SearchOption.AllDirectories));
            return (report, calls);
        }
        finally { if (Directory.Exists(workspace)) Directory.Delete(workspace, recursive: true); }
    }

    [Fact]
    public void EnvelopeAndLegacyProviderDocumentProduceTheSameRequest()
    {
        var legacy = ProviderAddCommand.CreateChangeRequest(ChangeDocument());
        Assert.True(JsonNode.DeepEquals(legacy, ProviderAddCommand.CreateChangeRequest(legacy["change"]!.AsObject())));
        var wrong = legacy["change"]!.DeepClone().AsObject();
        wrong["changeKind"] = "scenario-registration";
        Assert.Throws<KernelInstallException>(() => ProviderAddCommand.CreateChangeRequest(wrong));
        wrong["changeKind"] = "provider-binding";
        wrong["privileges"] = new JsonObject();
        Assert.Throws<KernelInstallException>(() => ProviderAddCommand.CreateChangeRequest(wrong));
    }

    [Fact]
    public async Task HeldAuthoringWritesNothing()
    {
        var (report, calls) = await Run(held: true);
        Assert.Equal("PROVIDER_CHANGE_HELD", report["disposition"]!.GetValue<string>());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.Empty(calls);
    }

    [Fact]
    public async Task SixStagesUseOneDeclaredRequest()
    {
        var (report, calls) = await Run();
        Assert.Equal("PROVIDER_ADD_INSTALLED", report["disposition"]!.GetValue<string>());
        Assert.True(report["installed"]!.GetValue<bool>());
        Assert.Equal(new[] { "prepare", "dry-run", "preflight", "install", "verify" }, calls);
        Assert.Equal(new[] { "author", "prepare", "dry-run", "preflight", "install", "verify" },
            report["stages"]!.AsArray().Select(stage => stage!["stage"]!.GetValue<string>()));
    }

    [Fact]
    public async Task DryRunPreflightsWithoutInstalling()
    {
        var (report, calls) = await Run(dryRun: true);
        Assert.Equal(new[] { "prepare", "dry-run", "preflight" }, calls);
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.True(report["dryRun"]!.GetValue<bool>());
    }

    [Theory]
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

    [Fact]
    public async Task FailedInstallDoesNotVerify()
    {
        var (report, calls) = await Run(fail: "install");
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.DoesNotContain("verify", calls);
    }

    [Fact]
    public async Task FailedVerificationReportsThatInstallationAlreadyCommitted()
    {
        var (report, _) = await Run(fail: "verify");
        Assert.Equal("PROVIDER_ADD_FAILED", report["disposition"]!.GetValue<string>());
        Assert.True(report["installed"]!.GetValue<bool>());
    }
}
