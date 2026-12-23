using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.Schema;

/// <summary>
/// Scheduler-shaped contract admission over a compiled plan's
/// <c>contractCatalog</c>. It mirrors the node admission: the platform
/// <c>semantic-value.v1</c> carrier schema is supplied by the kernel when the
/// catalog omits it, every declared schema digest is verified, and an unknown
/// contract is a missing platform capability rather than a silent pass.
/// </summary>
public sealed class SemanticContractCatalogAdmission : IDisposable
{
    private const string SemanticValueContractId = "semantic-value.v1";

    private static readonly JsonObject SemanticValueSchema = new()
    {
        ["$schema"] = "https://json-schema.org/draft/2020-12/schema",
        ["$id"] = "https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json",
        ["oneOf"] = new JsonArray(
            new JsonObject { ["type"] = "null" },
            new JsonObject { ["type"] = "boolean" },
            new JsonObject { ["type"] = "number" },
            new JsonObject { ["type"] = "string" },
            new JsonObject { ["type"] = "array" },
            new JsonObject { ["type"] = "object" })
    };

    private static readonly JsonSerializerOptions DigestOptions = new()
    {
        WriteIndented = false,
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private readonly HashSet<string> _contractIds = new(StringComparer.Ordinal);
    private readonly KernelSchemaRegistry _registry;
    private readonly JsonSchemaContractValidator _validator;

    public SemanticContractCatalogAdmission(JsonObject contractCatalog)
    {
        ArgumentNullException.ThrowIfNull(contractCatalog);
        var contracts = contractCatalog["contracts"] as JsonObject
            ?? throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
        var resolved = new List<KeyValuePair<string, JsonDocument>>();
        var aliases = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var contract in contracts)
        {
            var entry = contract.Value as JsonObject
                ?? throw new InvalidOperationException($"CONTRACT_AUTHORITY_INVALID: '{contract.Key}'.");
            var schema = entry["schema"]
                ?? throw new InvalidOperationException($"CONTRACT_AUTHORITY_INVALID: '{contract.Key}'.");
            VerifyDigest(entry, schema, contract.Key);
            resolved.Add(new KeyValuePair<string, JsonDocument>(contract.Key, JsonDocument.Parse(schema.ToJsonString())));
            _contractIds.Add(contract.Key);
            RegisterDocumentAliases(aliases, contract.Key, entry, schema);
        }
        if (!_contractIds.Contains(SemanticValueContractId))
        {
            resolved.Add(new KeyValuePair<string, JsonDocument>(
                SemanticValueContractId,
                JsonDocument.Parse(SemanticValueSchema.ToJsonString())));
            _contractIds.Add(SemanticValueContractId);
        }
        _registry = new KernelSchemaRegistry(resolved, aliases);
        foreach (var document in resolved) document.Value.Dispose();
        _validator = new JsonSchemaContractValidator(_registry);
    }

    public ValueTask<bool> AdmitsAsync(string contractId, JsonNode? value, CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return ValueTask.FromResult(Admits(contractId, JsonSerializer.SerializeToElement(value), cancellationToken));
    }

    /// <summary>The same admission for a synchronous caller; it never waits.</summary>
    public bool Admits(string contractId, JsonElement value, CancellationToken cancellationToken = default)
    {
        if (!_contractIds.Contains(contractId))
            throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: schema '{contractId}' is unavailable.");
        try
        {
            _validator.Admit(new ContractReference(contractId), value, cancellationToken);
            return true;
        }
        catch (ContractAdmissionException)
        {
            return false;
        }
    }

    public void Dispose() => _registry.Dispose();

    private static void RegisterDocumentAliases(
        Dictionary<string, string> aliases,
        string key,
        JsonObject entry,
        JsonNode schema)
    {
        foreach (var documentAlias in new[]
        {
            StringValue(entry["schemaRef"]),
            StringValue(entry["schemaId"]),
            StringValue((schema as JsonObject)?["$id"])
        })
        {
            if (string.IsNullOrEmpty(documentAlias)) continue;
            aliases.TryAdd(documentAlias, key);
            var fileName = Path.GetFileName(documentAlias);
            if (!string.IsNullOrEmpty(fileName)) aliases.TryAdd(fileName, key);
        }
    }

    private static string? StringValue(JsonNode? node) =>
        node is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    private static void VerifyDigest(JsonObject entry, JsonNode schema, string contractId)
    {
        var declared = entry["schemaDigest"]?.GetValue<string>();
        if (declared is null) return;
        var observed = Convert.ToHexString(
            SHA256.HashData(Encoding.UTF8.GetBytes(schema.ToJsonString(DigestOptions)))).ToLowerInvariant();
        if (!string.Equals(observed, declared, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException(
                $"CONTRACT_AUTHORITY_DIGEST_MISMATCH: '{entry["schemaId"]?.GetValue<string>() ?? contractId}'");
    }
}
