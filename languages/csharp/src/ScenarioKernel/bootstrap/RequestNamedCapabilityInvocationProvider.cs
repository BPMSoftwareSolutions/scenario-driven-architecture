using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The native C# body for the request-named capability invocation mechanic. The
/// target is named by the carrier at the declared <c>capabilityIdPath</c>; the
/// target's declared authority is resolved through the pinned read session and
/// its declared operations execute through the existing carrier and scheduler
/// seams. The returned value is the declared invocation envelope: the named
/// identity at the declared path, the canonical kernel disposition, and the
/// nested outcome at the declared <c>resultPath</c>. No capability, scenario,
/// contract or target is named here; every choice is declared configuration.
/// </summary>
public static class RequestNamedCapabilityInvocationProvider
{
    private const string DatabaseAuthoritySource = "DATABASE";
    private const string RetainNestedExecution = "retain-nested-execution";
    private const string DispositionMember = "disposition";
    private const string TerminatedDisposition = "terminated";

    public static GraphProvider CreateRequestNamedCapabilityInvocationProvider(CarrierContext carrier) =>
        async (input, context, cancellationToken) =>
        {
            var value = await InvokeAsync(DeclaredConfiguration(context.Configuration), input, carrier, cancellationToken)
                .ConfigureAwait(false);
            return new GraphProviderOutcome(value);
        };

    public static ValueTask<JsonNode?> InvokeRequestNamedCapability(
        JsonObject configuration, JsonNode? input, JsonObject? context, CarrierContext carrier, CancellationToken cancellationToken) =>
        InvokeAsync(configuration, input, carrier, cancellationToken);

    private static JsonObject DeclaredConfiguration(JsonObject? configuration) =>
        configuration?["binding"]?["configuration"] as JsonObject ?? configuration ?? new JsonObject();

    private static async ValueTask<JsonNode?> InvokeAsync(
        JsonObject configuration, JsonNode? input, CarrierContext carrier, CancellationToken cancellationToken)
    {
        var capabilityIdPath = DeclaredPath(configuration, "capabilityIdPath");
        var requestPath = DeclaredPath(configuration, "requestPath");
        var resultPath = DeclaredPath(configuration, "resultPath");
        var authoritySource = configuration["authoritySource"]?.GetValue<string>()
            ?? throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_DECLARED");
        if (authoritySource != DatabaseAuthoritySource)
            throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_SUPPORTED:" + authoritySource);
        var lineageMode = configuration["lineageMode"]?.GetValue<string>()
            ?? throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_NOT_DECLARED");
        if (lineageMode != RetainNestedExecution)
            throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_UNSUPPORTED:" + lineageMode);
        var capabilityId = ValueAt(input, capabilityIdPath)?.GetValue<string>();
        if (string.IsNullOrEmpty(capabilityId))
            throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_CAPABILITY_ID_MISSING:" + capabilityIdPath);
        if (carrier.InvocationChain.Contains(capabilityId, StringComparer.Ordinal))
            throw new InvalidOperationException("ESTATE_COMPOSITION_CYCLE:" + capabilityId);
        // The declared request is the value at requestPath; a carrier that
        // declares none passes itself, so a caller that supplies only the named
        // identity still threads one admitted carrier into the target.
        var request = ValueAt(input, requestPath) ?? input;
        var namespaceId = ValueAt(input, OptionalPath(configuration, "namespacePath"))?.GetValue<string>();
        var scenarioId = ValueAt(input, OptionalPath(configuration, "scenarioPath"))?.GetValue<string>();
        var nested = new CarrierContext
        {
            SdaRoot = carrier.SdaRoot,
            DataAccess = carrier.DataAccess,
            DeliveryTarget = carrier.DeliveryTarget,
            Host = carrier.Host,
            Mechanics = carrier.Mechanics,
            InvocationChain = [.. carrier.InvocationChain, capabilityId]
        };
        var outcome = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
            capabilityId, request?.DeepClone(), nested,
            namespaceId: namespaceId, scenarioId: scenarioId, cancellationToken: cancellationToken).ConfigureAwait(false);
        var envelope = new JsonObject();
        BindValueAt(envelope, capabilityIdPath, JsonValue.Create(capabilityId));
        envelope[DispositionMember] = TerminatedDisposition;
        BindValueAt(envelope, resultPath, outcome);
        return envelope;
    }

    private static string DeclaredPath(JsonObject configuration, string member) =>
        configuration[member]?.GetValue<string>() is { Length: > 0 } path
            ? path
            : throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_PATH_NOT_DECLARED:" + member);

    private static string? OptionalPath(JsonObject configuration, string member) =>
        configuration[member]?.GetValue<string>() is { Length: > 0 } path ? path : null;

    private static JsonNode? ValueAt(JsonNode? source, string? dottedPath)
    {
        if (source is null || string.IsNullOrEmpty(dottedPath) || dottedPath == ".") return source;
        var current = source;
        foreach (var segment in dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            current = current?[segment];
            if (current is null) return null;
        }
        return current;
    }

    private static void BindValueAt(JsonObject target, string dottedPath, JsonNode? value)
    {
        var segments = dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries);
        if (segments.Length == 0) throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dottedPath);
        if (segments.Any(segment => segment is "__proto__" or "prototype" or "constructor"))
            throw new InvalidOperationException("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dottedPath);
        var container = target;
        foreach (var segment in segments[..^1])
        {
            if (container[segment] is not JsonObject next)
            {
                next = new JsonObject();
                container[segment] = next;
            }
            container = next;
        }
        container[segments[^1]] = value?.DeepClone();
    }
}
