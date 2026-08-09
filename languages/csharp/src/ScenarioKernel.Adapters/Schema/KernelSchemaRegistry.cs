using System.Text.Json;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Adapters.Schema;

public interface IKernelSchemaRegistry
{
    JsonElement Resolve(ContractReference contract);
}

/// <summary>Resolves schema documents by authority identity; it does not infer routing.</summary>
public sealed class KernelSchemaRegistry : IKernelSchemaRegistry, IDisposable
{
    private readonly IReadOnlyDictionary<string, JsonDocument> _schemas;

    public KernelSchemaRegistry(IEnumerable<KeyValuePair<string, JsonDocument>> schemas)
    {
        ArgumentNullException.ThrowIfNull(schemas);
        _schemas = schemas.ToDictionary(
            pair => pair.Key,
            pair => JsonDocument.Parse(pair.Value.RootElement.GetRawText()),
            StringComparer.Ordinal);
    }

    public JsonElement Resolve(ContractReference contract)
    {
        ArgumentNullException.ThrowIfNull(contract);
        var identity = contract.SchemaId ?? contract.ContractId;
        return _schemas.TryGetValue(identity, out var schema)
            ? schema.RootElement
            : throw new KeyNotFoundException($"No schema document is registered for contract authority '{identity}'.");
    }

    public void Dispose()
    {
        foreach (var schema in _schemas.Values) schema.Dispose();
    }
}
