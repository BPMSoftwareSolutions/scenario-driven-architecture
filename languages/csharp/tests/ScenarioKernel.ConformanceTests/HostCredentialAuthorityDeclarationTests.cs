using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.ConformanceTests;

public sealed class HostCredentialAuthorityDeclarationTests
{
    [Fact]
    public async Task Host_credential_authority_declaration_validates_against_its_schema()
    {
        using var schema = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "kernel", "schemas", "host-credential-authority.v1.schema.json")));
        using var registry = new KernelSchemaRegistry(new Dictionary<string, JsonDocument>(StringComparer.Ordinal)
        {
            ["host-credential-authority.v1"] = schema
        });
        var validator = new JsonSchemaContractValidator(registry);
        var authority = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "corpus",
            "declared-provider-credential",
            "host-credential-authority.v1.json")))!.AsObject();

        await validator.AdmitAsync(new ContractReference("host-credential-authority.v1"), authority, CancellationToken.None);

        var entry = authority["credentials"]![0]!.AsObject();
        Assert.Equal("host-credential-authority.v1", authority["authorityType"]!.GetValue<string>());
        Assert.Equal("SFX_IDENTITY_DATABASE", entry["credentialReference"]!.GetValue<string>());
        Assert.Equal("connectionString", entry["parameterName"]!.GetValue<string>());
        Assert.Equal("vault", entry["source"]!.GetValue<string>());
        Assert.Equal("linux-secret-service-credential-store-provider", entry["realization"]!.GetValue<string>());
        Assert.Equal(
            entry["storeLocator"]!.GetValue<string>(),
            entry["connection"]!["storeLocator"]!.GetValue<string>());
        Assert.Equal(
            entry["credentialReference"]!.GetValue<string>(),
            entry["connection"]!["credentialReference"]!.GetValue<string>());
    }
}
