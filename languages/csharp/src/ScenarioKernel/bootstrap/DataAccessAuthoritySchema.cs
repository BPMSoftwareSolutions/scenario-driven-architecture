using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Structural admission of the kernel boot's data-access authority. The
/// authority the boot's single fixed ground read returns is declared data; this
/// class validates it against the schema single-sourced under
/// <c>kernel/schemas/</c> and projected byte-for-byte into this home by
/// <c>tools/scripts/project-kernel-bootstrap-authority-schemas.mjs</c>. The
/// projection annotation is repository provenance, not contract vocabulary, so
/// it is removed before admission. A missing schema or an unadmitted authority
/// fails closed: the boot never proceeds on an authority this class could not
/// admit. The bounded JSON-Schema mechanics are the platform adapters' existing
/// generic adapter; no authority-specific validation code is written here.
/// </summary>
public static class DataAccessAuthoritySchema
{
    public const string SchemaFileName = "sda-kernel-boot-data-access-authority.v1.schema.json";

    private static readonly Lazy<JsonSchemaContractValidator> Admission = new(CreateAdmission);

    /// <summary>The load path calls this after the ground read and before any consumer sees the authority.</summary>
    public static void Validate(JsonNode? authority)
    {
        var identity = authority?["authorityId"]?.ToString() ?? "unknown";
        try
        {
            Admission.Value
                .AdmitAsync(new ContractReference(SchemaFileName), authority)
                .AsTask()
                .GetAwaiter()
                .GetResult();
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            throw new InvalidOperationException(
                "DATA_ACCESS_AUTHORITY_SCHEMA_INVALID:" + identity + ":" + error.Message,
                error);
        }
    }

    private static JsonSchemaContractValidator CreateAdmission()
    {
        var assembly = typeof(DataAccessAuthoritySchema).Assembly;
        var resource = assembly.GetManifestResourceNames()
            .SingleOrDefault(name => name.EndsWith(SchemaFileName, StringComparison.Ordinal))
            ?? throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_SCHEMA_UNAVAILABLE:" + SchemaFileName);
        using var stream = assembly.GetManifestResourceStream(resource)
            ?? throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_SCHEMA_UNAVAILABLE:" + SchemaFileName);
        using var projectedDocument = JsonDocument.Parse(stream);
        var projected = JsonNode.Parse(projectedDocument.RootElement.GetRawText())!.AsObject();
        projected.Remove("x-projected-from");
        using var admittedDocument = JsonDocument.Parse(projected.ToJsonString());
        var registry = new KernelSchemaRegistry(new[]
        {
            KeyValuePair.Create(SchemaFileName, admittedDocument)
        });
        return new JsonSchemaContractValidator(registry);
    }
}
