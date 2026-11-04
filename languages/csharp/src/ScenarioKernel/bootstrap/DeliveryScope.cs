using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The resident delivery an envelope step belongs to (resident delivery R3, R4):
/// where its parts are written and where its detached deliveries are admitted.
/// The resident loop enters it around each envelope step; the kernel's part and
/// detached-delivery providers read it. Outside a resident delivery there is
/// none, and both providers refuse, as the built-in read step refuses outside
/// the declared-read port (D14).
/// </summary>
public sealed class DeliveryScope
{
    private static readonly AsyncLocal<DeliveryScope?> current = new();

    public static DeliveryScope? Current => current.Value;

    /// <summary>Writes one part of the current delivery's stream; returns its sequence.</summary>
    public required Func<JsonNode?, int> WritePart { get; init; }

    /// <summary>Admits one declared detached delivery; returns the admission.</summary>
    public required Func<JsonObject, JsonObject> Detach { get; init; }

    public static IDisposable Enter(DeliveryScope scope)
    {
        var previous = current.Value;
        current.Value = scope;
        return new Exit(() => current.Value = previous);
    }

    private sealed class Exit(Action leave) : IDisposable
    {
        public void Dispose() => leave();
    }
}

/// <summary>
/// The declared shape of a detached-delivery request
/// (kernel/schemas/detached-delivery-request.v1.schema.json), admitted by the
/// generic schema adapter.
/// </summary>
internal static class DetachedDeliveryRequest
{
    public const string SchemaPath = "kernel/schemas/detached-delivery-request.v1.schema.json";

    private static readonly ConcurrentDictionary<string, JsonSchemaContractValidator> Validators = new(StringComparer.Ordinal);

    public static void Admit(string sdaRoot, JsonObject declared)
    {
        var validator = Validators.GetOrAdd(sdaRoot, root =>
        {
            using var schema = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, SchemaPath.Replace('/', Path.DirectorySeparatorChar))));
            return new JsonSchemaContractValidator(new KernelSchemaRegistry([KeyValuePair.Create("detached-delivery-request", schema)]));
        });
        try
        {
            validator.AdmitAsync(new ContractReference("detached-delivery-request"), JsonSerializer.SerializeToElement(declared))
                .AsTask().GetAwaiter().GetResult();
        }
        catch (global::ScenarioKernel.Execution.ContractAdmissionException)
        {
            throw new InvalidOperationException("DETACHED_DELIVERY_REQUEST_INVALID");
        }
    }
}
