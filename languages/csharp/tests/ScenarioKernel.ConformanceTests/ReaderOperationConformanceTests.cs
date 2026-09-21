using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The declared reader operations execute under the invocation path's host
/// bindings (the pinned read session's query seam), so a declared read either
/// returns its own declared facts or fails with its own declared cause -- never
/// the generic DECLARED_READ_FAILED collapse. These are the SDA request 12 /
/// F13 acceptance invariants on the physical entry.
/// </summary>
public sealed class ReaderOperationConformanceTests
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

    private static async Task<JsonObject> RunAsync(params string[] argv)
    {
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(argv, stdout, stderr, TextReader.Null);
        Assert.True(code == 0, stderr.ToString());
        return JsonNode.Parse(stdout.ToString())!.AsObject();
    }

    private static JsonArray ListingRows(JsonObject outcome)
    {
        var result = outcome["result"]!.AsObject();
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        return result["outcome"]!.AsArray();
    }

    [Fact]
    public async Task ReaderOperationListReturnsTheDeclaredCatalogue()
    {
        if (!ConnectionAvailable) return;
        var outcome = await RunAsync("capability", "list", "--json");
        var rows = ListingRows(outcome);
        Assert.True(rows.Count > 0);
        Assert.Contains(rows, row => row!["capabilityId"]!.GetValue<string>() == "say-hello-world");
    }

    [Fact]
    public async Task ReaderOperationCatalogueReturnsTheDeclaredListing()
    {
        if (!ConnectionAvailable) return;
        var outcome = await RunAsync("capability", "catalogue", "--json");
        var rows = ListingRows(outcome);
        Assert.True(rows.Count > 0);
        Assert.Contains(rows, row => row!["capabilityId"]!.GetValue<string>() == "say-hello-world");
    }

    [Fact]
    public async Task ReaderOperationFindReportsMatchedFields()
    {
        if (!ConnectionAvailable) return;
        var outcome = await RunAsync("capability", "find", "hello", "--json");
        var rows = ListingRows(outcome);
        Assert.True(rows.Count > 0);
        Assert.All(rows, row => Assert.False(string.IsNullOrEmpty(row!["matchedFields"]?.GetValue<string>())));
    }

    [Fact]
    public async Task ReaderOperationRevealReturnsTheDeclaredMeaning()
    {
        if (!ConnectionAvailable) return;
        var outcome = await RunAsync("capability", "reveal", "say-hello-world", "--as", "meaning", "--json");
        var result = outcome["result"]!.AsObject();
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var meaning = result["outcome"]!.AsObject();
        Assert.Equal("say-hello-world", meaning["capabilityId"]!.GetValue<string>());
        Assert.NotNull(meaning["featureLines"]);
    }

    [Trait("Cost", "High")]
    [Fact]
    public async Task ReaderOperationFactsMatchTheDeclaredReadInvocation()
    {
        if (!ConnectionAvailable) return;
        var reader = await RunAsync("capability", "list", "--json");
        var invocation = await RunAsync("capability", "invoke", "list-capabilities", "--input", "{}", "--json");
        var readerIds = ListingRows(reader)
            .Select(row => row!["capabilityId"]!.GetValue<string>()).OrderBy(id => id, StringComparer.Ordinal).ToArray();
        var invocationResult = invocation["result"]!.AsObject();
        Assert.Equal("completed", invocationResult["disposition"]!.GetValue<string>());
        var invocationIds = invocationResult["outcome"]!.AsArray()
            .Select(row => row!["capabilityId"]!.GetValue<string>()).OrderBy(id => id, StringComparer.Ordinal).ToArray();
        Assert.Equal(invocationIds, readerIds);
    }

    [Fact]
    public async Task ReaderOperationFailureCarriesItsOwnDeclaredCause()
    {
        if (!ConnectionAvailable) return;
        var stdout = new StringWriter();
        var stderr = new StringWriter();
        var code = await KernelEntry.RunKernelEntryAsync(
            ["capability", "circuit", "say-hello-world", "--json"], stdout, stderr, TextReader.Null);
        // The live circuit source may serve the read or refuse it; what the
        // reader path may never do is collapse a declared failure to the
        // generic code.
        if (code == 0) return;
        var failure = JsonNode.Parse(stderr.ToString())!.AsObject();
        var error = failure["error"]!.AsObject();
        var errorCode = error["code"]!.GetValue<string>();
        Assert.NotEqual("DECLARED_READ_FAILED", errorCode);
        Assert.NotEqual("SIDEFX_FAILURE", errorCode);
        Assert.Matches("^[A-Z][A-Z0-9_]+$", errorCode);
        Assert.False(string.IsNullOrEmpty(error["message"]!.GetValue<string>()));
    }
}
