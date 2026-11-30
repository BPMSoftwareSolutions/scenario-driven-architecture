using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The resident delivery an envelope step belongs to (resident delivery R3 to R6):
/// where its parts are written, where its detached deliveries are admitted, how
/// its host executes an invocation on a kernel of another language, and which
/// capabilities its request-named invocations cross for. The resident loop
/// enters it around each envelope step; the kernel's part, detached-delivery and
/// host-invocation providers and the request-named invocation read it. Outside a
/// resident delivery there is none, and the providers refuse, as the built-in
/// read step refuses outside the declared-read port (D14).
/// </summary>
public sealed class DeliveryScope
{
    private static readonly AsyncLocal<DeliveryScope?> current = new();

    public static DeliveryScope? Current => current.Value;

    /// <summary>Writes one part of the current delivery's stream; returns its sequence.</summary>
    public required Func<JsonNode?, int> WritePart { get; init; }

    /// <summary>Admits one declared detached delivery; returns the admission.</summary>
    public required Func<JsonObject, JsonObject> Detach { get; init; }

    /// <summary>
    /// Has the host execute one host-invocation-request.v1 on a kernel of its
    /// language and waits for the answered delivery; returns its declared scenario
    /// output (R5).
    /// </summary>
    public Func<JsonObject, CancellationToken, Task<JsonNode?>> Invoke { get; init; } =
        (_, _) => throw new InvalidOperationException("HOST_INVOCATION_NOT_STREAMED");

    /// <summary>The delivery's declared crossings, admitted before any step ran (R6).</summary>
    public JsonArray? Crossings { get; init; }

    /// <summary>The language the delivery declares a crossing to for the capability, if any (R6).</summary>
    public string? CrossingFor(string capabilityId) =>
        Crossings?.OfType<JsonObject>()
            .FirstOrDefault(crossing => crossing["capabilityId"]?.GetValue<string>() == capabilityId)?
            ["language"]?.GetValue<string>();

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

/// <summary>
/// The declared shapes a resident delivery admits for host invocations and
/// crossings (kernel/schemas/host-invocation-request.v1.schema.json,
/// delivery-crossings.v1.schema.json), admitted by the generic schema adapter
/// (R5, R6).
/// </summary>
internal static class DeliveryContracts
{
    private static readonly ConcurrentDictionary<string, JsonSchemaContractValidator> Validators = new(StringComparer.Ordinal);

    public static void AdmitHostInvocationRequest(string sdaRoot, JsonObject declared) =>
        Admit(sdaRoot, "host-invocation-request", declared, "HOST_INVOCATION_REQUEST_INVALID");

    public static void AdmitCrossings(string sdaRoot, JsonNode? declared) =>
        Admit(sdaRoot, "delivery-crossings", declared, "HOST_CROSSINGS_INVALID");

    public static void AdmitProviderRequirementsRequest(string sdaRoot, JsonNode? declared) =>
        Admit(sdaRoot, "provider-requirements-request", declared, "PROVIDER_REQUIREMENTS_REQUEST_INVALID");

    private static void Admit(string sdaRoot, string contract, JsonNode? declared, string refusal)
    {
        var validator = Validators.GetOrAdd(sdaRoot + "|" + contract, _ =>
        {
            using var schema = JsonDocument.Parse(File.ReadAllText(Path.Combine(
                sdaRoot, "kernel", "schemas", contract + ".v1.schema.json")));
            return new JsonSchemaContractValidator(new KernelSchemaRegistry([KeyValuePair.Create(contract, schema)]));
        });
        try
        {
            validator.AdmitAsync(new ContractReference(contract), JsonSerializer.SerializeToElement(declared))
                .AsTask().GetAwaiter().GetResult();
        }
        catch (global::ScenarioKernel.Execution.ContractAdmissionException)
        {
            throw new InvalidOperationException(refusal);
        }
    }
}
