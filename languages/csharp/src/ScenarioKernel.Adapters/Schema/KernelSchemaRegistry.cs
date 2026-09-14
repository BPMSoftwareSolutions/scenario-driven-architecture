using System.Text.Json;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Adapters.Schema;

public interface IKernelSchemaRegistry
{
    JsonElement Resolve(ContractReference contract);

    bool TryResolveDocument(string reference, out JsonElement schema);
}

/// <summary>
/// Resolves schema documents by authority identity; it does not infer routing.
/// Document aliases (schemaRef, schemaId, $id) let a contract schema reference a
/// sibling document across the admitted catalog, matching how the node
/// admission registers schemas with ajv.
/// </summary>
public sealed class KernelSchemaRegistry : IKernelSchemaRegistry, IDisposable
{
    private readonly IReadOnlyDictionary<string, JsonDocument> _schemas;
    private readonly IReadOnlyDictionary<string, string> _documentAliases;

    public KernelSchemaRegistry(
        IEnumerable<KeyValuePair<string, JsonDocument>> schemas,
        IReadOnlyDictionary<string, string>? documentAliases = null)
    {
        ArgumentNullException.ThrowIfNull(schemas);
        _schemas = schemas.ToDictionary(
            pair => pair.Key,
            pair => JsonDocument.Parse(pair.Value.RootElement.GetRawText()),
            StringComparer.Ordinal);
        var aliases = documentAliases is null
            ? new Dictionary<string, string>(StringComparer.Ordinal)
            : new Dictionary<string, string>(documentAliases, StringComparer.Ordinal);
        foreach (var (key, document) in _schemas)
        {
            if (document.RootElement.ValueKind == JsonValueKind.Object &&
                document.RootElement.TryGetProperty("$id", out var id) &&
                id.ValueKind == JsonValueKind.String)
            {
                aliases.TryAdd(id.GetString()!, key);
            }
        }
        _documentAliases = aliases;
    }

    public JsonElement Resolve(ContractReference contract)
    {
        ArgumentNullException.ThrowIfNull(contract);
        var identity = contract.SchemaId ?? contract.ContractId;
        return _schemas.TryGetValue(identity, out var schema)
            ? schema.RootElement
            : throw new KeyNotFoundException($"No schema document is registered for contract authority '{identity}'.");
    }

    public bool TryResolveDocument(string reference, out JsonElement schema)
    {
        schema = default;
        if (string.IsNullOrEmpty(reference)) return false;
        if (_documentAliases.TryGetValue(reference, out var key) && _schemas.TryGetValue(key, out var document))
        {
            schema = document.RootElement;
            return true;
        }
        return false;
    }

    public void Dispose()
    {
        foreach (var schema in _schemas.Values) schema.Dispose();
    }
}
