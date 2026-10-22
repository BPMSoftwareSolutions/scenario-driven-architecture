using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Resolves the boot's declared persistence providers. The SQL Server provider
/// is always the default query seam; MySQL and JSON are registered only when
/// the host configuration binds their credential/root and the declared provider
/// authority admits them. The kernel never names an engine in a read path.
/// </summary>
public static class PersistenceProviderBindings
{
    public const string AuthorityRef = "kernel/semantic-authority/consumer/persistence-providers.authority.v1.json";

    public static DataAccessSourceRegistry Create(
        KernelBootConfiguration configuration,
        DataAccessQuery sqlQuery)
    {
        var registry = DataAccessSourceRegistry.Default(sqlQuery);
        if (configuration.MySqlConnectionCredentialReference is null && configuration.JsonDataSourceRoot is null)
            return registry;

        var path = Path.Combine(
            configuration.SdaRoot,
            AuthorityRef.Replace('/', Path.DirectorySeparatorChar));
        if (!File.Exists(path))
            throw new InvalidOperationException("PERSISTENCE_PROVIDER_AUTHORITY_NOT_FOUND");
        var authority = JsonNode.Parse(File.ReadAllText(path)) as JsonObject
            ?? throw new InvalidOperationException("PERSISTENCE_PROVIDER_AUTHORITY_MALFORMED");
        foreach (var provider in (authority["providers"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            var sourceKind = provider["sourceKind"]?.GetValue<string>();
            if (sourceKind == "mysql" && configuration.MySqlConnectionCredentialReference is { Length: > 0 } reference)
            {
                var connectionString = BootCredential.Release(reference, configuration.CredentialVault);
                var setup = (provider["session"]?["setupStatements"] as JsonArray)
                    ?.Select(item => item!.GetValue<string>())
                    .ToArray() ?? [];
                registry.Register("mysql", new MySqlDataSourceProvider(
                    new MySqlConnectorQueryExecutor(connectionString), setup).CreateResolver());
                continue;
            }
            if (sourceKind == "json" && configuration.JsonDataSourceRoot is { Length: > 0 } root)
                registry.Register("json", new JsonDataSourceProvider(root).CreateResolver());
        }
        return registry;
    }
}
