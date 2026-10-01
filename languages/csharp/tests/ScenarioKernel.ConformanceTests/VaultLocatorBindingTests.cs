using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;

public sealed class VaultLocatorBindingTests
{
    [Fact]
    public void HostBindingResolvesAtRealizationWithoutChangingDeclaredConfiguration()
    {
        const string declared = "%DECLARED_VAULT_ROOT%/vault";
        var target = Path.Combine(Path.GetTempPath(), "sda-vault-host");
        var input = new JsonObject
        {
            ["storeLocator"] = declared,
            ["credentialAuthorities"] = new JsonArray(new JsonObject { ["storeLocator"] = declared })
        };
        var before = input.ToJsonString();
        var resolved = CredentialRealization.ResolveCredentialVaultLocators(input,
            new Dictionary<string, string> { [declared] = target });
        Assert.Equal(target, resolved["storeLocator"]!.GetValue<string>());
        Assert.Equal(target, resolved["credentialAuthorities"]![0]!["storeLocator"]!.GetValue<string>());
        Assert.Equal(before, input.ToJsonString());
        Assert.Equal(declared, CredentialRealization.ResolveCredentialVaultLocators(input)["storeLocator"]!.GetValue<string>());
    }

    [Fact]
    public void DeclaredHostFallbackExpandsAndUnknownRootsRemainUnresolved()
    {
        const string name = "SDA_CONFORMANCE_ABSENT_DATA_ROOT";
        Assert.Null(Environment.GetEnvironmentVariable(name));
        Assert.Equal(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".local/share/sfx/vault"),
            CredentialStore.ExpandEnvironmentReferences("${" + name + ":-~/.local/share}/sfx/vault"));
        Assert.Equal("${" + name + "}/vault", CredentialStore.ExpandEnvironmentReferences("${" + name + "}/vault"));
    }
}
