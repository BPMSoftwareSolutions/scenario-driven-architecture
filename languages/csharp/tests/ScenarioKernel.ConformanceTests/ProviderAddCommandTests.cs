using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using ScenarioKernel.Install;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The provider-add flywheel: one command adds a provider end to end and every
/// stage is declared authority. Adding a provider is one data document (no code
/// edit, no hand-written SQL), and a HELD authoring result installs nothing and
/// writes nothing.
/// </summary>
public sealed class ProviderAddCommandTests
{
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

    private static JsonObject ChangeDocument(bool held)
    {
        var change = new JsonObject
        {
            ["contractId"] = "provider-binding-change.v1",
            ["providerId"] = "rapidapi/yahoo-finance15",
            ["capabilityId"] = "resolve-equity-market-price-evidence",
            ["outcomeContractId"] = "equity-market-price-evidence.v1",
            ["bindingId"] = "rapidapi-yahoo-finance15-flywheel-test.v1",
            ["route"] = new JsonObject
            {
                ["routeId"] = "flywheel-test",
                ["resolvedDisposition"] = "EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED"
            },
            ["endpoint"] = new JsonObject
            {
                ["host"] = "yahoo-finance15.p.rapidapi.com",
                ["method"] = "GET",
                ["pathPrefix"] = "/api/v1/markets/stock/quotes?",
                ["requestTemplate"] = "https://yahoo-finance15.p.rapidapi.com/api/v1/markets/stock/quotes?ticker={symbol}",
                ["safeHeaders"] = new JsonObject { ["x-rapidapi-host"] = "yahoo-finance15.p.rapidapi.com" },
                ["allowedResponseHeaders"] = new JsonArray("content-type", "retry-after"),
                ["timeoutMilliseconds"] = 15000,
                ["maxResponseBytes"] = 262144
            },
            ["credential"] = new JsonObject
            {
                ["referenceName"] = "RAPID_API_KEY",
                ["injectionRuleId"] = "rapidapi-x-rapidapi-key.v1",
                ["headerName"] = "X-RapidAPI-Key",
                ["source"] = "vault",
                ["storeLocator"] = "%LOCALAPPDATA%\\sfx\\vault",
                ["lifetimeMilliseconds"] = 15000
            },
            ["effectScope"] = "ONE_BOUNDED_HTTPS_EXCHANGE_NO_REDIRECT_NO_RETRY",
            ["nativeShape"] = "body.0",
            ["mapping"] = new JsonObject
            {
                ["symbol"] = "body.0.symbol",
                ["region"] = "request:payload.region",
                ["currency"] = held ? null : "body.0.currency",
                ["observedPrice"] = "body.0.regularMarketPrice",
                ["observedMarketTime"] = "body.0.regularMarketTime",
                ["marketState"] = "body.0.marketState",
                ["exchange"] = "body.0.exchange",
                ["sourceAttribution"] = "body.0.quoteSourceName"
            },
            ["observedSample"] = new JsonObject
            {
                ["meta"] = new JsonObject { ["version"] = "v1.0", ["status"] = 200 },
                ["body"] = new JsonArray(new JsonObject
                {
                    ["symbol"] = "AVGO",
                    ["currency"] = held ? null : "USD",
                    ["regularMarketPrice"] = 357.61,
                    ["regularMarketTime"] = 1789761602,
                    ["marketState"] = "CLOSED",
                    ["exchange"] = "NMS",
                    ["quoteSourceName"] = "Nasdaq Real Time Price"
                })
            }
        };
        return change;
    }

    private static string NewWorkspace()
    {
        var workspace = Path.Combine(Path.GetTempPath(), "sfx-provider-add-tests", Guid.NewGuid().ToString("N"));
        if (Directory.Exists(workspace)) Directory.Delete(workspace, recursive: true);
        return workspace;
    }

    [Fact]
    public void RenderedMigrationCarriesOnlyTheDeclaredCallAndTheLifecycle()
    {
        var migration = ProviderAddCommand.RenderMigration(ChangeDocument(held: false), commit: true);
        Assert.Contains("model.install_provider_binding_change", migration);
        Assert.Contains("COMMIT TRANSACTION", migration);
        Assert.DoesNotContain("INSERT ", migration);
        Assert.DoesNotContain("UPDATE ", migration);
        Assert.DoesNotContain("DELETE ", migration);
        var rollback = ProviderAddCommand.RenderMigration(ChangeDocument(held: false), commit: false);
        Assert.Contains("ROLLBACK TRANSACTION", rollback);
    }

    [Fact]
    public async Task HeldProviderAddWritesNothingAndInstallsNothing()
    {
        if (!ConnectionAvailable) return;
        var workspace = NewWorkspace();
        var specFile = Path.Combine(workspace + ".spec.json");
        Directory.CreateDirectory(Path.GetDirectoryName(specFile)!);
        File.WriteAllText(specFile, ChangeDocument(held: true).ToJsonString());
        var options = new JsonObject
        {
            ["input"] = "@" + specFile,
            ["workspace"] = workspace,
            ["sdaRoot"] = RepositoryPaths.RepositoryRoot
        };
        var report = await ProviderAddCommand.ExecuteAsync(options, TextWriter.Null);
        Assert.Equal("PROVIDER_CHANGE_HELD", report["disposition"]!.GetValue<string>());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.Single(report["stages"]!.AsArray());
        Assert.False(Directory.Exists(workspace), "a held authoring must write no migration");
        File.Delete(specFile);
    }

    [Fact]
    public async Task AuthoredProviderAddIsOneDataSpecAndDryRunInstallsNothing()
    {
        if (!ConnectionAvailable) return;
        var workspace = NewWorkspace();
        var specFile = Path.Combine(workspace + ".spec.json");
        Directory.CreateDirectory(Path.GetDirectoryName(specFile)!);
        File.WriteAllText(specFile, ChangeDocument(held: false).ToJsonString());
        var options = new JsonObject
        {
            ["input"] = "@" + specFile,
            ["workspace"] = workspace,
            ["sdaRoot"] = RepositoryPaths.RepositoryRoot,
            ["dryRun"] = true
        };
        var report = await ProviderAddCommand.ExecuteAsync(options, TextWriter.Null);
        Assert.True(report["disposition"]!.GetValue<string>() == "PROVIDER_CHANGE_AUTHORED", report.ToJsonString());
        Assert.False(report["installed"]!.GetValue<bool>());
        Assert.True(report["dryRun"]!.GetValue<bool>());
        var stages = report["stages"]!.AsArray();
        var names = stages.Select(stage => stage!["stage"]!.GetValue<string>()).ToList();
        Assert.Contains("author", names);
        Assert.Contains("render", names);
        Assert.Contains("dry-run", names);
        Assert.Equal("ROLLED_BACK", stages.First(stage => stage!["stage"]!.GetValue<string>() == "dry-run")!["disposition"]!.GetValue<string>());
        Assert.True(File.Exists(Path.Combine(workspace, "provider-add-rapidapi-yahoo-finance15.install.sql")));
        var migration = File.ReadAllText(Path.Combine(workspace, "provider-add-rapidapi-yahoo-finance15.install.sql"));
        Assert.Contains("model.install_provider_binding_change", migration);
        File.Delete(specFile);
        Directory.Delete(workspace, recursive: true);
    }
}
