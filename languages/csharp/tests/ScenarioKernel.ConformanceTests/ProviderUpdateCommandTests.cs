using System.Text.Json.Nodes;
using ScenarioKernel.Install;

namespace ScenarioKernel.ConformanceTests;

public sealed class ProviderUpdateCommandTests
{
    private static async Task<(JsonObject Report, List<string> Calls, JsonObject? PreparedPayload)> Run(
        JsonObject? document = null, string? fail = null, bool dryRun = false, bool held = false)
    {
        var change = document ?? ProviderCommandHarness.UpdateDocument();
        var workspace = Path.Combine(Path.GetTempPath(), "sfx-provider-update-tests", Guid.NewGuid().ToString("N"));
        var calls = new List<string>();
        JsonObject? preparedPayload = null;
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
                    ["outcome"] = new JsonObject { ["disposition"] = "RESOLVED" } });
            },
            (script, _, args) =>
            {
                Assert.EndsWith("run-declared-change.mjs", script);
                var mode = args[0];
                calls.Add(mode);
                var request = JsonNode.Parse(File.ReadAllText(args[1]))!.AsObject();
                if (mode == "prepare") preparedPayload = request["change"]!["payload"]!.AsObject();
                if (mode != "prepare") Assert.Equal("sha256:fixture", request["authorityDigest"]!.GetValue<string>());
                if (mode == fail) return new ProviderAddCommand.NodeRun(1, "", "fixture failure");
                return ProviderCommandHarness.Receipt(mode);
            });
        try
        {
            var report = await ProviderUpdateCommand.ExecuteAsync(new JsonObject
            {
                ["input"] = change.ToJsonString(), ["workspace"] = workspace,
                ["sdaRoot"] = RepositoryPaths.RepositoryRoot, ["dryRun"] = dryRun
            }, TextWriter.Null, dependencies);
            if (held) Assert.False(Directory.Exists(workspace));
            return (report, calls, preparedPayload);
        }
        finally { if (Directory.Exists(workspace)) Directory.Delete(workspace, recursive: true); }
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider update command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task UpdateRequiresASupersededBinding()
    {
        var document = ProviderCommandHarness.UpdateDocument();
        document.Remove("supersedes");
        var error = await Assert.ThrowsAsync<KernelInstallException>(() =>
            Run(document));
        Assert.Equal("PROVIDER_UPDATE_SUPERSESSION_REQUIRED", error.Code);
        Assert.Equal(2, error.ExitCode);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider update command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task UpdateRefusesAnInPlaceRevision()
    {
        var document = ProviderCommandHarness.UpdateDocument();
        document["bindingId"] = "fixture-binding.v1";
        var error = await Assert.ThrowsAsync<KernelInstallException>(() =>
            Run(document));
        Assert.Equal("PROVIDER_UPDATE_IN_PLACE_REJECTED", error.Code);
        Assert.Equal(2, error.ExitCode);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider update command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task UpdateInstallsANewVersionAndPreservesCredentialAndPriorVersion()
    {
        var document = ProviderCommandHarness.UpdateDocument();
        var (report, calls, preparedPayload) = await Run(document);
        Assert.Equal("PROVIDER_UPDATE_INSTALLED", report["disposition"]!.GetValue<string>());
        Assert.True(report["installed"]!.GetValue<bool>());
        Assert.Equal(new[] { "prepare", "dry-run", "preflight", "install", "verify" }, calls);
        Assert.Equal(new[] { "author", "prepare", "dry-run", "preflight", "install", "verify" },
            report["stages"]!.AsArray().Select(stage => stage!["stage"]!.GetValue<string>()));
        // The declared new version and the superseded prior version are both retained.
        var update = report["update"]!.AsObject();
        Assert.Equal("fixture-binding.v1", update["previousBindingId"]!.GetValue<string>());
        Assert.Equal("fixture-route-v1", update["previousRouteId"]!.GetValue<string>());
        Assert.Equal("fixture-binding.v2", update["bindingId"]!.GetValue<string>());
        Assert.Equal("fixture-route-v2", update["routeId"]!.GetValue<string>());
        Assert.Equal("FIXTURE_API_KEY", update["credentialReference"]!.GetValue<string>());
        Assert.Equal("fixture-api-key.v1", update["credentialInjectionRuleId"]!.GetValue<string>());
        // The change document is data: credential refs, prior version and the
        // declared body expression reach the prepared request unchanged.
        Assert.NotNull(preparedPayload);
        Assert.True(JsonNode.DeepEquals(document, preparedPayload));
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider update command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task UpdateHeldAuthoringWritesNothing()
    {
        var (report, calls, _) = await Run(held: true);
        Assert.Equal("PROVIDER_CHANGE_HELD", report["disposition"]!.GetValue<string>());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.Empty(calls);
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider update command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task UpdateDryRunStopsBeforeInstall()
    {
        var (report, calls, _) = await Run(dryRun: true);
        Assert.Equal(new[] { "prepare", "dry-run", "preflight" }, calls);
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.True(report["dryRun"]!.GetValue<bool>());
    }

    [Fact(Skip = "Retired 2026-10-17 with the local bootstrap lifecycle: the provider update command drove the deleted checkout scripts (run-declared-change.mjs / run-migration.mjs). Estate changes route through the estate-native API (apply-engineering-change / the kernel governed declared-change runner); this command's test surface is no longer needed.")]
    public async Task UpdateFailureNeverInstalls()
    {
        var (report, calls, _) = await Run(fail: "dry-run");
        Assert.Equal("PROVIDER_UPDATE_FAILED", report["disposition"]!.GetValue<string>());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.DoesNotContain("install", calls);
        Assert.DoesNotContain("verify", calls);
    }
}
