using System.Security.Cryptography;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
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

    [Fact]
    public void StoreAndApplyShareTheMappedVaultLocator()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-store-apply-" + Guid.NewGuid().ToString("N"));
        try
        {
            var declared = Path.Combine("%SDA_REPRO_DECLARED_VAULT%", "sfx", "vault");
            var hostLocator = Path.Combine(root, "host", "sfx", "vault");
            var keyBytes = RandomNumberGenerator.GetBytes(CredentialStore.MasterKeyBytes);
            var effectContext = new GovernedEffectContext
            {
                VaultLocatorBindings = new Dictionary<string, string> { [declared] = hostLocator },
                SecretVaultKeyHandle = new JsonObject
                {
                    ["vaultId"] = "vault-repro",
                    ["keyVersion"] = 1,
                    ["keyBytes"] = Convert.ToBase64String(keyBytes)
                }
            };
            var storeConfiguration = new JsonObject
            {
                ["operation"] = "store",
                ["storeLocator"] = declared,
                ["allowedReferenceNames"] = new JsonArray("TEST_CREDENTIAL"),
                ["maximumSecretBytes"] = 128
            };
            var stored = CredentialStore.InvokeSecretVault(storeConfiguration, new JsonObject
            {
                ["referenceName"] = "TEST_CREDENTIAL",
                ["secret"] = "sentinel-value"
            }, effectContext);
            Assert.Equal("CREDENTIAL_STORED", stored["disposition"]!.GetValue<string>());
            Assert.True(File.Exists(Path.Combine(hostLocator, "vault.json")));

            var applyConfiguration = new JsonObject
            {
                ["operation"] = "apply",
                ["storeLocator"] = declared,
                ["allowedReferenceNames"] = new JsonArray("TEST_CREDENTIAL"),
                ["referencePolicy"] = new JsonArray(new JsonObject
                {
                    ["referenceName"] = "TEST_CREDENTIAL",
                    ["requestingCapabilityIds"] = new JsonArray("test-capability"),
                    ["endpointAuthorityDigests"] = new JsonArray("test-endpoint"),
                    ["effectScopes"] = new JsonArray("test-scope"),
                    ["injectionRule"] = new JsonObject { ["id"] = "test-rule", ["headerName"] = "X-Test-Credential" }
                })
            };
            var applied = CredentialStore.InvokeSecretVault(applyConfiguration, new JsonObject
            {
                ["credentialReference"] = "TEST_CREDENTIAL",
                ["invocationIdentity"] = "test-invocation",
                ["requestingCapabilityId"] = "test-capability",
                ["endpointAuthorityDigest"] = "test-endpoint",
                ["effectScope"] = "test-scope"
            }, effectContext);
            Assert.Equal("CREDENTIAL_BOUND", applied["disposition"]!.GetValue<string>());
            var bindingId = applied["opaqueBindingId"]!.GetValue<string>();
            Assert.Equal("sentinel-value", effectContext.CredentialBindings[bindingId].Credential);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public async Task EffectDispatcherUsesTheMappedVaultLocatorForStoreAndApply()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-dispatch-" + Guid.NewGuid().ToString("N"));
        try
        {
            var declared = Path.Combine("%SDA_REPRO_DECLARED_VAULT%", "sfx", "vault");
            var hostLocator = Path.Combine(root, "host", "sfx", "vault");
            var effectContext = new GovernedEffectContext
            {
                VaultLocatorBindings = new Dictionary<string, string> { [declared] = hostLocator },
                SecretVaultKeyHandle = new JsonObject
                {
                    ["vaultId"] = "vault-repro",
                    ["keyVersion"] = 1,
                    ["keyBytes"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(CredentialStore.MasterKeyBytes))
                }
            };
            // The credential vault port is host-owned (ADR-0018): the host declares it through
            // its provider authority, here the reference host's default one.
            var referenceHost = Path.Combine(RuntimeConfiguration.SdaKernelRoot, "kernel", "semantic-authority", "consumer",
                "csharp-reference-host-provider-authority.v1.json");
            var dispatcher = MechanicRegistry.CreateEffectDispatcher(RuntimeConfiguration.SdaKernelRoot, effectContext, referenceHost);
            var execution = new GraphExecutionContext("test-graph", "test-cell", "test-cell-execution", "test-root",
                null, null, null, null);
            var stored = await dispatcher("sda-credential-vault-port.v1", new JsonObject
            {
                ["operation"] = "store",
                ["storeLocator"] = declared,
                ["allowedReferenceNames"] = new JsonArray("TEST_CREDENTIAL"),
                ["maximumSecretBytes"] = 128
            }, new JsonObject
            {
                ["referenceName"] = "TEST_CREDENTIAL",
                ["secret"] = "sentinel-value"
            }, execution, null, CancellationToken.None);
            Assert.Equal("CREDENTIAL_STORED", stored!["disposition"]!.GetValue<string>());
            Assert.True(File.Exists(Path.Combine(hostLocator, "vault.json")));

            var applied = await dispatcher("sda-credential-vault-port.v1", new JsonObject
            {
                ["operation"] = "apply",
                ["storeLocator"] = declared,
                ["allowedReferenceNames"] = new JsonArray("TEST_CREDENTIAL"),
                ["referencePolicy"] = new JsonArray(new JsonObject
                {
                    ["referenceName"] = "TEST_CREDENTIAL",
                    ["requestingCapabilityIds"] = new JsonArray("test-capability"),
                    ["endpointAuthorityDigests"] = new JsonArray("test-endpoint"),
                    ["effectScopes"] = new JsonArray("test-scope"),
                    ["injectionRule"] = new JsonObject { ["id"] = "test-rule", ["headerName"] = "X-Test-Credential" }
                })
            }, new JsonObject
            {
                ["credentialReference"] = "TEST_CREDENTIAL",
                ["invocationIdentity"] = "test-invocation",
                ["requestingCapabilityId"] = "test-capability",
                ["endpointAuthorityDigest"] = "test-endpoint",
                ["effectScope"] = "test-scope"
            }, execution, null, CancellationToken.None);
            Assert.Equal("CREDENTIAL_BOUND", applied!["disposition"]!.GetValue<string>());
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void HostProviderAuthorityAddsAProviderWithoutChangingTheBuiltInRegistry()
    {
        var hostAuthority = Path.Combine(Path.GetTempPath(), "sda-host-providers-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(hostAuthority, new JsonObject
            {
                ["registryType"] = "host-provider-authority.v1",
                ["schedulerProviders"] = new JsonArray(new JsonObject
                {
                    ["providerProfileId"] = "host-test-provider.v1",
                    ["providerAssembly"] = typeof(HostProviderFixture).Assembly.Location,
                    ["providerModule"] = "HostProviderFixture",
                    ["providerExport"] = "Create",
                    ["factory"] = true
                })
            }.ToJsonString());
            var providers = MechanicRegistry.ResolveSchedulerProviders(
                RuntimeConfiguration.SdaKernelRoot, null, providerAuthorityPath: hostAuthority);
            Assert.True(providers.ContainsKey("host-test-provider.v1"));
            Assert.True(providers.ContainsKey("sda-platform-effect-graph-provider.v1"));
        }
        finally
        {
            File.Delete(hostAuthority);
        }
    }

    [Fact]
    public void HostProviderAuthorityCannotSilentlyReplaceABuiltInProfile()
    {
        var hostAuthority = Path.Combine(Path.GetTempPath(), "sda-host-providers-" + Guid.NewGuid().ToString("N") + ".json");
        try
        {
            File.WriteAllText(hostAuthority, """
                {
                  "registryType": "host-provider-authority.v1",
                  "schedulerProviders": [
                    {
                      "providerProfileId": "sda-platform-effect-graph-provider.v1",
                      "providerModule": "HostProviderFixture",
                      "providerExport": "Create",
                      "factory": true
                    }
                  ]
                }
                """);
            Assert.Throws<InvalidOperationException>(() => MechanicRegistry.ResolveSchedulerProviders(
                RuntimeConfiguration.SdaKernelRoot, null, providerAuthorityPath: hostAuthority));
        }
        finally
        {
            File.Delete(hostAuthority);
        }
    }

    [Fact]
    public void UnresolvedVaultLocatorDoesNotCreateAKeyOrVault()
    {
        var declared = Path.Combine("%SDA_CONFORMANCE_UNRESOLVED_VAULT%", "sfx", "vault");
        var effectContext = new GovernedEffectContext
        {
            SecretVaultKeyHandle = new JsonObject
            {
                ["vaultId"] = "vault-repro",
                ["keyVersion"] = 1,
                ["keyBytes"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(CredentialStore.MasterKeyBytes))
            }
        };
        var stored = CredentialStore.InvokeSecretVault(new JsonObject
        {
            ["operation"] = "store",
            ["storeLocator"] = declared,
            ["allowedReferenceNames"] = new JsonArray("TEST_CREDENTIAL"),
            ["maximumSecretBytes"] = 128
        }, new JsonObject
        {
            ["referenceName"] = "TEST_CREDENTIAL",
            ["secret"] = "sentinel-value"
        }, effectContext);
        Assert.Equal("CREDENTIAL_STORE_REJECTED", stored["disposition"]!.GetValue<string>());
        Assert.False(File.Exists(Path.Combine(Directory.GetCurrentDirectory(), declared, "vault.json")));
    }
}

public static class HostProviderFixture
{
    public static GraphProvider Create() =>
        (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone()));
}
